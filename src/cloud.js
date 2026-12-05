// Données en ligne (compte Ednid du launcher, projet Supabase commun) :
//  - ma propre liste AniRate (table anirate_entries, seulement mes lignes) ;
//  - les chiffres anonymes de la communauté AniRate pour la difficulté :
//    fonction aniquizz_seen (ednid-factory/supabase/aniquizz.sql) : combien de joueurs ont vu chaque animé.
// Sans compte ou sans la fonction, la difficulté se règle sur la popularité, sans erreur.
'use strict';

let fetchImpl = (...a) => fetch(...a);
function setFetch(f) { if (f) fetchImpl = f; }

const usable = acc => !!(acc && acc.signedIn && acc.user && acc.supabase && acc.supabase.url && acc.supabase.anonKey && acc.supabase.accessToken);

async function call(acc, method, query, body, extra) {
  if (!usable(acc)) return { ok: false, reason: 'no-account' };
  let res;
  try {
    res = await fetchImpl(`${acc.supabase.url.replace(/\/$/, '')}/rest/v1/${query}`, {
      method,
      headers: { apikey: acc.supabase.anonKey, Authorization: `Bearer ${acc.supabase.accessToken}`, 'Content-Type': 'application/json', Accept: 'application/json', ...(extra || {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) { return { ok: false, reason: 'network', error: e.message }; }
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* vide */ }
  if (!res.ok) {
    const missing = res.status === 404 || /PGRST202|PGRST205|42P01|42883|does not exist|Could not find/i.test(text);
    return { ok: false, reason: missing ? 'missing' : res.status === 401 ? 'expired' : 'error', status: res.status, error: (data && data.message) || text.slice(0, 200) };
  }
  return { ok: true, data };
}

// Ma liste AniRate en ligne : animés terminés, en cours ou revus
async function myList(acc) {
  if (!usable(acc)) return { ok: false, reason: 'no-account' };
  const r = await call(acc, 'GET', `anirate_entries?select=media_id,status&user_id=eq.${encodeURIComponent(acc.user.id)}&status=in.(COMPLETED,CURRENT,REPEATING)&limit=5000`);
  return r.ok ? { ok: true, ids: (r.data || []).map(x => x.media_id) } : r;
}

/**
 * Pour chaque animé : nombre de joueurs AniRate qui l'ont vu ; total = joueurs AniRate.
 * Renvoie { ok, total, viewers: { id: n } }.
 */
async function community(acc, ids) {
  const list = [...new Set(ids.map(Number).filter(n => n > 0))];
  const viewers = {};
  let total = 0;
  for (let i = 0; i < list.length || i === 0; i += 500) {
    const r = await call(acc, 'POST', 'rpc/aniquizz_seen', { ids: list.slice(i, i + 500) });
    if (!r.ok) return r;
    for (const x of r.data || []) {
      total = Math.max(total, x.players || 0);
      if (x.media_id) viewers[x.media_id] = x.viewers || 0;
    }
    if (!list.length) break;
  }
  return { ok: true, total, viewers };
}

// Les animés les plus vus par les joueurs AniRate
async function popular(acc, n = 300) {
  const r = await call(acc, 'POST', 'rpc/aniquizz_popular', { n });
  return r.ok ? { ok: true, rows: (r.data || []).map(x => ({ id: x.media_id, viewers: x.viewers })) } : r;
}

/* ------------------------- Générique du jour : classement entre amis -------------------------
 * Table aniquizz_daily (ednid-factory/supabase/aniquizz.sql) : un résultat par joueur et par jour,
 * visible par ses amis seulement. Sans la table : reason 'missing', le défi marche quand même. */
async function dailySubmit(acc, day, tries, won) {
  if (!usable(acc)) return { ok: false, reason: 'no-account' };
  return call(acc, 'POST', 'aniquizz_daily?on_conflict=user_id,day', { day, tries, won: !!won }, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
}

async function dailyBoard(acc, day) {
  const r = await call(acc, 'POST', 'rpc/aniquizz_daily_board', { d: day });
  return r.ok ? { ok: true, rows: (r.data || []).map(x => ({ uid: x.user_id, name: x.name || 'Joueur', avatar: x.avatar || '', tries: x.tries, won: !!x.won, me: x.user_id === acc.user.id })) } : r;
}

module.exports = { setFetch, usable, myList, community, popular, dailySubmit, dailyBoard };
