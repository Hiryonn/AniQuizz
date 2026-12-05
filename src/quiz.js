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
    .replace(/\s+(?:I|II|III|IV|V|VI|1|2|3|4|5|6)$/i, ' ');
  return norm(t);
}

// Toutes les façons acceptées d'écrire un animé : ses titres (français, romaji, anglais, autres)
// et ceux de toute sa licence (anime.accept : autres saisons, films, OAV…)
function titlesOf(anime) {
  const t = (anime && anime.titles) || {};
  return [t.fr, t.romaji, t.english, ...(t.synonyms || []), ...((anime && anime.accept) || [])].filter(Boolean);
}

function isCorrect(answer, anime) {
  const a = norm(answer);
  if (!a || a.length < 2) return false;
  const ab = base(answer);
  for (const t of titlesOf(anime)) {
    if (norm(t) === a) return true;
    const tb = base(t);
    if (tb && tb.length >= 3 && tb === ab) return true;
    // « Demon Slayer » pour « Demon Slayer: Kimetsu no Yaiba », « Fate/stay night » pour « …: Unlimited Blade Works »
    const head = String(t).split(/\s*[:：]\s+|\s+[-–]\s+/)[0];
    if (head !== t) { const h = norm(head), hb = base(head); if ((h.length >= 5 && h === a) || (hb.length >= 5 && hb === ab)) return true; }
  }
  return false;
}

/* ----------------------------------- Licences -----------------------------------
 * Une licence = toutes les saisons, parties, films, OAV, spéciaux d'une même œuvre, reliés par
 * les relations AniList (anime.rel : [{ id, type, titles }]). Toute réponse donnant un titre de
 * la licence est juste. PARENT est l'inverse de SIDE_STORY mais aussi de SPIN_OFF (Railgun ->
 * Index) : on ne le suit que si le parent nous liste comme histoire annexe, ou, parent inconnu,
 * si l'on est un film, un OAV ou un spécial.
 */
const SIDE_FORMATS = new Set(['OVA', 'SPECIAL', 'MOVIE', 'MUSIC']);
const SAME_FRANCHISE = new Set(['SEQUEL', 'PREQUEL', 'PARENT', 'SIDE_STORY', 'SUMMARY', 'ALTERNATIVE', 'COMPILATION', 'CONTAINS']);

// Titre d'affichage d'une licence : « L'Attaque des Titans, saison 3 » -> « L'Attaque des Titans »
function seriesTitle(s) {
  const t = String(s || '')
    .replace(/\s*[,:–-]?\s*\(?\b(?:season|saison|cour)\s*\d+\)?/ig, '')
    .replace(/\s*[,:–-]?\s*\b\d+(?:st|nd|rd|th|e|ème)\s+(?:season|saison)\b/ig, '')
    .replace(/\s*[,:–-]?\s*\b(?:part|partie)\s*\d+\b/ig, '')
    .replace(/\s*[,:–-]?\s*\bthe final season\b/ig, '')
    .replace(/\s+(?:II|III|IV|2|3|4|5|6)$/, '')
    .replace(/[\s,:–-]+$/, '')
    .trim();
  return t || String(s || '');
}

// Nom de la licence : le titre de l'entrée la plus suivie, raccourci quand c'est possible
// (« Dragon Ball Z » -> « Dragon Ball », « JoJo's Bizarre Adventure: Stardust Crusaders » ->
// « JoJo's Bizarre Adventure »)
const headOf = s => String(s || '').split(/\s*[:：]\s+|\s+[-–]\s+/)[0].trim();
function franchiseLabel(main, members) {
  const shown = m => { const t = m.titles || {}; return seriesTitle(t.fr || t.english || t.romaji); };
  const mainT = shown(main);
  const mn = norm(mainT);
  // 1. un autre titre de la licence qui commence le titre principal
  const prefixes = members.map(shown).filter(t => { const n = norm(t); return n.length >= 4 && n !== mn && mn.startsWith(n); });
  if (prefixes.length) return prefixes.sort((a, b) => a.length - b.length)[0];
  // 2. la partie avant « : » partagée par la moitié des entrées
  const h = headOf(mainT);
  if (h !== mainT && norm(h).length >= 4 && members.length > 1) {
    const share = members.filter(m => { const t = m.titles || {}; return [t.fr, t.english, t.romaji].some(x => x && norm(headOf(seriesTitle(x))) === norm(h)); }).length;
    if (share * 2 >= members.length) return h;
  }
  return mainT;
}

function franchises(animes) {
  const byId = new Map(animes.map(a => [a.id, a]));
  const up = new Map();
  const find = x => { let r = x; while (up.has(r) && up.get(r) !== r) r = up.get(r); let y = x; while (up.has(y) && up.get(y) !== r) { const n = up.get(y); up.set(y, r); y = n; } return r; };
  const join = (x, y) => { const a = find(x), b = find(y); if (a !== b) up.set(Math.max(a, b), Math.min(a, b)); };
  for (const a of animes) up.set(a.id, find(a.id));
  const keep = (a, r) => {
    if (!SAME_FRANCHISE.has(r.type)) return false; // spin-off, personnage commun… : autre licence
    if (r.type !== 'PARENT') return true;
    // le parent nous liste comme histoire annexe : même licence ; sinon (spin-off, ou parent
    // qui ne nous liste pas) : seulement si l'on est un film, un OAV ou un spécial
    const p = byId.get(r.id);
    if (p && p.rel && p.rel.some(x => x.id === a.id && x.type !== 'PARENT')) return true;
    return SIDE_FORMATS.has(a.format);
  };
  for (const a of animes) for (const r of a.rel || []) if (keep(a, r)) { if (!up.has(r.id)) up.set(r.id, r.id); join(a.id, r.id); }

  const groups = new Map(); // racine -> { members, extra }
  const g = k => { if (!groups.has(k)) groups.set(k, { members: [], extra: new Set() }); return groups.get(k); };
  for (const a of animes) g(find(a.id)).members.push(a);
  for (const a of animes) for (const r of a.rel || []) if (keep(a, r) && !byId.has(r.id)) for (const t of r.titles || []) g(find(r.id)).extra.add(t);

  const out = new Map(); // id -> { key, label, titles }
  for (const [key, grp] of groups) {
    if (!grp.members.length) continue;
    const main = grp.members.slice().sort((x, y) => (y.popularity || 0) - (x.popularity || 0))[0];
    const label = franchiseLabel(main, grp.members);
    const titles = [...new Set([label, ...grp.members.flatMap(m => titlesOf({ titles: m.titles })), ...grp.extra])].filter(Boolean);
    const f = { key, label, titles, size: grp.members.length };
    for (const m of grp.members) out.set(m.id, f);
  }
  return out;
}

/* --------------------------------- Autocomplétion --------------------------------- */
// dict : [{ id, label, title, n }] ; on cherche dans chaque titre (début de mot d'abord).
// animes : [{ id, titles }] (un animé) ou [{ id, label, all: [titres] }] (une licence :
// une seule suggestion, son titre principal, quel que soit le titre tapé).
// Autres noms : seulement ceux écrits en alphabet latin simple (pas « Phần 2 »…).
const latinOnly = s => /^[\x20-\x7E\u00C0-\u00FF\u2019\u00D7\u2605\u2606\u266A\u00B0\u2022]+$/.test(s);
function buildDict(animes) {
  const out = [];
  const seen = new Set();
  for (const a of animes) {
    if (!a) continue;
    const ti = a.titles || {};
    const list = a.all
      ? [a.label, ...a.all.filter(latinOnly)]
      : [ti.fr, ti.romaji, ti.english, ...(ti.synonyms || []).filter(latinOnly)];
    for (const t of list.filter(Boolean)) {
      const k = norm(t);
      if (!k || seen.has(a.id + ':' + k)) continue;
      seen.add(a.id + ':' + k);
      out.push({ id: a.id, label: a.label || t, title: t, n: k, w: ' ' + String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '') });
    }
  }
  return out.sort((x, y) => x.title.length - y.title.length);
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
    if (scored.length > 1500) break;
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].title.length - b[1].title.length);
  // une suggestion par licence (et par titre affiché)
  const ids = new Set(), labels = new Set(), out = [];
  for (const [, d] of scored) {
    const lk = norm(d.label);
    if (ids.has(d.id) || labels.has(lk)) continue;
    ids.add(d.id); labels.add(lk);
    out.push(d);
    if (out.length >= max) break;
  }
  return out;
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
  const usedAnime = new Set(); // licences déjà tirées : pas deux saisons de la même œuvre
  const fkey = id => { const a = byId.get(id); return (a && a.fid) || id; };
  const take = (list, from) => {
    while (list.length) {
      const x = list.shift();
      if (usedAnime.has(fkey(x.animeId))) continue;
      usedAnime.add(fkey(x.animeId));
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
  norm, base, titlesOf, isCorrect, buildDict, suggest, franchises, seriesTitle,
  animeEase, songEase, level, LEVELS, LEVEL_NAMES, MIN_COMMUNITY,
  rng, shuffle, pick, points, standings, themeLabel,
};
