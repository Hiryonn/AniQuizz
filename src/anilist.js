// Fiches d'animés : API GraphQL publique d'AniList (gratuite pour un usage non commercial,
// 90 requêtes par minute au plus, parfois 30 quand leur serveur est chargé).
// https://docs.anilist.co/guide/terms-of-use
// AniQuizz n'y prend que les titres, l'affiche, les genres (forces et faiblesses de l'Expédition) et la popularité (repli de la difficulté
// quand il y a peu de joueurs AniRate). Aucune note AniList n'est affichée.
'use strict';

const ENDPOINT = 'https://graphql.anilist.co';
const UA = 'AniQuizz/1.0 (+https://github.com/Hiryonn/AniQuizz)';

let fetchers = [(...a) => fetch(...a)];
function setFetch(...fns) { fetchers = fns.filter(Boolean); }

async function fetchAny(url, opts = {}) {
  let lastErr = null, lastRes = null;
  for (const f of fetchers) {
    try {
      const res = await f(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (res.ok || res.status === 404 || res.status === 429 || res.status === 400) return res;
      lastRes = res;
    } catch (err) { lastErr = err; }
  }
  if (lastRes) return lastRes;
  const e = new Error(`Pas de connexion aux fiches d'animés : ${lastErr ? lastErr.message : 'erreur réseau'}`);
  e.network = true;
  throw e;
}

// Une requête à la fois, espacées de 700 ms
let chain = Promise.resolve();
let last = 0;
function queued(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, last + 700 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

async function gql(query, variables = {}, tries = 3) {
  const data = await queued(async () => {
    const res = await fetchAny(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 429 && tries > 1) {
      const s = parseInt(res.headers.get('retry-after') || '30', 10);
      await new Promise(r => setTimeout(r, Math.min(65, s + 1) * 1000));
      return { retry: true };
    }
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = JSON.parse(text); } catch { /* page de blocage */ }
    if (!json) throw Object.assign(new Error(`Réponse inattendue du serveur des fiches (HTTP ${res.status})`), { network: true });
    if (!res.ok || json.errors) throw new Error(`Fiches d'animés : ${(json.errors && json.errors[0] && json.errors[0].message) || 'HTTP ' + res.status}`);
    return { data: json.data };
  });
  if (data.retry) return gql(query, variables, tries - 1);
  return data.data;
}

const CARD = `
  id isAdult format popularity season seasonYear synonyms genres
  startDate { year }
  title { romaji english native }
  coverImage { large color }
  relations { edges { relationType node { id type title { romaji english } } } }
`;

// Relations qui restent dans la même licence (saisons, parties, films, OAV, récaps, versions
// alternatives). SPIN_OFF, CHARACTER, OTHER, ADAPTATION… relient des œuvres différentes : ignorées.
// PARENT est ambigu (inverse de SIDE_STORY mais aussi de SPIN_OFF) : tri dans quiz.franchises().
const SAME_FRANCHISE = new Set(['SEQUEL', 'PREQUEL', 'PARENT', 'SIDE_STORY', 'SUMMARY', 'ALTERNATIVE', 'COMPILATION', 'CONTAINS']);

function relations(m) {
  const out = [];
  for (const e of (m.relations && m.relations.edges) || []) {
    const n = e && e.node;
    if (!n || n.type !== 'ANIME' || !SAME_FRANCHISE.has(e.relationType)) continue;
    const t = n.title || {};
    out.push({ id: n.id, type: e.relationType, titles: [t.romaji, t.english].filter(Boolean) });
  }
  return out;
}

// Ce qu'on garde dans le catalogue
function slim(m) {
  const t = m.title || {};
  return {
    id: m.id,
    titles: {
      fr: '', romaji: t.romaji || '', english: t.english || '', native: t.native || '',
      // les autres noms connus (latins seulement : on répond au clavier)
      synonyms: (m.synonyms || []).filter(s => /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(s) && s.length <= 80).slice(0, 6),
    },
    cover: (m.coverImage && m.coverImage.large) || '',
    color: (m.coverImage && m.coverImage.color) || '',
    year: m.seasonYear || (m.startDate && m.startDate.year) || null,
    // saison de diffusion (Winter, Spring, Summer, Fall) : genres forts des tenues de saison
    season: ({ WINTER: 'Winter', SPRING: 'Spring', SUMMER: 'Summer', FALL: 'Fall' })[m.season] || '',
    format: m.format || '',
    popularity: m.popularity || 0,
    adult: !!m.isAdult,
    genres: Array.isArray(m.genres) ? m.genres.slice(0, 10) : [],
    rel: relations(m), // même licence : saisons, films, OAV…
  };
}

async function cards(ids) {
  const out = [];
  const list = [...new Set(ids.map(Number).filter(Boolean))];
  for (let i = 0; i < list.length; i += 50) {
    const d = await gql(`query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ${CARD} } } }`, { ids: list.slice(i, i + 50) });
    out.push(...d.Page.media.filter(m => !m.isAdult).map(slim));
  }
  return out;
}

// Les animés les plus suivis (séries, films, ONA), page par page
async function popular(pages = 12, onPage) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const d = await gql(`query ($page: Int) { Page(page: $page, perPage: 50) { pageInfo { hasNextPage } media(type: ANIME, isAdult: false, sort: POPULARITY_DESC, format_in: [TV, TV_SHORT, MOVIE, ONA, OVA]) { ${CARD} } } }`, { page });
    out.push(...d.Page.media.map(slim));
    if (onPage) onPage(page, pages);
    if (!d.Page.pageInfo.hasNextPage) break;
  }
  return out;
}

module.exports = { setFetch, gql, cards, popular, slim, SAME_FRANCHISE };
