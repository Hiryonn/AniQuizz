// Succès d'AniQuizz (rayon Jeux d'Ednid Factory).
// Les succès sont déclarés dans ednid-game.json (à la racine du dossier installé, lu par le
// launcher). Ils se déduisent de ce que l'appli garde déjà (parties jouées, générique du jour,
// Expédition) et de quelques compteurs : un joueur qui avait déjà joué les retrouve tout de suite.
// Le launcher lit succes.json dans EDNID_DATA_DIR (comme sdk/ednid-game.js) toutes les 5 s.
'use strict';
const fs = require('fs');
const path = require('path');
const Daily = require('./daily');
const Wardrobe = require('./wardrobe');

// ednid-game.json : à la racine du dépôt, et dans l'appli construite à côté d'AniQuizz.exe
// (copié par « extraFiles », hors de app.asar)
function loadManifest() {
  const places = [path.join(__dirname, '..', 'ednid-game.json')];
  if (process.resourcesPath) places.push(path.join(process.resourcesPath, '..', 'ednid-game.json'));
  for (const f of places) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* emplacement suivant */ }
  }
  return { achievements: [] };
}
const DEFS = (loadManifest().achievements || []).filter(a => a && a.id);
const PLATINUM = 'maestro';

// Compteurs cumulés (l'historique des parties est limité à 200 entrées)
function emptyCounts() { return { games: 0, correct: 0, salon: 0, salonWins: 0, perfect: 0 }; }

function addGame(counts, g) {
  const c = { ...emptyCounts(), ...(counts || {}) };
  if (!g) return c;
  const rounds = +g.rounds || 0, correct = +g.correct || 0;
  c.games++;
  c.correct += correct;
  if (g.mode === 'salon') {
    c.salon++;
    if ((+g.rank || 1) === 1 && (+g.players || 1) >= 2) c.salonWins++;
  }
  if (g.mode !== 'expedition' && rounds >= 10 && correct >= rounds) c.perfect++;
  return c;
}

// Premier lancement de cette version : compteurs repris de l'historique déjà enregistré
function countsFromHistory(history) {
  return (history || []).reduce(addGame, emptyCounts());
}

/** Identifiants des succès mérités. ctx : { counts, dailyDays, expedition: { run, meta } } */
function earned(ctx) {
  const c = { ...emptyCounts(), ...((ctx && ctx.counts) || {}) };
  const d = Daily.stats((ctx && ctx.dailyDays) || {}, null);
  const exp = (ctx && ctx.expedition) || {};
  const meta = exp.meta || {};
  const run = exp.run || null;
  const bosses = (+meta.bosses || 0) + (run && run.stats ? +run.stats.bosses || 0 : 0);
  const floor = Math.max(+meta.bestFloor || 1, run ? +run.floor || 1 : 1);
  const owned = new Set(((ctx && ctx.wardrobe) || {}).owned || []);
  const free = new Set(Wardrobe.freeItems());
  const fullChar = Object.entries(Wardrobe.CHARACTERS).some(([c, ch]) => Object.entries(ch.outfits).every(([o, of]) => of.colors.every(co => owned.has(Wardrobe.key(c, o, co.id)))));
  const heroWins = Object.keys(meta.heroWins || {}).filter(h => meta.heroWins[h] > 0);
  const ok = {
    'premiere-partie': c.games >= 1,
    habitue: c.games >= 25,
    'cent-bonnes': c.correct >= 100,
    'mille-bonnes': c.correct >= 1000,
    'sans-faute': c.perfect >= 1,
    'premier-salon': c.salon >= 1,
    'victoire-salon': c.salonWins >= 1,
    'victoires-salon': c.salonWins >= 10,
    'jour-trouve': d.won >= 1,
    'jour-premier': d.dist[0] >= 1,
    'serie-7': d.maxStreak >= 7,
    'serie-30': d.maxStreak >= 30,
    'exp-boss': bosses >= 1,
    'exp-etage3': floor >= 3,
    'exp-victoire': (+meta.wins || 0) >= 1 || !!(run && run.won),
    'premier-achat': [...owned].some(k => !free.has(k)),
    'garde-robe': fullChar,
    // équipe complète (4 héros) victorieuse ; avant : les trois anciennes classes
    'exp-trois-heros': (+meta.fullWins || 0) >= 1 || ['barde', 'duelliste', 'gardien'].every(h => heroWins.includes(h)),
  };
  return DEFS.map(a => a.id).filter(id => ok[id]);
}

/**
 * Met à jour la liste des succès débloqués (id -> date ISO). Le platine vient quand tous
 * les autres sont là. Renvoie les définitions des succès qui viennent d'être débloqués.
 */
function update(unlocked, ctx, now = new Date()) {
  const fresh = [];
  if (!DEFS.length) return fresh; // manifeste introuvable : rien à débloquer
  const at = now.toISOString();
  for (const id of earned(ctx)) {
    if (!unlocked[id]) { unlocked[id] = at; fresh.push(id); }
  }
  const others = DEFS.filter(a => a.id !== PLATINUM);
  if (!unlocked[PLATINUM] && others.every(a => unlocked[a.id])) { unlocked[PLATINUM] = at; fresh.push(PLATINUM); }
  return fresh.map(id => DEFS.find(a => a.id === id));
}

// Dossier où le launcher lit succes.json : celui qu'il donne au lancement, sinon le sien
// (s'il est installé sur ce PC) pour qu'il retrouve les succès au prochain lancement par lui.
function launcherDir(env = process.env, appData = process.env.APPDATA) {
  if (env.EDNID_DATA_DIR && env.EDNID_GAME_ID) return env.EDNID_DATA_DIR;
  if (!appData) return null;
  const root = path.join(appData, 'Ednid Factory');
  return fs.existsSync(path.join(root, 'donnees-jeux')) ? path.join(root, 'donnees-jeux', 'aniquizz') : null;
}

/** Recopie les succès dans le succes.json du launcher (sans jamais en retirer). */
function mirror(dir, unlocked) {
  if (!dir) return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'succes.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* pas encore de fichier */ }
    let cur = data.unlocked;
    if (Array.isArray(cur)) cur = Object.fromEntries(cur.map(k => [k, new Date().toISOString()]));
    if (!cur || typeof cur !== 'object') cur = {};
    const merged = { ...unlocked, ...cur };
    if (Object.keys(merged).length === Object.keys(cur).length) return true; // rien de neuf
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ...data, unlocked: merged }));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

module.exports = { DEFS, PLATINUM, emptyCounts, addGame, countsFromHistory, earned, update, launcherDir, mirror };
