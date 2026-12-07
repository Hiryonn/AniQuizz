/* global api, ednid, EdnidUI, Quiz, Realtime, Game, LocalRoom */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const player = $('#player');

const S = {
  st: null,          // état venu du processus principal
  account: null,
  dict: [],          // autocomplétion
  dictIds: new Set(),
  game: null,
  mode: null,        // solo | salon
  code: '',
  draft: null,       // réglages de la prochaine partie
};

const ICONS = {
  solo: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3a9 9 0 0 0-9 9v5a3 3 0 0 0 3 3h1a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1H5a7 7 0 0 1 14 0h-2a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1a3 3 0 0 0 3-3v-5a9 9 0 0 0-9-9z"/></svg>',
  create: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-3.3 0-7 1.6-7 4v2h11.3A6 6 0 0 1 13 17c0-1.4.5-2.7 1.3-3.7A13 13 0 0 0 9 13zm10-1h-2v3h-3v2h3v3h2v-3h3v-2h-3z"/></svg>',
  daily: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 2v2H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zm-2 7h14v10H5zm7 1.5v4.55A2.5 2.5 0 1 0 13.5 17v-4.5H16v-2z"/></svg>',
  exp: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M14 6l-3.75 5 2.85 3.8-1.6 1.2C9.81 13.75 7 10 7 10l-6 8h22z"/></svg>',
  join: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M10 17l1.4 1.4L17.8 12l-6.4-6.4L10 7l4 4H3v2h11zm9-14h-7v2h7v14h-7v2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/></svg>',
};

// Illustration téléchargée à la demande (aqart:) indisponible, ex. hors ligne : on la masque
// au lieu d'afficher une image cassée ; elle reviendra au prochain affichage.
document.addEventListener('error', e => {
  const el = e.target;
  if (el && el.tagName === 'IMG' && /^aqart:/.test(el.getAttribute('src') || '')) el.style.visibility = 'hidden';
}, true);

function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('hidden'), ms);
}

// Succès débloqué : petite bannière, l'une après l'autre
const TIERS = { bronze: 'Bronze', argent: 'Argent', or: 'Or', platine: 'Platine' };
function showSucces(a) {
  showSucces.queue = (showSucces.queue || []).concat(a);
  if (showSucces.busy) return;
  const next = () => {
    const x = showSucces.queue.shift();
    if (!x) { showSucces.busy = false; return; }
    showSucces.busy = true;
    const el = document.createElement('div');
    el.className = 'succes-pop tier-' + (TIERS[x.tier] ? x.tier : 'bronze');
    el.innerHTML = `<div class="succes-medal">🏆</div><div><div class="succes-kicker">Succès débloqué · ${esc(TIERS[x.tier] || 'Bronze')}</div><div class="succes-name">${esc(x.name)}</div><div class="succes-desc">${esc(x.description || '')}</div></div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => { el.remove(); next(); }, 400); }, 4200);
  };
  next();
}

function avatarHtml(name, url, key) {
  let h = 0;
  for (const c of String(key || name)) h = (h * 31 + c.charCodeAt(0)) % 360;
  if (url) return `<span class="avatar"><img src="${esc(url)}" alt=""></span>`;
  return `<span class="avatar" style="background:hsl(${h} 45% 42%)">${esc(String(name || '?')[0].toUpperCase())}</span>`;
}

const mainTitle = t => (t && (t.fr || t.english || t.romaji)) || '';
function altTitles(t) {
  const m = mainTitle(t);
  return [t.romaji, t.english].filter((x, i, a) => x && x !== m && a.indexOf(x) === i);
}

function me() {
  const u = S.account && S.account.signedIn && S.account.user;
  if (u) return { uid: u.id, name: u.displayName || u.username || 'Joueur', avatar: u.avatarUrl || '' };
  return { uid: 'moi', name: (S.st && S.st.settings.name) || 'Toi', avatar: '' };
}

function setPresence(a) { if (window.ednid) ednid.presence(a).catch(() => {}); }

/* ------------------------------- Autocomplétion ------------------------------- */
function addToDict(animes) {
  let added = false;
  for (const a of animes) {
    if (!a || !a.id || S.dictIds.has(a.id)) continue;
    S.dictIds.add(a.id);
    added = true;
    S.dictSrc.push(a);
  }
  if (added) S.dict = Quiz.buildDict(S.dictSrc);
}
S.dictSrc = [];
async function loadDict() {
  addToDict(await api.titles());
}

/* ------------------------------------ Accueil ------------------------------------ */
function canSalon() { return !!(S.account && S.account.signedIn); }

async function refreshState() { S.st = await api.getState(); return S.st; }

function catalogueBlock() {
  const c = S.st.catalogue;
  const st = c.state || {};
  const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
  if (!st.ready && !c.playable) {
    return `<div class="note">${st.error ? `Mise à jour impossible : ${esc(st.error)}` : `Préparation du catalogue : ${esc(st.step || 'démarrage')}…`}</div><div class="progress"><i style="width:${pct}%"></i></div>`;
  }
  const busy = st.step && st.step !== 'Prêt' && !st.error;
  return `<div class="facts">
      <div class="fact"><b>${c.playable.toLocaleString('fr-FR')}</b><span>animés jouables</span></div>
      <div class="fact"><b>${c.songs.toLocaleString('fr-FR')}</b><span>openings et endings</span></div>
      <div class="fact"><b>${S.st.seen.count.toLocaleString('fr-FR')}</b><span>animés que tu as vus</span></div>
    </div>
    ${busy ? `<div class="note">Mise à jour : ${esc(st.step)}…</div><div class="progress"><i style="width:${pct}%"></i></div>` : ''}`;
}

function difficultyNote() {
  const c = S.st.community || {};
  if (c.status === 'ok' && c.total) {
    const w = Math.min(100, Math.round((c.total / Quiz.MIN_COMMUNITY) * 100));
    return `Difficulté calculée avec les listes de <b>${c.total}</b> joueur${c.total > 1 ? 's' : ''} AniRate : un animé vu par beaucoup de joueurs est facile, un animé vu par peu de joueurs est difficile.${w < 100 ? ` Tant qu'il y a moins de ${Quiz.MIN_COMMUNITY} joueurs, la popularité des animés compte aussi.` : ''}`;
  }
  if (c.status === 'missing') return 'Difficulté selon la popularité des animés (les statistiques de la communauté AniRate ne sont pas encore installées sur le serveur).';
  if (c.status === 'no-account') return 'Difficulté selon la popularité des animés. Ouvre AniQuizz depuis le launcher Ednid Factory, connecté, pour une difficulté calculée avec les listes des joueurs AniRate.';
  return 'Difficulté selon la popularité des animés.';
}

function seenNote() {
  const s = S.st.seen.sources || {};
  const parts = [];
  if (s.anirate) parts.push(`${s.anirate} dans AniRate`);
  if (s.cloud) parts.push(`${s.cloud} dans ta liste en ligne`);
  if (s.aniwatch) parts.push(`${s.aniwatch} dans AniWatch`);
  if (!parts.length) return 'Aucun animé vu trouvé : note tes animés dans AniRate (Terminé ou En cours) ou regarde-les dans AniWatch pour qu\'AniQuizz tire des génériques que tu connais. En attendant, les parties piochent parmi les animés les plus suivis.';
  return `Animés vus pris dans : ${parts.join(', ')}. Les parties tirent surtout des génériques de ces animés.`;
}

function renderHome() {
  S.view = 'home';
  $('#roomBadge').classList.add('hidden');
  setPresence(null);
  const st = S.st;
  const hist = (st.history || []).slice(0, 6);
  view.innerHTML = `<div class="page">
    <section class="hero">
      <h1>Devine l'animé à son générique</h1>
      <p>Un extrait d'opening ou d'ending, quelques secondes pour trouver l'animé. Seul ou en salon avec tes amis Ednid, sur les animés que vous avez vus.</p>
      <div class="eq">${'<span></span>'.repeat(7)}</div>
    </section>
    <div class="modes">
      <button class="mode" id="goSolo">
        <span class="ico">${ICONS.solo}</span><h3>Partie solo</h3>
        <p>Entraîne-toi sur les génériques des animés de ta liste.</p>
      </button>
      <button class="mode ${canSalon() ? '' : 'disabled'}" id="goCreate">
        <span class="ico">${ICONS.create}</span><h3>Créer un salon</h3>
        <p>${canSalon() ? 'Invite tes amis avec un code : les génériques viennent des listes de tout le salon.' : 'Ouvre AniQuizz depuis le launcher Ednid Factory, connecté à ton compte, pour jouer à plusieurs.'}</p>
      </button>
      <div class="mode ${canSalon() ? '' : 'disabled'}">
        <span class="ico">${ICONS.join}</span><h3>Rejoindre un salon</h3>
        <p>Entre le code donné par l'hôte.</p>
        <div class="join-row">
          <input class="code-input" id="joinCode" maxlength="6" placeholder="CODE" ${canSalon() ? '' : 'disabled'} spellcheck="false">
          <button class="btn primary" id="goJoin" ${canSalon() ? '' : 'disabled'}>Rejoindre</button>
        </div>
      </div>
    </div>
    <div class="modes two">
      <button class="mode feature daily-card" id="goDaily">
        <span class="ico">${ICONS.daily}</span>
        <div><h3>Le générique du jour <span class="tag">n° ${st.daily.number}</span></h3>
        <p>${st.daily.done ? (st.daily.won ? `Trouvé en ${st.daily.tries} essai${st.daily.tries > 1 ? 's' : ''} ! Reviens demain pour le suivant.` : 'Raté aujourd\'hui… Reviens demain pour le suivant.') : 'Le même générique pour tout le monde, six essais : l\'extrait s\'allonge à chaque essai.'}${st.daily.streak ? ` <b>Série : ${st.daily.streak} jour${st.daily.streak > 1 ? 's' : ''}</b>` : ''}</p></div>
      </button>
      <button class="mode feature exp-card" id="goExp">
        <span class="ico">${ICONS.exp}</span>
        <div><h3>Expédition</h3>
        <p>${st.expedition.inRun ? `Expédition en cours : étage ${st.expedition.floor} sur 3. Reprends là où tu t'étais arrêté.` : "Jusqu'à 4 héros, seul ou en room avec tes amis : combats au tour par tour à coups de génériques, atouts, boss."}${st.expedition.best && st.expedition.best.bestScore ? ` <b>Record : ${st.expedition.best.bestScore} pts</b>` : ''}</p></div>
      </button>
    </div>
    <button class="card wr-card" id="goWardrobe">
      <span class="wr-card-art" id="homeAvatar"></span>
      <div><h3>Garde-robe</h3><p class="muted">Habille ton personnage : tenues et coloris s'achètent avec les notes gagnées en jouant.</p></div>
      <span class="grow"></span>
      <div class="wallet">🎵 <b>${(st.wardrobe && st.wardrobe.points) || 0}</b> notes</div>
    </button>
    <div class="cols">
      <div class="card">
        <h2>Catalogue</h2>
        <div id="catBlock">${catalogueBlock()}</div>
        <div class="note">${seenNote()}</div>
        <div class="note">${difficultyNote()}</div>
      </div>
      <div class="card">
        <h2>Dernières parties</h2>
        ${hist.length ? `<div class="history">${hist.map(h => `<div class="row"><span>${h.mode === 'salon' ? `Salon · ${h.rank}<sup>${h.rank === 1 ? 'er' : 'e'}</sup> sur ${h.players}` : h.mode === 'expedition' ? 'Expédition' : 'Solo'}</span><span class="muted">${h.correct} / ${h.rounds} · ${h.points} pts</span></div>`).join('')}</div>` : '<div class="muted">Pas encore de partie : lance-toi !</div>'}
      </div>
    </div>
  </div>`;
  $('#goSolo').onclick = () => renderSetup('solo');
  $('#goDaily').onclick = () => window.openDaily();
  $('#goExp').onclick = () => window.openExpedition();
  $('#goWardrobe').onclick = () => window.openWardrobe();
  if (window.equippedArt) window.equippedArt(64).then(h => { const a = $('#homeAvatar'); if (a) a.innerHTML = h; }).catch(() => {});
  $('#goCreate').onclick = () => canSalon() && createRoom();
  const code = $('#joinCode');
  if (code) {
    code.oninput = () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    code.onkeydown = e => { if (e.key === 'Enter') $('#goJoin').click(); };
  }
  $('#goJoin').onclick = () => {
    const c = code.value.trim();
    if (c.length !== 6) return toast('Le code fait 6 caractères.');
    joinRoom(c);
  };
}

/* ------------------------------ Réglages de partie ------------------------------ */
const OPTS = {
  rounds: [5, 10, 15, 20, 30, 40],
  duration: [10, 15, 20, 25, 30],
  types: [['both', 'Openings et endings'], ['OP', 'Openings'], ['ED', 'Endings']],
  difficulty: [['melange', 'Mélangée'], ['facile', 'Facile'], ['moyen', 'Moyen'], ['difficile', 'Difficile']],
};

function settingsForm(s, editable) {
  const seg = (key, list, fmt) => `<div class="seg ${editable ? '' : 'locked'}" data-key="${key}">${list.map(v => {
    const [val, label] = Array.isArray(v) ? v : [v, fmt ? fmt(v) : v];
    return `<button data-v="${val}" class="${String(s[key]) === String(val) ? 'on' : ''}">${label}</button>`;
  }).join('')}</div>`;
  const disc = Math.round((s.discovery || 0) * 100);
  return `
    <div class="field"><label>Manches</label>${seg('rounds', OPTS.rounds)}</div>
    <div class="field"><label>Durée d'un extrait</label>${seg('duration', OPTS.duration, v => v + ' s')}</div>
    <div class="field"><label>Génériques</label>${seg('types', OPTS.types)}</div>
    <div class="field"><label>Difficulté</label>${seg('difficulty', OPTS.difficulty)}
      <div class="hint">Facile : animés vus par beaucoup de joueurs AniRate. Difficile : animés vus par peu de joueurs.</div></div>
    <div class="field"><label>Découverte</label>
      <div class="range"><input type="range" min="0" max="100" step="10" value="${disc}" data-key="discovery" ${editable ? '' : 'disabled'}><b>${disc} %</b></div>
      <div class="hint">Part des génériques d'animés que personne ${S.mode === 'salon' ? 'dans le salon ' : ''}n'a vus. 0 % : seulement des animés vus par ${S.mode === 'salon' ? 'au moins un joueur présent' : 'toi'}.</div></div>`;
}

function bindSettings(root, s, onChange) {
  root.querySelectorAll('.seg[data-key] button').forEach(b => {
    b.onclick = () => {
      const key = b.parentElement.dataset.key;
      const v = b.dataset.v;
      s[key] = ['rounds', 'duration'].includes(key) ? +v : v;
      b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      onChange(s);
    };
  });
  const r = root.querySelector('input[data-key="discovery"]');
  if (r) r.oninput = () => { s.discovery = +r.value / 100; r.nextElementSibling.textContent = r.value + ' %'; onChange(s); };
}

function renderSetup(mode) {
  S.mode = mode;
  S.view = 'setup';
  const s = S.draft = { ...S.st.settings.last };
  const ready = S.st.catalogue.playable > 0;
  view.innerHTML = `<div class="page"><div class="setup">
    <div class="card"><h2>Partie solo</h2><div id="form">${settingsForm(s, true)}</div></div>
    <div class="card">
      <h2>C'est parti ?</h2>
      <p class="muted" style="line-height:1.5">${S.st.seen.count ? `Les génériques viennent surtout des <b>${S.st.seen.count}</b> animés que tu as vus.` : 'Aucun animé vu trouvé : les génériques viennent des animés les plus suivis.'}</p>
      <p class="muted" style="line-height:1.5">Extraits : génériques lus en ligne depuis AnimeThemes.moe.</p>
      <div class="actions" style="justify-content:stretch;flex-direction:column">
        <button class="btn primary big" id="start" ${ready ? '' : 'disabled'}>${ready ? 'Lancer la partie' : 'Catalogue en préparation…'}</button>
        <button class="btn ghost" id="back">Retour</button>
      </div>
    </div></div></div>`;
  bindSettings($('#form'), s, () => api.setSettings({ last: s }));
  $('#back').onclick = renderHome;
  $('#start').onclick = () => startSolo(s);
}

/* ------------------------------------ Parties ------------------------------------ */
async function startSolo(settings) {
  S.mode = 'solo';
  S.code = '';
  await api.setSettings({ last: settings });
  const m = me();
  const seenIds = await api.seenIds();
  const game = new Game({ room: new LocalRoom(m.uid), me: m, host: true, api, seen: seenIds, mode: 'solo' });
  attachGame(game);
  await game.start(settings);
  renderGame();
  game.run().catch(e => { console.error(e); toast('Erreur : ' + e.message); });
}

async function openRoom(code, host) {
  const cfg = await api.supabase();
  if (!cfg) { toast('Connecte-toi au launcher Ednid Factory pour jouer en salon.'); return; }
  const m = me();
  const room = new Realtime.RealtimeRoom({ url: cfg.url, anonKey: cfg.anonKey, accessToken: cfg.accessToken, topic: 'aniquizz:' + code, key: m.uid });
  S.mode = 'salon';
  S.code = code;
  const seenIds = await api.seenIds();
  const game = new Game({ room, me: m, host, api, seen: seenIds, mode: 'salon' });
  attachGame(game);
  view.innerHTML = '<div class="page"><div class="empty"><div class="spinner" style="margin:0 auto 14px"></div>Connexion au salon…</div></div>';
  try {
    await game.start(host ? { ...S.st.settings.last } : null);
  } catch (e) {
    toast(e.message);
    S.game = null;
    return renderHome();
  }
  $('#roomBadge').textContent = code;
  $('#roomBadge').classList.remove('hidden');
  renderLobby();
}
function createRoom() { return openRoom(Realtime.roomCode(), true); }
function joinRoom(code) { return openRoom(String(code).toUpperCase(), false); }

function leaveGame() {
  stopAudio(true);
  if (S.game) { S.game.leave(); S.game = null; }
  api.gameActive(false);
  clearInterval(S.tick);
  S.code = '';
  refreshState().then(renderHome);
}

function attachGame(game) {
  if (S.game) S.game.leave();
  S.game = game;
  game.on('change', () => onGameChange());
  game.on('dict', items => addToDict(items.map(([id, label, ...all]) => ({ id, label, all }))));
  game.on('prepare', round => prepareAudio(round));
  game.on('go', round => goAudio(round));
  game.on('end', standings => {
    fadeOut();
    const mine = standings.findIndex(x => x.uid === game.me.uid);
    const s = standings[mine];
    if (s) api.finished({ mode: game.mode, rounds: game.state.history.length, correct: s.correct, points: s.points, rank: mine + 1, players: standings.length }).then(r => window.notesToast && window.notesToast(r));
  });
}

let lastKey = '';
function onGameChange() {
  const g = S.game;
  if (!g) return;
  const s = g.state;
  if (s.phase === 'closed') {
    toast(s.message || 'Salon fermé.');
    S.game = null;
    stopAudio(true);
    return refreshState().then(renderHome);
  }
  if (s.phase === 'lobby') {
    if (g.mode === 'solo' || !S.code) return; // solo : la partie démarre tout de suite
    if (S.view !== 'lobby') renderLobby(); else updateLobby();
    return;
  }
  if (s.phase === 'end') {
    if (S.view !== 'end') renderEnd();
    return;
  }
  const key = `${s.phase}:${s.round ? s.round.i : 0}`;
  if (S.view !== 'game' || key !== lastKey) { lastKey = key; renderGame(); }
  else updateGame();
}

/* ------------------------------------ Salon ------------------------------------ */
function renderLobby() {
  S.view = 'lobby';
  const g = S.game;
  const s = g.state;
  const host = g.isHost;
  const st = s.settings || { ...S.st.settings.last };
  view.innerHTML = `<div class="page"><div class="setup">
    <div class="card"><h2>Réglages du salon ${host ? '' : '<span class="muted small">(choisis par l\'hôte)</span>'}</h2><div id="form">${s.settings || host ? settingsForm(st, host) : '<div class="muted">En attente de l\'hôte…</div>'}</div></div>
    <div class="card">
      <h2>Code du salon</h2>
      <div class="code-big">${esc(S.code)}</div>
      <p class="muted small" style="line-height:1.5">Donne ce code à tes amis. Ils peuvent aussi cliquer sur « Rejoindre » sur ton activité dans le launcher.</p>
      <h2 style="margin-top:20px">Joueurs</h2>
      <div class="players" id="players"></div>
      <p class="muted small" style="line-height:1.5;margin-top:12px">Les génériques viennent des animés vus par au moins un joueur présent (AniRate et AniWatch). La liste de tes animés vus est envoyée à l'hôte pour le tirage, sans être affichée.</p>
      <div class="actions" style="justify-content:stretch;flex-direction:column">
        ${host ? '<button class="btn primary big" id="start">Lancer la partie</button>' : '<div class="muted" style="text-align:center">L\'hôte lancera la partie.</div>'}
        <button class="btn ghost" id="leave">Quitter le salon</button>
      </div>
    </div></div></div>`;
  if (host) {
    bindSettings($('#form'), st, ns => { api.setSettings({ last: ns }); g.setSettings({ ...ns }); });
    $('#start').onclick = () => {
      if (!S.st.catalogue.playable) return toast('Le catalogue est encore en préparation.');
      g.run().catch(e => { console.error(e); toast('Erreur : ' + e.message); });
    };
  }
  $('#leave').onclick = leaveGame;
  updateLobby();
}

function updateLobby() {
  const g = S.game;
  const s = g.state;
  const el = $('#players');
  if (!el) return;
  el.innerHTML = s.players.map(p => `<div class="player">${avatarHtml(p.name, p.avatar, p.key)}<div class="who"><b>${esc(p.name)}</b><span>${(s.seenCount[p.key] || 0)} animés vus</span></div>${p.host ? '<span class="tag">Hôte</span>' : ''}</div>`).join('') || '<div class="muted">…</div>';
  // réglages changés par l'hôte
  if (!g.isHost && s.settings) {
    const form = $('#form');
    const sig = JSON.stringify(s.settings);
    if (form && form.dataset.sig !== sig) { form.dataset.sig = sig; form.innerHTML = settingsForm(s.settings, false); }
  }
  setPresence({ details: 'Dans un salon AniQuizz', state: `${s.players.length} joueur${s.players.length > 1 ? 's' : ''}`, join: { secret: S.code } });
}

/* ------------------------------------ Audio ------------------------------------ */
let audioToken = 0;
function stopAudio(hard) {
  clearInterval(S.fade);
  player.pause();
  if (hard) { player.removeAttribute('src'); player.load(); }
}
function fadeOut() {
  clearInterval(S.fade);
  const v0 = player.volume;
  let k = 0;
  S.fade = setInterval(() => {
    k++;
    player.volume = Math.max(0, v0 * (1 - k / 15));
    if (k >= 15) { clearInterval(S.fade); player.pause(); }
  }, 80);
}
function prepareAudio(round) {
  const g = S.game;
  const token = ++audioToken;
  stopAudio(false);
  player.volume = S.st.settings.volume;
  const a = round.audio;
  let done = false;
  const finish = ok => {
    if (done || token !== audioToken) return;
    done = true;
    g.loadedRound(round.i, ok);
  };
  player.oncanplay = () => {
    if (token !== audioToken) return;
    if (Math.abs(player.currentTime - a.start) > 1) { try { player.currentTime = a.start; } catch { /* pas encore */ } }
    finish(true);
  };
  player.onerror = () => finish(false);
  player.src = a.url;
  player.load();
  setTimeout(() => finish(false), 5500);
}
function goAudio(round) {
  player.volume = S.st.settings.volume;
  if (Math.abs(player.currentTime - round.audio.start) > 1.5) { try { player.currentTime = round.audio.start; } catch { /* */ } }
  player.play().catch(() => toast("L'extrait n'a pas pu être lu."));
  setPresence({ details: S.game.mode === 'salon' ? 'Joue en salon' : 'Partie solo', state: `Manche ${round.i} / ${round.total}`, ...(S.game.mode === 'salon' ? { join: { secret: S.code } } : {}) });
}

/* ------------------------------------ Partie ------------------------------------ */
function renderGame() {
  S.view = 'game';
  const g = S.game;
  const s = g.state;
  const r = s.round;
  let stage = '';
  if (s.phase === 'loading' || !r) {
    stage = `<div class="spinner"></div><div class="loading-text">${esc(s.loadingText || 'Préparation…')}</div>`;
  } else if (s.phase === 'round') {
    stage = `
      <div class="round-no">Manche ${r.i} / ${r.total}</div>
      <div class="timer"><svg viewBox="0 0 100 100"><defs><linearGradient id="tgrad"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--cyan)"/></linearGradient></defs>
        <circle class="track" cx="50" cy="50" r="44"/><circle class="bar" id="tbar" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg>
        <div class="num" id="tnum">${r.duration}</div></div>
      <div class="eq">${'<span></span>'.repeat(9)}</div>
      <div class="answer-box">
        <div class="sugg hidden" id="sugg"></div>
        <input id="answer" placeholder="Quel est cet animé ?" autocomplete="off" spellcheck="false">
      </div>
      <div class="my-answer" id="myAnswer"></div>
      <div style="display:flex;gap:8px"><button class="btn ghost" id="skip">Je ne sais pas</button></div>`;
  } else if (s.phase === 'reveal' && s.reveal) {
    stage = revealHtml(s.reveal, r);
  }
  view.innerHTML = `<div class="game">
    <section class="stage" id="stage">${stage}</section>
    <aside class="side">
      <div class="card" style="padding:16px;display:flex;flex-direction:column;min-height:0;flex:1">
        <h2 style="margin-bottom:10px">${S.mode === 'salon' ? 'Joueurs' : 'Score'}</h2>
        <div class="score-list" id="scores"></div>
      </div>
      <button class="btn ghost" id="quit">${S.mode === 'salon' ? 'Quitter le salon' : 'Abandonner la partie'}</button>
    </aside></div>`;
  $('#quit').onclick = () => { if (S.mode !== 'salon' || confirm('Quitter le salon ?')) leaveGame(); };
  if (s.phase === 'round') bindAnswer();
  if (s.phase === 'reveal') bindReveal();
  updateGame();
  clearInterval(S.tick);
  if (s.phase === 'round') S.tick = setInterval(tickTimer, 200);
}

function tickTimer() {
  const s = S.game && S.game.state;
  if (!s || s.phase !== 'round' || !s.round) return;
  const left = Math.max(0, s.round.duration * 1000 - (Date.now() - s.round.startedAt));
  const n = $('#tnum'), b = $('#tbar');
  if (n) n.textContent = Math.ceil(left / 1000);
  if (b) b.setAttribute('stroke-dashoffset', String(276.5 * (1 - left / (s.round.duration * 1000))));
  if (!left) { const i = $('#answer'); if (i && i.value.trim() && i.value.trim() !== s.myAnswer) S.game.answer(i.value.trim()); }
}

function bindAnswer() {
  const input = $('#answer');
  const box = $('#sugg');
  let list = [], sel = -1;
  const draw = () => {
    box.classList.toggle('hidden', !list.length);
    box.innerHTML = list.map((d, i) => `<button data-i="${i}" class="${i === sel ? 'on' : ''}">${esc(d.label)}${d.title && Quiz.norm(d.title) !== Quiz.norm(d.label) ? ` <span class="dim small">${esc(d.title)}</span>` : ''}</button>`).join('');
    box.querySelectorAll('button').forEach(b => { b.onmousedown = e => { e.preventDefault(); submit(list[+b.dataset.i].label); }; });
  };
  const submit = text => {
    const t = String(text || '').trim();
    if (!t) return;
    input.value = t;
    list = []; sel = -1; draw();
    S.game.answer(t);
  };
  input.oninput = () => { list = Quiz.suggest(S.dict, input.value, 7); sel = list.length ? 0 : -1; draw(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' && list.length) { sel = (sel + 1) % list.length; draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && list.length) { sel = (sel - 1 + list.length) % list.length; draw(); e.preventDefault(); }
    else if (e.key === 'Tab' && list.length) { input.value = list[Math.max(0, sel)].label; list = []; draw(); e.preventDefault(); }
    else if (e.key === 'Enter') submit(sel >= 0 && list[sel] ? list[sel].label : input.value);
    else if (e.key === 'Escape') { list = []; draw(); }
  };
  input.onblur = () => setTimeout(() => { list = []; draw(); }, 100);
  $('#skip').onclick = () => S.game.skip();
  setTimeout(() => input.focus(), 30);
}

// « Licence : L'Attaque des Titans » quand le générique vient d'une autre saison, d'un film…
function franchisePill(info) {
  const f = info && info.franchise;
  return f && Quiz.norm(f) !== Quiz.norm(mainTitle(info.titles)) ? `<span class="pill">Licence : ${esc(f)}</span>` : '';
}

function revealHtml(rv, round) {
  const info = rv.info || {};
  const t = info.theme || {};
  const mine = rv.results[S.game.me.uid];
  const artists = (t.artists || []).map(a => a.name).join(', ');
  const lvl = info.level || 'moyen';
  const seenTxt = info.seenPct != null && info.players
    ? `Vu par ${info.seenPct} % des joueurs AniRate`
    : 'Difficulté selon la popularité';
  const fromP = rv.from && S.game.state.players.find(p => p.key === rv.from);
  const seenBy = (rv.seenBy || []).length;
  return `
    <div class="round-no">Manche ${rv.i} / ${round ? round.total : ''}</div>
    <div class="reveal">
      <img src="${esc(info.cover || '')}" alt="">
      <div>
        ${mine ? `<div class="verdict ${mine.ok ? 'ok' : 'ko'}">${mine.ok ? `Bonne réponse ! +${mine.pts}` : mine.text ? 'Raté !' : 'Pas de réponse'}</div>` : ''}
        <h2>${esc(mainTitle(info.titles))}</h2>
        <div class="alt">${altTitles(info.titles || {}).map(esc).join(' · ')}</div>
        <div class="song">${esc(Quiz.themeLabel(t))} · <b>« ${esc(t.song || '')} »</b>${artists ? ` — ${esc(artists)}` : ''}</div>
        <div class="pills">
          <span class="pill ${lvl}">${Quiz.LEVEL_NAMES[lvl]}</span>
          ${franchisePill(info)}
          <span class="pill">${esc(seenTxt)}</span>
          ${info.year ? `<span class="pill">${info.year}</span>` : ''}
          ${S.mode === 'salon' ? `<span class="pill">${seenBy ? `Vu par ${seenBy} joueur${seenBy > 1 ? 's' : ''} du salon` : 'Découverte : vu par personne ici'}</span>` : ''}
          ${fromP && S.mode === 'salon' ? `<span class="pill">Tiré de la liste de ${esc(fromP.name)}</span>` : ''}
        </div>
      </div>
    </div>
    <div class="attrib">
      <span>Extraits : <button class="link" id="atLink">AnimeThemes.moe</button></span><span class="grow"></span>
      ${S.game.isHost ? '<button class="btn ghost small" id="report">Mauvais extrait ?</button>' : ''}
    </div>`;
}

function bindReveal() {
  const rv = S.game.state.reveal;
  const b = $('#atLink');
  if (b) b.onclick = () => api.openExternal('https://animethemes.moe/');
  const r = $('#report');
  if (r) r.onclick = async () => { await api.report(rv.animeId, rv.slug); r.disabled = true; r.textContent = 'Signalé : il ne sera plus joué'; };
}

function updateGame() {
  const g = S.game;
  const s = g.state;
  const el = $('#scores');
  if (el) {
    const names = g.names();
    const rows = s.players.map(p => ({ p, sc: s.scores[p.key] || { points: 0, correct: 0 } }))
      .sort((a, b) => b.sc.points - a.sc.points);
    el.innerHTML = rows.map(({ p, sc }) => {
      const res = s.phase === 'reveal' && s.reveal ? s.reveal.results[p.key] : null;
      const cls = res ? (res.ok ? 'ok' : 'ko') : '';
      const sub = res ? (res.text ? esc(res.text) : '—') : s.phase === 'round' ? (s.answered[p.key] ? 'a répondu' : '…') : `${sc.correct} bonne${sc.correct > 1 ? 's' : ''} réponse${sc.correct > 1 ? 's' : ''}`;
      return `<div class="score ${cls} ${p.key === g.me.uid ? 'me' : ''}">${avatarHtml(names[p.key], p.avatar, p.key)}<div class="who"><b>${esc(p.name)}</b><span>${sub}</span></div>${s.phase === 'round' ? `<span class="dot ${s.answered[p.key] ? 'on' : ''}"></span>` : ''}<span class="pts">${sc.points}</span></div>`;
    }).join('');
  }
  const my = $('#myAnswer');
  if (my) my.innerHTML = s.myAnswer ? `Ta réponse : <b>${esc(s.myAnswer)}</b> <span class="dim">(Entrée pour la changer)</span>` : '';
  const lt = $('.loading-text');
  if (lt && s.phase === 'loading') lt.textContent = s.loadingText || 'Préparation…';
}

/* ------------------------------------ Fin ------------------------------------ */
function renderEnd() {
  S.view = 'end';
  clearInterval(S.tick);
  const g = S.game;
  const s = g.state;
  const st = s.standings || [];
  const avatars = {};
  for (const p of s.players) avatars[p.key] = p.avatar;
  const pod = [st[1], st[0], st[2]].map((x, k) => x ? `<div class="step p${[2, 1, 3][k]}">${avatarHtml(x.name, avatars[x.uid], x.uid)}<b>${esc(x.name)}</b><div class="muted small">${x.points} pts · ${x.correct} bonne${x.correct > 1 ? 's' : ''}</div><div class="block">${[2, 1, 3][k]}</div></div>` : '').join('');
  const recap = s.history.map(h => {
    const r = h.results[g.me.uid];
    const t = h.info.theme || {};
    return `<div class="row"><span class="n">${h.i}</span><img src="${esc(h.info.cover || '')}" alt=""><div><b>${esc(mainTitle(h.info.titles))}</b><div class="muted small">${esc(Quiz.themeLabel(t))} · « ${esc(t.song || '')} » — ${esc((t.artists || []).map(a => a.name).join(', '))}</div></div><span class="${r && r.ok ? 'verdict ok' : 'verdict ko'}" style="font-size:15px">${r && r.ok ? '+' + r.pts : '✗'}</span></div>`;
  }).join('');
  view.innerHTML = `<div class="page">
    <div class="card">
      <h2 style="text-align:center;font-size:22px">${S.mode === 'salon' ? 'Classement' : 'Partie terminée'}</h2>
      ${s.message ? `<p class="muted" style="text-align:center">${esc(s.message)}</p>` : ''}
      ${S.mode === 'salon' && st.length > 1 ? `<div class="podium">${pod}</div>` : st[0] ? `<div style="text-align:center;margin:10px 0 20px"><div style="font-size:44px;font-weight:900">${st[0].points} pts</div><div class="muted">${st[0].correct} bonne${st[0].correct > 1 ? 's' : ''} réponse${st[0].correct > 1 ? 's' : ''} sur ${s.history.length}</div></div>` : ''}
      ${S.mode === 'salon' && st.length > 3 ? `<div class="players" style="max-width:520px;margin:0 auto 20px">${st.slice(3).map((x, k) => `<div class="player"><b style="width:22px">${k + 4}</b>${avatarHtml(x.name, avatars[x.uid], x.uid)}<div class="who"><b>${esc(x.name)}</b></div><b>${x.points} pts</b></div>`).join('')}</div>` : ''}
      <div class="actions" style="justify-content:center">
        ${g.isHost ? '<button class="btn primary big" id="again">Rejouer</button>' : '<span class="muted">En attente de l\'hôte pour une nouvelle partie…</span>'}
        <button class="btn big" id="home">${S.mode === 'salon' ? 'Quitter le salon' : 'Accueil'}</button>
      </div>
    </div>
    ${recap ? `<div class="card" style="margin-top:16px"><h2>Les génériques de la partie</h2><div class="recap">${recap}</div></div>` : ''}
  </div>`;
  $('#home').onclick = leaveGame;
  const again = $('#again');
  if (again) again.onclick = () => {
    if (S.mode === 'solo') { const set = { ...s.settings }; S.game = null; startSolo(set); return; }
    s.phase = 'lobby';
    s.history = [];
    s.scores = {};
    g.room.send('settings', { settings: s.settings });
    g.room.send('lobby', { settings: s.settings, phase: 'lobby', scores: {} });
    renderLobby();
  };
}

/* ------------------------------------ Réglages ------------------------------------ */
function openSettings() {
  const st = S.st.settings;
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-bg"><div class="modal">
    <h2>Réglages</h2>
    <div class="field"><label>Extraits</label>
      <div class="note" style="margin-top:0">Les génériques tels qu'ils passent dans l'animé, lus en ligne depuis AnimeThemes.moe : rien n'est téléchargé sur ton PC.</div>
    </div>
    <div class="field"><label>Volume</label><div class="range"><input type="range" id="vol" min="0" max="100" value="${Math.round(st.volume * 100)}"><b id="volv">${Math.round(st.volume * 100)} %</b></div></div>
    ${canSalon() ? '' : `<div class="field"><label>Ton pseudo (partie solo)</label><input class="text-input" id="pseudo" maxlength="24" value="${esc(st.name || '')}" placeholder="Toi"></div>`}
    <div class="note">AniQuizz ${esc(S.st.version)} · Titres et affiches : AniList · Openings et endings : AnimeThemes.moe · Titres français : Wikidata.</div>
    <div class="actions"><button class="btn primary" id="close">Fermer</button></div>
  </div></div>`;
  const vol = $('#vol');
  vol.oninput = () => { $('#volv').textContent = vol.value + ' %'; player.volume = vol.value / 100; S.st.settings.volume = vol.value / 100; };
  vol.onchange = () => api.setSettings({ volume: vol.value / 100 });
  const close = async () => {
    const p = $('#pseudo');
    if (p) S.st.settings = await api.setSettings({ name: p.value });
    root.innerHTML = '';
    if (S.view === 'setup') renderSetup(S.mode);
  };
  $('#close').onclick = close;
  root.querySelector('.modal-bg').onclick = e => { if (e.target === e.currentTarget) close(); };
}

/* ------------------------------------ Démarrage ------------------------------------ */
async function init() {
  $('#brand').onclick = () => {
    if (S.game) return;
    if (S.onLeave) { S.onLeave(); S.onLeave = null; }
    refreshState().then(renderHome);
  };
  $('#settingsBtn').onclick = openSettings;
  await refreshState();
  if (window.EdnidUI) {
    await EdnidUI.init({
      accentVars: ['--accent'], softVar: '--accent-soft', softAlpha: 0.16,
      accountEl: $('#ednidAccount'),
      onAccount: acc => {
        const changed = !!(S.account && S.account.signedIn) !== !!(acc && acc.signedIn);
        S.account = acc;
        if (changed) { api.accountChanged(); if (S.view === 'home') renderHome(); }
      },
    });
  }
  renderHome();
  loadDict().catch(() => {});
  api.onCatalogue(async p => {
    S.st.catalogue.state = p;
    if (p.step === 'Prêt' || p.error) { await refreshState(); loadDict().catch(() => {}); }
    if (S.view === 'home') { const b = $('#catBlock'); if (b) b.innerHTML = catalogueBlock(); }
    if (S.view === 'setup' && p.step === 'Prêt') renderSetup(S.mode);
  });
  api.onSeen(async () => { await refreshState(); if (S.view === 'home') renderHome(); });
  api.onCommunity(async () => { await refreshState(); if (S.view === 'home') renderHome(); });
  // « Rejoindre » cliqué sur l'activité d'un ami dans le launcher
  // « EXP-CODE » : une room d'Expédition ; « CODE » : un salon
  const joinAny = c => {
    if (!c || !canSalon() || S.game) return;
    if (/^EXP-[A-Z0-9]{6}$/.test(c)) { if (S.onLeave) { S.onLeave(); S.onLeave = null; } window.openExpedition(c.slice(4)); }
    else if (/^[A-Z0-9]{6}$/.test(c)) joinRoom(c);
  };
  joinAny(await api.takeJoin());
  api.onSucces(showSucces);
  api.onJoin(joinAny);
}

init();
