'use strict';
const { app, BrowserWindow, ipcMain, shell, net, nativeImage, clipboard, protocol } = require('electron');
const path = require('path');
const fs = require('fs');
const ednidLink = require('./src/ednid-link'); // compte, thème, présence (launcher Ednid Factory)
const anilist = require('./src/anilist');
const themes = require('./src/themes');
const frtitles = require('./src/frtitles');
const cloud = require('./src/cloud');
const seen = require('./src/seen');
const Q = require('./src/quiz');
const Daily = require('./src/daily');
const Succes = require('./src/succes');
const Wardrobe = require('./src/wardrobe');
const { Catalogue } = require('./src/catalogue');

let win = null;
let ednid = null;
let DATA_DIR;

const store = {
  settings: {
    volume: 0.7,
    name: '', // pseudo hors compte Ednid
    last: { rounds: 15, duration: 20, types: 'both', difficulty: 'melange', discovery: 0.2 },
  },
  catalogue: { animes: {}, popularAt: 0 },
  reported: {}, // "id:slug" -> date : extraits signalés, plus joués
  translations: {},
  history: [], // parties jouées
  daily: { days: {} }, // générique du jour : 'AAAA-MM-JJ' -> { day, guesses, won, done, animeId, slug }
  expedition: { run: null, meta: {} }, // partie d'Expédition en cours, records et déblocages
  succes: { unlocked: {}, counts: null }, // succès débloqués (id -> date) et compteurs cumulés
  wardrobe: {}, // garde-robe : notes, tenues et coloris achetés, personnage choisi
};
const FILES = { settings: 'settings.json', catalogue: 'catalogue.json', reported: 'reported.json', translations: 'translations.json', history: 'history.json', daily: 'daily.json', expedition: 'expedition.json', succes: 'succes.json', wardrobe: 'garde-robe.json' };

/* --------------------------------- Stockage --------------------------------- */
function loadAll() {
  for (const [key, file] of Object.entries(FILES)) {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
      store[key] = Array.isArray(store[key]) ? (Array.isArray(v) ? v : []) : { ...store[key], ...v };
    } catch { /* premier lancement */ }
  }
  store.wardrobe = Wardrobe.normalize(store.wardrobe);
  store.settings.last = { rounds: 15, duration: 20, types: 'both', difficulty: 'melange', discovery: 0.2, ...(store.settings.last || {}) };
}
const timers = {};
function writeNow(key) {
  clearTimeout(timers[key]);
  delete timers[key];
  const file = path.join(DATA_DIR, FILES[key]);
  fs.writeFileSync(file + '.tmp', JSON.stringify(store[key]));
  fs.renameSync(file + '.tmp', file);
}
function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => writeNow(key), 500);
}
function flushAll() { for (const key of Object.keys(timers)) writeNow(key); }
const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

/* ------------------------------- Compte et listes ------------------------------- */
let account = null;
async function getAccount() {
  account = await ednidLink.getAccount().catch(() => null);
  return account;
}

let mySeen = { ids: [], sources: { anirate: 0, aniwatch: 0, cloud: 0 } };
async function refreshSeen() {
  let cloudIds = [];
  const acc = cloud.usable(account) ? account : await getAccount();
  if (cloud.usable(acc)) {
    const r = await cloud.myList(acc).catch(() => null);
    if (r && r.ok) cloudIds = r.ids;
  }
  mySeen = seen.collect({ cloudIds });
  return mySeen;
}

/* --------------------------- Difficulté (communauté) --------------------------- */
let community = { total: 0, viewers: {}, status: 'off', at: 0 };
async function refreshCommunity(force = false) {
  if (!force && Date.now() - community.at < 10 * 60 * 1000) return community;
  const acc = cloud.usable(account) ? account : await getAccount();
  if (!cloud.usable(acc)) { community = { total: 0, viewers: {}, status: 'no-account', at: Date.now() }; return community; }
  const r = await cloud.community(acc, catalogue.list.map(a => a.id)).catch(e => ({ ok: false, reason: 'network', error: e.message }));
  community = r.ok ? { total: r.total, viewers: r.viewers, status: 'ok', at: Date.now() } : { total: 0, viewers: {}, status: r.reason, at: Date.now() };
  return community;
}

/* ---------------------------------- Catalogue ---------------------------------- */
let catalogue;
let catalogueState = { step: '', done: 0, total: 0, ready: false, error: '' };
async function ensureCatalogue(extraIds = []) {
  try {
    // animés que la communauté AniRate a le plus vus : ajoutés au catalogue
    let commIds = [];
    const acc = cloud.usable(account) ? account : await getAccount();
    if (cloud.usable(acc)) {
      const r = await cloud.popular(acc, 300).catch(() => null);
      if (r && r.ok) commIds = r.rows.map(x => x.id);
    }
    const stats = await catalogue.ensure([...mySeen.ids, ...commIds, ...extraIds], (p) => {
      catalogueState = { ...catalogueState, ...p, ready: catalogueState.ready, error: '' };
      send('catalogue:progress', catalogueState);
    });
    catalogueState = { step: 'Prêt', done: 1, total: 1, ready: true, error: '' };
    send('catalogue:progress', catalogueState);
    return stats;
  } catch (e) {
    catalogueState = { ...catalogueState, ready: catalogue.playable().length > 0, error: e.message };
    send('catalogue:progress', catalogueState);
    throw e;
  }
}

/* ----------------------------------- Extraits ----------------------------------- */
// Le générique est lu en ligne depuis AnimeThemes (a.animethemes.moe) : rien n'est téléchargé.
// Un extrait signalé « mauvais » n'est plus joué.
function audioFor(animeId, slug) {
  const t = catalogue.theme(animeId, slug);
  if (!t || !t.audio || store.reported[`${animeId}:${slug}`]) return null;
  return { url: t.audio, source: 'animethemes', length: 90 };
}

function revealInfo(animeId, slug) {
  const a = catalogue.get(animeId);
  if (!a) return null;
  const t = catalogue.theme(animeId, slug) || {};
  const ease = Q.songEase(a, t, community);
  const viewers = community.total ? (community.viewers[animeId] || 0) : null;
  const f = catalogue.franchise(animeId);
  return {
    id: a.id, titles: a.titles, cover: a.cover, color: a.color, year: a.year, season: a.season || '', format: a.format, genres: a.genres || [],
    // toute la licence est une bonne réponse (autres saisons, films, OAV…)
    franchise: f && f.size > 1 ? f.label : '', accept: f ? f.titles : [],
    theme: { slug: t.slug, type: t.type, seq: t.seq, song: t.song, artists: t.artists || [] },
    ease, level: Q.level(ease),
    seenPct: viewers == null ? null : Math.round((viewers / community.total) * 100),
    players: community.total || 0,
  };
}

// Temps jusqu'au prochain défi (minuit, heure de Paris)
function msToNextDay() {
  const now = Date.now();
  const today = Daily.dayKey(new Date(now));
  let lo = 0, hi = 26 * 3600 * 1000;
  while (hi - lo > 1000) { const mid = (lo + hi) / 2; if (Daily.dayKey(new Date(now + mid)) === today) lo = mid; else hi = mid; }
  return Math.round(hi);
}

/* ---------------------------------- Garde-robe ---------------------------------- */
// Illustrations des personnages : trop lourdes pour le logiciel (7 Go), elles sont téléchargées
// depuis GitHub quand elles s'affichent (adresse aqart://art/<chemin>), puis gardées en cache.
// src/art-manifest.json (scripts/art-manifest.js) dit lesquelles existent. Sans image : silhouette.
const ART_MANIFEST = (() => { try { return require('./src/art-manifest.json'); } catch { return { files: {} }; } })();
// files : chemin -> empreinte git (anciens manifestes : liste de chemins)
const ART_FILES = new Map(Array.isArray(ART_MANIFEST.files) ? ART_MANIFEST.files.map(f => [f, null]) : Object.entries(ART_MANIFEST.files || {}));
let ART_DIR; // cache : <userData>/illustrations/<2 car.>/<empreinte>.<ext>, gardé d'une version à l'autre
const artUrl = rel => 'aqart://art/' + rel.split('/').map(encodeURIComponent).join('/');
let artCache = null;
function wardrobeArt() {
  if (artCache) return artCache;
  artCache = {};
  // assets/personnages/<rel> : fichier du dossier (développement), sinon téléchargé à la demande
  const find = rels => {
    const rel = rels.find(r => ART_FILES.has(r) || localArt(r));
    return rel ? artUrl(rel) : null;
  };
  for (const [c, ch] of Object.entries(Wardrobe.CHARACTERS)) {
    for (const [o, of] of Object.entries(ch.outfits)) {
      for (const co of of.colors) {
        const k = Wardrobe.key(c, o, co.id);
        const src = find(['png', 'webp'].map(ext => `${c}/${o}/${co.id}.${ext}`));
        if (src) artCache[k] = src;
        // poses de l'Expédition (bonne et mauvaise réponse) et icône, si elles sont là
        for (const [pose, dir] of [['right', 'bonne-reponse'], ['wrong', 'mauvaise-reponse'], ['head', 'icone']]) {
          const pr = find(['png', 'webp'].map(ext => `${c}/${o}/${dir}/${co.id}.${ext}`));
          if (pr) artCache[`${k}@${pose}`] = pr;
        }
      }
    }
  }
  return artCache;
}

// Image du dossier assets/personnages (développement) ; AQ_ART_DISTANT=1 force le téléchargement
function localArt(rel) {
  if (process.env.AQ_ART_DISTANT) return null;
  const f = path.join(__dirname, 'assets', 'personnages', ...rel.split('/'));
  return fs.existsSync(f) ? f : null;
}

// Les illustrations ont toutes la même toile (900 × 1350), mais le personnage n'y occupe pas
// la même place d'une tenue à l'autre (Street : 1280 px de haut, Standard : 1120…). On coupe
// les bords transparents pour que chaque personnage remplisse son cadre de la même façon.
// Les icônes (têtes) gardent leur cadrage.
function trimArt(buf, rel) {
  if (!/\.png$/i.test(rel) || rel.includes('/icone/')) return buf;
  const img = nativeImage.createFromBuffer(buf);
  const { width: w, height: h } = img.getSize();
  if (!w || !h) return buf;
  const px = img.toBitmap(); // BGRA
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) {
      if (px[i] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    }
  }
  if (x1 < 0) return buf;
  const m = Math.round(h * 0.01); // petite marge
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  return img.crop({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).toPNG();
}

// aqart://art/<chemin> : image recadrée, gardée en cache ; source : dossier assets (développement),
// sinon raw.githubusercontent.com au tag ou commit du manifeste
const artPending = new Map();
const artLocalTrimmed = new Map();
async function serveArt(request) {
  const rel = new URL(request.url).pathname.replace(/^\/+/, '').split('/').map(decodeURIComponent).join('/');
  const type = rel.endsWith('.webp') ? 'image/webp' : 'image/png';
  const headers = { 'content-type': type, 'cache-control': 'max-age=31536000' };
  try {
    const local = localArt(rel);
    if (local) {
      if (!artLocalTrimmed.has(rel)) artLocalTrimmed.set(rel, trimArt(fs.readFileSync(local), rel));
      return new Response(artLocalTrimmed.get(rel), { headers });
    }
    if (!ART_FILES.has(rel)) return new Response('introuvable', { status: 404 });
    const sha = ART_FILES.get(rel);
    // « .r » : version recadrée (les caches d'avant le recadrage sont ignorés)
    const file = sha ? path.join(ART_DIR, sha.slice(0, 2), sha + '.r' + path.extname(rel)) : path.join(ART_DIR, String(ART_MANIFEST.ref).slice(0, 12), ...rel.split('/'));
    if (!artPending.has(rel) && !fs.existsSync(file)) {
      const url = `https://raw.githubusercontent.com/${ART_MANIFEST.repo}/${ART_MANIFEST.ref}/assets/personnages/${rel.split('/').map(encodeURIComponent).join('/')}`;
      artPending.set(rel, (async () => {
        const r = await net.fetch(url);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const buf = trimArt(Buffer.from(await r.arrayBuffer()), rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file + '.part', buf);
        fs.renameSync(file + '.part', file);
      })().finally(() => artPending.delete(rel)));
    }
    if (artPending.has(rel)) await artPending.get(rel);
    return new Response(fs.readFileSync(file), { headers });
  } catch {
    return new Response('indisponible', { status: 503 });
  }
}

// Ennemis et boss de l'Expédition : assets/ennemis/<nom>/<pose>.png, assets/boss/<nom>/<pose>.png
let expArtCache = null;
function expeditionArt() {
  if (expArtCache) return expArtCache;
  expArtCache = {};
  for (const dir of ['ennemis', 'boss']) {
    const root = path.join(__dirname, 'assets', dir);
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const n of names) {
      const poses = {};
      for (const pose of ['base', 'charge', 'pret', 'attaque', 'vaincu', 'tete']) {
        const ext = ['png', 'webp'].find(e => fs.existsSync(path.join(root, n, `${pose}.${e}`)));
        if (ext) poses[pose] = `../assets/${dir}/${n}/${pose}.${ext}`;
      }
      if (Object.keys(poses).length) expArtCache[n] = poses;
    }
  }
  return expArtCache;
}

/* ------------------------------------ Succès ------------------------------------ */
// Déclarés dans ednid-game.json ; le launcher lit ceux qui sont débloqués dans son succes.json.
function checkSucces() {
  const s = store.succes;
  if (!s.unlocked || typeof s.unlocked !== 'object') s.unlocked = {};
  if (!s.counts) s.counts = Succes.countsFromHistory(store.history);
  const fresh = Succes.update(s.unlocked, { counts: s.counts, dailyDays: store.daily.days, expedition: store.expedition, wardrobe: store.wardrobe });
  if (fresh.length) save('succes');
  Succes.mirror(Succes.launcherDir(), s.unlocked);
  for (const a of fresh) send('succes:unlocked', { id: a.id, name: a.name, description: a.description, tier: a.tier });
  return fresh;
}

/* ------------------------------------ IPC ------------------------------------ */
function registerIpc() {
  const wrap = fn => async (_e, ...a) => {
    try { return { ok: true, data: await fn(...a) }; } catch (e) { return { ok: false, error: e.message, network: !!e.network }; }
  };
  ipcMain.handle('state:get', async () => ({
    version: app.getVersion(),
    settings: store.settings,
    seen: { count: mySeen.ids.length, sources: mySeen.sources },
    catalogue: { ...catalogue.stats(), state: catalogueState },
    community: { status: community.status, total: community.total },
    history: store.history.slice(0, 20),
    daily: (() => {
      const day = Daily.dayKey(new Date());
      const r = store.daily.days[day];
      const st = Daily.stats(store.daily.days, day);
      return { day, number: Daily.dayNumber(day), done: Daily.isDone(r), won: !!(r && r.won), tries: r && r.guesses ? r.guesses.length : 0, streak: st.streak };
    })(),
    wardrobe: { points: store.wardrobe.points, equipped: store.wardrobe.equipped, owned: store.wardrobe.owned.length },
    succes: { unlocked: Object.keys(store.succes.unlocked || {}).length, total: Succes.DEFS.length },
    expedition: { inRun: !!(store.expedition.run && !store.expedition.run.over), floor: store.expedition.run ? store.expedition.run.floor : 0, best: store.expedition.meta || {} },
  }));
  ipcMain.handle('seen:refresh', async () => { await refreshSeen(); return { count: mySeen.ids.length, sources: mySeen.sources, ids: mySeen.ids }; });
  ipcMain.handle('seen:ids', () => mySeen.ids);
  ipcMain.handle('catalogue:ensure', wrap(ids => ensureCatalogue(Array.isArray(ids) ? ids : [])));
  ipcMain.handle('catalogue:titles', () => catalogue.titles());
  ipcMain.handle('catalogue:animes', (_e, ids) => (ids || []).map(id => catalogue.get(+id)).filter(Boolean).map(a => ({ id: a.id, titles: a.titles })));

  ipcMain.handle('game:pick', wrap(async (s, players) => {
    await refreshCommunity().catch(() => {});
    const list = Q.pick(catalogue.playable(), players || [], s || {}, community, Date.now());
    return list;
  }));
  ipcMain.handle('game:audio', wrap((animeId, slug) => audioFor(+animeId, slug)));
  ipcMain.handle('game:reveal', (_e, animeId, slug) => revealInfo(+animeId, slug));
  ipcMain.handle('game:active', () => true);
  ipcMain.handle('game:report', (_e, animeId, slug) => {
    store.reported[`${+animeId}:${slug}`] = Date.now();
    save('reported');
    return true;
  });
  ipcMain.handle('game:finished', (_e, summary) => {
    if (!summary || typeof summary !== 'object') return;
    store.history.unshift({ at: Date.now(), mode: ['salon', 'expedition'].includes(summary.mode) ? summary.mode : 'solo', rounds: +summary.rounds || 0, correct: +summary.correct || 0, points: +summary.points || 0, rank: +summary.rank || 1, players: +summary.players || 1 });
    store.history.length = Math.min(store.history.length, 200);
    save('history');
    if (!store.succes.counts) store.succes.counts = Succes.countsFromHistory(store.history.slice(1));
    store.succes.counts = Succes.addGame(store.succes.counts, store.history[0]);
    save('succes');
    const gained = Wardrobe.add(store.wardrobe, Wardrobe.gainForGame(store.history[0]));
    // Expédition : expérience pour les personnages de ton équipe
    const levels = [];
    if (summary.mode === 'expedition' && Array.isArray(summary.chars)) {
      const xp = Wardrobe.xpForExpedition({ score: +summary.points || 0, won: !!summary.won, stats: { bosses: +summary.bosses || 0 } });
      for (const c of [...new Set(summary.chars.map(String))].slice(0, 4)) {
        const r = Wardrobe.addXp(store.wardrobe, c, xp);
        if (r) levels.push(r);
      }
    }
    save('wardrobe');
    checkSucces();
    return { gained, points: store.wardrobe.points, levels };
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    if (patch && typeof patch.volume === 'number') store.settings.volume = Math.max(0, Math.min(1, patch.volume));
    if (patch && typeof patch.name === 'string') store.settings.name = patch.name.trim().slice(0, 24);
    if (patch && patch.last && typeof patch.last === 'object') {
      const l = patch.last;
      store.settings.last = {
        rounds: Math.max(5, Math.min(50, +l.rounds || 15)),
        duration: [10, 15, 20, 25, 30].includes(+l.duration) ? +l.duration : 20,
        types: ['both', 'OP', 'ED'].includes(l.types) ? l.types : 'both',
        difficulty: ['melange', 'facile', 'moyen', 'difficile'].includes(l.difficulty) ? l.difficulty : 'melange',
        discovery: Math.max(0, Math.min(1, +l.discovery || 0)),
      };
    }
    save('settings');
    return store.settings;
  });
  ipcMain.handle('supabase:config', async () => {
    const acc = cloud.usable(account) ? account : await getAccount();
    if (!cloud.usable(acc)) return null;
    return { url: acc.supabase.url, anonKey: acc.supabase.anonKey, accessToken: acc.supabase.accessToken, user: acc.user };
  });
  /* ------------------------------ Générique du jour ------------------------------ */
  ipcMain.handle('daily:today', () => {
    const day = Daily.dayKey(new Date());
    let rec = store.daily.days[day];
    // le tirage du jour est gardé : il ne change plus, même si le catalogue bouge
    if (!rec || !catalogue.theme(rec.animeId, rec.slug)) {
      const p = Daily.pickDaily(catalogue.playable(), day);
      if (!p) return { day, number: Daily.dayNumber(day), none: true };
      rec = store.daily.days[day] = { day, animeId: p.animeId, slug: p.slug, guesses: [], won: false, ...(rec && rec.guesses && rec.guesses.length ? { guesses: rec.guesses, won: rec.won } : {}) };
      save('daily');
    }
    const t = catalogue.theme(rec.animeId, rec.slug);
    return {
      day, number: Daily.dayNumber(day), animeId: rec.animeId, slug: rec.slug,
      audio: t && t.audio, info: revealInfo(rec.animeId, rec.slug),
      result: { day, guesses: rec.guesses || [], won: !!rec.won },
      stats: Daily.stats(store.daily.days, day),
      nextAt: Date.now() + msToNextDay(),
    };
  });
  ipcMain.handle('daily:save', async (_e, r) => {
    const day = Daily.dayKey(new Date());
    const rec = store.daily.days[day];
    if (!rec || !r || r.day !== day || !Array.isArray(r.guesses)) return null;
    rec.guesses = r.guesses.slice(0, Daily.TRIES).map(g => (g && g.skip ? { skip: true } : { text: String((g && g.text) || '').slice(0, 120), ok: !!(g && g.ok) }));
    rec.won = rec.guesses.some(g => g.ok);
    save('daily');
    let gained = 0;
    if (Daily.isDone(rec) && !store.wardrobe.daily[day]) {
      gained = Wardrobe.add(store.wardrobe, Wardrobe.gainForDaily(rec.won, rec.guesses.length));
      store.wardrobe.daily = { [day]: gained }; // seul le jour en cours compte
      save('wardrobe');
    }
    checkSucces();
    if (Daily.isDone(rec) && !rec.sent) {
      const acc = cloud.usable(account) ? account : await getAccount();
      const s = await cloud.dailySubmit(acc, day, rec.guesses.length, rec.won).catch(() => null);
      if (s && s.ok) { rec.sent = true; save('daily'); }
    }
    return { ...Daily.stats(store.daily.days, day), gained, points: store.wardrobe.points };
  });
  ipcMain.handle('daily:board', async () => {
    const acc = cloud.usable(account) ? account : await getAccount();
    if (!cloud.usable(acc)) return { ok: false, reason: 'no-account' };
    return cloud.dailyBoard(acc, Daily.dayKey(new Date())).catch(e => ({ ok: false, reason: 'network', error: e.message }));
  });
  ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text || '').slice(0, 2000)); return true; });

  /* --------------------------------- Expédition --------------------------------- */
  ipcMain.handle('exp:get', () => store.expedition);
  ipcMain.handle('exp:art', () => expeditionArt());
  ipcMain.handle('exp:save', (_e, data) => {
    if (!data || typeof data !== 'object') return false;
    const json = JSON.stringify(data);
    if (json.length > 500000) return false;
    store.expedition = { run: data.run || null, meta: data.meta || {} };
    save('expedition');
    checkSucces();
    return true;
  });

  /* --------------------------------- Garde-robe --------------------------------- */
  ipcMain.handle('wardrobe:get', () => ({ ...store.wardrobe, art: wardrobeArt() }));
  ipcMain.handle('wardrobe:buy', (_e, k) => {
    const r = Wardrobe.buy(store.wardrobe, String(k || ''));
    if (r.ok) { Wardrobe.equip(store.wardrobe, k); save('wardrobe'); checkSucces(); }
    return { ...r, wardrobe: store.wardrobe };
  });
  ipcMain.handle('wardrobe:equip', (_e, k) => {
    const ok = Wardrobe.equip(store.wardrobe, String(k || ''));
    if (ok) save('wardrobe');
    return { ok, wardrobe: store.wardrobe };
  });

  ipcMain.handle('open:external', (_e, url) => {
    if (/^https:\/\/animethemes\.moe\//i.test(String(url))) shell.openExternal(url);
  });
}

/* ------------------------------------ Fenêtre ------------------------------------ */
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: process.env.EDNID_THEME === 'light' ? '#f4f3f8' : '#0e0d14',
    title: 'AniQuizz',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) e.preventDefault(); });
}

protocol.registerSchemesAsPrivileged([{ scheme: 'aqart', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (ednid) ednid.handleArgv(argv);
  const code = ednidLink.joinSecret(argv);
  if (code) send('room:join', code);
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  if (process.platform === 'win32') app.setAppUserModelId('com.ednidfactory.aniquizz');
  const nf = (...a) => net.fetch(...a);
  anilist.setFetch(nf, typeof fetch === 'function' ? (...a) => fetch(...a) : null);
  for (const m of [themes, frtitles, cloud]) m.setFetch(nf);
  DATA_DIR = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  ART_DIR = path.join(app.getPath('userData'), 'illustrations');
  protocol.handle('aqart', serveArt);
  loadAll();
  catalogue = new Catalogue(store.catalogue, {
    anilist, themes, frtitles, translations: store.translations,
    save: (key = 'catalogue') => { if (key === 'catalogue') store.catalogue = catalogue.data; save(key); },
  });
  catalogue.group();
  checkSucces(); // succès déjà mérités (parties d'avant cette version) et recopie pour le launcher
  registerIpc();
  ednid =ednidLink.bindElectron({ ipcMain, getWindow: () => win, nativeImage });
  ipcMain.handle('room:take-join', () => ednidLink.joinSecret(process.argv));
  createWindow();
  win.webContents.once('did-finish-load', async () => {
    await refreshSeen().catch(() => {});
    send('seen:changed', { count: mySeen.ids.length, sources: mySeen.sources });
    await ensureCatalogue().catch(() => {});
    await refreshCommunity(true).catch(() => {});
    send('community:changed', { status: community.status, total: community.total });
  });
  ipcMain.on('account:changed', async () => {
    await refreshSeen().catch(() => {});
    send('seen:changed', { count: mySeen.ids.length, sources: mySeen.sources });
    refreshCommunity(true).then(() => send('community:changed', { status: community.status, total: community.total })).catch(() => {});
  });
});

app.on('before-quit', () => { flushAll(); });
app.on('window-all-closed', () => { flushAll(); app.quit(); });
