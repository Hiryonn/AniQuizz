'use strict';
const { app, BrowserWindow, ipcMain, shell, net, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const ednidLink = require('./src/ednid-link'); // compte, thème, présence (launcher Ednid Factory)
const anilist = require('./src/anilist');
const themes = require('./src/themes');
const preview = require('./src/preview');
const frtitles = require('./src/frtitles');
const cloud = require('./src/cloud');
const seen = require('./src/seen');
const Q = require('./src/quiz');
const { Catalogue } = require('./src/catalogue');

let win = null;
let ednid = null;
let DATA_DIR;

const store = {
  settings: {
    source: 'itunes', // itunes (extraits officiels Apple Music) | animethemes (génériques AnimeThemes, lecture en ligne)
    volume: 0.7,
    name: '', // pseudo hors compte Ednid
    last: { rounds: 15, duration: 20, types: 'both', difficulty: 'melange', discovery: 0.2 },
  },
  catalogue: { animes: {}, popularAt: 0 },
  previews: {}, // "id:slug" -> { url, link, track, artist, artwork, at } | { none: true, at }
  translations: {},
  history: [], // parties jouées
};
const FILES = { settings: 'settings.json', catalogue: 'catalogue.json', previews: 'previews.json', translations: 'translations.json', history: 'history.json' };

/* --------------------------------- Stockage --------------------------------- */
function loadAll() {
  for (const [key, file] of Object.entries(FILES)) {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
      store[key] = Array.isArray(store[key]) ? (Array.isArray(v) ? v : []) : { ...store[key], ...v };
    } catch { /* premier lancement */ }
  }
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
const PREVIEW_RETRY = 30 * 86400 * 1000;
let gameActive = 0;
async function audioFor(animeId, slug, source) {
  const t = catalogue.theme(animeId, slug);
  if (!t) return null;
  if (source === 'animethemes') {
    if (!t.audio) return null;
    return { url: t.audio, source: 'animethemes', link: '', label: 'AnimeThemes', length: 90 };
  }
  const key = `${animeId}:${slug}`;
  let hit = store.previews[key];
  if (hit && hit.bad) return null;
  if (!hit || (hit.none && Date.now() - hit.at > PREVIEW_RETRY)) {
    try {
      const r = await preview.find(t);
      hit = r ? { ...r, at: Date.now() } : { none: true, at: Date.now() };
    } catch (e) {
      if (e.busy || e.network) return null; // réessayé une autre fois
      hit = { none: true, at: Date.now() };
    }
    store.previews[key] = hit;
    save('previews');
  }
  if (hit.none) return null;
  return { url: hit.url, source: 'itunes', link: hit.link, label: 'Apple Music', track: hit.track, artist: hit.artist, artwork: hit.artwork, length: 30 };
}

// En arrière-plan, hors partie : on cherche les extraits des animés que j'ai vus (OP1, ED1)
let warming = false;
async function warmPreviews() {
  if (warming || store.settings.source !== 'itunes') return;
  warming = true;
  try {
    const todo = [];
    for (const id of mySeen.ids) {
      const a = catalogue.get(id);
      if (!a) continue;
      for (const t of (a.themes || []).filter(x => x.seq === 1)) if (!store.previews[`${id}:${t.slug}`]) todo.push([id, t.slug]);
    }
    for (const [id, slug] of todo.slice(0, 150)) {
      while (gameActive) await new Promise(r => setTimeout(r, 5000));
      await audioFor(id, slug, 'itunes').catch(() => null);
    }
  } finally { warming = false; }
}

function revealInfo(animeId, slug) {
  const a = catalogue.get(animeId);
  if (!a) return null;
  const t = catalogue.theme(animeId, slug) || {};
  const ease = Q.songEase(a, t, community);
  const viewers = community.total ? (community.viewers[animeId] || 0) : null;
  return {
    id: a.id, titles: a.titles, cover: a.cover, color: a.color, year: a.year, format: a.format,
    theme: { slug: t.slug, type: t.type, seq: t.seq, song: t.song, artists: t.artists || [] },
    ease, level: Q.level(ease),
    seenPct: viewers == null ? null : Math.round((viewers / community.total) * 100),
    players: community.total || 0,
  };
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
  ipcMain.handle('game:audio', wrap((animeId, slug, source) => audioFor(+animeId, slug, source || store.settings.source)));
  ipcMain.handle('game:reveal', (_e, animeId, slug) => revealInfo(+animeId, slug));
  ipcMain.handle('game:active', (_e, on) => { gameActive = on ? 1 : 0; if (!on) setTimeout(() => warmPreviews().catch(() => {}), 3000); });
  ipcMain.handle('game:report', (_e, animeId, slug) => {
    store.previews[`${+animeId}:${slug}`] = { bad: true, at: Date.now() };
    save('previews');
    return true;
  });
  ipcMain.handle('game:finished', (_e, summary) => {
    if (!summary || typeof summary !== 'object') return;
    store.history.unshift({ at: Date.now(), mode: summary.mode === 'salon' ? 'salon' : 'solo', rounds: +summary.rounds || 0, correct: +summary.correct || 0, points: +summary.points || 0, rank: +summary.rank || 1, players: +summary.players || 1 });
    store.history.length = Math.min(store.history.length, 200);
    save('history');
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    if (patch && ['itunes', 'animethemes'].includes(patch.source)) store.settings.source = patch.source;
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
  ipcMain.handle('open:external', (_e, url) => {
    if (/^https:\/\/(music\.apple\.com|itunes\.apple\.com|animethemes\.moe)\//i.test(String(url))) shell.openExternal(url);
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
  for (const m of [themes, preview, frtitles, cloud]) m.setFetch(nf);
  DATA_DIR = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  loadAll();
  catalogue = new Catalogue(store.catalogue, {
    anilist, themes, frtitles, translations: store.translations,
    save: (key = 'catalogue') => { if (key === 'catalogue') store.catalogue = catalogue.data; save(key); },
  });
  registerIpc();
  ednid = ednidLink.bindElectron({ ipcMain, getWindow: () => win, nativeImage });
  ipcMain.handle('room:take-join', () => ednidLink.joinSecret(process.argv));
  createWindow();
  win.webContents.once('did-finish-load', async () => {
    await refreshSeen().catch(() => {});
    send('seen:changed', { count: mySeen.ids.length, sources: mySeen.sources });
    await ensureCatalogue().catch(() => {});
    await refreshCommunity(true).catch(() => {});
    send('community:changed', { status: community.status, total: community.total });
    warmPreviews().catch(() => {});
  });
  ipcMain.on('account:changed', async () => {
    await refreshSeen().catch(() => {});
    send('seen:changed', { count: mySeen.ids.length, sources: mySeen.sources });
    refreshCommunity(true).then(() => send('community:changed', { status: community.status, total: community.total })).catch(() => {});
  });
});

app.on('before-quit', () => { flushAll(); });
app.on('window-all-closed', () => { flushAll(); app.quit(); });
