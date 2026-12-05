// « Le générique du jour » : le même générique pour tout le monde chaque jour, six essais.
// Partagé par le processus principal (Node) et la page (chargé avant app.js).
'use strict';

const CLIPS = [1, 2, 4, 7, 11, 16];   // secondes d'extrait à chaque essai
const TRIES = CLIPS.length;
const TZ = 'Europe/Paris';            // le défi change à minuit, heure de Paris
const FIRST_DAY = '2026-12-05';       // défi n° 1
const MIN_POPULARITY = 100000;        // animés assez connus (membres AniList)

// Jour du défi « AAAA-MM-JJ » (heure de Paris)
function dayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}
const dayMs = day => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const dayDiff = (a, b) => Math.round((dayMs(b) - dayMs(a)) / 86400000);
const dayNumber = day => dayDiff(FIRST_DAY, day) + 1;
const dayLabel = day => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
function addDays(day, n) { return new Date(dayMs(day) + n * 86400000).toISOString().slice(0, 10); }

// FNV-1a 32 bits
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Le générique du jour, le même sur tous les PC : parmi les animés connus, celui dont
 * l'empreinte (jour + identifiant) est la plus petite. Deux catalogues un peu différents
 * donnent le même animé tant que le gagnant est dans les deux.
 *   catalogue : [{ id, popularity, themes: [{ slug, type, audio }] }]
 * Renvoie { animeId, slug } ou null.
 */
function pickDaily(catalogue, day) {
  const ops = a => (a.themes || []).filter(t => t.type === 'OP' && t.audio);
  let pool = catalogue.filter(a => !a.adult && (a.popularity || 0) >= MIN_POPULARITY && ops(a).length);
  if (pool.length < 30) {
    pool = catalogue.filter(a => !a.adult && ops(a).length)
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 150);
  }
  let best = null, bh = Infinity;
  for (const a of pool) {
    const h = hash(`${day}:${a.id}`);
    if (h < bh || (h === bh && a.id < best.id)) { bh = h; best = a; }
  }
  if (!best) return null;
  let theme = null, th = Infinity;
  for (const t of ops(best)) {
    const h = hash(`${day}:${best.id}:${t.slug}`);
    if (h < th) { th = h; theme = t; }
  }
  return { animeId: best.id, slug: theme.slug };
}

/* ------------------------------------ Indices ------------------------------------ */
const FORMATS = { TV: 'Série TV', TV_SHORT: 'Série courte', MOVIE: 'Film', ONA: 'Série web (ONA)', OVA: 'OVA', SPECIAL: 'Épisode spécial' };

// Indices débloqués après chaque essai raté ou passé
function hints(info, misses) {
  const t = (info && info.theme) || {};
  // initiale du nom de la licence (toute la licence est une bonne réponse)
  const title = (info && (info.franchise || (info.titles && (info.titles.fr || info.titles.romaji || info.titles.english)))) || '';
  const all = [
    { label: 'Année', value: info && info.year ? String(info.year) : 'inconnue' },
    { label: 'Format', value: FORMATS[info && info.format] || 'inconnu' },
    { label: 'Générique', value: `Opening ${t.seq || 1}` },
    { label: 'Artiste', value: (t.artists || []).map(a => a.name).join(', ') || 'inconnu' },
    { label: 'Initiale', value: title ? `${title.trim()[0].toUpperCase()}… (${title.replace(/[^\p{L}\p{N}]/gu, '').length} caractères)` : '?' },
  ];
  return all.slice(0, Math.max(0, Math.min(all.length, misses)));
}

/* ------------------------------------ Résultat ------------------------------------ */
// guesses : [{ text, ok } | { skip: true }]
function clipFor(guesses) { return CLIPS[Math.min(TRIES - 1, (guesses || []).length)]; }
function isDone(r) { return !!(r && (r.won || (r.guesses || []).length >= TRIES)); }

function squares(r) {
  const g = (r && r.guesses) || [];
  const out = [];
  for (let i = 0; i < TRIES; i++) {
    const x = g[i];
    out.push(!x ? '⬜' : x.ok ? '🟩' : x.skip ? '⬛' : '🟥');
  }
  return out.join('');
}

function shareText(r) {
  const n = r.won ? r.guesses.length : 'X';
  return `AniQuizz · Générique du jour n° ${dayNumber(r.day)} (${dayLabel(r.day)})\n🎵 ${squares(r)} ${n}/${TRIES}`;
}

// days : { 'AAAA-MM-JJ': { day, guesses, won, done } }
function stats(days, today) {
  const done = Object.values(days || {}).filter(isDone).sort((a, b) => (a.day < b.day ? -1 : 1));
  const dist = [0, 0, 0, 0, 0, 0];
  let won = 0, max = 0, run = 0, prev = null;
  for (const r of done) {
    if (r.won) {
      won++;
      dist[r.guesses.length - 1]++;
      run = prev && dayDiff(prev, r.day) === 1 && run ? run + 1 : 1;
      max = Math.max(max, run);
    } else run = 0;
    prev = r.day;
  }
  // la série en cours s'arrête si hier n'a pas été gagné (et aujourd'hui pas encore joué)
  const last = done[done.length - 1];
  const current = last && last.won && today && dayDiff(last.day, today) <= 1 ? run : 0;
  return { played: done.length, won, pct: done.length ? Math.round((won / done.length) * 100) : 0, streak: current, maxStreak: max, dist };
}

module.exports = { CLIPS, TRIES, FIRST_DAY, dayKey, dayNumber, dayLabel, dayDiff, addDays, hash, pickDaily, hints, clipFor, isDone, squares, shareText, stats, FORMATS };
