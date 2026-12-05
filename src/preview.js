// Extraits officiels de 30 s : API de recherche d'Apple (iTunes Search API).
// https://performance-partners.apple.com/search-api : environ 20 requêtes par minute ;
// les extraits doivent être présentés avec un lien vers le morceau sur Apple Music
// (bouton « Écouter sur Apple Music » à la révélation). On ne garde que le lien de l'extrait,
// jamais le fichier audio. Morceau introuvable = ignoré.
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const GAP = 3200; // ~19 requêtes par minute
let last = 0;
let chain = Promise.resolve();
function queued(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, last + GAP - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    last = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

const n = s => String(s || '').normalize('NFKC').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/ou|oo|ō/g, 'o').replace(/uu|ū/g, 'u').replace(/[^\p{L}\p{N}]+/gu, '');
const hasLatin = s => /[a-z]/i.test(String(s || ''));
const BAD = /instrumental|karaoke|off vocal|inst\.|tv size|tv ver|remix|acoustic|cover|8-bit|music box|piano ver|orchestra/i;

/**
 * Le bon résultat parmi ceux de la recherche, ou null :
 *  - même interprète (nom latin ou japonais) ;
 *  - même titre (romaji ou japonais), ou, si le titre d'Apple est en japonais, le premier
 *    résultat de cet interprète (la recherche s'est faite avec le titre romaji).
 */
function match(results, theme) {
  const names = (theme.artists || []).flatMap(a => [a.name, a.native]).map(n).filter(x => x.length >= 2);
  const titles = [theme.song, theme.songNative].map(n).filter(x => x.length >= 1);
  const wantBad = BAD.test(theme.song);
  const byArtist = (results || []).filter(r => {
    if (r.kind !== 'song' || !r.previewUrl) return false;
    const a = n(r.artistName);
    return names.some(x => a.includes(x) || (a.length >= 3 && x.includes(a)));
  }).filter(r => wantBad || !BAD.test(r.trackName));
  const exact = byArtist.find(r => {
    const t = n(r.trackName.replace(/\s*[([].*?[)\]]\s*/g, ' '));
    return titles.some(x => t === x || (x.length >= 4 && (t.startsWith(x) || x.startsWith(t) && t.length >= 4)));
  });
  if (exact) return exact;
  const first = byArtist[0];
  if (first && !hasLatin(first.trackName) && hasLatin(theme.song)) return first;
  return null;
}

async function search(term, country) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=15&country=${country}`;
  return queued(async () => {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'AniQuizz/1.0 (Ednid Factory)' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 403 || res.status === 429) throw Object.assign(new Error('Apple limite les recherches, on réessaie plus tard'), { busy: true });
    if (!res.ok) throw Object.assign(new Error('iTunes HTTP ' + res.status), { network: true });
    const text = await res.text();
    return (JSON.parse(text.trim() || '{}').results) || [];
  });
}

/**
 * Cherche l'extrait d'un thème : { url, link, track, artist, artwork } ou null.
 * Magasin japonais d'abord (catalogue anime le plus complet), puis français.
 */
async function find(theme) {
  const artist = (theme.artists && theme.artists[0] && theme.artists[0].name) || '';
  if (!artist || !theme.song) return null;
  const native = theme.artists[0].native;
  const tries = [[`${artist} ${theme.song}`, 'JP'], [`${artist} ${theme.song}`, 'FR']];
  if (native && native !== artist) tries.push([`${native} ${theme.songNative || theme.song}`, 'JP']);
  for (const [term, country] of tries) {
    const r = match(await search(term, country), theme);
    if (r) {
      return {
        url: r.previewUrl,
        link: String(r.trackViewUrl || '').replace(/[?&]uo=\d+/, ''),
        track: r.trackName,
        artist: r.artistName,
        artwork: String(r.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        country,
      };
    }
  }
  return null;
}

module.exports = { setFetch, find, match, search };
