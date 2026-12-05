// Règles du quiz, partagées par le processus principal (Node) et la page (chargé avant app.js) :
// comparaison des réponses, difficulté, tirage des morceaux, points.
'use strict';

/* ---------------------------------- Réponses ---------------------------------- */
// « Shingeki no Kyojin: The Final Season » -> « shingekinokyojinthefinalseason »
function norm(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[×x](?=\s*\d)/g, 'x')
    .replace(/&/g, 'and')
    .replace(/ō|ou|oo/g, 'o').replace(/ū|uu/g, 'u') // Shōnen / Shounen / Shonen
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

// Le titre sans « saison 2 », « 2nd Season », « Part 2 », « The Final Season »… : un animé
// d'une série est reconnu par le nom de la série (comme pour la plupart des quiz musicaux).
function base(s) {
  const t = String(s || '')
    .replace(/\s*\(?\b(?:season|saison|cour)\s*\d+\)?/ig, ' ')
    .replace(/\s*\b\d+(?:st|nd|rd|th|e|ème)\s+(?:season|saison)\b/ig, ' ')
    .replace(/\s*[-–:]?\s*\b(?:part|partie)\s*\d+\b/ig, ' ')
    .replace(/\s*[-–:]?\s*\bthe final season\b/ig, ' ')
    .replace(/\s+(?:II|III|IV|V|VI|2|3|4|5|6)$/i, ' ');
  return norm(t);
}

// Toutes les façons acceptées d'écrire un animé : titres (français, romaji, anglais, autres)
function titlesOf(anime) {
  const t = (anime && anime.titles) || {};
  return [t.fr, t.romaji, t.english, ...(t.synonyms || [])].filter(Boolean);
}

function isCorrect(answer, anime) {
  const a = norm(answer);
  if (!a || a.length < 2) return false;
  const ab = base(answer);
  for (const t of titlesOf(anime)) {
    if (norm(t) === a) return true;
    const tb = base(t);
    if (tb && tb.length >= 3 && tb === ab) return true;
  }
  return false;
}

/* --------------------------------- Autocomplétion --------------------------------- */
// dict : [{ id, label, n }] ; on cherche dans chaque titre (début de mot d'abord)
function buildDict(animes) {
  const out = [];
  const seen = new Set();
  for (const a of animes) {
    const ti = (a && a.titles) || {};
    // autres noms : seulement ceux écrits en alphabet latin simple (pas « Phần 2 »…)
    const syn = (ti.synonyms || []).filter(s => /^[\x20-\x7E\u00C0-\u00FF\u2019\u00D7\u2605\u2606\u266A]+$/.test(s));
    for (const t of [ti.fr, ti.romaji, ti.english, ...syn].filter(Boolean)) {
      const k = norm(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push({ id: a.id, label: t, n: k, w: ' ' + String(t).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '') });
    }
  }
  return out.sort((x, y) => x.label.length - y.label.length);
}

function suggest(dict, text, max = 8) {
  const q = norm(text);
  if (!q) return [];
  const words = String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const scored = [];
  for (const d of dict) {
    let s = -1;
    if (d.n.startsWith(q)) s = 3;
    else if (words.length && words.every(w => d.w.includes(' ' + w) || d.w.includes(w))) s = words.every(w => d.w.includes(' ' + w)) ? 2 : 1;
    else if (d.n.includes(q)) s = 1;
    if (s >= 0) scored.push([s, d]);
    if (scored.length > 400) break;
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].label.length - b[1].label.length);
  return scored.slice(0, max).map(x => x[1]);
}

/* ---------------------------------- Difficulté ----------------------------------
 * « Facilité » d'un animé entre 0 et 1 :
 *  - d'abord la part des joueurs AniRate qui l'ont vu (Terminé, En cours, Revisionnage) :
 *    vu par la moitié des joueurs ou plus = 1 ;
 *  - tant qu'il y a peu de joueurs AniRate, mélangée à sa popularité (rang dans le catalogue).
 * Les endings et les openings suivants sont un peu plus durs que le premier opening.
 */
const MIN_COMMUNITY = 20; // à partir de 20 joueurs AniRate, seule la communauté compte

function animeEase(anime, community) {
  const pop = typeof anime.popRank === 'number' ? anime.popRank : 0.3;
  const c = community || {};
  const total = c.total || 0;
  if (!total) return pop;
  const viewers = (c.viewers && c.viewers[anime.id]) || 0;
  const comm = Math.min(1, viewers / total / 0.5);
  const w = Math.min(1, total / MIN_COMMUNITY);
  return w * comm + (1 - w) * pop;
}

function songEase(anime, theme, community) {
  let e = animeEase(anime, community);
  if (theme.type === 'ED') e *= 0.8;
  else if ((theme.seq || 1) > 1) e *= 0.9;
  return Math.max(0, Math.min(1, e));
}

const LEVELS = { facile: [0.6, 1.01], moyen: [0.3, 0.6], difficile: [0, 0.3] };
function level(ease) {
  return ease >= 0.6 ? 'facile' : ease >= 0.3 ? 'moyen' : 'difficile';
}
const LEVEL_NAMES = { facile: 'Facile', moyen: 'Moyen', difficile: 'Difficile' };

/* ------------------------------------ Tirage ------------------------------------ */
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * Choisit les morceaux d'une partie, dans l'ordre où ils seront joués (avec des remplaçants :
 * un extrait introuvable est sauté).
 *   catalogue : [{ id, titles, popRank, themes: [{ slug, type, seq, song, artists }] }]
 *   players   : [{ uid, seen: [id AniList] }] (joueurs présents)
 *   s : { rounds, types: 'both'|'OP'|'ED', difficulty: 'melange'|'facile'|'moyen'|'difficile', discovery: 0..1 }
 * Renvoie [{ animeId, slug, ease, level, from: uid|null }] (3 fois plus que de manches, au plus).
 * Comme dans les listes des quiz musicaux : on tire tour à tour dans la liste de chaque joueur,
 * pour que chacun ait sa part d'animés connus ; « découverte » = animés vus par personne.
 */
function pick(catalogue, players, s, community, seed = Date.now()) {
  const rand = rng(seed);
  const want = Math.max(1, Math.min(100, s.rounds | 0 || 10));
  const okType = t => (s.types === 'OP' ? t.type === 'OP' : s.types === 'ED' ? t.type === 'ED' : t.type === 'OP' || t.type === 'ED');
  const byId = new Map(catalogue.map(a => [a.id, a]));
  const seenBy = new Map(); // id -> [uid]
  for (const p of players) for (const id of p.seen || []) { if (!seenBy.has(id)) seenBy.set(id, []); seenBy.get(id).push(p.uid); }

  const songsOf = a => (a.themes || []).filter(okType).map(t => {
    const ease = songEase(a, t, community);
    return { animeId: a.id, slug: t.slug, ease, level: level(ease) };
  });
  const fits = x => s.difficulty === 'melange' || !s.difficulty || x.level === s.difficulty;
  // trop peu de morceaux au bon niveau : on prend les plus proches
  const near = (list, n) => {
    const ok = list.filter(fits);
    if (ok.length >= n || s.difficulty === 'melange' || !s.difficulty) return ok;
    const [lo, hi] = LEVELS[s.difficulty];
    const mid = (lo + Math.min(1, hi)) / 2;
    return list.slice().sort((a, b) => Math.abs(a.ease - mid) - Math.abs(b.ease - mid)).slice(0, Math.max(n, ok.length));
  };

  const perPlayer = players.filter(p => (p.seen || []).length).map(p => ({
    uid: p.uid,
    songs: shuffle(near((p.seen || []).map(id => byId.get(id)).filter(Boolean).flatMap(songsOf), want * 3), rand),
  }));
  const unseen = shuffle(near(catalogue.filter(a => !seenBy.has(a.id)).flatMap(songsOf), want * 3), rand);
  const everyone = shuffle(near(catalogue.flatMap(songsOf), want * 3), rand);

  const discovery = perPlayer.length ? Math.max(0, Math.min(1, +s.discovery || 0)) : 1;
  const out = [];
  const usedAnime = new Set();
  const take = (list, from) => {
    while (list.length) {
      const x = list.shift();
      if (usedAnime.has(x.animeId)) continue;
      usedAnime.add(x.animeId);
      out.push({ ...x, from });
      return true;
    }
    return false;
  };
  const total = want * 3;
  let turn = Math.floor(rand() * Math.max(1, perPlayer.length));
  let guard = 0;
  while (out.length < total && guard++ < total * 20) {
    const discover = rand() < discovery;
    let ok = false;
    if (!discover && perPlayer.length) {
      for (let k = 0; k < perPlayer.length && !ok; k++) {
        const p = perPlayer[(turn + k) % perPlayer.length];
        ok = take(p.songs, p.uid);
      }
      turn++;
    }
    if (!ok) ok = take(unseen, null) || take(everyone, null);
    if (!ok && discover && perPlayer.length) {
      for (const p of perPlayer) if (take(p.songs, p.uid)) { ok = true; break; }
    }
    if (!ok) break;
  }
  return out;
}

/* ------------------------------------ Points ------------------------------------ */
// Bonne réponse : 100 points, plus jusqu'à 50 selon la vitesse
function points(ok, ms, durationMs) {
  if (!ok) return 0;
  const left = Math.max(0, Math.min(1, 1 - (ms || 0) / Math.max(1, durationMs)));
  return 100 + Math.round(50 * left);
}

function standings(scores, names) {
  return Object.entries(scores || {})
    .map(([uid, s]) => ({ uid, name: (names && names[uid]) || 'Joueur', points: s.points || 0, correct: s.correct || 0, time: s.time || 0 }))
    .sort((a, b) => b.points - a.points || b.correct - a.correct || a.time - b.time);
}

const THEME_NAMES = { OP: 'Opening', ED: 'Ending', IN: 'Insert' };
function themeLabel(t) {
  if (!t) return '';
  return `${THEME_NAMES[t.type] || t.type}${t.seq ? ' ' + t.seq : ''}`;
}

module.exports = {
  norm, base, titlesOf, isCorrect, buildDict, suggest,
  animeEase, songEase, level, LEVELS, LEVEL_NAMES, MIN_COMMUNITY,
  rng, shuffle, pick, points, standings, themeLabel,
};
