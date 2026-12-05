// Moteur d'une partie, le même en solo et en salon.
// Un joueur est « l'hôte » : il tire les morceaux, envoie les manches, juge les réponses et
// compte les points. Tout passe par des messages (« round », « go », « answer », « reveal »…) :
// en solo ils restent sur le PC (LocalRoom), en salon ils passent par Supabase Realtime.
/* global Quiz, window */
'use strict';

const REVEAL_MS = 8000;      // durée de la révélation
const LOAD_WAIT_MS = 6000;   // attente du chargement de l'extrait chez tout le monde
const GRACE_MS = 900;        // réponses arrivées juste après la fin du chrono

/* ------------------------------ Salon local (solo) ------------------------------ */
class LocalRoom {
  constructor(key) { this.key = key; this.handlers = {}; this.meta = {}; }
  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  async join() { this.emit('status', 'joined'); }
  track(meta) { this.meta = meta; setTimeout(() => this.emit('presence', this.players()), 0); }
  players() { return [{ key: this.key, ...this.meta }]; }
  send(event, payload) { setTimeout(() => this.emit('broadcast', event, JSON.parse(JSON.stringify(payload))), 0); }
  leave() {}
}

/* ------------------------------------ Partie ------------------------------------ */
/**
 * new Game({ room, me: { uid, name, avatar }, host: bool, api, seen: [ids], mode })
 * game.on('change', state => …) à chaque changement ; game.state contient tout ce qu'il faut afficher.
 */
class Game {
  constructor({ room, me, host, api, seen, mode }) {
    this.room = room;
    this.me = me;
    this.isHost = !!host;
    this.api = api;
    this.mode = mode; // solo | salon
    this.mySeen = seen || [];
    this.handlers = {};
    this.state = {
      phase: 'lobby', // lobby | loading | round | reveal | end | closed
      hostKey: host ? me.uid : null,
      settings: null,
      players: [],
      seenCount: {}, // uid -> nombre d'animés vus
      scores: {},
      round: null, // { i, total, duration, audio, startedAt, playing }
      answered: {}, // uid -> true (manche en cours)
      myAnswer: '',
      reveal: null,
      history: [],
      message: '',
      loadingText: '',
    };
    this.seenBy = {}; // (hôte) uid -> [ids]
    this.answers = {}; // (hôte) uid -> { text, ms }
    this.loaded = new Set();
    this.skipped = new Set();
    this.lastDict = null;
    this.dictExtra = [];
    room.on('broadcast', (ev, p) => this.onMessage(ev, p));
    room.on('presence', (players) => this.onPresence(players));
    room.on('status', (s, why) => { this.state.connection = s; if (s === 'error' && why) this.state.message = 'Connexion : ' + why; this.changed(); });
  }

  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  changed() { this.emit('change', this.state); }
  names() { const o = {}; for (const p of this.state.players) o[p.key] = p.name; return o; }

  async start(settings) {
    await this.room.join();
    this.room.track({ name: this.me.name, avatar: this.me.avatar || '', host: this.isHost, seen: this.mySeen.length, v: 1 });
    if (this.isHost) {
      this.seenBy[this.me.uid] = this.mySeen;
      this.state.settings = settings;
      this.state.seenCount[this.me.uid] = this.mySeen.length;
      this.changed();
    } else {
      this.hello();
    }
  }

  hello() { this.room.send('hello', { uid: this.me.uid, name: this.me.name, seen: this.mySeen.slice(0, 3000) }); }

  leave() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.isHost && this.mode === 'salon') this.room.send('closed', {});
    this.room.leave();
    this.state.phase = 'closed';
  }

  onPresence(players) {
    const prevHost = this.state.players.some(p => p.key === this.state.hostKey);
    this.state.players = players.slice().sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0) || String(a.name).localeCompare(String(b.name)));
    const host = players.find(p => p.host);
    if (!this.isHost) {
      if (host && host.key !== this.state.hostKey) { this.state.hostKey = host.key; this.hello(); }
      if (!host && prevHost && this.state.phase !== 'end') {
        this.state.message = "L'hôte a quitté le salon.";
        this.state.phase = 'closed';
      }
    }
    for (const p of players) if (typeof p.seen === 'number') this.state.seenCount[p.key] = p.seen;
    this.changed();
  }

  /* ---------------------------- Messages reçus (tous) ---------------------------- */
  onMessage(ev, p) {
    const s = this.state;
    if (this.isHost) this.hostMessage(ev, p);
    switch (ev) {
      case 'lobby':
        if (this.isHost) break;
        if (p.to && p.to !== this.me.uid) break;
        s.settings = p.settings;
        s.scores = p.scores || s.scores;
        if (p.phase === 'lobby' && !p.to) { s.phase = 'lobby'; s.history = []; s.round = null; s.reveal = null; } // « Rejouer »
        if (p.phase && p.phase !== 'lobby' && s.phase === 'lobby') { s.phase = 'loading'; s.loadingText = 'Partie en cours : tu joues dès la prochaine manche.'; }
        break;
      case 'settings':
        s.settings = p.settings;
        break;
      case 'start':
        s.settings = p.settings;
        s.phase = 'loading';
        s.loadingText = 'Préparation des extraits…';
        s.scores = {};
        s.history = [];
        s.reveal = null;
        this.dictExtra = [];
        break;
      case 'dict':
        if (this.isHost || (p.to && p.to !== this.me.uid)) break;
        this.dictExtra.push(...(p.items || []));
        this.emit('dict', p.items || []);
        break;
      case 'loading':
        s.loadingText = p.text || '';
        break;
      case 'round':
        s.phase = 'loading';
        s.loadingText = `Manche ${p.i} / ${p.total} : chargement de l'extrait…`;
        s.round = { i: p.i, total: p.total, duration: p.duration, audio: p.audio, playing: false };
        s.answered = {};
        s.myAnswer = '';
        s.reveal = null;
        this.emit('prepare', s.round);
        break;
      case 'go':
        if (!s.round || s.round.i !== p.i) break;
        s.phase = 'round';
        s.round.playing = true;
        s.round.startedAt = Date.now();
        this.emit('go', s.round);
        break;
      case 'answer':
        if (s.round && p.i === s.round.i) s.answered[p.uid] = true;
        break;
      case 'skip':
        if (s.round && p.i === s.round.i) s.answered[p.uid] = true;
        break;
      case 'reveal':
        if (!s.round || s.round.i !== p.i) break;
        s.phase = 'reveal';
        s.reveal = p;
        s.scores = p.scores;
        s.history.push({ i: p.i, info: p.info, results: p.results, audio: s.round.audio });
        this.emit('reveal', p);
        break;
      case 'end':
        s.phase = 'end';
        s.scores = p.scores;
        s.standings = Quiz.standings(p.scores, { ...this.names(), ...(p.names || {}) });
        this.emit('end', s.standings);
        break;
      case 'closed':
        if (!this.isHost) { s.phase = 'closed'; s.message = "L'hôte a fermé le salon."; }
        break;
      default:
        return;
    }
    this.changed();
  }

  /* ------------------------------- Actions du joueur ------------------------------- */
  // Réponse validée (Entrée ou choix dans la liste) ; on peut la changer jusqu'à la fin du chrono
  answer(text) {
    const s = this.state;
    if (s.phase !== 'round' || !s.round) return;
    s.myAnswer = String(text || '').slice(0, 200);
    const ms = Date.now() - (s.round.startedAt || Date.now());
    this.room.send('answer', { i: s.round.i, uid: this.me.uid, text: s.myAnswer, ms });
    this.changed();
  }
  skip() {
    const s = this.state;
    if (s.phase !== 'round' || !s.round) return;
    this.room.send('skip', { i: s.round.i, uid: this.me.uid });
  }
  loadedRound(i, ok) { this.room.send('loaded', { i, uid: this.me.uid, ok: !!ok }); }

  /* ------------------------------------ Hôte ------------------------------------ */
  hostMessage(ev, p) {
    if (ev === 'hello' && p.uid) {
      this.seenBy[p.uid] = Array.isArray(p.seen) ? p.seen.map(Number).filter(Boolean) : [];
      this.state.seenCount[p.uid] = this.seenBy[p.uid].length;
      this.room.send('lobby', { to: p.uid, settings: this.state.settings, phase: this.state.phase, scores: this.state.scores });
      // arrivé en pleine partie : les titres pour l'autocomplétion
      if (this.state.phase !== 'lobby' && this.lastDict) {
        for (let i = 0; i < this.lastDict.length; i += 200) this.room.send('dict', { to: p.uid, items: this.lastDict.slice(i, i + 200) });
      }
    } else if (ev === 'answer' && this.state.round && p.i === this.state.round.i && this.state.phase === 'round') {
      this.answers[p.uid] = { text: String(p.text || '').slice(0, 200), ms: Math.max(0, +p.ms || 0) };
      this.checkAllDone();
    } else if (ev === 'skip' && this.state.round && p.i === this.state.round.i) {
      this.skipped.add(p.uid);
      this.checkAllDone();
    } else if (ev === 'loaded' && this.state.round && p.i === this.state.round.i) {
      this.loaded.add(p.uid);
      if (this.onLoaded) this.onLoaded();
    }
  }

  setSettings(settings) {
    if (!this.isHost) return;
    this.state.settings = settings;
    this.room.send('settings', { settings });
    this.changed();
  }

  checkAllDone() {
    const keys = this.state.players.map(p => p.key);
    // tout le monde a répondu ou passé : révélation sans attendre la fin du chrono
    const done = keys.length > 0 && keys.every(k => this.skipped.has(k) || (this.answers[k] && this.answers[k].text));
    if (done && this.endRound) this.endRound();
  }

  async run() {
    if (!this.isHost) return;
    const s = this.state;
    const st = s.settings;
    this.room.send('start', { settings: st });
    const players = s.players.map(p => ({ uid: p.key, seen: this.seenBy[p.key] || [] }));
    if (!players.some(p => p.uid === this.me.uid)) players.push({ uid: this.me.uid, seen: this.mySeen });
    // fiches des animés des autres joueurs absentes du catalogue
    const allSeen = [...new Set(players.flatMap(p => p.seen))];
    if (this.mode === 'salon') {
      this.room.send('loading', { text: 'Mise à jour du catalogue avec les listes du salon…' });
      await this.api.ensureCatalogue(allSeen);
    }
    const picked = await this.api.pick(st, players);
    if (!picked.ok || !picked.data.length) {
      this.room.send('end', { scores: {}, names: this.names() });
      s.message = picked.ok ? 'Aucun générique ne correspond à ces réglages.' : picked.error;
      return;
    }
    const cands = picked.data;
    // autocomplétion des invités : tous les titres du catalogue de l'hôte
    if (this.mode === 'salon') {
      const titles = await this.api.titles();
      this.lastDict = [];
      for (let i = 0; i < titles.length; i += 200) {
        // [id, titre affiché, ...titres acceptés] : une entrée par licence
        const items = titles.slice(i, i + 200).map(a => (a.all ? [a.id, a.label, ...a.all] : [a.id, a.titles.fr || a.titles.english || a.titles.romaji, a.titles.fr, a.titles.romaji, a.titles.english, ...(a.titles.synonyms || [])].filter(Boolean)));
        this.lastDict.push(...items);
        this.room.send('dict', { items });
      }
    }
    await this.api.gameActive(true);
    const scores = {};
    for (const p of s.players) scores[p.key] = { points: 0, correct: 0, time: 0 };

    let k = 0;
    const next = async () => {
      while (k < cands.length && !this.stopped) {
        const c = cands[k++];
        const r = await this.api.audio(c.animeId, c.slug);
        if (r.ok && r.data && r.data.url) return { ...c, audio: r.data };
      }
      return null;
    };
    let upcoming = next();
    const total = st.rounds;
    let i = 0;
    for (; i < total && !this.stopped; i++) {
      const c = await upcoming;
      if (!c) break;
      upcoming = next(); // on cherche le suivant pendant la manche
      const durationMs = st.duration * 1000;
      const room = Math.max(0, (c.audio.length || 30) - st.duration - 1);
      const startAt = 5 + Math.floor(Math.random() * Math.max(1, Math.min(40, room))); // le générique dure ~90 s
      this.answers = {};
      this.skipped = new Set();
      this.loaded = new Set();
      this.room.send('round', { i: i + 1, total, duration: st.duration, audio: { url: c.audio.url, start: startAt, source: c.audio.source } });
      // attendre que tout le monde ait chargé l'extrait
      await new Promise(res => {
        const t = setTimeout(res, LOAD_WAIT_MS);
        this.onLoaded = () => { if (s.players.every(p => this.loaded.has(p.key))) { clearTimeout(t); res(); } };
      });
      this.onLoaded = null;
      if (this.stopped) break;
      this.room.send('go', { i: i + 1 });
      await new Promise(res => {
        const t = setTimeout(res, durationMs + GRACE_MS);
        this.endRound = () => { clearTimeout(t); res(); };
        this.checkAllDone();
      });
      this.endRound = null;
      if (this.stopped) break;
      // correction
      const info = await this.api.reveal(c.animeId, c.slug);
      const anime = { titles: info.titles, accept: info.accept }; // toute la licence est juste
      const results = {};
      for (const p of s.players) {
        if (!scores[p.key]) scores[p.key] = { points: 0, correct: 0, time: 0 };
        const a = this.answers[p.key];
        const ok = !!(a && Quiz.isCorrect(a.text, anime));
        const pts = Quiz.points(ok, a && a.ms, durationMs);
        results[p.key] = { text: a ? a.text : '', ok, pts, ms: a ? a.ms : null };
        scores[p.key].points += pts;
        if (ok) { scores[p.key].correct++; scores[p.key].time += a.ms; }
      }
      const seenBy = s.players.filter(p => (this.seenBy[p.key] || []).includes(c.animeId)).map(p => p.key);
      this.room.send('reveal', { i: i + 1, info, results, scores, seenBy, link: c.audio.link || '', label: c.audio.label || '', from: c.from, animeId: c.animeId, slug: c.slug });
      await new Promise(res => { this.timer = setTimeout(res, this.revealMs || REVEAL_MS); });
    }
    await this.api.gameActive(false);
    if (!this.stopped) {
      if (i < total && i > 0) s.message = `Plus d'extrait disponible : partie terminée après ${i} manches.`;
      else if (i === 0) s.message = "Aucun extrait n'a pu être chargé (connexion ?).";
      this.room.send('end', { scores, names: this.names() });
    }
  }
}

window.LocalRoom = LocalRoom;
window.Game = Game;
