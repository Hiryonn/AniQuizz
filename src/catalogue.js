// Catalogue du quiz, gardé sur le PC : les animés les plus suivis (AniList), ceux des joueurs
// et de la communauté AniRate, chacun avec ses titres (français, romaji, anglais) et ses
// openings / endings (AnimeThemes). Mis à jour en arrière-plan, une fois par semaine.
'use strict';

const Q = require('./quiz');

const WEEK = 7 * 86400 * 1000;
const THEMES_TTL = 14 * 86400 * 1000;

class Catalogue {
  /**
   * deps : { anilist, themes, frtitles, translations (objet cache), save(key), log }
   * data : { animes: { id: anime }, popularAt }
   */
  constructor(data, deps) {
    this.data = data && data.animes ? data : { animes: {}, popularAt: 0 };
    this.deps = deps;
    this.busy = null;
  }

  get list() { return Object.values(this.data.animes); }
  get(id) { return this.data.animes[id] || null; }

  // Animés jouables : au moins un OP ou un ED qu'on peut écouter sur AnimeThemes
  playable() {
    const out = [];
    for (const a of this.list) {
      const themes = (a.themes || []).filter(t => t.audio);
      if (themes.length) out.push(themes.length === a.themes.length ? a : { ...a, themes });
    }
    return out;
  }

  rank() {
    const all = this.list.slice().sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    all.forEach((a, i) => { a.popRank = all.length > 1 ? 1 - i / (all.length - 1) : 1; });
    this.group();
  }

  // Licences : toutes les saisons, films, OAV d'une œuvre (quiz.franchises) ; a.fid = la licence
  group() {
    this.fr = Q.franchises(this.list);
    for (const a of this.list) { const f = this.fr.get(a.id); a.fid = f ? f.key : a.id; }
  }
  franchise(id) {
    if (!this.fr) this.group();
    return this.fr.get(+id) || null;
  }

  /** Complète le catalogue. ids : animés à avoir absolument (listes des joueurs). */
  ensure(ids = [], onProgress = () => {}) {
    const run = async () => {
      const { anilist, themes } = this.deps;
      let changed = false;
      // 1. les plus suivis, une fois par semaine
      if (!this.data.popularAt || Date.now() - this.data.popularAt > WEEK) {
        onProgress({ step: 'Animés les plus suivis', done: 0, total: 1 });
        const pop = await anilist.popular(12, (p, n) => onProgress({ step: 'Animés les plus suivis', done: p, total: n }));
        for (const m of pop) this.merge(m);
        this.data.popularAt = Date.now();
        changed = true;
      }
      // 2. fiches des animés des joueurs qui manquent
      const missing = [...new Set(ids.map(Number).filter(n => n > 0 && !this.data.animes[n]))];
      if (missing.length) {
        onProgress({ step: 'Animés de vos listes', done: 0, total: missing.length });
        for (const m of await anilist.cards(missing)) this.merge(m);
        changed = true;
      }
      // 2 bis. fiches gardées par une ancienne version : relations (1.1.0, saisons, films, OAV
      // d'une même licence), genres et saison de diffusion (forces et faiblesses de l'Expédition)
      const norel = this.list.filter(a => !Array.isArray(a.rel) || !Array.isArray(a.genres) || typeof a.season !== 'string').map(a => a.id);
      if (norel.length) {
        onProgress({ step: 'Genres, saisons, films et OAV de chaque animé', done: 0, total: norel.length });
        const got = await anilist.cards(norel);
        for (const m of got) this.merge(m);
        // fiche disparue d'AniList : pas de relations
        const seen = new Set(got.map(m => m.id));
        for (const id of norel) if (!seen.has(id) && this.data.animes[id]) Object.assign(this.data.animes[id], { rel: this.data.animes[id].rel || [], genres: this.data.animes[id].genres || [], season: this.data.animes[id].season || '' });
        changed = true;
      }
      // 3. openings / endings
      const now = Date.now();
      const need = this.list.filter(a => !a.themesAt || now - a.themesAt > THEMES_TTL).map(a => a.id);
      if (need.length) {
        onProgress({ step: 'Openings et endings', done: 0, total: need.length });
        const found = await themes.forAnime(need, (d, t) => onProgress({ step: 'Openings et endings', done: d, total: t }));
        for (const [id, list] of found) {
          const a = this.data.animes[id];
          if (a) { a.themes = list; a.themesAt = now; }
        }
        changed = true;
      }
      // 4. titres français (Wikidata, comme dans AniRate)
      await this.french().catch(() => {});
      this.rank();
      if (changed) this.deps.save();
      onProgress({ step: 'Prêt', done: 1, total: 1 });
      return this.stats();
    };
    // une seule mise à jour à la fois ; la suivante attend
    const p = (this.busy || Promise.resolve()).catch(() => {}).then(run);
    this.busy = p.finally(() => { if (this.busy === p) this.busy = null; });
    return p;
  }

  merge(m) {
    if (!m || !m.id || m.adult) return;
    const cur = this.data.animes[m.id];
    const fr = cur && cur.titles && cur.titles.fr;
    this.data.animes[m.id] = { ...(cur || {}), ...m, titles: { ...m.titles, fr: fr || m.titles.fr || '' } };
  }

  async french() {
    const { frtitles, translations } = this.deps;
    if (!frtitles) return;
    const todo = this.playable();
    const r = await frtitles.lookup(translations, todo.map(a => ({ id: a.id, title: { english: a.titles.english, romaji: a.titles.romaji } })));
    let changed = false;
    for (const a of todo) {
      const fr = r.titles.get(a.id) || '';
      if (fr && a.titles.fr !== fr) { a.titles.fr = fr; changed = true; }
    }
    if (r.added) this.deps.save('translations');
    if (changed) this.deps.save();
  }

  stats() {
    const playable = this.playable();
    return { animes: this.list.length, playable: playable.length, songs: playable.reduce((n, a) => n + a.themes.length, 0), updatedAt: this.data.popularAt };
  }

  // Ce que la page reçoit pour l'autocomplétion : une entrée par licence jouable,
  // son titre principal et tous les titres qui la désignent
  titles() {
    if (!this.fr) this.group();
    const out = new Map();
    for (const a of this.playable()) {
      const f = this.fr.get(a.id);
      if (!f) { out.set('a' + a.id, { id: a.id, titles: a.titles }); continue; }
      if (!out.has(f.key)) out.set(f.key, { id: f.key, label: f.label, all: f.titles });
    }
    return [...out.values()];
  }

  theme(animeId, slug) {
    const a = this.get(animeId);
    return a ? (a.themes || []).find(t => t.slug === slug) || null : null;
  }
}

module.exports = { Catalogue, WEEK, THEMES_TTL };
