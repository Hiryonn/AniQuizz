/* global api, Quiz, Exp, Wardrobe, Clip, bindGuess, S, $, esc, view, toast, mainTitle, setPresence, refreshState, renderHome, ExpRoom, LocalRoom, Realtime, me, canSalon, avatarHtml, addToDict, franchisePill */
// « Expédition » : écrans (règles : src/expedition.js ; moteur seul / en room : expedition-room.js).
// Combat au tour par tour façon RPG : les héros à gauche, les ennemis à droite, l'extrait au milieu.
'use strict';

const X = {
  game: null, mode: 'solo', code: '', meta: {}, saved: null, wr: null, art: {}, seen: [],
  team: [], key: '', tick: null, ended: null, // team : [{ key }], gardée dans meta.team
};

function xSaveMeta() { X.meta.team = X.team.map(h => h.key); return api.expSave({ run: X.saved, meta: X.meta }); }

// Équipe valide : personnages possédés, chacun une fois, 4 au plus
function cleanTeam(keys) {
  const owned = ownedKeys();
  const seen = new Set();
  return (keys || []).filter(k => owned.includes(k) && !seen.has(Exp.charOf(k)) && seen.add(Exp.charOf(k))).slice(0, Exp.MAX_PARTY);
}
// Équipe par défaut : le personnage porté, puis tes autres personnages (une tenue chacun), 4 au plus
function defaultTeam() {
  const keys = [];
  for (let k = freeKey(keys); k && keys.length < Exp.MAX_PARTY; k = freeKey(keys)) keys.push(k);
  return keys;
}

function xStop() {
  Clip.reset();
  clearInterval(X.tick);
  if (X.game) { X.game.leave(); X.game = null; }
  X.code = '';
  X.key = '';
  const b = $('#roomBadge');
  if (b) b.classList.add('hidden');
}

function xLeave() {
  xStop();
  S.onLeave = null;
  refreshState().then(renderHome);
}

async function openExpedition(join) {
  S.view = 'exp';
  S.onLeave = () => xStop();
  const d = await api.expGet();
  X.saved = d && d.run && !d.run.over ? Exp.migrate(d.run, key => heroProfile(key)) : null;
  X.meta = (d && d.meta) || {};
  X.ended = null;
  X.seen = await api.seenIds();
  X.wr = await api.wardrobeGet().catch(() => null);
  X.art = await api.expArt().catch(() => ({})) || {};
  // l'équipe de la dernière fois (gardée entre les sessions), sinon tes personnages
  let keys = cleanTeam(X.team.length ? X.team.map(h => h.key) : X.meta.team || (X.saved && X.saved.party.map(h => h.key)));
  if (!keys.length) keys = defaultTeam();
  if (!keys.length) { const eq = (X.wr && X.wr.equipped) || Wardrobe.FIRST; keys = [Wardrobe.key(eq.char, eq.outfit, eq.color)]; }
  X.team = keys.map(key => ({ key }));
  if (join) return xOpenRoom(join, false);
  setPresence({ details: 'Expédition', state: X.saved ? floorLabel(X.saved) : 'Prépare son équipe' });
  xHub();
}
window.openExpedition = openExpedition;

/* ------------------------------------ Images ------------------------------------ */
// Icônes du Nexus d'AMQ : assets/nexus/<ultimes|buffs|objets>/<nom>.webp
const NX_DIR = '../assets/nexus/';
const nxImg = (p, title = '', cls = '') => `<img class="nx-ico ${cls}" src="${NX_DIR}${esc(p)}.webp" alt="" title="${esc(title)}">`;
const genreIcon = g => 'buffs/' + (Wardrobe.GENRES[g] && !['Winter', 'Spring', 'Summer', 'Fall'].includes(g) ? String(g).split(/[^A-Za-z]+/).map(w => w[0].toUpperCase() + w.slice(1)).join('') : 'Music') + 'Buff';
// Bonus et malus d'un personnage (icônes d'AMQ, tours restants ou charges)
function buffsHtml(u) {
  const list = (u && u.buffs) || [];
  if (!list.length && !(u && u.shield > 0)) return '';
  const items = list.map(b => {
    const d = Exp.BUFFS[b.id] || { nom: b.id, icone: 'buffs/AttackBuff', desc: '' };
    const icon = b.id === 'genre' ? genreIcon(b.genre) : d.icone;
    const nom = b.id === 'genre' ? `Bonus ${Wardrobe.genreName(b.genre)}` : d.nom;
    const n = b.charges != null && b.charges > 0 ? b.charges : b.tours != null ? b.tours : '';
    return `<span class="nx-buff ${d.malus ? 'bad' : ''}">${nxImg(icon, `${nom} : ${d.desc}${b.tours != null ? ` (${b.tours} tour${b.tours > 1 ? 's' : ''})` : ''}`)}${n !== '' ? `<b>${n}</b>` : ''}</span>`;
  });
  if (u.shield > 0) items.unshift(`<span class="nx-buff">${nxImg('buffs/ShieldBuff', `Bouclier : ${u.shield}`)}<b>${u.shield}</b></span>`);
  return `<div class="nx-buffs">${items.join('')}</div>`;
}
const relicImg = (id, cls = '') => { const r = Exp.RELICS[id]; return r ? nxImg('objets/' + r.icone, `${r.name} : ${r.desc}`, cls) : ''; };
const ultImg = (u, cls = '') => (u ? nxImg('ultimes/' + u.icone, `${u.nom} : ${u.desc}`, cls) : '');
function ownedKeys() {
  const owned = (X.wr && X.wr.owned) || [];
  return owned.filter(k => Wardrobe.item(k));
}

// Héros : illustration de la garde-robe (pose de base, bonne ou mauvaise réponse), sinon la silhouette
function heroArt(key, pose = '', size = 120) {
  const art = (X.wr && X.wr.art) || {};
  const src = (pose && art[`${key}@${pose}`]) || art[key];
  if (src) return `<img class="b-art" src="${esc(src)}" alt="" style="height:${Math.round(size * 1.4)}px">`;
  return Wardrobe.svg(key, { size });
}

function enemyArt(e, pose = 'base') {
  const a = X.art[e.img];
  const src = a && (a[pose] || a.base);
  if (src) return `<img class="b-art" src="${esc(src)}" alt="">`;
  return `<div class="b-emoji">${e.icon || '👾'}</div>`;
}

// Nom affiché d'un héros : son personnage (un personnage n'est qu'une fois dans l'équipe)
function heroLabel(h) {
  if (!h) return '';
  const it = Wardrobe.item(h.key);
  return it ? it.ch.name : (h.player || 'Héros');
}
// En room : le joueur qui contrôle le héros
const heroOwner = h => (X.mode === 'room' && h && h.player ? h.player : '');

const charLv = key => Wardrobe.charLevel(X.wr || {}, Exp.charOf(key));
const heroProfile = key => Wardrobe.profile(key, charLv(key));

// Premier article possédé dont le personnage n'est pas déjà pris
function freeKey(taken) {
  const used = new Set(taken.map(Exp.charOf));
  const eq = (X.wr && X.wr.equipped) || Wardrobe.FIRST;
  const eqKey = Wardrobe.key(eq.char, eq.outfit, eq.color);
  if (!used.has(eq.char) && ownedKeys().includes(eqKey)) return eqKey;
  return ownedKeys().find(k => !used.has(Exp.charOf(k))) || null;
}

function itemName(k) {
  const it = Wardrobe.item(k);
  return it ? `${it.ch.name} · ${it.of.name} · ${it.co.name}` : k;
}

/* ------------------------------------ Accueil ------------------------------------ */
// Bouton qui ouvre le choix du personnage (liste façon Discord)
function skinButton(value, idx) {
  const it = Wardrobe.item(value);
  return `<button class="hero-pick" data-i="${idx}">${window.charIcon(value, X.wr)}<span class="cp-name"><b>${esc(it ? it.ch.name : '?')}</b><span class="muted small">${esc(it ? `${it.of.name} · ${it.co.name}` : '')}</span></span><span class="grow"></span><span class="muted small">Changer ▸</span></button>`;
}

function levelLine(key) {
  const c = Exp.charOf(key);
  const lv = Wardrobe.levelOf(X.wr && X.wr.levels ? X.wr.levels[c] : 0);
  return `<div class="lvl"><b>Niv. ${lv.level}</b>${lv.max ? ' <span class="muted small">(max)</span>' : `<div class="xpbar" title="${lv.into} / ${lv.need} XP"><i style="width:${(lv.into / lv.need) * 100}%"></i></div><span class="muted small">${lv.into} / ${lv.need} XP</span>`}</div>`;
}

function heroSlot(h, i, removable) {
  const st = Exp.heroStats(heroProfile(h.key));
  const u = st.ultime;
  const bar = (k, label) => `<span class="nx-stat" title="${esc(Wardrobe.STATS[k].name)} : ${esc(Wardrobe.STATS[k].hint)}"><span class="nx-stat-top"><i>${label}</i><em>${st[k]}</em></span><span class="nx-statbar"><b style="width:${Math.min(100, (st[k] / 650) * 100)}%"></b></span></span>`;
  return `<div class="team-slot">
    <div class="team-art">${heroArt(h.key, '', 70)}</div>
    <div class="team-fields">
      ${skinButton(h.key, i)}
      ${levelLine(h.key)}
      <div class="nx-stats"><span class="muted small">${st.hp} PV</span>${bar('con', 'CON')}${bar('def', 'DEF')}${bar('esq', 'ESQ')}${bar('atk', 'ATK')}${bar('pre', 'PRÉ')}</div>
      <div class="muted small nx-genres">Forts : ${st.forts.map(g => esc(Wardrobe.genreName(g))).join(', ') || '—'}${(st.fortsAVenir || []).length ? ` <span class="muted">(${st.fortsAVenir.map(f => `${esc(Wardrobe.genreName(f.genre))} niv. ${f.niveau}`).join(', ')})</span>` : ''} · Faibles : ${st.faibles.map(g => esc(Wardrobe.genreName(g))).join(', ')}</div>
      ${u ? `<div class="nx-abil">${ultImg(u)}<span><b>${esc(u.nom)}</b> <span class="muted small">· recharge ${Exp.abilityCooldown(st)} tours</span><br><span class="muted small">${esc(u.desc)}</span></span></div>` : ''}
    </div>
    ${removable ? `<button class="icon-btn slot-del" data-i="${i}" title="Retirer">✕</button>` : ''}
  </div>`;
}

// Éditeur d'équipe (solo et room) : onChange() après chaque modification
function teamEditor(takenChars = []) {
  const team = X.team;
  const used = team.map(x => x.key).concat(ownedKeys().filter(k => takenChars.includes(Exp.charOf(k))));
  return `<div class="team">${team.map((h, i) => heroSlot(h, i, team.length > 1)).join('')}</div>
    ${team.length < Exp.MAX_PARTY && freeKey(used) ? '<button class="btn ghost" id="addHero">+ Ajouter un héros</button>' : ''}`;
}
function bindTeamEditor(onChange, takenChars = []) {
  const team = X.team;
  view.querySelectorAll('.hero-pick').forEach(b => { b.onclick = () => { const i = +b.dataset.i; window.openCharPicker({ data: X.wr, value: team[i].key, taken: team.filter((x, j) => j !== i).map(x => Exp.charOf(x.key)).concat(takenChars), title: `Héros ${i + 1}`, onPick: k => { const before = team[i].key; team[i].key = k; onChange({ undo: () => { team[i].key = before; } }); } }); }; });
  view.querySelectorAll('.slot-del').forEach(b => { b.onclick = () => { team.splice(+b.dataset.i, 1); onChange({}); }; });
  const add = $('#addHero');
  if (add) add.onclick = () => {
    const k = freeKey(team.map(x => x.key).concat(ownedKeys().filter(o => takenChars.includes(Exp.charOf(o)))));
    if (k) team.push({ key: k });
    onChange({ undo: () => team.pop() });
  };
}

function xHub() {
  S.view = 'exp';
  const m = X.meta;
  const team = X.team;
  view.innerHTML = `<div class="page exp">
    <section class="hero exp-hero">
      <h1>Expédition</h1>
      <p>Grimpe la tour, étage par étage : une carte, des ennemis de plus en plus coriaces et un boss au bout. Comme dans le donjon du Nexus d'AnimeMusicQuiz : une équipe de 4 héros au plus, des combats au tour par tour. Trouve l'animé pour que le héros dont c'est le tour attaque. Chaque ennemi a un compte à rebours qui baisse à chaque extrait raté : à zéro, il attaque.</p>
    </section>
    <div class="cols" style="grid-template-columns:1.4fr 1fr">
      <div class="card">
        <h2>Partir seul <span class="muted small">· tu mènes jusqu'à 4 héros</span></h2>
        ${X.saved ? `<div class="note" style="margin:0 0 12px">Expédition en cours : ${esc(floorLabel(X.saved))}, ${X.saved.party.length} héros. <button class="btn primary" id="resume">Reprendre</button> <button class="btn ghost" id="drop">Abandonner</button></div>` : ''}
        ${towerPicker(towerSel(), true)}
        ${teamEditor()}
        <div class="muted small" style="margin-top:8px">Chaque héros est un personnage différent, avec une tenue de ta garde-robe : ses stats, ses genres et sa capacité sont ceux du Nexus d'AnimeMusicQuiz. Les personnages gagnent de l'expérience en Expédition (niveau 50 au plus) : comme dans le Nexus, le niveau débloque leurs autres genres forts et raccourcit la recharge de leur capacité.</div>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn primary big" id="go" ${S.st.catalogue.playable ? '' : 'disabled'}>${S.st.catalogue.playable ? (X.saved ? 'Nouvelle expédition' : 'Partir en expédition') : 'Catalogue en préparation…'}</button>
          <button class="btn ghost" id="back">Accueil</button>
        </div>
      </div>
      <div>
        <div class="card" style="margin-bottom:16px">
          <h2>Jouer à plusieurs</h2>
          <p class="muted small" style="line-height:1.5">Une room de 4 joueurs au plus et 4 héros en tout : chacun amène les siens (un par joueur d'abord). Tout le monde entend le même extrait et répond : si quelqu'un trouve, le héros dont c'est le tour attaque.</p>
          <div class="actions" style="justify-content:flex-start;margin-top:8px">
            <button class="btn primary" id="create" ${canSalon() ? '' : 'disabled'}>Créer une room</button>
          </div>
          <div class="join-row" style="margin-top:10px">
            <input class="code-input" id="xCode" maxlength="6" placeholder="CODE" spellcheck="false" ${canSalon() ? '' : 'disabled'}>
            <button class="btn" id="join" ${canSalon() ? '' : 'disabled'}>Rejoindre</button>
          </div>
          ${canSalon() ? '' : '<div class="muted small" style="margin-top:8px">Ouvre AniQuizz depuis le launcher Ednid Factory, connecté, pour jouer à plusieurs.</div>'}
        </div>
        <div class="card">
          <h2>Tes records</h2>
          <div class="facts" style="grid-template-columns:repeat(2,1fr)">
            <div class="fact"><b>${m.bestScore || 0}</b><span>meilleur score</span></div>
            <div class="fact"><b>${Exp.RATING_ORDER.map(r => Exp.towerFloor(m, r)).join(' · ')}</b><span>étages débloqués (facile · moyen · difficile)</span></div>
            <div class="fact"><b>${m.runs || 0}</b><span>expéditions</span></div>
            <div class="fact"><b>${m.wins || 0}</b><span>victoires</span></div>
          </div>
          <div class="note">Cases du Nexus : rencontre ennemie, événement inconnu, atelier, salle du boss. Les victoires rapportent des 💠 fragments, à dépenser dans les ateliers.</div>
        </div>
      </div>
    </div>
  </div>`;
  bindTeamEditor(() => { xSaveMeta(); xHub(); });
  bindTowerPicker(towerSel(), t => { X.meta.towerSel = t; xSaveMeta(); xHub(); });
  $('#back').onclick = xLeave;
  $('#go').onclick = async () => {
    if (X.saved && !confirm("Une expédition est en cours : la nouvelle la remplace (l'ancienne compte comme abandonnée). Continuer ?")) return;
    if (X.saved) { X.meta = Exp.finish(X.meta, { ...X.saved, over: true }); X.saved = null; await xSaveMeta(); }
    xStartSolo();
  };
  const resume = $('#resume');
  if (resume) resume.onclick = () => xStartSolo(X.saved);
  const drop = $('#drop');
  if (drop) drop.onclick = async () => {
    if (!confirm("Abandonner l'expédition en cours ? Ton score sera quand même compté.")) return;
    X.meta = Exp.finish(X.meta, { ...X.saved, over: true });
    X.saved = null;
    await xSaveMeta();
    xHub();
  };
  $('#create').onclick = () => canSalon() && xOpenRoom(Realtime.roomCode(), true);
  const code = $('#xCode');
  code.oninput = () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  code.onkeydown = e => { if (e.key === 'Enter') $('#join').click(); };
  $('#join').onclick = () => {
    const c = code.value.trim();
    if (c.length !== 6) return toast('Le code fait 6 caractères.');
    xOpenRoom(c, false);
  };
}

/* ------------------------------------ Parties ------------------------------------ */
function xAttach(g) {
  X.game = g;
  g.on('change', () => xRender());
  g.on('dict', items => addToDict(items.map(([id, label, ...all]) => ({ id, label, all }))));
  g.on('turn', t => { Clip.load(t.audio.url).then(ok => g.loadedTurn(t.i, ok)); });
  g.on('go', t => xGo(t));
  g.on('result', () => { clearInterval(X.tick); });
  g.on('ult', u => {
    const run = g.state.run;
    const h = run && run.party[u.hero];
    if (!h || !h.profile.ultime) return;
    const bn = id => (Exp.BUFFS[id] || {}).nom || id;
    const who = i => heroLabel(run.party[i]);
    const bits = [];
    if (u.ally != null && u.ally !== u.hero) bits.push(`sur ${who(u.ally)}`);
    if (u.enemy != null && run.combat && run.combat.enemies[u.enemy]) bits.push(`sur ${run.combat.enemies[u.enemy].name}`);
    if (u.buff) bits.push(bn(u.buff));
    if (u.buffs) bits.push(u.buffs.map(bn).join(', '));
    if (u.debuff) bits.push(bn(u.debuff));
    if (u.heal) bits.push(`+${u.heal} PV`);
    if (u.shield) bits.push(`bouclier de ${u.shield}`);
    if (u.cleaned != null) bits.push(`${u.cleaned} malus retiré${u.cleaned > 1 ? 's' : ''}`);
    if (u.item) { const it = Exp.FUWAGI.find(x => x.id === u.item); if (it) bits.push(it.nom + (u.price ? ` (💠 ${u.price})` : '')); }
    if (u.moved) bits.push('change de place');
    if (u.blocked) bits.push('entravé : impossible de bouger');
    if (u.shop) bits.push('la boutique est ouverte');
    if (u.stance) bits.push(bn(u.stance));
    if (u.reveal) bits.push('indices sur l\'extrait');
    if (u.rulerBuff) bits.push(`Pièce du souverain : ${bn(u.rulerBuff)}`);
    toast(`${heroLabel(h)} : ${u.type === 'achat' ? 'achat' : h.profile.ultime.nom}${bits.length ? ` (${bits.join(', ')})` : ''}`, 3200);
  });
  g.on('end', run => xEnded(run));
  g.on('taken', () => {
    // personnages déjà pris par les autres joueurs : on les retire de ton équipe
    const taken = roomTakenChars(g);
    const before = X.team.length;
    X.team = X.team.filter(h => !taken.includes(Exp.charOf(h.key)));
    if (!X.team.length) {
      const k = freeKey(ownedKeys().filter(o => taken.includes(Exp.charOf(o))));
      if (k) X.team.push({ key: k });
    }
    toast(before > X.team.length ? 'Un de tes personnages est déjà pris par un autre joueur : il reste au camp.' : 'Ce personnage est déjà pris par un autre joueur.', 3600);
    if (X.team.length) g.setPick(xPickPayload());
    X.key = '';
    xRender();
  });
}

async function xStartSolo(saved) {
  const m = me();
  const g = new ExpRoom({ room: new LocalRoom(m.uid), me: m, host: true, api, seen: X.seen, mode: 'solo' });
  X.mode = 'solo';
  xAttach(g);
  g.onSave = run => { X.saved = run.over ? null : JSON.parse(JSON.stringify(run)); return xSaveMeta(); };
  await g.start({});
  if (saved) {
    // la sauvegarde appartenait peut-être à un autre compte ou au joueur « moi »
    for (const h of saved.party) h.owner = m.uid;
    g.resume(saved);
  } else {
    g.soloParty = X.team.map(h => ({ key: h.key, profile: heroProfile(h.key) }));
    g.state.tower = towerSel();
    await g.begin(Date.now());
  }
  setPresence({ details: 'Expédition', state: `${floorLabel(g.state.run)} · ${g.state.run.party.length} héros` });
  xRender();
}

async function xOpenRoom(code, host) {
  const cfg = await api.supabase();
  if (!cfg) { toast('Connecte-toi au launcher Ednid Factory pour jouer à plusieurs.'); return xHub(); }
  const m = me();
  const room = new Realtime.RealtimeRoom({ url: cfg.url, anonKey: cfg.anonKey, accessToken: cfg.accessToken, topic: 'aniquizz-exp:' + code, key: m.uid });
  const g = new ExpRoom({ room, me: m, host, api, seen: X.seen, mode: 'room' });
  X.mode = 'room';
  X.code = code;
  xAttach(g);
  view.innerHTML = '<div class="page"><div class="empty"><div class="spinner" style="margin:0 auto 14px"></div>Connexion à la room…</div></div>';
  try {
    await g.start({ pick: xPickPayload() });
  } catch (e) {
    toast(e.message);
    X.game = null;
    return xHub();
  }
  $('#roomBadge').textContent = 'Expédition · ' + code;
  $('#roomBadge').classList.remove('hidden');
  xRender();
}

// Tes héros pour la room (les 4 places sont partagées entre les joueurs)
const xPickPayload = () => X.team.map(h => ({ key: h.key, profile: heroProfile(h.key) }));
// Personnages choisis par les autres joueurs présents
const roomTakenChars = g => Object.entries(g.state.picks).filter(([k]) => k !== g.me.uid && g.state.players.some(p => p.key === k))
  .flatMap(([, x]) => (Array.isArray(x) ? x : [x])).filter(Boolean).map(x => Exp.charOf(x.key));

async function xEnded(run) {
  Clip.stop();
  clearInterval(X.tick);
  const g = X.game;
  X.meta = Exp.finish(X.meta, run);
  X.ended = { run, record: run.score >= (X.meta.bestScore || 0) && run.score > 0 };
  if (X.mode === 'solo') X.saved = null;
  await xSaveMeta();
  // expérience : tous les héros en solo, le sien en room
  const chars = run.party.filter(h => X.mode === 'solo' || h.owner === (g && g.me.uid)).map(h => Exp.charOf(h.key)).filter(Boolean);
  xRender();
  const r = await api.finished({ mode: 'expedition', rounds: run.stats.answered, correct: run.stats.correct, points: run.score, rank: 1, players: run.party.length, chars, won: run.won, bosses: run.stats.bosses });
  window.notesToast(r);
  if (r && r.levels && X.ended) {
    X.ended.levels = r.levels;
    X.wr = await api.wardrobeGet().catch(() => X.wr);
    if (S.view === 'exp' && X.key === 'end') xEnd();
  }
}

/* ------------------------------------ Rendu ------------------------------------ */
function xRender() {
  if (S.view !== 'exp') return;
  const g = X.game;
  if (!g) return xHub();
  const s = g.state;
  if (s.phase === 'closed') {
    toast(s.message || 'Room fermée.');
    xStop();
    return xHub();
  }
  if (s.phase === 'end' && X.ended) return xEnd();
  if (s.phase === 'lobby') return xLobby();
  const run = s.run;
  if (!run) return xLobby();
  let screen = 'map';
  if (run.combat || (s.turn && s.turn.phase === 'result' && (s.turn.outcome && (s.turn.outcome.win || s.turn.outcome.dead)))) screen = 'combat';
  else if (run.nextFloor) screen = 'nextfloor';
  else if (run.reward) screen = 'reward';
  else if (run.shop) screen = 'shop';
  else if (run.event) screen = 'event';
  const t = s.turn;
  const ev = run.event;
  const evKey = screen === 'event' && ev ? `:${ev.id || ev.kind}:${ev.step || ''}:${ev.text || ''}:${(ev.options || []).map(o => o.id + (o.off ? '-' : '')).join(',')}` : '';
  const key = screen === 'combat' ? `combat:${t ? t.i : 0}:${t ? t.phase : 'wait'}` : `${screen}:${run.floor}:${run.pos ? run.pos.row + '.' + run.pos.lane : '-'}${screen === 'shop' ? ':' + (run.fragments || 0) + ':' + run.party.map(h => h.hp + '/' + (h.items || []).length).join(',') : ''}${evKey}:${X.mode === 'room' ? JSON.stringify(s.suggest || {}) : ''}`;
  if (X.key === key && screen === 'combat') return xUpdateBattle();
  if (X.key === key && screen !== 'combat') return;
  X.key = key;
  if (screen === 'combat') xBattle();
  else if (screen === 'reward') xReward();
  else if (screen === 'nextfloor') xNextFloor();
  else if (screen === 'event') xEvent();
  else if (screen === 'shop') xShop();
  else xMap();
}

/* ------------------------------------ Lobby ------------------------------------ */
function xLobby() {
  X.key = 'lobby';
  const g = X.game;
  const s = g.state;
  const team = g.team();
  const names = {};
  for (const p of s.players) names[p.key] = p;
  const taken = roomTakenChars(g);
  const mineIn = team.filter(x => x.uid === g.me.uid).length;
  const watchers = s.players.filter(p => !team.some(x => x.uid === p.key)).length;
  view.innerHTML = `<div class="page exp"><div class="setup">
    <div class="card">
      <h2>Tes héros</h2>
      ${teamEditor(taken)}
      ${mineIn < X.team.length ? `<div class="muted small" style="margin-top:6px">${X.team.length - mineIn} de tes héros reste${X.team.length - mineIn > 1 ? 'nt' : ''} au camp : 4 places en tout, une par joueur d'abord.</div>` : ''}
      <h2 style="margin-top:20px">L'équipe <span class="muted small">· ${team.length} / ${Exp.MAX_PARTY}</span></h2>
      <div class="room-team">${team.map(({ uid, pick: p }) => `<div class="room-hero">${heroArt(p.key, '', 56)}<div><b>${esc(itemName(p.key).split(' · ')[0])}</b> <span class="muted small">· ${esc((names[uid] || {}).name || '…')}</span>${(names[uid] || {}).host ? ' <span class="tag">Hôte</span>' : ''}<div class="muted small">${esc(itemName(p.key).split(' · ').slice(1).join(' · '))} · niv. ${(p.profile && p.profile.level) || 1}</div></div></div>`).join('') || '<div class="muted">…</div>'}</div>
      ${watchers ? `<div class="muted small">${watchers} spectateur${watchers > 1 ? 's' : ''}</div>` : ''}
    </div>
    <div class="card">
      <h2>La tour ${g.isHost ? '' : '<span class="muted small">· l\'hôte choisit</span>'}</h2>
      ${towerPicker(g.isHost ? { ...s.tower, floor: Math.min(s.tower.floor, Exp.towerFloor(X.meta, s.tower.rating)) } : s.tower, g.isHost)}
    </div>
    <div class="card">
      <h2>Code de la room</h2>
      <div class="code-big">${esc(X.code)}</div>
      <p class="muted small" style="line-height:1.5">Donne ce code à tes amis (Expédition → Rejoindre), ou laisse-les cliquer sur « Rejoindre » sur ton activité dans le launcher. 4 joueurs et 4 héros au plus : chacun peut en amener plusieurs, un par joueur d'abord.</p>
      <p class="muted small" style="line-height:1.5">L'hôte choisit la route et les atouts. Chacun gère son héros : son ultime, et la cible quand c'est son tour.</p>
      <div class="actions" style="justify-content:stretch;flex-direction:column">
        ${g.isHost ? `<button class="btn primary big" id="start" ${team.length ? '' : 'disabled'}>Partir en expédition</button>` : '<div class="muted" style="text-align:center">L\'hôte lancera l\'expédition.</div>'}
        <button class="btn ghost" id="leave">Quitter la room</button>
      </div>
    </div></div></div>`;
  bindTeamEditor(({ undo }) => {
    if (g.setPick(xPickPayload()) === false && undo) { undo(); toast('Ce personnage est déjà pris par un autre joueur.'); }
    xSaveMeta();
    X.key = '';
    xRender();
  }, taken);
  if (g.isHost) bindTowerPicker(s.tower, t => { g.setTower({ ...t, floor: Math.min(t.floor, Exp.towerFloor(X.meta, t.rating)) }); X.key = ''; xRender(); });
  const st = $('#start');
  if (st) st.onclick = async () => {
    if (!S.st.catalogue.playable) return toast('Le catalogue est encore en préparation.');
    st.disabled = true;
    await g.begin(Date.now());
  };
  $('#leave').onclick = xLeave;
  setPresence({ details: 'Expédition en room', state: `${team.length} héros sur ${Exp.MAX_PARTY}`, join: { secret: 'EXP-' + X.code } });
}


/* ------------------------------------- La tour ------------------------------------- */
// Libellé de l'étage d'une partie : « Étage 4 · Moyen · Infini » (les anciennes : « Étage 2 / 3 »)
function floorLabel(run) {
  if (!run.mode || run.mode === 'ancien') return `Étage ${run.floor} / ${Exp.FLOORS}`;
  const r = Exp.RATINGS[run.rating] || Exp.RATINGS.facile;
  return `Étage ${run.floor} · ${r.name}${run.mode === 'infini' ? ' · Infini' : ''}`;
}
const modsText = run => (run.mods || []).map(id => (Exp.FLOOR_MODS.find(m => m.id === id) || {}).text).filter(Boolean);
// Règles d'un étage, en liste
function modsHtml(mods) {
  const list = mods.map(id => (Exp.FLOOR_MODS.find(m => m.id === id) || {}).text).filter(Boolean);
  return list.length ? `<ul class="nx-mods">${list.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<div class="muted small">Aucune règle en plus à cet étage.</div>';
}
// Choix de la tour : mode, difficulté, étage (débloqués par X.meta, la progression de ce joueur)
function towerPicker(sel, editable, meta = X.meta) {
  const top = Exp.towerFloor(meta, sel.rating);
  const floor = Math.min(sel.floor, top);
  return `<div class="tower-pick">
    <div class="seg">${['standard', 'infini'].map(m => `<button class="seg-b ${sel.mode === m ? 'on' : ''}" data-tmode="${m}" ${editable ? '' : 'disabled'}>${m === 'standard' ? 'Standard' : 'Infini'}</button>`).join('')}</div>
    <div class="muted small">${sel.mode === 'infini' ? "On enchaîne les étages jusqu'à la défaite. Entre deux étages : la moitié des fragments part, et chaque héros se soigne de 20 % ou garde un seul de ses objets." : "Un étage de la tour : sa carte, puis son boss. Le finir débloque l'étage suivant."}</div>
    <div class="seg">${Exp.RATING_ORDER.map(r => `<button class="seg-b ${sel.rating === r ? 'on' : ''}" data-trating="${r}" ${editable ? '' : 'disabled'} title="Étage ${Exp.towerFloor(meta, r)} débloqué">${Exp.RATINGS[r].name}<span class="muted small"> · ${Exp.towerFloor(meta, r)}</span></button>`).join('')}</div>
    <div class="muted small">La difficulté choisit les extraits et le temps pour répondre (${Exp.RATING_ORDER.map(r => `${Exp.RATINGS[r].name} ${Exp.RATINGS[r].temps} s`).join(', ')}) ; plus elle est haute, plus elle rapporte de points. Finir un étage débloque le suivant dans cette difficulté et les plus faciles.</div>
    <div class="tower-floors">${Array.from({ length: top }, (_, k) => k + 1).map(f => `<button class="tf ${f === floor ? 'on' : ''}" data-tfloor="${f}" ${editable ? '' : 'disabled'}>${f}</button>`).join('')}${`<span class="tf lock" title="Finis l'étage ${top} pour le débloquer">🔒 ${top + 1}</span>`}</div>
    <div class="tower-rules"><b>Règles de l'étage ${floor}</b>${modsHtml(Exp.floorMods(floor))}</div>
  </div>`;
}
function bindTowerPicker(sel, onChange) {
  view.querySelectorAll('[data-tmode]').forEach(b => { b.onclick = () => onChange({ ...sel, mode: b.dataset.tmode }); });
  view.querySelectorAll('[data-trating]').forEach(b => { b.onclick = () => { const r = b.dataset.trating; onChange({ ...sel, rating: r, floor: Math.min(sel.floor, Exp.towerFloor(X.meta, r)) }); }; });
  view.querySelectorAll('[data-tfloor]').forEach(b => { b.onclick = () => onChange({ ...sel, floor: +b.dataset.tfloor }); });
}
const towerSel = () => {
  const t = X.meta.towerSel || {};
  const rating = Exp.RATINGS[t.rating] ? t.rating : 'facile';
  return { mode: t.mode === 'infini' ? 'infini' : 'standard', rating, floor: Math.min(Math.max(1, +t.floor || 1), Exp.towerFloor(X.meta, rating)) };
};

/* ------------------------------------ Suggestions ------------------------------------ */
// Les autres joueurs proposent une case, un objet à donner, un choix ; l'hôte décide.
// La suggestion se voit avec l'icône transparente du premier héros de ce joueur.
function suggestCtx(run) {
  if (!run) return '';
  const at = `${run.floor}:${run.pos ? run.pos.row + '.' + run.pos.lane : '-'}`;
  if (run.nextFloor) return `next:${run.floor}`;
  if (run.reward) return `reward:${at}:${(run.reward.relics || []).join(',')}`;
  if (run.shop) return `shop:${at}`;
  if (run.event) return `event:${at}:${run.event.id || ''}:${run.event.step || ''}`;
  return `map:${at}`;
}
// Têtes des joueurs qui suggèrent val (match : fonction sur la valeur, pour les « objet>héros »)
function suggestHeads(val, match = null) {
  const g = X.game;
  if (!g || X.mode !== 'room') return '';
  const run = g.state.run;
  const ctx = suggestCtx(run);
  const out = Object.entries(g.state.suggest || {}).filter(([, x]) => x.ctx === ctx && (match ? match(x.val) : x.val === String(val))).map(([uid]) => {
    const h = run.party.find(y => y.owner === uid);
    const name = (g.state.players.find(p => p.key === uid) || {}).name || (h && h.player) || '';
    return `<span class="xsug" title="Suggestion de ${esc(name)}">${h ? heroArt(h.key, 'head', 26) : '💡'}</span>`;
  });
  return out.length ? `<span class="xsug-list">${out.join('')}</span>` : '';
}
const canSuggest = () => X.mode === 'room' && X.game && !X.game.isHost;
const xSuggest = val => { if (canSuggest()) X.game.suggest(suggestCtx(X.game.state.run), val); };

/* ------------------------------------ Bandeau ------------------------------------ */
const itemIcons = (h, cls = 'relic') => (h.items || []).filter(id => Exp.RELICS[id]).map(id => `<span class="${cls}">${relicImg(id)}</span>`).join('');

function xBar(run) {
  const team = (run.relics || []).filter(id => Exp.RELICS[id]).map(id => `<span class="relic">${relicImg(id)}</span>`).join('');
  return `<div class="exp-bar">
    <div class="party-mini">${run.party.map(h => `<span class="pmw"><span class="pm ${h.ko ? 'ko' : ''}" title="${esc(heroLabel(h))} · ${h.hp} / ${h.maxHp} PV">${heroArt(h.key, 'head', 22)}<i style="width:${(h.hp / h.maxHp) * 100}%"></i></span>${itemIcons(h, 'relic sm')}</span>`).join('')}</div>
    ${team ? `<div class="relics">${team}</div>` : ''}
    <span class="grow"></span>
    ${X.mode === 'room' ? `<span class="tag">Room ${esc(X.code)}</span>` : ''}
    <span class="tag" title="${esc(modsText(run).join(' · ') || 'Aucune règle en plus')}">${esc(floorLabel(run))}</span>
    <span class="nx-frag" title="Fragments : à dépenser dans les ateliers et chez Fuwagi">💠 ${run.fragments || 0}</span>
    <b>${run.score} pts</b>
  </div>`;
}

const xHostNote = what => `<div class="muted" style="text-align:center">L'hôte ${what}…</div>`;

/* ------------------------------------- Carte ------------------------------------- */
// Carte façon donjon du Nexus : cases en losange sur 5 colonnes, l'entrée en bas, le boss en haut,
// zones de genre en couleur. La carte défile ; elle se cale sur la case où se trouve l'équipe.
const ZONE_COLORS = { Action: '#ef4444', Adventure: '#f59e0b', Comedy: '#facc15', Drama: '#8b5cf6', Fantasy: '#22c55e', Horror: '#7f1d1d', 'Mahou Shoujo': '#f472b6', Mecha: '#64748b', Music: '#06b6d4', Mystery: '#6366f1', Psychological: '#a855f7', Romance: '#fb7185', 'Sci-Fi': '#0ea5e9', 'Slice of Life': '#84cc16', Sports: '#f97316', Supernatural: '#14b8a6', Thriller: '#475569' };
const NX_ROW_H = 70;
function roomIcon(type) {
  const room = Exp.ROOMS[type] || {};
  return room.img ? `<img src="${NX_DIR}${room.img}.webp" alt="">` : `<span>${room.icon || '?'}</span>`;
}
function xMap() {
  const g = X.game;
  const r = g.state.run;
  const next = Exp.nextRooms(r);
  const rows = r.map.length;
  const cols = Math.max(3, ...r.map.flat().map(n => n.lane + 1));
  const H = rows * NX_ROW_H;
  const px = lane => ((lane + 0.5) / cols) * 500;
  const py = row => (rows - 1 - row) * NX_ROW_H + NX_ROW_H / 2;
  const links = (row, n) => {
    if (row + 1 >= rows) return [];
    if (Array.isArray(n.out)) return n.out;
    return r.map[row + 1].filter(b => row + 1 === rows - 1 || Math.abs(n.lane - b.lane) <= 1).map(b => b.lane);
  };
  const seen = k => r.visited.includes(`${r.floor}:${k}`);
  let lines = '';
  r.map.forEach((list, row) => list.forEach(n => links(row, n).forEach(l => {
    const walked = seen(`${row}:${n.lane}`) && seen(`${row + 1}:${l}`);
    const open = r.pos && r.pos.row === row && r.pos.lane === n.lane;
    lines += `<line x1="${px(n.lane)}" y1="${py(row)}" x2="${px(l)}" y2="${py(row + 1)}" class="${walked ? 'walked' : open ? 'open' : ''}"/>`;
  })));
  const zones = [...new Set(r.map.flat().map(n => n.genre).filter(Boolean))];
  const nodes = r.map.flatMap((list, row) => list.map(n => {
    const reach = next.some(x => x.row === row && x.lane === n.lane);
    const can = reach && (g.isHost || canSuggest());
    const here = r.pos && r.pos.row === row && r.pos.lane === n.lane;
    const done = seen(`${row}:${n.lane}`);
    const past = r.pos && row <= r.pos.row && !done;
    const room = Exp.ROOMS[n.type] || { name: n.type };
    const zc = n.genre ? ZONE_COLORS[n.genre] || '#94a3b8' : '';
    const tip = `${room.name}${n.genre ? ` · Zone ${Wardrobe.genreName(n.genre)}` : ''}`;
    return `<button class="nx-tile ${n.type} ${can ? 'can' : ''} ${here ? 'here' : ''} ${done ? 'done' : ''} ${past ? 'past' : ''} ${n.genre ? 'zone' : ''}" style="left:${((n.lane + 0.5) / cols) * 100}%;top:${py(row)}px;${zc ? `--zone:${zc}` : ''}" data-row="${row}" data-lane="${n.lane}" ${can ? '' : 'disabled'} title="${esc(tip)}${reach && !g.isHost ? ' · clique pour la proposer' : ''}"><i></i>${roomIcon(n.type)}${reach ? suggestHeads(`${row}.${n.lane}`) : ''}</button>`;
  })).join('');
  const types = ['combat', 'evenement', 'atelier', 'boss'].filter(t => r.map.flat().some(n => n.type === t));
  view.innerHTML = `<div class="page exp">
    ${xBar(r)}
    <div class="exp-map-wrap">
      <div class="card exp-map nx-map" id="nxMap"><div class="nx-map-in" style="height:${H}px"><svg viewBox="0 0 500 ${H}" preserveAspectRatio="none" style="height:${H}px">${lines}</svg>${nodes}</div></div>
      <div class="card exp-side">
        <h2>${esc(floorLabel(r))}</h2>
        <p class="muted" style="line-height:1.5">${g.isHost ? 'Choisis la prochaine case : on monte tout droit ou en diagonale, en suivant les chemins. Le boss attend tout en haut.' : "L'hôte choisit la prochaine case : clique sur une case pour la lui proposer."}</p>
        ${(r.mods || []).length ? `<div class="tower-rules"><b>Règles de l'étage</b>${modsHtml(r.mods)}</div>` : ''}
        <div class="party-list">${r.party.map(h => `<div class="pl ${h.ko ? 'ko' : ''}">${heroArt(h.key, 'head', 30)}<div class="grow"><b>${esc(heroLabel(h))}</b>${heroOwner(h) ? ` <span class="muted small">${esc(heroOwner(h))}</span>` : ''}<div class="hp"><i style="width:${(h.hp / h.maxHp) * 100}%"></i></div></div><span class="small">${h.ko ? 'KO' : `${h.hp} / ${h.maxHp}${h.shield ? ` · 🛡️${h.shield}` : ''}`}</span>${h.profile.ultime ? `<span class="nx-mapult ${h.cd > 0 ? 'cd' : ''}" title="${esc(h.profile.ultime.nom)}${h.cd > 0 ? ` : prête dans ${h.cd} tours` : ' : prête'}">${ultImg(h.profile.ultime)}${h.cd > 0 ? `<b>${h.cd}</b>` : ''}</span>` : ''}</div>`).join('')}</div>
        <div class="legend nx-legend">${types.map(t => `<span>${roomIcon(t)} ${esc(Exp.ROOMS[t].name)}</span>`).join('')}</div>
        ${zones.length ? `<div class="nx-zones"><span class="muted small">Zones de genre (extraits de ce genre de préférence) :</span>${zones.map(z => `<span class="nx-zone" style="--zone:${ZONE_COLORS[z] || '#94a3b8'}">${esc(Wardrobe.genreName(z))}</span>`).join('')}</div>` : ''}
        <div class="note">Génériques : ${!r.mode || r.mode === 'ancien' ? ['', 'surtout faciles', 'surtout moyens', 'moyens et difficiles'][r.floor] || 'moyens et difficiles' : { facile: 'surtout faciles', moyen: 'surtout moyens, parfois faciles ou difficiles', difficile: 'surtout difficiles, parfois moyens ou faciles' }[r.rating]} ; plus durs contre le boss.</div>
        <div class="actions" style="justify-content:flex-start">
          ${X.mode === 'solo' ? '<button class="btn ghost" id="pause">Sauvegarder et quitter</button>' : '<button class="btn ghost" id="pause">Quitter la room</button>'}
          ${g.isHost ? '<button class="btn ghost" id="giveup">Abandonner</button>' : ''}
        </div>
      </div>
    </div>
  </div>`;
  view.querySelectorAll('.nx-tile.can').forEach(b => { b.onclick = () => (g.isHost ? g.act('room', { row: +b.dataset.row, lane: +b.dataset.lane }) : xSuggest(`${b.dataset.row}.${b.dataset.lane}`)); });
  // la carte se cale sur l'équipe (un peu au-dessus du milieu : on voit la suite)
  const box = $('#nxMap');
  if (box) box.scrollTop = Math.max(0, py(r.pos ? r.pos.row : 0) - box.clientHeight * 0.65);
  $('#pause').onclick = xLeave;
  const gu = $('#giveup');
  if (gu) gu.onclick = () => { if (confirm("Abandonner l'expédition ? Le score sera quand même compté.")) g.act('giveup'); };
}

/* -------------------------------- Événement, récompense -------------------------------- */
let xGiftTimer = null;
function xEvent() {
  const g = X.game;
  const run = g.state.run;
  const e = run.event;
  clearInterval(xGiftTimer);
  if (e.kind !== 'evt') {
    // anciennes salles : repos, mystère
    view.innerHTML = `<div class="page exp">${xBar(run)}
      <div class="card exp-panel"><div class="big-ico">${e.kind === 'repos' ? '🔥' : '❓'}</div><h2>${e.kind === 'repos' ? 'Repos' : 'Mystère'}</h2><p>${esc(e.text)}</p>
      <div class="actions" style="justify-content:center">${g.isHost ? '<button class="btn primary big" id="ok">Continuer</button>' : xHostNote('reprend la route')}</div></div></div>`;
    const ok = $('#ok');
    if (ok) ok.onclick = () => g.act('event');
    return;
  }
  const def = Exp.EVENTS[e.id] || {};
  const q = e.step === 'question' ? e.question : null;
  const label = o => (q ? Wardrobe.genreName(o.label) : o.label);
  const opts = (e.options || []).filter(o => !o.hidden);
  view.innerHTML = `<div class="page exp">${xBar(run)}
    <div class="card exp-panel nx-event">
      <div class="nx-event-ico">${def.icon ? nxImg(def.icon) : `<img src="${NX_DIR}cases/event.webp" alt="">`}</div>
      <div class="muted small">Événement inconnu</div>
      <h2>${esc(e.title || def.title || 'Événement')}</h2>
      ${q ? `<div class="nx-gift"><div class="muted small">Question ${q.n} / ${q.total}</div><div class="nx-gift-anime">${esc(q.anime)}</div><div class="nx-gift-time"><i id="giftBar"></i></div></div>` : ''}
      <p class="nx-event-text">${esc(e.text)}</p>
      <div class="nx-event-opts">${opts.map(o => `<button class="btn ${o.id === 'ok' ? 'primary big' : o.id === 'ignore' ? 'ghost' : ''}" data-id="${esc(o.id)}" ${o.off || (!g.isHost && !(canSuggest() && o.id !== 'ok' && !q)) ? 'disabled' : ''}>${esc(label(o))}${suggestHeads(o.id)}</button>`).join('')}</div>
      ${g.isHost ? '' : xHostNote(q ? 'répond' : 'choisit (clique sur un choix pour le lui proposer)')}
    </div></div>`;
  view.querySelectorAll('.nx-event-opts button[data-id]').forEach(b => { b.onclick = () => { if (!g.isHost) return xSuggest(b.dataset.id); clearInterval(xGiftTimer); g.act('event', { id: b.dataset.id }); }; });
  // jeu-cadeau : 10 secondes par question ; à zéro, l'hôte envoie « temps écoulé »
  if (q) {
    const total = (q.seconds || 10) * 1000;
    const key = `${q.n}:${q.anime}`;
    if (X.giftKey !== key) { X.giftKey = key; X.giftT0 = Date.now(); }
    const t0 = X.giftT0;
    xGiftTimer = setInterval(() => {
      const left = Math.max(0, total - (Date.now() - t0));
      const bar = $('#giftBar');
      if (bar) bar.style.width = `${(left / total) * 100}%`;
      if (left <= 0) {
        clearInterval(xGiftTimer);
        const cur = g.state.run && g.state.run.event;
        if (g.isHost && cur && cur.step === 'question' && X.giftKey === key) g.act('event', { id: 'answer:-1' });
      }
    }, 100);
  }
}

/* --------------------------------- Étage suivant (Infini) --------------------------------- */
// Comme dans le Nexus : taxe d'étage de 50 % sur les fragments ; chaque héros se soigne de 20 %
// ou verrouille un de ses objets pour l'emporter (les autres sont perdus)
function xNextFloor() {
  const g = X.game;
  const run = g.state.run;
  const nf = run.nextFloor;
  const key = `nf:${run.floor}`;
  if (!X.nf || X.nf.key !== key) X.nf = { key, picks: run.party.map(h => ((h.items || []).length ? null : 'soin')) };
  const picks = X.nf.picks;
  const edit = g.isHost || canSuggest();
  view.innerHTML = `<div class="page exp">${xBar(run)}
    <div class="card exp-panel nx-nextfloor">
      <div class="big-ico">👑</div>
      <h2>Étage suivant : ${run.floor + 1}</h2>
      <p>Taxe d'étage : la moitié des fragments part (<b>-${nf.taxe}</b> 💠). Pour chaque héros, choisis : se soigner de 20 % (un héros KO se relève), ou garder un de ses objets. Les autres objets restent ici.</p>
      <div class="tower-rules"><b>Règles de l'étage ${run.floor + 1}</b>${modsHtml(Exp.floorMods(run.floor + 1))}</div>
      <div class="nf-heroes">${run.party.map((h, i) => `<div class="nf-hero">
        ${heroArt(h.key, h.ko ? 'wrong' : '', 64)}
        <b>${esc(heroLabel(h))}</b><span class="muted small">${h.ko ? 'KO' : `${h.hp} / ${h.maxHp} PV`}</span>
        <div class="nf-opts">
          <button class="nf-opt ${picks[i] === 'soin' ? 'on' : ''}" data-nf="${i}" data-v="soin" ${edit ? '' : 'disabled'}>❤ Soigner 20 %${suggestHeads(`${i}:soin`)}</button>
          ${(h.items || []).filter(id => Exp.RELICS[id] && !(h.native || []).includes(id)).map(id => `<button class="nf-opt ${picks[i] === id ? 'on' : ''}" data-nf="${i}" data-v="${id}" ${edit ? '' : 'disabled'} title="${esc(Exp.RELICS[id].desc)}">🔒 ${relicImg(id)} ${esc(Exp.RELICS[id].name)}${suggestHeads(`${i}:${id}`)}</button>`).join('')}
        </div>
      </div>`).join('')}</div>
      <div class="actions" style="justify-content:center">${g.isHost ? '<button class="btn primary big" id="nfGo">Monter à l\'étage suivant</button>' : xHostNote('choisit (clique sur un choix pour le lui proposer)')}</div>
    </div></div>`;
  view.querySelectorAll('[data-nf]').forEach(b => {
    b.onclick = () => {
      const i = +b.dataset.nf;
      if (!g.isHost) return xSuggest(`${i}:${b.dataset.v}`);
      picks[i] = picks[i] === b.dataset.v ? null : b.dataset.v;
      X.key = '';
      xNextFloor();
    };
  });
  const go = $('#nfGo');
  if (go) go.onclick = () => {
    const lost = run.party.some((h, i) => !picks[i] && (h.items || []).length);
    if (lost && !confirm("Certains héros ne gardent aucun objet et ne se soignent pas : continuer quand même ?")) return;
    g.act('nextfloor', { picks });
  };
}

function xReward() {
  const g = X.game;
  const run = g.state.run;
  const rw = run.reward;
  const title = { combat: 'Victoire !', elite: 'Élite vaincue !', boss: 'Boss vaincu !', tresor: 'Un trésor !', mystere: 'Mystère', event: 'Un objet !', ring: 'Victoire sur le ring !' }[rw.from] || 'Récompense';
  const pct = Math.round((rw.heal || 0) * 100);
  const sel = X.rewardPick && rw.relics.includes(X.rewardPick) ? X.rewardPick : null;
  const sub = rw.text || (rw.from === 'boss' ? `L'équipe monte à l'étage ${run.floor + 1}, récupère ${pct} % de ses PV et les héros KO se relèvent. Les objets de cet étage sont rendus ; celui que tu choisis maintenant part avec son porteur.` : rw.relics.length ? `Choisis un objet, puis le héros qui le portera jusqu'au boss de l'étage${g.isHost ? '' : " (l'hôte décide : ton choix lui est proposé)"}.` : '');
  const heroCards = sel ? `<div class="muted small cp-step" style="text-align:center">Qui porte ${esc(Exp.RELICS[sel].name)} ?</div>
    <div class="holder-choice">${run.party.map((h, i) => {
      const ok = rw.next ? !h.ko || true : Exp.canHold(run, i, sel);
      const why = h.ko && !rw.next ? 'KO' : (h.items || []).includes(sel) ? 'Déjà porté' : (h.items || []).length >= Exp.MAX_ITEMS && !rw.next ? `${Exp.MAX_ITEMS} objets max` : '';
      return `<button class="holder" data-hero="${i}" ${ok && !why && (g.isHost || canSuggest()) ? '' : 'disabled'}>${heroArt(h.key, '', 56)}<b>${esc(heroLabel(h))}</b><span class="holder-items">${itemIcons(h, 'relic sm') || '<span class="muted small">Aucun objet</span>'}</span>${why ? `<span class="muted small">${why}</span>` : ''}${suggestHeads(`${sel}>${i}`)}</button>`;
    }).join('')}</div>` : '';
  view.innerHTML = `<div class="page exp">${xBar(run)}
    <div class="card exp-panel">
      <div class="big-ico">${rw.from === 'boss' ? '👑' : rw.from === 'tresor' ? '🎁' : rw.from === 'mystere' ? '❓' : '🏆'}</div>
      <h2>${title}</h2>
      ${sub ? `<p>${esc(sub)}</p>` : ''}
      ${rw.fragments ? `<p class="nx-frag-gain">+${rw.fragments} 💠 fragments (total : ${run.fragments || 0})</p>` : ''}
      ${rw.relics.length ? `<div class="relic-choice">${rw.relics.map(id => `<button class="relic-card ${Exp.RELICS[id].rare ? 'rare' : ''} ${id === sel ? 'on' : ''}" data-id="${id}" ${g.isHost || canSuggest() ? '' : 'disabled'}><span class="big">${relicImg(id, 'big')}</span><b>${esc(Exp.RELICS[id].name)}</b><span class="muted small">${esc(Exp.RELICS[id].desc)}</span>${Exp.RELICS[id].rare ? '<span class="tag">Rare</span>' : ''}${suggestHeads(null, v => v.split('>')[0] === id)}</button>`).join('')}</div>${heroCards}` : `<p>L'équipe récupère ${pct} % de ses PV.</p>`}
      <div class="actions" style="justify-content:center">${g.isHost ? `<button class="btn ${rw.relics.length ? 'ghost' : 'primary big'}" id="skipRw">${rw.relics.length ? 'Ne rien prendre' : 'Continuer'}</button>` : xHostNote(rw.relics.length ? 'choisit (choisis un objet puis un héros pour le lui proposer)' : 'choisit')}</div>
    </div></div>`;
  view.querySelectorAll('.relic-card').forEach(b => { b.onclick = () => { X.rewardPick = b.dataset.id; X.key = ''; xReward(); }; });
  view.querySelectorAll('.holder').forEach(b => { b.onclick = () => { if (!g.isHost) return xSuggest(`${sel}>${b.dataset.hero}`); g.act('reward', { id: sel, hero: +b.dataset.hero }); X.rewardPick = null; }; });
  const sk = $('#skipRw');
  if (sk) sk.onclick = () => { X.rewardPick = null; g.act('reward', { id: null }); };
}

/* ------------------------------------ Atelier ------------------------------------ */
// Station d'artisanat du Nexus : objets et soins contre des fragments
function xShop() {
  const g = X.game;
  const run = g.state.run;
  const sh = run.shop;
  const frag = run.fragments || 0;
  const sel = X.shopPick && sh.items.some(x => x.id === X.shopPick && !x.sold) ? X.shopPick : null;
  const holders = sel ? `<div class="muted small cp-step" style="text-align:center">Qui porte ${esc(Exp.RELICS[sel].name)} ?</div>
    <div class="holder-choice">${run.party.map((h, i) => { const ok = Exp.canHold(run, i, sel); return `<button class="holder" data-hero="${i}" ${ok && (g.isHost || canSuggest()) ? '' : 'disabled'}>${heroArt(h.key, '', 56)}<b>${esc(heroLabel(h))}</b><span class="holder-items">${itemIcons(h, 'relic sm') || '<span class="muted small">Aucun objet</span>'}</span>${h.ko ? '<span class="muted small">KO</span>' : !ok ? `<span class="muted small">${Exp.maxItems(run)} objets max</span>` : ''}${suggestHeads(`${sel}>${i}`)}</button>`; }).join('')}</div>` : '';
  view.innerHTML = `<div class="page exp">${xBar(run)}
    <div class="card exp-panel">
      <div class="big-ico">🛠️</div>
      <h2>Atelier</h2>
      <p>Dépense tes fragments : un objet pour un héros, ou un soin de 20 % des PV. Tu as <b>💠 ${frag}</b> fragments.</p>
      <div class="relic-choice">${sh.items.map(it => { const r = Exp.RELICS[it.id]; const can = !it.sold && frag >= it.price && (g.isHost || canSuggest()); return `<button class="relic-card ${r.rare ? 'rare' : ''} ${it.id === sel ? 'on' : ''} ${it.sold ? 'sold' : ''}" data-id="${it.id}" ${can ? '' : 'disabled'}><span class="big">${relicImg(it.id, 'big')}</span><b>${esc(r.name)}</b><span class="muted small">${esc(r.desc)}</span><span class="tag">${it.sold ? 'Vendu' : `💠 ${it.price}`}</span>${suggestHeads(null, v => v.split('>')[0] === it.id)}</button>`; }).join('')}</div>
      ${holders}
      <h3 style="margin-top:18px">Soins · 💠 ${sh.heal} pour 20 % des PV</h3>
      <div class="holder-choice">${run.party.map((h, i) => `<button class="holder heal" data-heal="${i}" ${(g.isHost || canSuggest()) && !h.ko && h.hp < h.maxHp && frag >= sh.heal ? '' : 'disabled'}>${heroArt(h.key, '', 56)}<b>${esc(heroLabel(h))}</b><span class="muted small">${h.ko ? 'KO' : `${h.hp} / ${h.maxHp} PV`}</span>${suggestHeads(`soin>${i}`)}</button>`).join('')}</div>
      <div class="actions" style="justify-content:center">${g.isHost ? '<button class="btn primary big" id="shopDone">Reprendre la route</button>' : xHostNote('fait ses achats (clique sur un objet puis un héros, ou un soin, pour le lui proposer)')}</div>
    </div></div>`;
  view.querySelectorAll('.relic-card:not([disabled])').forEach(b => { b.onclick = () => { X.shopPick = b.dataset.id; X.key = ''; xShop(); }; });
  view.querySelectorAll('.holder[data-hero]').forEach(b => { b.onclick = () => { if (!g.isHost) return xSuggest(`${sel}>${b.dataset.hero}`); g.act('shop-buy', { id: sel, hero: +b.dataset.hero }); X.shopPick = null; }; });
  view.querySelectorAll('[data-heal]').forEach(b => { b.onclick = () => (g.isHost ? g.act('shop-heal', { hero: +b.dataset.heal }) : xSuggest(`soin>${b.dataset.heal}`)); });
  const d = $('#shopDone');
  if (d) d.onclick = () => { X.shopPick = null; g.act('shop-done'); };
}

/* ------------------------------------ Combat ------------------------------------ */
// Disposition inspirée du donjon du Nexus (AnimeMusicQuiz) : ennemis en bas à gauche, héros en bas
// à droite, l'extrait et la réponse en haut au centre, l'ordre des tours à côté, l'équipe en haut à droite.

// Le dernier état de combat connu (l'ennemi vaincu reste affiché pendant le résultat)
function battleState() {
  const s = X.game.state;
  const run = s.run;
  if (run.combat) { X.lastCombat = JSON.parse(JSON.stringify(run.combat)); return run.combat; }
  return X.lastCombat || { enemies: [], turn: 0, target: 0 };
}

const myHero = (run, i) => run.party[i] && (X.mode === 'solo' || run.party[i].owner === X.game.me.uid);
const curOutcome = () => { const t = X.game.state.turn; return t && t.phase === 'result' ? t.outcome : null; };

function heroesHtml() {
  const s = X.game.state;
  const run = s.run;
  const c = battleState();
  const t = s.turn;
  const o = curOutcome();
  const aim = X.aim;
  const ord = Exp.order(run);
  const moves = (run.combat && run.combat.moves) || [];
  return ord.map((i, place) => {
    const h = run.party[i];
    const active = o ? o.actor === i : run.combat && c.turn === i && !h.ko;
    const hurt = o && o.attacks.filter(a => a.hero === i);
    const acted = o && o.actor === i && t.ok && o.hits && o.hits.length;
    const pose = acted ? 'right' : hurt && hurt.some(a => a.taken) ? 'wrong' : '';
    const fx = [];
    if (o && o.cheer === i) fx.push('<span class="pop good">Encouragé !</span>');
    if (hurt) for (const a of hurt) fx.push(a.dodged ? `<span class="pop good">Esquive ! -${a.taken}</span>` : a.guarded ? '<span class="pop good">Aucun dégât</span>' : `<span class="pop hurt">-${a.taken}</span>`);
    if (o) for (const k of o.ticks || []) if (k.hero === i) fx.push(`<span class="pop hurt">-${k.dmg}</span>`);
    if (o && o.actor === i && o.heal) fx.push(`<span class="pop good">+${o.heal}</span>`);
    const u = h.profile.ultime;
    const ready = Exp.canUlt(run, i);
    const mine = myHero(run, i);
    const res = t && t.phase === 'result' && t.results && !h.away ? t.results[h.owner] || (X.mode === 'solo' ? Object.values(t.results)[0] : null) : null;
    const answered = t && t.phase === 'play' && t.answered && t.answered[h.owner] && X.mode === 'room';
    // réponse validée, affichée dès l'envoi (la sienne : ce qu'on vient de valider)
    const said = t && t.phase === 'play' && !h.away ? (h.owner === X.game.me.uid && t.myAnswer ? t.myAnswer : typeof (t.answered || {})[h.owner] === 'string' ? t.answered[h.owner] : '') : '';
    // si quelqu'un a trouvé, c'est la réussite qui compte : les autres réponses passent au second plan
    const guessCls = res ? (res.ok ? 'good' : t.ok ? 'dim' : 'bad') : 'sent';
    const aimable = aim && aim.kind === 'allie' && !h.ko && !(aim.notSelf && aim.hero === i);
    const shieldPct = h.shield ? Math.min(100, (h.shield / h.maxHp) * 100) : 0;
    // ennemis qui visent ce héros (annoncé sur leur carte) ; menace : l'un d'eux frappe au prochain raté
    const foes = h.ko ? [] : (c.enemies || []).filter(e => e.hp > 0 && (e.vise === i || e.vise === -2));
    const threat = foes.some(e => e.cd <= 1);
    return `<div class="nx-unit hero ${active ? 'active' : ''} ${h.ko ? 'ko' : ''} ${h.away ? 'away' : ''} ${aimable ? 'aimable' : ''} ${threat ? 'threat' : ''} ${hurt && hurt.some(a => a.taken) ? 'shake' : ''}" data-i="${i}" ${aimable ? `data-aim="${i}"` : ''}>
      ${res ? `<div class="nx-guess ${guessCls}" title="${esc(res.text || 'Pas de réponse')}"><span>${res.text ? esc(res.text) : '<em>Pas de réponse</em>'}</span></div>` : said ? `<div class="nx-guess sent" title="${esc(said)}"><span>${esc(said)}</span></div>` : ''}
      <div class="nx-card">
        ${heroArt(h.key, pose, 150)}
        ${foes.length ? `<span class="nx-visedby ${threat ? 'soon' : ''}" title="Visé par : ${esc(foes.map(e => e.name).join(', '))}${threat ? ' (attaque au prochain extrait raté)' : ''}">⚔ ${foes.length > 1 ? `×${foes.length}` : 'visé'}</span>` : ''}
        <div class="pops">${fx.join('')}</div>
        ${answered && !said ? '<span class="nx-flag good">✓</span>' : ''}
        ${(h.items || []).length ? `<div class="nx-items">${itemIcons(h, 'relic sm')}</div>` : ''}
        ${u ? `<button class="nx-abilbtn ${ready ? 'ready' : ''}" ${ready && mine && !h.ko ? `data-ult="${i}"` : 'disabled'} title="${esc(u.nom)} : ${esc(u.desc)}${h.cd > 0 ? ` (prête dans ${h.cd} tour${h.cd > 1 ? 's' : ''})` : ''}">${ultImg(u)}${h.cd > 0 ? `<b>${h.cd}</b>` : ''}</button>` : ''}
        ${buffsHtml(h)}
      </div>
      <div class="nx-plate">
        <span class="nx-head">${heroArt(h.key, 'head', 30)}</span>
        <span class="nx-hp"><b>${h.away ? 'Au bord du ring' : h.ko ? 'KO' : h.hp}</b>${h.shield ? `<em>+${h.shield}</em>` : ''}</span>
        <span class="nx-name">${esc(heroLabel(h))}</span>
        <i class="nx-bar" style="width:${(h.hp / h.maxHp) * 100}%"></i>
        ${shieldPct ? `<i class="nx-bar shield" style="width:${shieldPct}%"></i>` : ''}
      </div>
      <div class="nx-sub">${run.combat && mine && !h.ko && !Exp.hasBuff(h, 'entrave') ? `<button class="nx-move" data-move="${i}" data-dir="-1" ${place > 0 ? '' : 'disabled'} title="Échanger sa place avec le héros devant (à la fin du tour)">◀</button>` : ''}
        ${moves.some(m => m.a === i || m.b === i) ? `<button class="nx-move on" data-move="${i}" data-dir="0" title="Annuler l'échange">⇄</button>` : ''}
        place ${place + 1} · niv. ${h.profile.level || 1}${heroOwner(h) ? ` · ${esc(heroOwner(h))}` : ''}
        ${run.combat && mine && !h.ko && !Exp.hasBuff(h, 'entrave') ? `<button class="nx-move" data-move="${i}" data-dir="1" ${place < ord.length - 1 ? '' : 'disabled'} title="Échanger sa place avec le héros derrière (à la fin du tour)">▶</button>` : ''}</div>
    </div>`;
  }).join('');
}


// Cible annoncée d'un ennemi : la tête du héros visé (pendant son attaque : celui qu'il frappe)
function viseHtml(run, e, attacks) {
  const hit = (attacks || []).map(a => a.hero).filter(x => x >= 0);
  const list = hit.length ? [...new Set(hit)] : e.vise === -2 ? 'all' : e.vise >= 0 ? [e.vise] : [];
  if (list === 'all') return `<span class="nx-vise ${e.cd <= 1 ? 'soon' : ''}" title="Vise toute l'équipe">➜ Toute l'équipe</span>`;
  if (!list.length) return '';
  const hs = list.map(k => run.party[k]).filter(Boolean);
  return `<span class="nx-vise ${hit.length || e.cd <= 1 ? 'soon' : ''}" title="${hit.length ? 'Frappe' : 'Vise'} ${esc(hs.map(heroLabel).join(', '))}">➜ ${hs.map(h => heroArt(h.key, 'head', 22)).join('')}${hs.length === 1 ? ` ${esc(heroLabel(hs[0]))}` : ''}</span>`;
}

function foesHtml() {
  const s = X.game.state;
  const run = s.run;
  const c = battleState();
  const t = s.turn;
  const o = curOutcome();
  const aim = X.aim;
  const canTarget = run.combat && (X.game.isHost || myHero(run, c.turn) || (aim && aim.kind === 'ennemi'));
  return c.enemies.map((e, i) => {
    const dead = e.hp <= 0;
    const hit = o && (o.hits || []).find(x => x.enemy === i);
    const attacking = o && o.attacks.some(a => a.enemy === i && !a.stunned);
    const pose = dead ? 'vaincu' : attacking ? 'attaque' : e.cd <= 1 ? 'pret' : 'base';
    const ticks = o ? (o.ticks || []).filter(k => k.enemy === i) : [];
    return `<button class="nx-unit foe ${e.kind} ${dead ? 'dead' : ''} ${c.target === i && !dead ? 'target' : ''} ${hit ? 'hit' : ''} ${attacking ? 'lunge' : ''}" data-i="${i}" ${canTarget && !dead ? '' : 'disabled'} title="${esc(Exp.TRAITS[e.trait] || e.name)}">
      <div class="nx-card">${enemyArt(e, pose)}${dead ? '' : viseHtml(run, e, o && o.attacks.filter(a => a.enemy === i && !a.stunned))}<div class="pops">${hit ? `<span class="pop dmg">-${hit.dealt}${hit.crit ? ' ⚡' : ''}</span>` : ''}${ticks.map(k => `<span class="pop dmg">-${k.dmg}</span>`).join('')}</div>${dead ? '' : buffsHtml(e)}</div>
      <div class="nx-plate">
        <span class="nx-head enemy">${dead ? '✕' : `<b class="nx-cd ${e.cd <= 1 ? 'soon' : ''}" title="Attaque après ${e.cd} extrait${e.cd > 1 ? 's' : ''} raté${e.cd > 1 ? 's' : ''}">${e.cd}</b>`}</span>
        <span class="nx-hp"><b>${dead ? 0 : e.hp}</b></span>
        <span class="nx-name">${esc(e.name)}</span>
        <i class="nx-bar foe" style="width:${(e.hp / e.maxHp) * 100}%"></i>
      </div>
      <div class="nx-sub">${e.kind === 'boss' ? 'Boss · ' : e.kind === 'elite' ? 'Élite · ' : ''}ATK ${e.atk} · DEF ${e.def}</div>
    </button>`;
  }).join('');
}

// Ordre des prochains tours (têtes des héros encore debout)
function orderHtml() {
  const run = X.game.state.run;
  const c = battleState();
  const ord = Exp.order(run);
  const n = ord.length;
  const at = Math.max(0, ord.indexOf(c.turn));
  const out = [];
  for (let k = 0; k < n && out.length < 4; k++) {
    const i = ord[(at + k) % n];
    const h = run.party[i];
    if (h && !h.ko) out.push(`<span class="nx-ord ${k === 0 ? 'now' : ''}" title="${esc(heroLabel(h))}">${heroArt(h.key, 'head', 30)}</span>`);
  }
  return out.join('');
}

// Équipe en haut à droite : nom, objets portés
function partyHtml() {
  const run = X.game.state.run;
  return run.party.map(h => `<div class="nx-pl ${h.ko ? 'ko' : ''}">
    <div class="nx-pl-bar"><b>${esc(heroLabel(h))}</b><span>${(h.items || []).length ? itemIcons(h, 'relic sm') : 'Aucun objet'}</span></div>
    <span class="nx-pl-ico">${heroArt(h.key, 'head', 34)}</span>
  </div>`).join('');
}

// Petit encadré à gauche : le générique précédent
function prevHtml() {
  const p = X.prevClip;
  if (!p) return '<div class="nx-q">?</div>';
  return `${p.cover ? `<img src="${esc(p.cover)}" alt="">` : '<div class="nx-q">?</div>'}<div class="nx-prev-t">${esc(p.title)}</div>`;
}

function xStageHtml() {
  const g = X.game;
  const s = g.state;
  const run = s.run;
  const t = s.turn;
  const c = battleState();
  const actor = run.party[c.turn];
  if (!t || t.phase === 'loading') {
    return `<div class="nx-loading">${s.message ? esc(s.message) : t ? 'Chargement…' : `${c.ambush ? 'Embuscade ! ' : ''}${c.enemies.map(e => esc(e.name)).join(', ')}`}</div>`;
  }
  if (t.phase === 'play') {
    return `
      <div class="turn-label">Tour de <b>${esc(heroLabel(actor))}</b>${heroOwner(actor) ? ` (${esc(heroOwner(actor))})` : ''}${run.combat && c.enemies[c.target] ? ` · cible : ${esc(c.enemies[c.target].name)}` : ''}</div>
      <div class="timer small"><svg viewBox="0 0 100 100"><defs><linearGradient id="tgrad"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--cyan)"/></linearGradient></defs>
        <circle class="track" cx="50" cy="50" r="44"/><circle class="bar" id="tbar" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg>
        <div class="num" id="tnum">${t.duration}</div></div>
      <div class="eq">${'<span></span>'.repeat(7)}</div>
      ${t.hints && t.hints.length ? `<div class="pills" style="margin:0">${t.hints.map(h => `<span class="pill">${esc(h)}</span>`).join('')}</div>` : ''}`;
  }
  const o = t.outcome || { attacks: [] };
  const info = t.info || {};
  const th = info.theme || {};
  const who = h => heroLabel(h) || 'Le héros';
  const a = run.party[o.actor];
  const foe = c.enemies[o.target];
  const bn = id => (Exp.BUFFS[id] || {}).nom || id;
  let verdict;
  if (o.crashed) verdict = `${esc(who(a))} : Crash, son action est perdue`;
  else if (o.cheer >= 0) verdict = `${esc(who(a))} encourage ${esc(who(run.party[o.cheer]))} : toutes ses stats montent`;
  else if (t.ok && (o.hits || []).length > 1) verdict = `${esc(who(a))} touche tous les ennemis : -${o.dealt}${o.crit ? ' (critique !)' : ''}`;
  else if (t.ok) verdict = `${esc(who(a))} attaque ${foe ? esc(foe.name) : "l'ennemi"} : -${o.dealt}${o.crit ? ' (critique !)' : ''}${o.killed && foe ? ' · vaincu !' : ''}`;
  else if (!o.attacks.length) verdict = 'Raté… les comptes à rebours baissent';
  else verdict = 'Raté…';
  const hits = o.attacks.map(x => {
    const e = c.enemies[x.enemy];
    if (x.stunned) return `<div class="small">${esc(e ? e.name : '?')} : perd son attaque</div>`;
    const h = run.party[x.hero];
    return `<div class="small">${esc(e ? e.name : '?')} → ${esc(who(h))} : ${x.guarded ? 'aucun dégât' : `-${x.taken}${x.dodged ? ' (esquive : moitié des dégâts)' : ''}${x.weak.length ? ' (point faible)' : ''}${x.ko ? ' · KO !' : ''}`}${x.buff ? ` · +${esc(bn(x.buff))}` : ''}${x.debuff ? ` · ${esc(bn(x.debuff))}` : ''}</div>`;
  }).join('') + (o.ticks || []).map(k => `<div class="small">${esc(bn(k.buff))} : -${k.dmg} à ${esc(k.hero != null ? who(run.party[k.hero]) : (c.enemies[k.enemy] || {}).name || '?')}</div>`).join('');
  const fx = [];
  if (o.strong && o.strong.length) fx.push(`<span class="fx good">+${o.strong.length * 20} % : ${esc(o.strong.map(Wardrobe.genreName).join(', '))}</span>`);
  if (o.debuff) fx.push(`<span class="fx bad">Critique : ${esc(bn(o.debuff))}</span>`);
  if (o.buff) fx.push(`<span class="fx good">${esc(bn(o.buff))}</span>`);
  if (o.plunder) fx.push(`<span class="fx good">Pillage : +${o.plunder} pts</span>`);
  return `<div class="nx-result">
      ${info.cover ? `<img src="${esc(info.cover)}" alt="">` : ''}
      <div>
        <div class="verdict ${t.ok ? 'ok' : 'ko'}">${verdict}</div>
        ${fx.length ? `<div class="fxs">${fx.join('')}</div>` : ''}
        ${hits ? `<div class="hits">${hits}</div>` : ''}
        <div class="song">${esc(Quiz.themeLabel(th))} · <b>« ${esc(th.song || '')} »</b>${(th.artists || []).length ? ` — ${esc(th.artists.map(x => x.name).join(', '))}` : ''}</div>
        <div class="pills">${(info.genres || []).map(x => `<span class="pill gpill">${esc(Wardrobe.genreName(x))}</span>`).join('')}${franchisePill(info)}</div>
      </div></div>`;
}

// Barre de réponse sous le grand encadré
function xAnswerHtml() {
  const g = X.game;
  const s = g.state;
  const run = s.run;
  const t = s.turn;
  const c = battleState();
  if (t && t.phase === 'play') {
    return `<div class="answer-box nx-answer"><div class="sugg hidden" id="sugg"></div><input id="answer" placeholder="Nom de l'animé" autocomplete="off" spellcheck="false" value="${esc(t.myAnswer || '')}"></div>
      <div class="nx-actions"><span class="muted small" id="sent">${t.myAnswer ? `Réponse : <b>${esc(t.myAnswer)}</b>${X.mode === 'room' ? ' (modifiable)' : ''}` : X.mode === 'room' ? 'Tout le monde répond.' : ''}</span><span class="grow"></span>
        ${X.aim ? `<span class="nx-aimtip">Choisis ${X.aim.kind === 'allie' ? 'un allié' : 'un ennemi'} pour ${esc(run.party[X.aim.hero].profile.ultime.nom)} <button class="btn ghost small-btn" id="aimCancel">Annuler</button></span>` : ''}
        <button class="btn ghost small-btn" id="skip">Je ne sais pas</button></div>`;
  }
  if (t && t.phase === 'result') {
    const o = t.outcome || {};
    const last = o.win || o.dead || !run.combat;
    const canNext = X.mode === 'solo' || g.isHost;
    return `<div class="nx-answer done">${X.mode === 'solo' && t.myAnswer ? `Ta réponse : <b>${esc(t.myAnswer)}</b>` : '&nbsp;'}</div>
      <div class="nx-actions"><span class="grow"></span>${canNext ? `<button class="btn primary small-btn" id="cont">${o.dead ? 'Voir le bilan' : last ? 'Continuer' : 'Extrait suivant'}</button>` : '<span class="muted small">Extrait suivant dans un instant…</span>'}</div>`;
  }
  return '<div class="nx-answer done muted">Nom de l\'animé</div>';
}

// Boutique de Fuwagi ouverte pendant le combat : objets à acheter en fragments
function fuwagiHtml() {
  const run = X.game.state.run;
  const c = run.combat;
  if (!c || !c.fuwagi || !(myHero(run, c.fuwagi.hero) || X.game.isHost)) return '';
  const price = Exp.fuwagiPrice(run);
  const frag = run.fragments || 0;
  return `<div class="nx-fuwagi"><b>Boutique de Fuwagi</b> <span class="muted small">💠 ${frag} · ${price} l'objet</span>
    <div class="nx-fuwagi-items">${Exp.FUWAGI.map(it => `<button class="nx-fuwagi-it" data-fbuy="${it.id}" ${frag >= price && (it.id !== 'phenix' || run.party.some(h => h.ko)) ? '' : 'disabled'} title="${esc(it.nom)} : ${esc(it.desc)}">${nxImg(it.icone, it.nom)}</button>`).join('')}</div>
    <button class="btn ghost small-btn" id="fuwagiClose">Fermer</button></div>`;
}

function xBattle() {
  const g = X.game;
  const run = g.state.run;
  const c = battleState();
  const t = g.state.turn;
  const title = t && t.phase === 'result' && t.info ? mainTitle(t.info.titles) : '?';
  view.innerHTML = `<div class="nexus ${c.kind || ''}">
    <div class="nx-top-left"><button class="nx-exit" id="nxExit">${X.mode === 'solo' ? 'Quitter' : 'Quitter la room'}</button><span class="nx-floor">${esc(floorLabel(run))} · ${run.score} pts · 💠 ${run.fragments || 0}${X.mode === 'room' ? ` · ${esc(X.code)}` : ''}</span></div>
    <div class="nx-party" id="nxParty">${partyHtml()}</div>
    <div class="nx-center">
      <div class="nx-title">${esc(title)}</div>
      <div class="nx-row">
        <div class="nx-prev">${prevHtml()}</div>
        <div class="nx-screen" id="bStage">${xStageHtml()}</div>
        <div class="nx-order" id="nxOrder">${orderHtml()}</div>
      </div>
      <div class="nx-answer-wrap" id="nxAnswer">${xAnswerHtml()}</div>
      <div id="nxFuwagi">${fuwagiHtml()}</div>
      <div class="nx-attrib">Extraits : <button class="link" id="atLink">AnimeThemes.moe</button> · génériques ${esc(Quiz.LEVEL_NAMES[(t && t.level) || c.level] || '').toLowerCase()}s</div>
    </div>
    <div class="nx-field">
      <div class="nx-foes" id="bFoes">${foesHtml()}</div>
      <div class="nx-ring"></div>
      <div class="nx-heroes" id="bHeroes">${heroesHtml()}</div>
    </div>
  </div>`;
  $('#atLink').onclick = () => api.openExternal('https://animethemes.moe/');
  $('#nxExit').onclick = () => {
    if (X.mode === 'room' && !confirm('Quitter la room ?')) return;
    xLeave();
  };
  xBindBattle();
  if (t && t.phase === 'play') xBindPlay();
  if (t && t.phase === 'result' && t.info) X.prevClip = { title: mainTitle(t.info.titles), cover: t.info.cover || '' };
  setPresence({ details: X.mode === 'room' ? 'Expédition en room' : 'Expédition', state: `Étage ${run.floor} · combat`, ...(X.mode === 'room' ? { join: { secret: 'EXP-' + X.code } } : {}) });
}

// Mise à jour sans toucher à la saisie (réponses des autres, ultime, cible)
function xUpdateBattle() {
  const h = $('#bHeroes'), f = $('#bFoes'), o = $('#nxOrder'), p = $('#nxParty');
  if (h) h.innerHTML = heroesHtml();
  if (f) f.innerHTML = foesHtml();
  if (o) o.innerHTML = orderHtml();
  if (p) p.innerHTML = partyHtml();
  const fw = $('#nxFuwagi');
  if (fw) fw.innerHTML = fuwagiHtml();
  const t = X.game.state.turn;
  if (t && t.phase === 'loading' && X.game.state.message) { const l = view.querySelector('.nx-loading'); if (l) l.textContent = X.game.state.message; }
  xBindBattle();
}

function xBindBattle() {
  const g = X.game;
  view.querySelectorAll('.nx-unit.foe:not([disabled])').forEach(b => {
    b.onclick = () => {
      if (X.aim && X.aim.kind === 'ennemi') { const a = X.aim; X.aim = null; g.act('ult', { hero: a.hero, target: +b.dataset.i, kind: 'ennemi' }); return xUpdateBattle(); }
      g.act('target', { i: +b.dataset.i });
    };
  });
  view.querySelectorAll('[data-aim]').forEach(b => { b.onclick = () => { const a = X.aim; X.aim = null; if (a) g.act('ult', { hero: a.hero, target: +b.dataset.aim, kind: 'allie' }); xUpdateBattle(); }; });
  // capacité : tout de suite, ou après avoir choisi un allié (Grâce de l'ange, Cadeau…) ou un ennemi
  view.querySelectorAll('[data-ult]').forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      const i = +b.dataset.ult;
      const u = g.state.run.party[i].profile.ultime;
      const alive = g.state.run.party.filter(x => !x.ko).length;
      const notSelf = ['metamorphose', 'manoeuvre', 'encouragements'].includes(u.type);
      if (u.cible === 'allie' && alive > (notSelf ? 1 : 0) && !(alive === 1 && !notSelf)) { X.aim = X.aim && X.aim.hero === i ? null : { hero: i, kind: 'allie', notSelf }; return xUpdateBattle(); }
      if (u.cible === 'ennemi' && (g.state.run.combat || { enemies: [] }).enemies.filter(x => x.hp > 0).length > 1) { X.aim = X.aim && X.aim.hero === i ? null : { hero: i, kind: 'ennemi' }; return xUpdateBattle(); }
      X.aim = null;
      g.act('ult', { hero: i });
    };
  });
  view.querySelectorAll('[data-move]').forEach(b => { b.onclick = e => { e.stopPropagation(); g.act('move', { hero: +b.dataset.move, dir: +b.dataset.dir }); }; });
  view.querySelectorAll('[data-fbuy]').forEach(b => {
    b.onclick = () => {
      const run = g.state.run;
      const c = run.combat;
      // cible : l'ennemi visé pour la bombe, sinon l'allié le plus blessé (ou KO pour la plume)
      const t = b.dataset.fbuy === 'bombe' ? c.target : b.dataset.fbuy === 'phenix' ? run.party.findIndex(h => h.ko) : Exp.defaultTarget(run, c.fuwagi.hero, 'allie');
      g.act('fuwagi-buy', { id: b.dataset.fbuy, target: t });
    };
  });
  const fc = $('#fuwagiClose');
  if (fc) fc.onclick = () => g.act('fuwagi-close');
  const ac = $('#aimCancel');
  if (ac) ac.onclick = () => { X.aim = null; xUpdateBattle(); };
  const cont = $('#cont');
  if (cont) cont.onclick = () => { cont.disabled = true; g.act('next'); };
}

function xGo(t) {
  X.key = '';
  xRender();
  Clip.play(t.audio.start, t.duration + 0.5);
}

function xBindPlay() {
  const g = X.game;
  const t = g.state.turn;
  const dur = t.duration;
  const input = $('#answer');
  const gs = bindGuess(input, $('#sugg'), text => {
    g.answer(text);
    const sent = $('#sent');
    if (sent) sent.innerHTML = `Réponse : <b>${esc(text)}</b>${X.mode === 'room' ? ' (modifiable)' : ''}`;
  });
  $('#skip').onclick = () => g.skip();
  setTimeout(() => { if (input) input.focus(); }, 30);
  clearInterval(X.tick);
  X.tick = setInterval(() => {
    const cur = g.state.turn;
    if (!cur || cur !== t || cur.phase !== 'play') return clearInterval(X.tick);
    const left = Math.max(0, dur * 1000 - (Date.now() - t.startedAt));
    const n = $('#tnum'), b = $('#tbar');
    if (n) n.textContent = Math.ceil(left / 1000);
    if (b) b.setAttribute('stroke-dashoffset', String(276.5 * (1 - left / (dur * 1000))));
    if (!left) {
      clearInterval(X.tick);
      gs.close();
      const i = $('#answer');
      const v = i && i.value.trim();
      if (v && v !== t.myAnswer) g.answer(v);
    }
  }, 150);
}

/* ------------------------------------- Fin ------------------------------------- */
function xEnd() {
  X.key = 'end';
  const { run, record } = X.ended;
  const s = run.stats;
  view.innerHTML = `<div class="page exp">
    <div class="card exp-panel">
      <div class="big-ico">${run.won ? '🏆' : '💫'}</div>
      <h2>${run.won || (run.mode === 'infini' && run.cleared) ? 'Expédition réussie !' : run.party.every(h => h.ko) ? 'Expédition terminée' : 'Expédition abandonnée'}</h2>
      <p>${!run.mode || run.mode === 'ancien' ? (run.won ? 'Votre équipe a vaincu les trois boss.' : `L'équipe est allée jusqu'à l'étage ${run.floor}.`) : run.cleared ? `${run.cleared > 1 ? `${run.cleared} étages finis` : `Étage ${run.floor} fini`} en ${esc((Exp.RATINGS[run.rating] || {}).name || '')} : l'étage ${(run.startFloor || 1) + run.cleared} est débloqué.` : `L'équipe est tombée à l'étage ${run.floor} (${esc((Exp.RATINGS[run.rating] || {}).name || '')}).`}</p>
      <div class="end-team">${run.party.map(h => `<div class="room-hero">${heroArt(h.key, run.won ? 'right' : h.ko ? 'wrong' : '', 56)}<div><b>${esc(heroLabel(h))}</b><div class="muted small">${heroOwner(h) ? `${esc(heroOwner(h))} · ` : ''}${h.ko ? 'KO' : `${h.hp} / ${h.maxHp} PV`}</div></div></div>`).join('')}</div>
      <div style="font-size:44px;font-weight:900;margin:6px 0">${run.score} pts</div>
      ${record ? '<div class="tag">Nouveau record !</div>' : ''}
      <div class="facts" style="margin-top:18px">
        <div class="fact"><b>${s.defeated}</b><span>ennemis vaincus</span></div>
        <div class="fact"><b>${s.correct} / ${s.answered}</b><span>extraits trouvés</span></div>
        <div class="fact"><b>${s.damage}</b><span>dégâts infligés</span></div>
      </div>
      ${X.ended.levels && X.ended.levels.length ? `<div class="xp-gains">${X.ended.levels.map(l => { const ch = Wardrobe.CHARACTERS[l.char]; return `<span class="pill ${l.after > l.before ? 'good' : ''}">${esc(ch ? ch.name : l.char)} : +${l.gained} XP${l.after > l.before ? ` · niveau ${l.after} !` : ` · niv. ${l.after}`}</span>`; }).join('')}</div>` : ''}
      <div class="actions" style="justify-content:center">
        <button class="btn primary big" id="again">${X.mode === 'room' ? 'Retour à l\'Expédition' : 'Nouvelle expédition'}</button>
        <button class="btn big" id="home">Accueil</button>
      </div>
    </div></div>`;
  $('#again').onclick = () => { X.ended = null; xStop(); xHub(); };
  $('#home').onclick = () => { X.ended = null; xLeave(); };
}
