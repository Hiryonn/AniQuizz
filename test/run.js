// Tests d'AniQuizz : node test/run.js (sans réseau)
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const Q = require('../src/quiz');
const preview = require('../src/preview');
const themes = require('../src/themes');
const seen = require('../src/seen');
const { Catalogue } = require('../src/catalogue');
const { roomCode } = require('../src/realtime');

let passed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ---------------------------------- Réponses ---------------------------------- */
const frieren = { id: 154587, titles: { fr: "Frieren", romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", synonyms: ['Frieren at the Funeral'] } };
const snk3 = { id: 99147, titles: { fr: "L'Attaque des Titans, saison 3", romaji: 'Shingeki no Kyojin 3', english: 'Attack on Titan Season 3', synonyms: [] } };

test('réponses : titres, accents, ponctuation, saisons', () => {
  assert(Q.isCorrect('frieren', frieren));
  assert(Q.isCorrect('Sousou no Frieren', frieren));
  assert(Q.isCorrect('sôsô no frieren', frieren));
  assert(Q.isCorrect("frieren beyond journeys end", frieren));
  assert(!Q.isCorrect('Fri', frieren));
  assert(!Q.isCorrect('', frieren));
  assert(!Q.isCorrect('Naruto', frieren));
  assert(Q.isCorrect("L'Attaque des Titans", snk3), 'nom de la série accepté');
  assert(Q.isCorrect('Attack on Titan', snk3));
  assert(Q.isCorrect('shingeki no kyojin', snk3));
  assert(Q.isCorrect('Shingeki no Kyojin Season 3', snk3));
  assert.strictEqual(Q.norm('Shōnen'), Q.norm('Shounen'));
});

test('autocomplétion : début de titre et mots', () => {
  const dict = Q.buildDict([frieren, snk3, { id: 1, titles: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' } }]);
  assert.strictEqual(dict.filter(d => d.id === 1).length, 1, 'titres identiques dédoublonnés');
  assert.strictEqual(Q.suggest(dict, 'frie')[0].id, 154587);
  assert(Q.suggest(dict, 'titans').some(d => d.id === 99147));
  assert(Q.suggest(dict, 'bebop')[0].label === 'Cowboy Bebop');
  assert.deepStrictEqual(Q.suggest(dict, ''), []);
});

/* ---------------------------------- Difficulté ---------------------------------- */
test('difficulté : communauté AniRate, repli sur la popularité', () => {
  const a = { id: 5, popRank: 0.9 };
  // pas de communauté : popularité
  assert.strictEqual(Q.animeEase(a, null), 0.9);
  assert.strictEqual(Q.level(Q.animeEase(a, null)), 'facile');
  // 40 joueurs, 2 l'ont vu : difficile même si populaire ailleurs
  const c = { total: 40, viewers: { 5: 2 } };
  assert(Q.animeEase(a, c) < 0.3);
  assert.strictEqual(Q.level(Q.animeEase(a, c)), 'difficile');
  // vu par la moitié : facile
  assert.strictEqual(Q.animeEase(a, { total: 40, viewers: { 5: 20 } }), 1);
  // 5 joueurs seulement : mélange
  const mix = Q.animeEase(a, { total: 5, viewers: { 5: 0 } });
  assert(mix > 0.5 && mix < 0.9, String(mix));
  // un ending est plus dur qu'un opening
  assert(Q.songEase(a, { type: 'ED', seq: 1 }, null) < Q.songEase(a, { type: 'OP', seq: 1 }, null));
});

/* ------------------------------------ Tirage ------------------------------------ */
function fakeCatalogue(n) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    out.push({ id: i, titles: { romaji: 'Anime ' + i }, popRank: 1 - i / n, themes: [{ slug: 'OP1', type: 'OP', seq: 1 }, { slug: 'ED1', type: 'ED', seq: 1 }] });
  }
  return out;
}
test('tirage : listes des joueurs, sans doublon, OP/ED, découverte', () => {
  const cat = fakeCatalogue(100);
  const players = [{ uid: 'a', seen: [1, 2, 3, 4, 5, 6, 7, 8] }, { uid: 'b', seen: [50, 51, 52, 53, 54, 55] }];
  const r = Q.pick(cat, players, { rounds: 6, types: 'OP', difficulty: 'melange', discovery: 0 }, null, 42);
  assert(r.length >= 6);
  assert(r.every(x => x.slug === 'OP1'));
  assert.strictEqual(new Set(r.map(x => x.animeId)).size, r.length, 'un animé au plus une fois');
  const seenIds = new Set([...players[0].seen, ...players[1].seen]);
  assert(r.slice(0, 6).every(x => seenIds.has(x.animeId)), 'découverte 0 : seulement des animés vus (remplaçants à part)');
  const fromA = r.slice(0, 6).filter(x => x.from === 'a').length;
  assert(fromA >= 2 && fromA <= 4, 'chacun son tour : ' + fromA);
  const d = Q.pick(cat, players, { rounds: 10, types: 'both', difficulty: 'melange', discovery: 1 }, null, 7);
  assert(d.slice(0, 10).every(x => !seenIds.has(x.animeId)), 'découverte 100 % : animés vus par personne');
  // personne n'a de liste : on pioche dans tout le catalogue
  assert(Q.pick(cat, [{ uid: 'c', seen: [] }], { rounds: 5 }, null, 1).length >= 5);
});

test('tirage : difficulté demandée', () => {
  const cat = fakeCatalogue(100);
  const r = Q.pick(cat, [], { rounds: 10, types: 'OP', difficulty: 'facile', discovery: 1 }, null, 3);
  assert(r.slice(0, 10).every(x => x.level === 'facile'), 'que des faciles');
  const h = Q.pick(cat, [], { rounds: 10, types: 'OP', difficulty: 'difficile', discovery: 1 }, null, 3);
  assert(h.slice(0, 10).every(x => x.level === 'difficile'));
});

test('points et classement', () => {
  assert.strictEqual(Q.points(false, 0, 20000), 0);
  assert.strictEqual(Q.points(true, 0, 20000), 150);
  assert.strictEqual(Q.points(true, 20000, 20000), 100);
  const st = Q.standings({ a: { points: 300, correct: 2, time: 9000 }, b: { points: 300, correct: 2, time: 5000 }, c: { points: 100, correct: 1 } }, { a: 'Ana', b: 'Bob' });
  assert.deepStrictEqual(st.map(x => x.uid), ['b', 'a', 'c']);
  assert.strictEqual(Q.themeLabel({ type: 'OP', seq: 2 }), 'Opening 2');
});

/* ----------------------------------- Extraits ----------------------------------- */
test('extraits Apple : bon interprète et bon titre seulement', () => {
  const theme = { song: 'Yuusha', artists: [{ name: 'YOASOBI', native: 'YOASOBI' }] };
  const res = [
    { kind: 'song', trackName: 'Idol', artistName: 'YOASOBI', previewUrl: 'x' },
    { kind: 'song', trackName: 'Yuusha', artistName: 'Someone Else', previewUrl: 'y' },
    { kind: 'song', trackName: 'Yuusha (Instrumental)', artistName: 'YOASOBI', previewUrl: 'z' },
    { kind: 'song', trackName: 'Yuusha', artistName: 'YOASOBI', previewUrl: 'ok' },
  ];
  assert.strictEqual(preview.match(res, theme).previewUrl, 'ok');
  // titre japonais chez Apple : premier résultat du bon interprète
  assert.strictEqual(preview.match([{ kind: 'song', trackName: '勇者', artistName: 'YOASOBI', previewUrl: 'jp' }], theme).previewUrl, 'jp');
  // titre latin différent : refusé
  assert.strictEqual(preview.match([{ kind: 'song', trackName: 'Idol', artistName: 'YOASOBI', previewUrl: 'x' }], theme), null);
  assert.strictEqual(preview.match([], theme), null);
});

test('AnimeThemes : thèmes sans NSFW ni spoiler, interprètes', () => {
  const t = themes.slimTheme({
    type: 'OP', sequence: 1, slug: 'OP1',
    song: { title: { romaji: 'Gurenge' }, staff: [{ role: 'Composition', artist: { name: { main: 'Kayoko' } } }, { role: 'Performance', as: null, artist: { name: { main: 'LiSA' } } }] },
    entries: [{ nsfw: false, spoiler: false, videos: { nodes: [{ audio: { link: 'https://a.animethemes.moe/Kimetsu-OP1.ogg' } }] } }],
  });
  assert.strictEqual(t.song, 'Gurenge');
  assert.deepStrictEqual(t.artists.map(a => a.name), ['LiSA']);
  assert(t.audio.endsWith('.ogg'));
  assert.strictEqual(themes.slimTheme({ type: 'OP', slug: 'OP1', song: { title: { romaji: 'x' } }, entries: [{ nsfw: true }] }), null);
  assert.strictEqual(themes.slimTheme({ type: 'IN', slug: 'IN1', song: { title: { romaji: 'x' } }, entries: [{}] }), null);
});

/* ---------------------------------- Animés vus ---------------------------------- */
test('animés vus : AniRate (Terminé, En cours), AniWatch, liste en ligne', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aniquizz-'));
  const ar = path.join(tmp, 'AniRate'); fs.mkdirSync(ar);
  fs.writeFileSync(path.join(ar, 'list.json'), JSON.stringify({ entries: {
    1: { id: 1, status: 'COMPLETED' }, 2: { id: 2, status: 'PLANNING' }, 3: { id: 3, status: 'CURRENT' }, 4: { id: 4, status: 'DROPPED' },
  } }));
  const aw = path.join(tmp, 'AniWatch'); fs.mkdirSync(aw);
  fs.writeFileSync(path.join(aw, 'library.json'), JSON.stringify({ animes: [{ title: 'X', anilistId: 10, seasons: [{ num: 1, episodes: [{ id: 'e1' }, { id: 'e2' }] }] }, { title: 'Y', anilistId: 11, seasons: [{ num: 1, episodes: [{ id: 'f1' }] }] }] }));
  fs.writeFileSync(path.join(aw, 'progress.json'), JSON.stringify({ e1: { watched: true, at: 1 } }));
  const r = seen.collect({ cloudIds: [3, 20], anirateDir: ar, aniwatchDirs: [aw] });
  assert.deepStrictEqual(r.ids.sort((a, b) => a - b), [1, 3, 10, 20]);
  assert.deepStrictEqual(r.sources, { anirate: 2, aniwatch: 1, cloud: 2 });
  assert.deepStrictEqual(seen.collect({ anirateDir: path.join(tmp, 'rien'), aniwatchDirs: [path.join(tmp, 'rien')] }).ids, []);
});

/* ---------------------------------- Catalogue ---------------------------------- */
test('catalogue : populaires + listes, thèmes, rang de popularité', async () => {
  const calls = { popular: 0, cards: [], themes: [] };
  const mk = (id, pop) => ({ id, titles: { fr: '', romaji: 'A' + id, english: '', synonyms: [] }, popularity: pop });
  const deps = {
    anilist: {
      popular: async () => { calls.popular++; return [mk(1, 900), mk(2, 500), mk(3, 100)]; },
      cards: async (ids) => { calls.cards.push(...ids); return ids.map(id => mk(id, 10)); },
    },
    themes: { forAnime: async (ids) => { calls.themes.push(...ids); return new Map(ids.map(id => [id, id === 3 ? [] : [{ slug: 'OP1', type: 'OP', seq: 1 }]])); } },
    frtitles: { lookup: async (_c, list) => ({ titles: new Map(list.filter(m => m.id === 1).map(m => [m.id, 'Titre FR'])), added: true }) },
    translations: {},
    save: () => {},
  };
  const c = new Catalogue(null, deps);
  const st = await c.ensure([2, 42]);
  assert.strictEqual(calls.popular, 1);
  assert.deepStrictEqual(calls.cards, [42]);
  assert.strictEqual(st.animes, 4);
  assert.strictEqual(st.playable, 3, 'animé sans OP/ED pas jouable');
  assert.strictEqual(c.get(1).titles.fr, 'Titre FR');
  assert.strictEqual(c.get(1).popRank, 1);
  assert(c.get(42).popRank < c.get(2).popRank);
  // deuxième passage : rien à refaire
  calls.themes = [];
  await c.ensure([2]);
  assert.strictEqual(calls.popular, 1);
  assert.deepStrictEqual(calls.themes, []);
});

test('code de salon : 6 caractères lisibles', () => {
  for (let i = 0; i < 50; i++) assert(/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode()));
});

/* ------------------------------- Moteur de partie ------------------------------- */
function loadGame() {
  const window = { Quiz: Q };
  const ctx = vm.createContext({ window, Quiz: Q, setTimeout, clearTimeout, console, Date, Math, JSON, Promise, Set, Map });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'game.js'), 'utf8'), ctx);
  return window;
}

// Salon partagé en mémoire : tous les messages vont à tout le monde (comme Supabase Realtime)
class Bus {
  constructor() { this.rooms = []; }
  room(key) {
    const bus = this;
    const r = {
      key, handlers: {}, meta: null,
      on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; },
      emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); },
      async join() { bus.rooms.push(this); },
      track(meta) { this.meta = meta; bus.presence(); },
      send(ev, p) { const copy = JSON.parse(JSON.stringify(p)); setTimeout(() => { for (const x of bus.rooms) x.emit('broadcast', ev, copy); }, 1); },
      leave() { bus.rooms = bus.rooms.filter(x => x !== this); bus.presence(); },
    };
    return r;
  }
  presence() {
    const players = this.rooms.filter(r => r.meta).map(r => ({ key: r.key, ...r.meta }));
    setTimeout(() => { for (const r of this.rooms) r.emit('presence', players); }, 1);
  }
}

function fakeApi(cat) {
  return {
    ensureCatalogue: async () => ({ ok: true }),
    pick: async (s, players) => ({ ok: true, data: Q.pick(cat, players, s, null, 9) }),
    titles: async () => cat.map(a => ({ id: a.id, titles: a.titles })),
    audio: async (id) => ({ ok: true, data: id % 7 === 0 ? null : { url: 'https://audio/' + id, source: 'itunes', length: 30, link: 'https://music.apple.com/x' } }),
    reveal: async (id, slug) => ({ id, titles: cat.find(a => a.id === id).titles, theme: { slug, type: 'OP', seq: 1, song: 'S' + id, artists: [] }, level: 'facile' }),
    gameActive: async () => {},
  };
}

test('partie à deux : manches, réponses, points, fin', async () => {
  const W = loadGame();
  const cat = fakeCatalogue(30);
  const bus = new Bus();
  const api = fakeApi(cat);
  const host = new W.Game({ room: bus.room('h'), me: { uid: 'h', name: 'Hôte' }, host: true, api, seen: [1, 2, 3, 4, 5, 6, 8, 9], mode: 'salon' });
  const guest = new W.Game({ room: bus.room('g'), me: { uid: 'g', name: 'Invité' }, host: false, api, seen: [10, 11, 12, 13], mode: 'salon' });
  const settings = { rounds: 4, duration: 1, types: 'OP', difficulty: 'melange', discovery: 0 };
  // chaque joueur « charge » l'extrait puis répond : l'hôte juste, l'invité faux
  for (const [g, good] of [[host, true], [guest, false]]) {
    g.on('prepare', r => setTimeout(() => g.loadedRound(r.i, true), 5));
    g.on('go', () => setTimeout(() => {
      const id = Number(g.state.round.audio.url.split('/').pop());
      g.answer(good ? 'Anime ' + id : 'Naruto');
    }, 20));
  }
  host.revealMs = 30;
  await host.start(settings);
  await guest.start(null);
  await new Promise(r => setTimeout(r, 50));
  assert.strictEqual(host.state.players.length, 2);
  assert.deepStrictEqual(guest.state.settings, settings, "réglages de l'hôte reçus");
  assert.strictEqual(host.seenBy.g.length, 4, "liste de l'invité reçue par l'hôte");
  const ended = new Promise(res => guest.on('end', res));
  // révélation de 8 s : on l'écourte pour le test
  const realSetTimeout = setTimeout;
  host.run();
  const standings = await Promise.race([ended, new Promise((_, rej) => realSetTimeout(() => rej(new Error('partie trop longue')), 60000))]);
  assert.strictEqual(guest.state.history.length, 4);
  assert.strictEqual(standings[0].uid, 'h');
  assert.strictEqual(standings[0].correct, 4);
  assert(standings[0].points >= 400);
  assert.strictEqual(standings[1].points, 0);
  // les animés viennent des listes des joueurs, sans l'extrait introuvable (id 7)
  const ids = guest.state.history.map(h => h.info.id);
  assert(ids.every(id => [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13].includes(id)), ids.join(','));
  assert(!ids.includes(7));
});

test('partie solo : passer, aucune réponse, chrono', async () => {
  const W = loadGame();
  const cat = fakeCatalogue(10);
  const g = new W.Game({ room: new W.LocalRoom('moi'), me: { uid: 'moi', name: 'Toi' }, host: true, api: fakeApi(cat), seen: [1, 2], mode: 'solo' });
  g.on('prepare', r => setTimeout(() => g.loadedRound(r.i, true), 5));
  let n = 0;
  g.on('go', () => { n++; if (n === 1) setTimeout(() => g.skip(), 10); });
  const ended = new Promise(res => g.on('end', res));
  await g.start({ rounds: 2, duration: 1, types: 'both', difficulty: 'melange', discovery: 0.5 });
  g.revealMs = 30;
  const t0 = Date.now();
  g.run();
  const st = await ended;
  assert.strictEqual(st[0].points, 0);
  assert.strictEqual(g.state.history.length, 2);
  assert(Date.now() - t0 < 30000);
});

(async () => {
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('  ok  ' + t.name);
    } catch (e) {
      console.log('ÉCHEC ' + t.name + '\n      ' + (e.stack || e.message));
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed} / ${tests.length} tests réussis`);
})();
