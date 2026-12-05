// Openings et endings : API publique d'AnimeThemes (GraphQL, https://api-docs.animethemes.moe).
// Usage non commercial, 90 requêtes par minute au plus (conditions : animethemes.moe/about/terms-of-service).
// On garde les informations (quel morceau, quel artiste, OP ou ED, pour quel animé) et le lien
// du fichier audio, lu en ligne pendant la partie : rien n'est téléchargé ni gardé sur le PC.
// Une requête toutes les 0,8 s au plus (75 par minute, sous leur limite de 90).
'use strict';

const ENDPOINT = 'https://rs.animethemes.moe/graphql';
const UA = 'AniQuizz/1.0 (Ednid Factory; +https://github.com/Hiryonn/AniQuizz)';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

let last = 0;
let chain = Promise.resolve();
function queued(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, last + 800 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

const QUERY = `query ($id: [Int!]) { filterAnimeByExternalSite(site: ANILIST, id: $id) {
  resourcesV2 { site externalId }
  themes { type sequence slug
    song { title { romaji native } staff { role as artist { name { main native } } } }
    entries { nsfw spoiler videos { nodes { audio { link } } } }
  } } }`;

async function gql(ids, tries = 3) {
  return queued(async () => {
    let res;
    try {
      res = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
        body: JSON.stringify({ query: QUERY, variables: { id: ids } }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      throw Object.assign(new Error('AnimeThemes injoignable : ' + e.message), { network: true });
    }
    if (res.status === 429 && tries > 1) {
      const s = parseInt(res.headers.get('retry-after') || '60', 10);
      await new Promise(r => setTimeout(r, Math.min(65, s + 1) * 1000));
      return { retry: true };
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.errors) throw Object.assign(new Error(`AnimeThemes : ${(json && json.errors && json.errors[0] && json.errors[0].message) || 'HTTP ' + res.status}`), { network: res.status >= 500 });
    return json.data.filterAnimeByExternalSite || [];
  }).then(r => (r && r.retry ? gql(ids, tries - 1) : r));
}

// Interprètes d'un morceau (« Performance »), sinon tout le monde
function artistsOf(song) {
  const staff = (song && song.staff) || [];
  const perf = staff.filter(s => /perform/i.test(s.role || ''));
  return (perf.length ? perf : staff).map(s => ({
    name: s.as || (s.artist && s.artist.name && s.artist.name.main) || '',
    native: (s.artist && s.artist.name && s.artist.name.native) || '',
  })).filter(a => a.name).slice(0, 4);
}

function slimTheme(t) {
  if (!t || !t.song || !['OP', 'ED'].includes(t.type)) return null;
  const entries = (t.entries || []).filter(e => !e.nsfw && !e.spoiler);
  if (!entries.length) return null;
  const audio = entries.flatMap(e => ((e.videos && e.videos.nodes) || []).map(v => v.audio && v.audio.link)).find(Boolean) || '';
  const title = (t.song.title && (t.song.title.romaji || t.song.title.native)) || '';
  if (!title) return null;
  return {
    slug: t.slug,
    type: t.type,
    seq: t.sequence || 1,
    song: title,
    songNative: (t.song.title && t.song.title.native) || '',
    artists: artistsOf(t.song),
    audio: /^https:\/\/a\.animethemes\.moe\//.test(audio) ? audio : '',
  };
}

/**
 * Thèmes de plusieurs animés (id AniList), 25 par requête.
 * Renvoie Map id -> [thème] (tableau vide : animé connu d'AnimeThemes sans OP/ED, ou absent).
 */
async function forAnime(ids, onProgress) {
  const list = [...new Set(ids.map(Number).filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < list.length; i += 25) {
    const part = list.slice(i, i + 25);
    const rows = await gql(part);
    for (const id of part) out.set(id, []);
    for (const a of rows) {
      const mine = (a.resourcesV2 || []).filter(r => r.site === 'ANILIST' && part.includes(r.externalId)).map(r => r.externalId);
      const themes = (a.themes || []).map(slimTheme).filter(Boolean);
      // un même OP peut apparaître deux fois (versions) : on garde le premier
      const uniq = [];
      for (const t of themes) if (!uniq.some(u => u.slug === t.slug)) uniq.push(t);
      for (const id of mine) out.set(id, [...out.get(id), ...uniq]);
    }
    if (onProgress) onProgress(Math.min(list.length, i + 25), list.length);
  }
  return out;
}

module.exports = { setFetch, forAnime, slimTheme, artistsOf };
