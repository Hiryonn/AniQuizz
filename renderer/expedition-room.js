// Moteur d'une Expédition, le même seul et en room (comme le donjon du Nexus d'AnimeMusicQuiz).
// L'hôte garde la partie (src/expedition.js) : il tire les extraits, juge les réponses, résout les
// tours et envoie l'état à tout le monde. Seul, les messages restent sur le PC (LocalRoom) ;
// en room, ils passent par Supabase Realtime : 4 joueurs et 4 héros au plus, chaque joueur peut en
// amener plusieurs (les places sont partagées : un héros chacun d'abord, puis les suivants).
//
//   const g = new ExpRoom({ room, me: { uid, name, avatar }, host, api, seen, mode: 'solo' | 'room' });
//   g.on('change', state => …) · g.on('turn', t => …) (charger l'extrait) · g.on('go', t => …) (le jouer)
//   g.on('result', t => …) · g.on('end', run => …)
/* global Exp, Quiz, window */
'use strict';

const XR_LOAD_WAIT_MS = 6000;   // attente du chargement de l'extrait chez tout le monde
const XR_GRACE_MS = 900;        // réponses arrivées juste après la fin du chrono
const XR_RESULT_MS = 9000;      // en room, résultat affiché avant l'extrait suivant (l'hôte peut passer)

// Choix d'un joueur : une liste de héros (anciennes versions : un seul objet)
const xrList = p => (Array.isArray(p) ? p : p ? [p] : []).filter(x => x && x.key);

class ExpRoom {
  constructor({ room, me, host, api, seen, mode }) {
    this.room = room;
    this.me = me;
    this.isHost = !!host;
    this.api = api;
    this.mode = mode; // solo | room
    this.mySeen = seen || [];
    this.handlers = {};
    this.seenBy = {};
    this.answers = {};
    this.skipped = new Set();
    this.loaded = new Set();
    this.lastDict = null;
    this.state = {
      phase: 'lobby',   // lobby | run | end | closed
      hostKey: host ? me.uid : null,
      players: [],      // présents dans la room
      picks: {},        // uid -> [{ key, profile }] : héros choisis dans le lobby (1 à 4)
      run: null,        // partie (copie de l'hôte)
      turn: null,       // { i, phase: loading | play | result, duration, level, hints, audio, startedAt, answered, outcome, info, results }
      message: '',
      full: false,
      tower: { mode: 'standard', rating: 'facile', floor: 1 }, // choix de l'hôte (la tour)
      suggest: {},      // uid -> { ctx, val } : suggestions des autres joueurs (route, objet, choix)
    };
    room.on('broadcast', (ev, p) => this.onMessage(ev, p));
    room.on('presence', players => this.onPresence(players));
    room.on('status', (s, why) => { this.state.connection = s; if (s === 'error' && why) this.state.message = 'Connexion : ' + why; this.changed(); });
  }

  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  changed() { this.emit('change', this.state); }

  async start({ pick, run } = {}) {
    await this.room.join();
    this.room.track({ name: this.me.name, avatar: this.me.avatar || '', host: this.isHost, v: 1 });
    if (pick) this.state.picks[this.me.uid] = xrList(pick);
    if (this.isHost) {
      this.seenBy[this.me.uid] = this.mySeen;
      if (run) { this.state.run = run; this.state.phase = 'run'; }
      this.changed();
    } else {
      this.hello();
    }
  }

  hello() {
    this.room.send('hello', { uid: this.me.uid, name: this.me.name, seen: this.mySeen.slice(0, 3000), pick: this.state.picks[this.me.uid] || null });
  }

  leave() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.isHost && this.mode === 'room') this.room.send('closed', {});
    this.room.leave();
    this.state.phase = 'closed';
  }

  onPresence(players) {
    const prevHost = this.state.players.some(p => p.key === this.state.hostKey);
    this.state.players = players.slice().sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0));
    const host = players.find(p => p.host);
    if (!this.isHost) {
      if (host && host.key !== this.state.hostKey) { this.state.hostKey = host.key; this.hello(); }
      if (!host && prevHost && this.state.phase !== 'end') { this.state.message = "L'hôte a quitté la room."; this.state.phase = 'closed'; }
    } else if (this.state.phase === 'lobby') {
      // un joueur parti : son héros quitte l'équipe
      const here = new Set(players.map(p => p.key));
      for (const k of Object.keys(this.state.picks)) if (!here.has(k)) delete this.state.picks[k];
      this.sendLobby();
    }
    if (this.isHost && this.state.turn && this.state.turn.phase === 'play') this.checkAllDone();
    this.changed();
  }

  /**
   * Héros qui partent : [{ uid, pick }], 4 au plus. Les joueurs dans l'ordre d'arrivée (l'hôte
   * d'abord) ; d'abord le premier héros de chacun, puis le deuxième, etc. Un personnage une fois.
   */
  team() {
    const order = this.state.players.map(p => p.key).filter(k => xrList(this.state.picks[k]).length);
    const lists = order.map(k => xrList(this.state.picks[k]));
    const chars = new Set();
    const out = [];
    for (let r = 0; out.length < Exp.MAX_PARTY && lists.some(l => l.length > r); r++) {
      order.forEach((uid, i) => {
        const pick = lists[i][r];
        if (!pick || out.length >= Exp.MAX_PARTY) return;
        const c = Exp.charOf(pick.key);
        if (chars.has(c)) return;
        chars.add(c);
        out.push({ uid, pick });
      });
    }
    return out;
  }

  /** Joueurs qui ont au moins un héros dans l'équipe. */
  teamPlayers() { return [...new Set(this.team().map(x => x.uid))]; }

  // (hôte) un de ces personnages est-il déjà pris par un autre joueur ?
  takenBy(uid, pick) {
    const others = Object.entries(this.state.picks).filter(([k]) => k !== uid && this.state.players.some(p => p.key === k)).flatMap(([, p]) => xrList(p));
    return xrList(pick).some(x => Exp.charTaken(others, x.key));
  }

  /* ------------------------------- Messages reçus ------------------------------- */
  onMessage(ev, p) {
    const s = this.state;
    if (this.isHost) this.hostMessage(ev, p);
    switch (ev) {
      case 'lobby':
        if (this.isHost || s.full || (p.to && p.to !== this.me.uid)) break; // room pleine : on reste dehors
        s.picks = p.picks || {};
        if (p.tower) s.tower = p.tower;
        if (p.phase) s.phase = p.phase;
        if (p.run !== undefined) s.run = p.run;
        break;
      case 'suggest':
        if (!p.uid) break;
        if (p.val == null) delete s.suggest[p.uid];
        else s.suggest[p.uid] = { ctx: String(p.ctx || ''), val: String(p.val) };
        break;
      case 'taken':
        if (p.to === this.me.uid) { delete s.picks[this.me.uid]; this.emit('taken', p); }
        break;
      case 'full':
        if (p.to === this.me.uid) { s.full = true; s.phase = 'closed'; s.message = 'Cette room est pleine (4 joueurs au plus).'; }
        break;
      case 'dict':
        if (this.isHost || (p.to && p.to !== this.me.uid)) break;
        this.emit('dict', p.items || []);
        break;
      case 'state':
        if (!this.isHost) s.run = p.run; // l'hôte garde sa partie (pas une copie)
        s.phase = 'run';
        if (p.clearTurn) s.turn = null;
        break;
      case 'turn':
        s.phase = 'run';
        s.turn = { i: p.i, phase: 'loading', duration: p.duration, level: p.level, hints: p.hints || [], audio: p.audio, answered: {}, myAnswer: '' };
        this.emit('turn', s.turn);
        break;
      case 'go':
        if (!s.turn || s.turn.i !== p.i) break;
        s.turn.phase = 'play';
        s.turn.startedAt = Date.now();
        this.emit('go', s.turn);
        break;
      case 'answered':
        if (s.turn && s.turn.i === p.i) s.turn.answered[p.uid] = typeof p.text === 'string' && p.text ? p.text : true;
        break;
      case 'result':
        if (!s.turn || s.turn.i !== p.i) s.turn = { i: p.i, answered: {} };
        Object.assign(s.turn, { phase: 'result', outcome: p.outcome, info: p.info, results: p.results, ok: p.ok });
        if (!this.isHost) s.run = p.run;
        this.emit('result', s.turn);
        break;
      case 'end':
        if (!this.isHost) s.run = p.run;
        s.phase = 'end';
        s.turn = null;
        this.emit('end', p.run);
        break;
      case 'ult':
        this.emit('ult', p);
        break;
      case 'hints':
        // indices d'une capacité utilisée pendant l'extrait
        if (s.turn && s.turn.i === p.i) s.turn.hints = [...new Set([...(s.turn.hints || []), ...(p.hints || [])])];
        break;
      case 'closed':
        if (!this.isHost) { s.phase = 'closed'; s.message = "L'hôte a fermé la room."; }
        break;
      default:
        return;
    }
    this.changed();
  }

  /* ------------------------------- Actions du joueur ------------------------------- */
  /** Héros choisis par ce joueur : un objet { key, profile } ou une liste. */
  setPick(pick) {
    pick = xrList(pick);
    if (this.isHost && this.takenBy(this.me.uid, pick)) { this.emit('taken', { keys: pick.map(x => x.key) }); return false; }
    this.state.picks[this.me.uid] = pick;
    if (this.isHost) this.sendLobby();
    else this.room.send('pick', { uid: this.me.uid, pick });
    this.changed();
    return true;
  }

  /** Hôte : la tour (mode standard | infini, difficulté facile | moyen | difficile, étage). */
  setTower(t) {
    if (!this.isHost) return;
    this.state.tower = { ...this.state.tower, ...t };
    this.sendLobby();
    this.changed();
  }

  /**
   * Suggestion d'un joueur (pas l'hôte : lui décide) : ctx dit à quel choix elle répond (la case
   * où se trouve l'équipe, la récompense…), val ce qu'il propose ; la même suggestion l'enlève.
   */
  suggest(ctx, val) {
    const cur = this.state.suggest[this.me.uid];
    const same = cur && cur.ctx === ctx && cur.val === String(val);
    const payload = { uid: this.me.uid, ctx, val: same ? null : String(val) };
    if (payload.val == null) delete this.state.suggest[this.me.uid];
    else this.state.suggest[this.me.uid] = { ctx, val: payload.val };
    this.room.send('suggest', payload);
    this.changed();
  }

  // Réponse validée ; on peut la changer jusqu'à la fin du chrono
  answer(text) {
    const t = this.state.turn;
    if (!t || t.phase !== 'play') return;
    t.myAnswer = String(text || '').slice(0, 200);
    this.room.send('answer', { i: t.i, uid: this.me.uid, text: t.myAnswer, ms: Date.now() - (t.startedAt || Date.now()) });
    this.changed();
  }
  skip() {
    const t = this.state.turn;
    if (!t || t.phase !== 'play') return;
    this.room.send('skip', { i: t.i, uid: this.me.uid });
  }
  loadedTurn(i, ok) { this.room.send('loaded', { i, uid: this.me.uid, ok: !!ok }); }

  /** Actions de jeu : target (i), ult (hero, target, kind), move (hero, dir), fuwagi-buy (id, target), fuwagi-close,
   *  room (row, lane), reward (id), event, shop-buy (id, hero), shop-heal (hero), shop-done, next. */
  act(type, data = {}) { this.room.send('act', { uid: this.me.uid, type, ...data }); }

  /* ------------------------------------ Hôte ------------------------------------ */
  sendLobby(to) {
    if (!this.isHost) return;
    this.room.send('lobby', { to: to || null, picks: this.state.picks, tower: this.state.tower, phase: this.state.phase, run: to ? this.state.run : undefined });
  }

  sendState(clearTurn = false) {
    // cibles annoncées des ennemis, à jour après une capacité, un achat, un échange de place
    if (this.state.run && this.state.run.combat) Exp.refreshAims(this.state.run);
    this.room.send('state', { run: this.state.run, clearTurn });
    if (this.onSave) this.onSave(this.state.run);
  }

  hostMessage(ev, p) {
    const s = this.state;
    if (ev === 'hello' && p.uid) {
      this.seenBy[p.uid] = Array.isArray(p.seen) ? p.seen.map(Number).filter(Boolean) : [];
      if (s.phase === 'lobby') {
        const others = this.teamPlayers().filter(k => k !== p.uid);
        if (others.length >= Exp.MAX_PARTY && p.pick) { this.room.send('full', { to: p.uid }); return; }
        if (p.pick && this.takenBy(p.uid, p.pick)) this.room.send('taken', { to: p.uid, keys: xrList(p.pick).map(x => x.key) });
        else if (p.pick) s.picks[p.uid] = xrList(p.pick);
      }
      this.sendLobby(p.uid);
      this.sendLobby();
      if (s.phase !== 'lobby' && this.lastDict) {
        for (let i = 0; i < this.lastDict.length; i += 200) this.room.send('dict', { to: p.uid, items: this.lastDict.slice(i, i + 200) });
      }
      this.changed();
    } else if (ev === 'pick' && p.uid && s.phase === 'lobby') {
      const others = this.teamPlayers().filter(k => k !== p.uid);
      if (others.length >= Exp.MAX_PARTY) { this.room.send('full', { to: p.uid }); return; }
      if (this.takenBy(p.uid, p.pick)) { this.room.send('taken', { to: p.uid, keys: xrList(p.pick).map(x => x.key) }); this.sendLobby(p.uid); return; }
      s.picks[p.uid] = xrList(p.pick);
      this.sendLobby();
    } else if (ev === 'answer' && s.turn && p.i === s.turn.i && s.turn.phase === 'play') {
      this.answers[p.uid] = { text: String(p.text || '').slice(0, 200), ms: Math.max(0, +p.ms || 0) };
      // la réponse validée s'affiche tout de suite au-dessus du perso de ce joueur
      this.room.send('answered', { i: p.i, uid: p.uid, text: this.answers[p.uid].text });
      this.checkAllDone();
    } else if (ev === 'skip' && s.turn && p.i === s.turn.i) {
      this.skipped.add(p.uid);
      this.room.send('answered', { i: p.i, uid: p.uid });
      this.checkAllDone();
    } else if (ev === 'loaded' && s.turn && p.i === s.turn.i) {
      this.loaded.add(p.uid);
      if (this.onLoaded) this.onLoaded();
    } else if (ev === 'act') {
      this.hostAct(p);
    }
  }

  // Qui peut faire quoi : l'hôte décide de la route et des récompenses ; chaque joueur gère son héros
  hostAct(p) {
    const run = this.state.run;
    if (!run || run.over) return;
    const isHost = p.uid === this.me.uid;
    const c = run.combat;
    const mine = i => run.party[i] && (run.party[i].owner === p.uid || (this.mode === 'solo' && isHost));
    if (p.type === 'target' && c) {
      const active = c.turn;
      if (!(isHost || mine(active))) return;
      if (Exp.setTarget(run, +p.i)) this.sendState();
    } else if (p.type === 'ult' && c) {
      if (!mine(+p.hero)) return;
      const r = Exp.useUlt(run, +p.hero, p.target != null ? { i: +p.target, kind: p.kind } : null);
      if (!r) return;
      this.room.send('ult', { ...r, uid: p.uid });
      // indices : tout de suite sur l'extrait en cours (comme dans le Nexus), sinon sur le suivant
      const t = this.state.turn;
      if (r.reveal && this.curClip && t && (t.phase === 'play' || t.phase === 'loading')) {
        const hints = Exp.clipHints(run, this.curClip.info);
        if (hints.length) this.room.send('hints', { i: t.i, hints });
      }
      this.sendState();
    } else if (p.type === 'move' && c) {
      // échanger sa place avec un voisin (à la fin du tour) ; dir 0 : annuler
      if (!mine(+p.hero)) return;
      if (+p.dir ? Exp.requestMove(run, +p.hero, +p.dir) : Exp.cancelMove(run, +p.hero)) this.sendState();
    } else if ((p.type === 'fuwagi-buy' || p.type === 'fuwagi-close') && c && c.fuwagi) {
      // boutique de Fuwagi : le joueur de Fuwagi (ou l'hôte) achète
      if (!(mine(c.fuwagi.hero) || isHost)) return;
      if (p.type === 'fuwagi-close') { Exp.closeFuwagi(run); this.sendState(); return; }
      const r = Exp.buyFuwagi(run, p.id, p.target != null ? +p.target : null);
      if (r) { this.room.send('ult', { hero: c.fuwagi.hero, type: 'achat', ...r, uid: p.uid }); this.sendState(); }
    } else if (!isHost) {
      return;
    } else if (p.type === 'shop-buy' && run.shop) {
      if (Exp.buyShop(run, p.id, +p.hero)) this.sendState();
    } else if (p.type === 'shop-heal' && run.shop) {
      if (Exp.healShop(run, +p.hero)) this.sendState();
    } else if (p.type === 'shop-done' && run.shop) {
      Exp.closeShop(run);
      this.sendState(true);
    } else if (p.type === 'room' && !c && !run.reward && !run.event && !run.shop && !run.nextFloor) {
      if (Exp.enter(run, +p.row, +p.lane)) {
        this.sendState(true);
        if (run.combat) this.combatLoop();
        else if (run.event && run.event.id === 'gift') this.giftQuestions(run);
      }
    } else if (p.type === 'reward' && run.reward) {
      if (!Exp.takeReward(run, p.id || null, p.hero)) return;
      this.sendState(true);
    } else if (p.type === 'event' && run.event) {
      if (!Exp.chooseEvent(run, p.id || 'ok')) return;
      this.sendState(true);
      if (run.combat) this.combatLoop();
      else if (run.over) this.finish();
    } else if (p.type === 'nextfloor' && run.nextFloor) {
      if (!Exp.goNextFloor(run, Array.isArray(p.picks) ? p.picks : [])) return;
      this.state.suggest = {};
      this.sendState(true);
    } else if (p.type === 'next' && this.continueResult) {
      this.continueResult();
    } else if (p.type === 'giveup') {
      run.over = true;
      this.finish();
    }
  }

  checkAllDone() {
    const keys = this.state.players.map(p => p.key);
    const done = keys.length > 0 && keys.every(k => this.skipped.has(k) || (this.answers[k] && this.answers[k].text));
    if (done && this.endTurn) this.endTurn();
  }

  /** Lancer l'expédition (hôte) : l'équipe vient des héros choisis. */
  async begin(seed = Date.now()) {
    if (!this.isHost) return;
    const s = this.state;
    const names = {};
    for (const p of s.players) names[p.key] = p.name;
    names[this.me.uid] = this.me.name;
    let party;
    if (this.mode === 'solo') party = (this.soloParty || []).map(h => ({ ...h, owner: this.me.uid, player: this.me.name }));
    else party = this.team().map(({ uid, pick }) => ({ ...pick, owner: uid, player: names[uid] || '' }));
    if (!party.length) return;
    s.run = Exp.newRun({ party, seed, room: this.mode === 'room', ...s.tower });
    s.suggest = {};
    s.phase = 'run';
    if (this.mode === 'room') await this.shareDict();
    this.sendState(true);
    this.changed();
  }

  /** Reprendre une partie sauvegardée (solo). */
  resume(run) {
    if (!this.isHost) return;
    this.state.run = run;
    this.state.phase = 'run';
    this.sendState(true);
    if (run.combat) this.combatLoop();
  }

  async shareDict() {
    if (!this.api.titles) return;
    const players = this.state.players.map(p => p.key);
    const allSeen = [...new Set(players.flatMap(k => this.seenBy[k] || []))];
    if (this.api.ensureCatalogue) await this.api.ensureCatalogue(allSeen);
    const titles = await this.api.titles();
    this.lastDict = [];
    for (let i = 0; i < titles.length; i += 200) {
      const items = titles.slice(i, i + 200).map(a => (a.all ? [a.id, a.label, ...a.all] : [a.id, a.titles.fr || a.titles.english || a.titles.romaji, a.titles.fr, a.titles.romaji, a.titles.english, ...(a.titles.synonyms || [])].filter(Boolean)));
      this.lastDict.push(...items);
      this.room.send('dict', { items });
    }
  }

  // Jeu-cadeau des genres : 5 animés du catalogue, leur genre et trois genres qu'ils n'ont pas
  async giftQuestions(run) {
    const ALL = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
    const out = [];
    const players = this.state.players.map(p => ({ uid: p.key, seen: this.seenBy[p.key] || [] }));
    if (!players.some(p => p.uid === this.me.uid)) players.push({ uid: this.me.uid, seen: this.mySeen });
    try {
      for (let attempt = 0; attempt < 4 && out.length < 5 && !this.stopped; attempt++) {
        const pk = await this.api.pick({ rounds: 8, types: 'both', difficulty: 'facile', discovery: 0.25 }, players);
        for (const cand of (pk.ok ? pk.data : [])) {
          if (out.length >= 5 || out.some(q => q.id === cand.animeId)) continue;
          const info = await this.api.reveal(cand.animeId, cand.slug);
          const genres = ((info && info.genres) || []).filter(g => ALL.includes(g));
          if (!genres.length) continue;
          const answer = genres[Math.floor(Math.random() * genres.length)];
          const others = ALL.filter(g => !(info.genres || []).includes(g)).sort(() => Math.random() - 0.5).slice(0, 3);
          if (others.length < 3) continue;
          const t = info.titles || {};
          const options = [answer, ...others].sort(() => Math.random() - 0.5);
          out.push({ id: cand.animeId, anime: t.fr || t.english || t.romaji || '?', answer, options });
        }
      }
    } catch (e) { /* pas de jeu si le catalogue ne répond pas */ }
    if (run.event && run.event.id === 'gift' && out.length >= 5) { Exp.setGiftQuestions(run, out); this.sendState(true); }
  }

  // Un extrait jouable pour le combat en cours
  async pickClip(run) {
    const c = run.combat;
    // le niveau est tiré à chaque extrait (en Moyen et Difficile aussi, des faciles passent parfois)
    const settings = { rounds: 4, types: 'both', difficulty: Exp.songLevel(run), discovery: 0.25 };
    const players = this.state.players.map(p => ({ uid: p.key, seen: this.seenBy[p.key] || [] }));
    if (!players.some(p => p.uid === this.me.uid)) players.push({ uid: this.me.uid, seen: this.mySeen });
    for (let attempt = 0; attempt < 3 && !this.stopped; attempt++) {
      const pk = await this.api.pick(settings, players);
      const list = pk.ok ? pk.data : [];
      const fresh = list.filter(x => !run.used.includes(x.animeId));
      // zone de genre (comme le Nexus) : un extrait du genre de la zone si possible
      const zone = c.zone;
      let fallback = null;
      for (const cand of (fresh.length ? fresh : list)) {
        if (this.stopped) return null;
        const info = await this.api.reveal(cand.animeId, cand.slug);
        if (!info) continue;
        if (zone && !(info.genres || []).includes(zone)) { if (!fallback) fallback = { cand, info }; continue; }
        const a = await this.api.audio(cand.animeId, cand.slug);
        if (!a.ok || !a.data || !a.data.url) continue;
        return { cand, audio: a.data, info };
      }
      if (fallback) {
        const a = await this.api.audio(fallback.cand.animeId, fallback.cand.slug);
        if (a.ok && a.data && a.data.url) return { cand: fallback.cand, audio: a.data, info: fallback.info };
      }
    }
    return null;
  }

  /** Boucle de combat (hôte) : extrait, réponses, tour résolu, jusqu'à la fin du combat. */
  async combatLoop() {
    if (!this.isHost || this.looping) return;
    this.looping = true;
    try {
      const run = this.state.run;
      let i = (this.turnNo || 0);
      while (run.combat && !run.over && !this.stopped) {
        i++;
        this.turnNo = i;
        const clip = await this.pickClip(run);
        if (this.stopped) break;
        if (!clip) {
          this.state.message = "Aucun extrait n'a pu être chargé (connexion ?). Nouvel essai…";
          this.changed();
          await new Promise(r => { this.timer = setTimeout(r, 4000); });
          continue;
        }
        this.state.message = '';
        Exp.useAnime(run, clip.cand.animeId);
        const dur = Exp.duration(run);
        const room = Math.max(0, (clip.audio.length || 30) - dur - 1);
        const start = 5 + Math.floor(Math.random() * Math.max(1, Math.min(35, room)));
        // Loupe de détective, capacités d'indices utilisées entre deux extraits
        const hints = Exp.clipHints(run, clip.info);
        this.curClip = clip;
        this.answers = {};
        this.skipped = new Set();
        this.loaded = new Set();
        this.room.send('turn', { i, duration: dur, level: clip.cand.level, hints, audio: { url: clip.audio.url, start } });
        await new Promise(res => {
          const t = setTimeout(res, XR_LOAD_WAIT_MS);
          this.onLoaded = () => { if (this.state.players.every(p => this.loaded.has(p.key))) { clearTimeout(t); res(); } };
          this.onLoaded();
        });
        this.onLoaded = null;
        if (this.stopped) break;
        this.room.send('go', { i });
        await new Promise(res => {
          const t = setTimeout(res, dur * 1000 + XR_GRACE_MS);
          this.endTurn = () => { clearTimeout(t); res(); };
          this.checkAllDone();
        });
        this.endTurn = null;
        if (this.stopped) break;
        // correction : toute la licence est juste
        const anime = { titles: clip.info.titles, accept: clip.info.accept };
        const results = {};
        let finders = 0, best = null;
        for (const p of this.state.players) {
          const a = this.answers[p.key];
          const ok = !!(a && a.text && Quiz.isCorrect(a.text, anime));
          results[p.key] = { text: a ? a.text : '', ok, ms: a ? a.ms : null };
          if (ok) { finders++; if (best == null || a.ms < best) best = a.ms; }
        }
        const ok = finders > 0;
        this.curClip = null;
        const outcome = Exp.resolveTurn(run, { ok, ms: best || 0, level: clip.cand.level, type: (clip.info.theme || {}).type, genres: clip.info.genres || [], season: clip.info.season || '', finders });
        this.room.send('result', { i, ok, outcome, info: clip.info, results, run });
        if (this.onSave) this.onSave(run);
        // solo : on attend « Continuer » ; en room : quelques secondes (l'hôte peut passer)
        await new Promise(res => {
          const t = this.mode === 'room' ? setTimeout(res, this.resultMs || XR_RESULT_MS) : null;
          this.continueResult = () => { clearTimeout(t); res(); };
        });
        this.continueResult = null;
      }
      if (this.stopped) return;
      if (run.over) this.finish();
      else this.sendState(true);
    } finally {
      this.looping = false;
    }
  }

  finish() {
    const run = this.state.run;
    if (this.onSave) this.onSave(run);
    this.room.send('end', { run });
  }
}

window.ExpRoom = ExpRoom;
