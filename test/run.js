// Tests d'AniQuizz : node test/run.js (sans réseau)
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const Q = require('../src/quiz');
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
  const mk = (id, pop) => ({ id, titles: { fr: '', romaji: 'A' + id, english: '', synonyms: [] }, popularity: pop, rel: [], genres: ['Action'], season: '' });
  const deps = {
    anilist: {
      popular: async () => { calls.popular++; return [mk(1, 900), mk(2, 500), mk(3, 100)]; },
      cards: async (ids) => { calls.cards.push(...ids); return ids.map(id => mk(id, 10)); },
    },
    themes: { forAnime: async (ids) => { calls.themes.push(...ids); return new Map(ids.map(id => [id, id === 3 ? [] : id === 42 ? [{ slug: 'OP1', type: 'OP', seq: 1, audio: '' }, { slug: 'ED1', type: 'ED', seq: 1, audio: 'https://a.animethemes.moe/x.ogg' }] : [{ slug: 'OP1', type: 'OP', seq: 1, audio: 'https://a.animethemes.moe/' + id + '.ogg' }]])); } },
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
  assert.deepStrictEqual(c.playable().find(a => a.id === 42).themes.map(t => t.slug), ['ED1'], 'thème sans audio écarté');
  assert.strictEqual(c.get(1).titles.fr, 'Titre FR');
  assert.strictEqual(c.get(1).popRank, 1);
  assert(c.get(42).popRank < c.get(2).popRank);
  // deuxième passage : rien à refaire
  calls.themes = [];
  await c.ensure([2]);
  assert.strictEqual(calls.popular, 1);
  assert.deepStrictEqual(calls.themes, []);
  // fiche d'une ancienne version, sans genres : redemandée une fois
  delete c.get(2).genres;
  calls.cards = [];
  await c.ensure([]);
  assert.deepStrictEqual(calls.cards, [2]);
  assert.deepStrictEqual(c.get(2).genres, ['Action']);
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
    audio: async (id) => ({ ok: true, data: id % 7 === 0 ? null : { url: 'https://a.animethemes.moe/' + id, source: 'animethemes', length: 90 } }),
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

/* ------------------------------------ Licences ------------------------------------ */
// Relations telles qu'AniList les donne (extraits réels, simplifiés)
const R = (id, type, ...titles) => ({ id, type, titles });
const A = (id, format, popularity, titles, rel) => ({ id, format, popularity, titles: { fr: '', synonyms: [], ...titles }, rel });
const licences = [
  // L'Attaque des Titans : saisons, parties, OAV
  A(16498, 'TV', 900, { fr: "L'Attaque des Titans", romaji: 'Shingeki no Kyojin', english: 'Attack on Titan' }, [R(20958, 'SEQUEL', 'Shingeki no Kyojin Season 2'), R(18397, 'SIDE_STORY', 'Shingeki no Kyojin OVA')]),
  A(20958, 'TV', 700, { romaji: 'Shingeki no Kyojin Season 2', english: 'Attack on Titan Season 2' }, [R(16498, 'PREQUEL'), R(99147, 'SEQUEL', 'Shingeki no Kyojin Season 3')]),
  A(99147, 'TV', 650, { romaji: 'Shingeki no Kyojin Season 3', english: 'Attack on Titan Season 3' }, [R(20958, 'PREQUEL'), R(104578, 'SEQUEL')]),
  A(104578, 'TV', 640, { romaji: 'Shingeki no Kyojin Season 3 Part 2', english: 'Attack on Titan Season 3 Part 2' }, [R(99147, 'PREQUEL'), R(110277, 'SEQUEL', 'Shingeki no Kyojin: The Final Season')]),
  A(18397, 'OVA', 100, { romaji: 'Shingeki no Kyojin OVA', english: 'Attack on Titan OVA' }, [R(16498, 'PARENT')]),
  // Monogatari : suites et préquelle en films
  A(5081, 'TV', 500, { romaji: 'Bakemonogatari' }, [R(11597, 'SEQUEL', 'Nisemonogatari'), R(9790, 'PREQUEL', 'Kizumonogatari')]),
  A(11597, 'TV', 300, { romaji: 'Nisemonogatari' }, [R(5081, 'PREQUEL'), R(14741, 'SEQUEL', 'Monogatari Series: Second Season')]),
  A(9790, 'MOVIE', 200, { romaji: 'Kizumonogatari I: Tekketsu-hen' }, [R(5081, 'SEQUEL')]),
  // Fate : versions alternatives ; Prisma Illya est un spin-off (licence à part)
  A(356, 'TV', 300, { romaji: 'Fate/stay night' }, [R(19603, 'ALTERNATIVE'), R(14829, 'PARENT')]),
  A(19603, 'TV', 450, { romaji: 'Fate/stay night: Unlimited Blade Works' }, [R(356, 'ALTERNATIVE'), R(11741, 'PREQUEL', 'Fate/Zero 2nd Season'), R(14829, 'SPIN_OFF')]),
  A(10087, 'TV', 500, { romaji: 'Fate/Zero' }, [R(11741, 'SEQUEL', 'Fate/Zero 2nd Season')]),
  A(14829, 'ONA', 150, { romaji: 'Fate/kaleid liner Prisma☆Illya' }, [R(356, 'PARENT')]),
  // Index / Railgun : Railgun est un spin-off (PARENT vers Index), deux licences
  A(4654, 'TV', 300, { romaji: 'Toaru Majutsu no Index', english: 'A Certain Magical Index' }, [R(8937, 'SEQUEL', 'Toaru Majutsu no Index II')]),
  A(6213, 'TV', 350, { romaji: 'Toaru Kagaku no Railgun', english: 'A Certain Scientific Railgun' }, [R(16049, 'SEQUEL', 'Toaru Kagaku no Railgun S'), R(4654, 'PARENT'), R(9047, 'SIDE_STORY')]),
  A(9047, 'OVA', 20, { romaji: 'Toaru Kagaku no Railgun: Misaka-san wa Ima Chuumoku no Mato Desukara' }, [R(6213, 'PARENT')]),
  A(104463, 'TV', 80, { romaji: 'Toaru Kagaku no Accelerator' }, [R(4654, 'PARENT')]),
  // Gintama : saisons au nom différent et films
  A(918, 'TV', 400, { romaji: 'Gintama', english: 'Gintama' }, [R(9969, 'SEQUEL', "Gintama'"), R(7472, 'SIDE_STORY', 'Gintama: Shinyaku Benizakura-hen')]),
  A(15417, 'TV', 380, { romaji: "Gintama'", english: "Gintama' Enchousen" }, [R(918, 'PREQUEL'), R(20996, 'SEQUEL', 'Gintama°')]),
  A(9969, 'TV', 390, { romaji: "Gintama'" }, [R(918, 'PREQUEL'), R(15417, 'SEQUEL')]),
  A(15335, 'MOVIE', 150, { romaji: 'Gintama: Kanketsu-hen - Yorozuya yo Eien Nare', english: 'Gintama: The Movie: The Final Chapter: Be Forever Yorozuya' }, [R(918, 'PARENT')]),
  // une autre œuvre sans lien
  A(1, 'TV', 600, { romaji: 'Cowboy Bebop' }, []),
];

test('licences : saisons, parties, OAV et films regroupés', () => {
  const F = Q.franchises(licences);
  const same = (a, b) => F.get(a).key === F.get(b).key;
  assert(same(16498, 104578) && same(16498, 18397), "L'Attaque des Titans : saisons, parties, OAV");
  assert.strictEqual(F.get(99147).label, "L'Attaque des Titans");
  assert(same(5081, 9790) && same(5081, 11597), 'Monogatari : suites et film préquelle');
  assert(same(356, 19603) && same(19603, 10087), 'Fate/stay night, UBW et Fate/Zero');
  assert(!same(356, 14829), 'Prisma Illya (spin-off) à part');
  assert(!same(6213, 4654), 'Railgun (spin-off) séparé d\'Index');
  assert(same(6213, 9047), 'OAV de Railgun avec Railgun');
  assert(!same(104463, 4654), 'Accelerator (spin-off, parent inconnu dans ses relations) séparé');
  assert(same(918, 15417) && same(918, 15335), 'Gintama : saisons et film');
  assert(!same(1, 918));
  assert.strictEqual(Q.seriesTitle('Attack on Titan Season 3 Part 2'), 'Attack on Titan');
  assert.strictEqual(Q.seriesTitle("L'Attaque des Titans, saison 3"), "L'Attaque des Titans");
  assert.strictEqual(Q.seriesTitle('Mob Psycho 100 II'), 'Mob Psycho 100');
  assert.strictEqual(Q.seriesTitle('Re:Zero'), 'Re:Zero');
});

test('licences : toute réponse de la licence est juste', () => {
  const F = Q.franchises(licences);
  const ok = (text, id) => Q.isCorrect(text, { titles: licences.find(a => a.id === id).titles, accept: F.get(id).titles });
  assert(ok("L'Attaque des Titans", 104578), 'titre de la saison 1 pour la saison 3 partie 2');
  assert(ok('Shingeki no Kyojin Season 2', 18397), 'autre saison pour l\'OAV');
  assert(ok('Shingeki no Kyojin: The Final Season', 16498), 'saison absente du catalogue (titre des relations)');
  assert(ok('Bakemonogatari', 9790), 'Monogatari');
  assert(ok('Kizumonogatari', 11597));
  assert(ok('Fate/Zero', 19603));
  assert(ok('Fate/stay night', 19603));
  assert(!ok('Fate/kaleid liner Prisma Illya', 19603), 'spin-off : faux');
  assert(ok('Railgun', 9047) === false, 'un mot seul ne suffit pas');
  assert(ok('A Certain Scientific Railgun', 9047));
  assert(!ok('A Certain Magical Index', 6213), 'Index pour Railgun : faux');
  assert(ok('Gintama', 15335), 'Gintama pour le film');
  assert(ok("Gintama'", 918));
  assert(!ok('Cowboy Bebop', 918));
  // sans licence connue : la partie avant les deux-points suffit
  assert(Q.isCorrect('Demon Slayer', { titles: { english: 'Demon Slayer: Kimetsu no Yaiba' } }));
  assert(!Q.isCorrect('Re', { titles: { english: 'Re:Zero - Starting Life in Another World' } }));
});

test('licences : une suggestion par licence, pas deux saisons dans une partie', () => {
  const F = Q.franchises(licences);
  const entries = new Map();
  for (const a of licences) { const f = F.get(a.id); entries.set(f.key, { id: f.key, label: f.label, all: f.titles }); }
  const dict = Q.buildDict([...entries.values()]);
  const s = Q.suggest(dict, 'shingeki', 8);
  assert.strictEqual(s.length, 1, 'une seule entrée pour toutes les saisons');
  assert.strictEqual(s[0].label, "L'Attaque des Titans");
  assert.strictEqual(Q.suggest(dict, 'attack on titan season 3', 8)[0].label, "L'Attaque des Titans");
  const toaru = Q.suggest(dict, 'toaru', 8).map(d => d.label).sort();
  assert.deepStrictEqual(toaru, ['A Certain Magical Index', 'A Certain Scientific Railgun', 'Toaru Kagaku no Accelerator']);
  // tirage : jamais deux génériques de la même licence
  const cat = licences.map(a => ({ ...a, fid: F.get(a.id).key, popRank: 0.5, themes: [{ slug: 'OP1', type: 'OP', seq: 1 }] }));
  for (let seed = 1; seed < 30; seed++) {
    const picked = Q.pick(cat, [], { rounds: 6, types: 'both', difficulty: 'melange', discovery: 1 }, {}, seed);
    const keys = picked.map(p => F.get(p.animeId).key);
    assert.strictEqual(new Set(keys).size, keys.length);
  }
});

/* ------------------------------- Générique du jour ------------------------------- */
const Daily = require('../src/daily');
const dailyCat = n => Array.from({ length: n }, (_, i) => ({
  id: 1000 + i, popularity: 50000 + i * 5000, titles: { romaji: 'Anime ' + i },
  themes: [{ slug: 'OP1', type: 'OP', seq: 1, audio: 'https://a.animethemes.moe/x' + i + '.ogg' }, { slug: 'OP2', type: 'OP', seq: 2, audio: 'https://a.animethemes.moe/y' + i + '.ogg' }, { slug: 'ED1', type: 'ED', seq: 1, audio: 'https://a.animethemes.moe/z' + i + '.ogg' }],
}));

test('générique du jour : même tirage partout, change chaque jour', () => {
  const cat = dailyCat(120);
  const a = Daily.pickDaily(cat, '2026-12-05');
  assert(a && a.slug.startsWith('OP'), 'un opening');
  assert(cat.find(x => x.id === a.animeId).popularity >= 100000, 'un animé connu');
  // un autre PC : catalogue dans un autre ordre, avec des animés en plus ou en moins
  const other = cat.slice().reverse().filter(x => x.id === a.animeId || x.id % 7);
  other.push(...dailyCat(130).slice(120).map(x => ({ ...x, popularity: 10 })));
  assert.deepStrictEqual(Daily.pickDaily(other, '2026-12-05'), a);
  const days = new Set();
  for (let i = 0; i < 20; i++) days.add(Daily.pickDaily(cat, Daily.addDays('2026-12-05', i)).animeId);
  assert(days.size >= 15, 'varié d\'un jour à l\'autre');
  assert.strictEqual(Daily.dayNumber('2026-12-05'), 1);
  assert.strictEqual(Daily.dayNumber('2027-01-01'), 28);
  assert.strictEqual(Daily.dayKey(new Date('2026-12-05T23:30:00Z')), '2026-12-06', 'minuit heure de Paris');
});

test('générique du jour : extraits, indices, partage, stats', () => {
  assert.deepStrictEqual(Daily.CLIPS, [1, 2, 4, 7, 11, 16]);
  assert.strictEqual(Daily.clipFor([]), 1);
  assert.strictEqual(Daily.clipFor([{ skip: true }, { text: 'x', ok: false }]), 4);
  const info = { year: 2023, format: 'TV', titles: { fr: 'Frieren' }, theme: { seq: 1, artists: [{ name: 'YOASOBI' }] } };
  assert.strictEqual(Daily.hints(info, 0).length, 0);
  assert.deepStrictEqual(Daily.hints(info, 2).map(h => h.value), ['2023', 'Série TV']);
  assert(/^F… \(7 /.test(Daily.hints(info, 5)[4].value));
  const r = { day: '2026-12-06', guesses: [{ text: 'Naruto', ok: false }, { skip: true }, { text: 'Frieren', ok: true }], won: true };
  assert(Daily.isDone(r));
  assert.strictEqual(Daily.squares(r), '🟥⬛🟩⬜⬜⬜');
  const share = Daily.shareText(r);
  assert(share.includes('n° 2') && share.includes('3/6') && !share.includes('Frieren'), 'pas de réponse dans le partage');
  const days = {
    '2026-12-05': { day: '2026-12-05', guesses: [{ text: 'a', ok: true }], won: true },
    '2026-12-06': r,
    '2026-12-08': { day: '2026-12-08', guesses: Array(6).fill({ skip: true }), won: false },
    '2026-12-09': { day: '2026-12-09', guesses: [{ text: 'a', ok: true }, { text: 'b', ok: true }], won: true },
    '2026-12-10': { day: '2026-12-10', guesses: [{ text: 'z', ok: false }], won: false }, // pas fini
  };
  const st = Daily.stats(days, '2026-12-10');
  assert.strictEqual(st.played, 4);
  assert.strictEqual(st.won, 3);
  assert.strictEqual(st.maxStreak, 2);
  assert.strictEqual(st.streak, 1, 'série en cours : hier gagné');
  assert.deepStrictEqual(st.dist, [1, 1, 1, 0, 0, 0]);
  assert.strictEqual(Daily.stats(days, '2026-12-12').streak, 0, 'série cassée');
});

/* ------------------------------------ Expédition ------------------------------------ */
const Exp = require('../src/expedition');
// profil neutre : 300 partout, sans esquive ni précision (pas de hasard d'esquive ou de critique)
const flatProfile = (o = {}) => ({ ...Exp.BASE_PROFILE, esq: 0, pre: 0, ...o });
const fight = (run, enemies, extra = {}) => { run.combat = { kind: 'combat', level: 'facile', turn: 0, target: 0, turns: 0, attacks: 0, reveal: [], enemies, ...extra }; return run; };

test('expédition : formule de dégâts et PV du Nexus (AMQ)', () => {
  // PV max relevés dans AMQ
  assert.deepStrictEqual([300, 270, 240].map(Exp.hpOf), [340, 307, 274]);
  // exemples de la page « Damage » du wiki d'AMQ
  assert.strictEqual(+Exp.damageMultiplier(300, 80).toFixed(4), 2.1125, 'Marine, défense 80, attaquée à 300');
  assert.strictEqual(+Exp.damageMultiplier(380, 250).toFixed(3), 1.364, 'Mizuki prêtresse contre défense 250');
  assert.strictEqual(Exp.damageMultiplier(250, 500), 0.375, 'Kyouko chevalier, défense 500');
  // (111 × 0,375 + 25) × 0,85 = 56,63 -> 57 ; tirage 0 = 0,85
  assert.strictEqual(Exp.baseDamage(250, 500, 0, 0), 57);
  assert.strictEqual(Exp.baseDamage(380, 250, 0.6, 0), 166, '(111 × 1,364 + 25) × 0,94 -> 166');
  assert.strictEqual(Exp.baseDamage(300, 300, 1, 2), Math.ceil(136 * 1.4), '+20 % par genre');
  // esquive : Esquive ÷ 45 contre 0 à 20 ; critique : Précision ÷ 67,5
  assert.strictEqual(+Exp.dodgeChance(330).toFixed(4), +(330 / 45 / 20).toFixed(4));
  assert.strictEqual(Exp.critChance(1350), 1);
});

test('expédition : carte, salles accessibles', () => {
  const run = Exp.newRun('barde', 42);
  assert.strictEqual(run.map.length, Exp.ROWS);
  assert.strictEqual(run.map[Exp.ROWS - 1][0].type, 'boss');
  assert.strictEqual(run.map[0].length, 1, "l'entrée seule en bas");
  assert.strictEqual(run.map[0][0].type, 'entree');
  assert.deepStrictEqual(run.pos, { row: 0, lane: 2 }, "on part de l'entrée");
  assert(run.map[1].every(n => n.type === 'combat'), 'premières salles : des rencontres ennemies');
  assert.strictEqual(Exp.nextRooms(run).length, 3);
  assert.strictEqual(Exp.enter(run, 3, 2), null, 'pas de saut de rangée');
  assert.strictEqual(Exp.enter(run, 1, 1), 'combat');
  assert(run.combat && run.combat.enemies.length >= 1 && run.combat.enemies.every(e => e.hp > 0 && e.cd >= 1));
  const g = Exp.newRun('gardien', 1);
  assert.strictEqual(g.party[0].maxHp, 340, 'profil par défaut : Hibiki Standard');
  assert.deepStrictEqual(Exp.newRun('barde', 42).map, Exp.newRun('barde', 42).map);
  // ennemis du premier étage relevés dans AMQ (équipe de 4 avatars)
  assert.strictEqual(Exp.makeEnemy(1, 'combat', 0, 4, 'tempete').maxHp, 347);
  assert.strictEqual(Exp.makeEnemy(1, 'combat', 0, 4, 'lanceur').maxHp, 297);
  assert(Exp.makeEnemy(1, 'combat', 0, 1, 'tempete').maxHp < 347, 'moins de PV contre une petite équipe');
});

test('expédition : carte du Nexus (15 rangées, chemins, cases, zones de genre)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const run = Exp.newRun({ party: [{ profile: flatProfile() }], seed });
    const m = run.map;
    assert.strictEqual(m.length, 15);
    assert.deepStrictEqual(m[14].map(x => [x.lane, x.type]), [[2, 'boss']]);
    const types = m.flat().map(x => x.type);
    assert(types.every(t => ['entree', 'combat', 'evenement', 'atelier', 'boss'].includes(t)), 'seulement les cases du Nexus');
    assert(types.includes('atelier'), 'au moins un atelier');
    // chaque case mène au boss, chaque lien monte tout droit ou en diagonale, sans croisement en X
    for (let r = 0; r < 14; r++) {
      for (const x of m[r]) {
        assert(x.out.length >= 1, `case ${r}:${x.lane} sans sortie`);
        for (const l of x.out) { assert(Math.abs(l - x.lane) <= 1 && m[r + 1].some(y => y.lane === l)); }
        if (x.out.includes(x.lane - 1)) assert(!(m[r].find(y => y.lane === x.lane - 1) || { out: [] }).out.includes(x.lane), 'croisement');
      }
      for (const y of m[r + 1]) assert(m[r].some(x => x.out.includes(y.lane)), `case ${r + 1}:${y.lane} inaccessible`);
    }
    const zones = new Set(m.flat().map(x => x.genre).filter(Boolean));
    assert(zones.size >= 3 && zones.size <= 4, '3 ou 4 zones de genre');
  }
  // on monte de case en case jusqu'au boss
  const run = Exp.newRun({ party: [{ profile: flatProfile() }], seed: 3 });
  let steps = 0;
  while (!run.combat || run.combat.kind !== 'boss') {
    run.combat = null; run.reward = null; run.event = null; run.shop = null;
    const n = Exp.nextRooms(run);
    assert(n.length >= 1);
    Exp.enter(run, n[0].row, n[0].lane);
    steps++;
  }
  assert.strictEqual(steps, 14, '13 salles puis le boss');
});

test('expédition : événements du Nexus', () => {
  const mk = () => { const r = Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }, { profile: flatProfile() }], seed: 9 }); r.fragments = 200; return r; };
  // Territoire ennemi : payer vide la bourse ; ignorer lance un combat contre 4 ennemis
  let run = mk();
  Exp.startEvent(run, 'turf');
  assert(Exp.chooseEvent(run, 'pay'));
  assert.strictEqual(run.fragments, 0);
  assert(Exp.chooseEvent(run, 'ok') && !run.event && !run.combat);
  run = mk(); Exp.startEvent(run, 'turf'); Exp.chooseEvent(run, 'ignore'); Exp.chooseEvent(run, 'ok');
  assert(run.combat && run.combat.enemies.length === 4);
  // Boîte à offrandes : refusée sans assez de fragments
  run = mk(); run.fragments = 10; Exp.startEvent(run, 'offering');
  assert.strictEqual(Exp.chooseEvent(run, 'pay'), false);
  // La Déesse : soigne entièrement un héros, même KO
  run = mk(); run.party[1].ko = true; run.party[1].hp = 0; Exp.startEvent(run, 'goddess');
  assert(Exp.chooseEvent(run, 'heal:1'));
  assert(!run.party[1].ko && run.party[1].hp === run.party[1].maxHp);
  // Chasseuse de raretés et Piédestal : il faut des objets trouvés
  run = mk();
  assert.strictEqual(Exp.eventPool(run).hunter, 0);
  const ids = Object.keys(Exp.RELICS).filter(id => !['noble_favour', 'sealed_watch'].includes(id));
  run.party[0].items = [ids[0]]; run.party[1].items = [ids[1]]; run.party[2].items = [ids[2]];
  Exp.startEvent(run, 'hunter');
  const before = run.fragments;
  assert(Exp.chooseEvent(run, 'all'));
  assert(run.fragments > before && run.party.every(h => !h.items.length));
  Exp.chooseEvent(run, 'ok');
  assert(run.reward && run.reward.relics.length === 1, 'cadeau : un objet');
  run = mk(); run.party[0].items = [ids[0]]; Exp.startEvent(run, 'pedestal');
  assert(Exp.chooseEvent(run, 'place:0'));
  assert(run.party[0].items.length === 1 && run.party[0].items[0] !== ids[0], "l'objet se transforme");
  // Cercle de transmutation : fragments contre un objet
  run = mk(); Exp.startEvent(run, 'circle'); Exp.chooseEvent(run, 'frag'); Exp.chooseEvent(run, 'ok');
  assert(run.reward && run.fragments === 200 - Exp.VAL.evt.cercleFrag);
  // Le Ring : un héros seul, les autres reviennent après
  run = mk(); Exp.startEvent(run, 'ring'); Exp.chooseEvent(run, 'fight:1'); Exp.chooseEvent(run, 'ok');
  assert(run.combat && run.combat.ring === 1 && run.combat.enemies.length === 1);
  assert(run.party[0].ko && run.party[0].away && !run.party[1].ko);
  run.combat.enemies[0].hp = 1;
  let out;
  for (let k = 0; k < 20 && run.combat; k++) out = Exp.resolveTurn(run, { ok: true, ms: 1000, level: 'facile', type: 'OP', genres: [] });
  assert(out.win && run.reward && run.reward.from === 'ring');
  assert(!run.party[0].ko && !run.party[0].away, 'les autres reviennent');
  // ring perdu : l'expédition continue
  run = mk(); Exp.startEvent(run, 'ring'); Exp.chooseEvent(run, 'fight:2'); Exp.chooseEvent(run, 'ok');
  run.party[2].hp = 1;
  for (let k = 0; k < 30 && run.combat; k++) out = Exp.resolveTurn(run, { ok: false, ms: 0, level: 'facile', type: 'OP', genres: [] });
  assert(!run.over && run.party[2].ko && !run.party[0].ko && run.event, 'ring perdu : pas de fin de partie');
  // Jeu-cadeau : gains qui montent, encaissement
  run = mk(); run.fragments = 0; Exp.startEvent(run, 'gift');
  assert(run.event.options.find(o => o.id === 'accept').off, 'pas de questions : pas de jeu');
  const qs = [1, 2, 3, 4, 5].map(i => ({ anime: 'A' + i, answer: 'Comedy', options: ['Action', 'Comedy', 'Drama', 'Horror'] }));
  assert(Exp.setGiftQuestions(run, qs));
  Exp.chooseEvent(run, 'accept');
  assert.strictEqual(run.event.step, 'question');
  Exp.chooseEvent(run, 'answer:1');
  Exp.chooseEvent(run, 'next');
  Exp.chooseEvent(run, 'answer:1');
  Exp.chooseEvent(run, 'cash');
  assert.strictEqual(run.fragments, Exp.VAL.evt.cadeau[1]);
  // un événement au hasard démarre toujours avec des choix
  for (let s = 1; s < 40; s++) { const r = mk(); r.seed = s; Exp.startEvent(r); assert(r.event.options.length >= 1 && r.event.text); }
});

test('expédition : équipe de 4 au plus, ennemis selon la taille de l\'équipe', () => {
  const party = ['a', 'b', 'c', 'd', 'e'].map((o, i) => ({ owner: 'j' + i, player: 'J' + i, profile: flatProfile() }));
  const run = Exp.newRun({ party, seed: 5, room: true });
  assert.strictEqual(run.party.length, Exp.MAX_PARTY, '4 héros au plus');
  assert.deepStrictEqual(run.party.map(h => h.owner), ['j0', 'j1', 'j2', 'j3']);
  Exp.enter(run, 1, 2);
  assert(run.combat.enemies.length >= 2, 'au moins 2 ennemis contre 4 héros');
  const solo = Exp.newRun({ party: [{ profile: flatProfile() }], seed: 5 });
  Exp.enter(solo, 1, 2);
  assert(solo.combat.enemies.length <= 2);
  assert(run.combat.enemies[0].maxHp > Exp.makeEnemy(1, 'combat', 0, 1, run.combat.enemies[0].type).maxHp, 'plus solides contre une grande équipe');
  const b = Exp.makeEnemies({ ...run, floor: 2 }, 'boss');
  assert.strictEqual(b[b.length - 1].kind, 'boss');
  assert.strictEqual(b[b.length - 1].name, Exp.BOSSES[2].name);
  assert.strictEqual(b.length, 2);
});

test('expédition : tour par tour, comptes à rebours, cible', () => {
  const party = ['a', 'b', 'c'].map(o => ({ owner: o, profile: flatProfile() }));
  const run = fight(Exp.newRun({ party, seed: 3 }), [Exp.makeEnemy(1, 'combat', 0, 3, 'tempete'), Exp.makeEnemy(1, 'combat', 0, 3, 'assassin')]);
  run.combat.enemies[0].cd = 3; run.combat.enemies[1].cd = 1;
  // bonne réponse : le héros actif attaque la cible (formule d'AMQ), puis c'est au suivant
  const e0 = run.combat.enemies[0];
  const t1 = Exp.resolveTurn(run, { ok: true, genres: [] });
  assert.strictEqual(t1.actor, 0);
  const lo = Math.ceil(136 * 0.85), hi = 136;
  assert(t1.dealt >= lo && t1.dealt <= hi, '300 contre 300 : entre 116 et 136 (' + t1.dealt + ')');
  assert.strictEqual(e0.hp, e0.maxHp - t1.dealt);
  assert.strictEqual(run.combat.turn, 1);
  // comme dans le Nexus : une bonne réponse ne fait pas avancer les comptes à rebours
  assert.strictEqual(t1.attacks.length, 0, "l'équipe a trouvé : personne n'attaque");
  assert.strictEqual(e0.cd, 3, 'le compte à rebours ne baisse que sur un extrait raté');
  assert.strictEqual(run.combat.enemies[1].cd, 1);
  assert(Exp.setTarget(run, 1));
  const t2 = Exp.resolveTurn(run, { ok: true, genres: [] });
  assert.strictEqual(t2.target, 1);
  // personne ne trouve : pas d'attaque des héros, les ennemis continuent ; l'assassin vise le plus faible
  run.party[2].hp = 30;
  for (const e of run.combat.enemies) e.cd = 1;
  const t3 = Exp.resolveTurn(run, { ok: false, genres: [] });
  assert.strictEqual(t3.dealt, 0);
  const assassin = t3.attacks.find(a => a.enemy === 1);
  assert.strictEqual(assassin.hero, 2, "l'assassin vise le héros le plus faible");
  // toute l'équipe KO = défaite
  for (const h of run.party) h.hp = 1;
  while (!run.over) Exp.resolveTurn(run, { ok: false, genres: [] });
  assert(run.over && !run.won && run.party.every(h => h.ko));
});

test('expédition : la cible annoncée est celle qui est frappée', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const party = ['a', 'b', 'c'].map(o => ({ owner: o, profile: flatProfile() }));
    const run = fight(Exp.newRun({ party, seed }), [Exp.makeEnemy(1, 'combat', 0, 3, 'tempete'), Exp.makeEnemy(1, 'combat', 0, 3, 'assassin')]);
    for (const e of run.combat.enemies) e.cd = 1;
    run.party[seed % 3].hp = 100;
    Exp.refreshAims(run);
    const said = run.combat.enemies.map(e => e.vise);
    assert(said.every(v => v >= 0 && v < 3), 'chaque ennemi annonce un héros');
    Exp.refreshAims(run);
    assert.deepStrictEqual(run.combat.enemies.map(e => e.vise), said, "l'annonce ne change pas sans raison");
    const out = Exp.resolveTurn(run, { ok: false, genres: [] });
    for (const a of out.attacks) assert.strictEqual(a.hero, said[a.enemy], 'frappe le héros annoncé');
  }
});

test('expédition : genres forts et faibles, esquive, critique, défense', () => {
  const mk = (prof, seed = 5) => fight(Exp.newRun('barde', seed, prof), [Exp.makeEnemy(1, 'combat', 0, 1, 'tempete')]);
  // genre fort : +20 % (même tirage pour comparer)
  const a = mk(flatProfile({ forts: ['Romance'] }), 11), b = mk(flatProfile({ forts: ['Romance'] }), 11);
  const plain = Exp.resolveTurn(a, { ok: true, genres: ['Action'] });
  const strong = Exp.resolveTurn(b, { ok: true, genres: ['Romance', 'Action'] });
  assert.deepStrictEqual(strong.strong, ['Romance']);
  assert(strong.dealt > plain.dealt && strong.dealt <= Math.ceil(plain.dealt * 1.2) + 1);
  // genre faible : l'attaque ennemie compte un genre de plus
  const w = mk(flatProfile({ faibles: ['Horror'] }));
  w.combat.enemies[0].cd = 1;
  const hit = Exp.resolveTurn(w, { ok: false, genres: ['Horror'] }).attacks[0];
  assert.deepStrictEqual(hit.weak, ['Horror']);
  // esquive assurée : dégâts ÷ 2 et un bonus au hasard
  const d = mk(flatProfile({ esq: 900 }), 8);
  d.combat.enemies[0].cd = 1;
  const dg = Exp.resolveTurn(d, { ok: false, genres: [] }).attacks[0];
  assert(dg.dodged && dg.buff && Exp.hasBuff(d.party[0], dg.buff));
  // critique assuré : ×1,5 et un malus au hasard sur l'ennemi
  const c = mk(flatProfile({ pre: 1350 }));
  const cr = Exp.resolveTurn(c, { ok: true, genres: [] });
  assert(cr.crit && cr.dealt >= Math.round(Math.ceil(136 * 0.85) * 1.5));
  assert(c.combat.enemies[0].buffs.some(x => Exp.BUFFS[x.id].malus), 'malus infligé par le critique');
  // plus de défense : moins de dégâts
  const tank = mk(flatProfile({ def: 500 }), 4), glass = mk(flatProfile({ def: 80 }), 4);
  tank.combat.enemies[0].cd = 1; glass.combat.enemies[0].cd = 1;
  assert(Exp.resolveTurn(tank, { ok: false, genres: [] }).attacks[0].taken < Exp.resolveTurn(glass, { ok: false, genres: [] }).attacks[0].taken);
});

test('expédition : brute protectrice, énergiseur, sort de zone', () => {
  const run = fight(Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }], seed: 9 }),
    [Exp.makeEnemy(1, 'combat', 0, 1, 'brute'), Exp.makeEnemy(1, 'combat', 0, 1, 'lanceur'), Exp.makeEnemy(1, 'combat', 0, 1, 'energiseur')], { target: 1 });
  run.combat.enemies.forEach(e => { e.cd = 9; });
  // derrière la brute, le lanceur prend sa défense (420) : moins de dégâts qu'à découvert
  const hit = Exp.resolveTurn(run, { ok: true, genres: [] });
  assert(hit.dealt < Math.ceil(136 * 0.85), 'protégé par la brute : ' + hit.dealt);
  // sort de zone : toute l'équipe, à moitié ; l'énergiseur renforce les autres
  run.combat.enemies[1].cd = 1;
  const z = Exp.resolveTurn(run, { ok: false, genres: [] });
  assert.strictEqual(z.attacks.filter(a => a.enemy === 1).length, 2, 'le sort de zone touche les deux héros');
  assert(Exp.hasBuff(run.combat.enemies[1], 'energise'));
});

test('expédition : capacités d\'AMQ, recharge, bonus et malus', () => {
  const W = require('../src/wardrobe');
  const prof = k => ({ ...W.profile(k, 1), esq: 0, pre: 0 });
  const mk = (keys, seed = 3) => fight(Exp.newRun({ seed, party: keys.map(k => ({ key: k, profile: prof(k) })) }), [Exp.makeEnemy(1, 'combat', 0, 1, 'tempete'), Exp.makeEnemy(1, 'combat', 0, 1, 'assassin')]);
  // recharge : prête au début, puis le nombre de tours d'AMQ (un de moins au niveau 20 et 40)
  const r = mk(['kyouko/knight/' + W.CHARACTERS.kyouko.outfits.knight.colors[0].id, 'hibiki/standard/rouge']);
  assert(Exp.canUlt(r, 0));
  const u = Exp.useUlt(r, 0);
  assert.strictEqual(u.type, 'defi_chevalier');
  assert.strictEqual(r.party[0].cd, 13);
  assert(!Exp.canUlt(r, 0) && Exp.useUlt(r, 0) === null);
  assert.strictEqual(Exp.abilityCooldown({ ...r.party[0].profile, level: 40 }), 11);
  // Défi du chevalier : les attaques visent Kyouko
  r.combat.enemies.forEach(e => { e.cd = 1; });
  r.party[1].hp = 5;
  const t = Exp.resolveTurn(r, { ok: false, genres: [] });
  assert(t.attacks.every(a => a.hero === 0), 'même l\'assassin vise le chevalier');
  assert.strictEqual(r.party[0].cd, 12, 'la recharge baisse à chaque tour');
  // Prison de glace : l'ennemi perd ses actions
  const m = mk(['mizuki/high priest/' + W.CHARACTERS.mizuki.outfits['high priest'].colors[0].id]);
  Exp.useUlt(m, 0, { i: 1 });
  assert(Exp.hasBuff(m.combat.enemies[1], 'prison'));
  m.combat.enemies[1].cd = 1;
  assert(Exp.resolveTurn(m, { ok: false, genres: [] }).attacks.find(a => a.enemy === 1).stunned);
  // Bombardement magique : la prochaine attaque touche tous les ennemis
  const v = mk(['miyu/valkyrie/' + W.CHARACTERS.miyu.outfits.valkyrie.colors[0].id]);
  Exp.useUlt(v, 0);
  const bomb = Exp.resolveTurn(v, { ok: true, genres: [] });
  assert.strictEqual(bomb.hits.length, 2);
  // Grâce de l'ange : un bouclier sur l'allié le plus blessé
  const s = mk(['sera/standard/' + W.CHARACTERS.sera.outfits.standard.colors[0].id, 'hibiki/standard/rouge']);
  s.party[1].hp = 40;
  const g = Exp.useUlt(s, 0);
  assert(g.ally === 1 && s.party[1].shield > 0);
  // Encyclopédie / Détective : indices sur l'extrait
  const n = mk(['noel/standard/' + W.CHARACTERS.noel.outfits.standard.colors[0].id]);
  assert.strictEqual(Exp.useUlt(n, 0).reveal.mode, 'detective');
  const info = { titles: { fr: 'Mob Psycho' }, year: 2016, theme: { type: 'OP', seq: 1, artists: [{ name: 'MOB CHOIR' }] }, genres: ['Action'] };
  const hints = Exp.clipHints(n, info, () => 0.5);
  assert(hints.length === 1 && /_/.test(hints[0]) && hints[0].length === '🔍 '.length + 'Mob Psycho'.length);
  assert.deepStrictEqual(Exp.revealHints('encyclopedie', 0, info), ['📜 2016', '🎵 Opening 1', '🎤 MOB CHOIR']);
  // Plongée : bonus de genre sur les genres de l'extrait
  const hb = mk(['hibiki/standard/rouge']);
  Exp.useUlt(hb, 0);
  Exp.resolveTurn(hb, { ok: true, genres: ['Comedy', 'Drama'] });
  assert(hb.party[0].buffs.some(b => b.id === 'genre' && b.genre === 'Comedy'));
  // durée : un bonus de 6 tours disparaît
  const d = mk(['hibiki/standard/rouge']);
  Exp.addBuff(d, d.party[0], 'attaque');
  for (let i = 0; i < 6; i++) Exp.resolveTurn(d, { ok: false, genres: [] });
  assert(!Exp.hasBuff(d.party[0], 'attaque'));
  // toutes les capacités des 64 personnages existent
  for (const c of Object.keys(W.CHARACTERS)) for (const o of Object.keys(W.CHARACTERS[c].outfits)) {
    const p = W.profile(`${c}/${o}/x`, 50);
    assert(p.ultime && Exp.CAPACITES[p.ultime.type], `${c}/${o}`);
    for (const g of [...p.forts, ...p.faibles]) assert(W.GENRES[g], 'genre connu : ' + g);
    const run = mk([`${c}/${o}/${W.CHARACTERS[c].outfits[o].colors[0].id}`, 'hibiki/standard/rouge']);
    assert(Exp.useUlt(run, 0), 'capacité utilisable : ' + c + '/' + o);
    Exp.resolveTurn(run, { ok: true, genres: ['Action'] });
    Exp.resolveTurn(run, { ok: false, genres: ['Action'] });
  }
});

test('expédition : stats par tenue et par saison', () => {
  const W = require('../src/wardrobe');
  const hib = W.profile('hibiki/standard/rouge');
  assert.deepStrictEqual([hib.con, hib.def, hib.esq, hib.atk, hib.pre], [300, 300, 300, 300, 300]);
  assert.deepStrictEqual(hib.forts, ['Music']);
  assert.deepStrictEqual(W.profile('hibiki/standard/rouge', 20).forts, ['Music', 'Fantasy']);
  // tenue propre au Nexus : ses stats ; tenue de saison : la saison en premier genre fort
  const v = W.profile('miyu/valkyrie/' + W.CHARACTERS.miyu.outfits.valkyrie.colors[0].id);
  assert.deepStrictEqual([v.con, v.def, v.esq, v.atk, v.pre], [370, 420, 170, 460, 80]);
  const win = W.profile('hibiki/winter/' + W.CHARACTERS.hibiki.outfits.winter.colors[0].id, 50);
  assert.deepStrictEqual(win.forts, ['Winter', 'Music', 'Fantasy']);
  // tenue hors du Nexus : la fiche standard
  assert.deepStrictEqual(W.profile('hibiki/street/rose').ultime, hib.ultime);
  // les stats ne montent pas avec le niveau (comme AMQ)
  assert.strictEqual(W.profile('hibiki/standard/rouge', 50).con, 300);
  // un héros de saison frappe plus fort sur un animé de sa saison
  const mk = p => fight(Exp.newRun('barde', 21, { ...p, esq: 0, pre: 0 }), [Exp.makeEnemy(1, 'combat', 0, 1, 'tempete')]);
  const sea = Exp.resolveTurn(mk(win), { ok: true, genres: [], season: 'Winter' });
  assert.deepStrictEqual(sea.strong, ['Winter']);
});

test('expédition : objets d\'AMQ portés par un héros jusqu\'au boss', () => {
  const run = fight(Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }], seed: 4 }), [Exp.makeEnemy(1, 'elite', 0, 2)]);
  run.combat.enemies[0].cd = 99;
  // Étoile du berserker : à partir de la 2e attaque réussie d'affilée
  run.party[0].items.push('berserker_star');
  run.party[0].streak = 1;
  const twin = fight(Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }], seed: 4 }), [Exp.makeEnemy(1, 'elite', 0, 2)]);
  twin.combat.enemies[0].cd = 99;
  assert(Exp.resolveTurn(run, { ok: true, genres: [] }).dealt > Exp.resolveTurn(twin, { ok: true, genres: [] }).dealt);
  // Disque du temps : +5 s
  assert.strictEqual(Exp.duration(run), Exp.RATINGS[run.rating].temps);
  run.party[1].items.push('time_disk');
  assert.strictEqual(Exp.duration(run), Exp.RATINGS[run.rating].temps + 5);
  // Réceptacle d'âme : revient à la vie une fois
  run.party[0].items.push('soul_container');
  run.party[0].hp = 1;
  run.combat.enemies[0].cd = 1;
  run.combat.turn = 0;
  while (run.party[0].items.includes('soul_container')) { run.combat.enemies[0].cd = 1; Exp.resolveTurn(run, { ok: false, genres: [] }); }
  assert(!run.party[0].ko && run.party[0].hp > 0);
  // récompense : choisir le héros qui porte l'objet ; 3 objets au plus
  run.combat = null;
  run.reward = { from: 'tresor', relics: ['stone_mask', 'sugoi_bun', 'sealed_watch'], heal: 0 };
  assert(Exp.takeReward(run, 'sugoi_bun', 1));
  assert.deepStrictEqual(run.party[1].items, ['time_disk', 'sugoi_bun']);
  run.party[1].items.push('stone_mask', 'comfy_scarf', 'legends_shield');
  assert(!Exp.canHold(run, 1, 'corruption_seal'), 'déjà 5 objets');
  run.reward = { from: 'tresor', relics: ['corruption_seal'], heal: 0 };
  assert.strictEqual(Exp.takeReward(run, 'corruption_seal', 1), false);
  // boss : les objets de l'étage sont rendus, l'objet du boss part à l'étage suivant
  run.reward = { from: 'boss', relics: ['hornet_stinger'], heal: 0.5, next: true };
  assert(Exp.takeReward(run, 'hornet_stinger', 1));
  assert.strictEqual(run.floor, 2);
  assert.deepStrictEqual(run.party[0].items, []);
  assert.deepStrictEqual(run.party[1].items, ['hornet_stinger']);
  assert(!Exp.relicChoices(run, false, 12).includes('hornet_stinger'), 'pas deux fois le même objet');
  for (const [id, r] of Object.entries(Exp.RELICS)) assert(r.icone && r.desc, id);
});

test('expédition : fragments, atelier, boutique de Fuwagi', () => {
  const W = require('../src/wardrobe');
  // victoire : des fragments (Bracelet de prime : +50 %)
  const run = fight(Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }], seed: 6 }), [Exp.makeEnemy(1, 'combat', 0, 2, 'tempete')]);
  run.combat.enemies[0].hp = 1; run.combat.enemies[0].cd = 99;
  Exp.resolveTurn(run, { ok: true, genres: [] });
  assert.strictEqual(run.fragments, Exp.VAL.fragments.combat);
  assert.strictEqual(run.reward.fragments, Exp.VAL.fragments.combat);
  Exp.takeReward(run, null);
  run.party[0].items.push('bounty_bracelet');
  fight(run, [Exp.makeEnemy(1, 'combat', 0, 2, 'tempete')]);
  run.combat.enemies[0].hp = 1; run.combat.enemies[0].cd = 99;
  Exp.resolveTurn(run, { ok: true, genres: [] });
  assert.strictEqual(run.fragments, Exp.VAL.fragments.combat * 2.5);
  Exp.takeReward(run, null);
  // atelier : objets et soins contre des fragments ; Faveur de Midas : moins cher
  run.fragments = 500;
  Exp.openShop(run);
  assert.strictEqual(run.shop.items.length, 3);
  const it = run.shop.items[0];
  assert.strictEqual(it.price, Exp.relicPrice(run, it.id));
  assert(Exp.buyShop(run, it.id, 1));
  assert(run.party[1].items.includes(it.id) && run.fragments === 500 - it.price && it.sold);
  assert(!Exp.buyShop(run, it.id, 1), 'déjà vendu');
  run.party[1].hp = 10;
  const f = run.fragments;
  assert(Exp.healShop(run, 1));
  assert(run.party[1].hp === 10 + Math.round(run.party[1].maxHp * 0.2) && run.fragments === f - Exp.VAL.prixSoin);
  assert(Exp.closeShop(run) && !run.shop);
  run.party[0].items.push('midas_favor', 'wise_wolf_pouch');
  Exp.openShop(run);
  assert.strictEqual(run.shop.items.length, 5, 'Bourse du loup sage : plus d\'objets');
  assert(run.shop.heal < Exp.VAL.prixSoin, 'Faveur de Midas : moins cher');
  Exp.closeShop(run);
  // Faveur noble : +150 fragments en la ramassant
  run.reward = { from: 'tresor', relics: ['noble_favour'], heal: 0 };
  const before = run.fragments;
  Exp.takeReward(run, 'noble_favour', 1);
  assert.strictEqual(run.fragments, before + 150);
  // une salle d'atelier : il faut la quitter avant d'avancer
  const r2 = Exp.newRun('barde', 3);
  r2.map[1][0].type = 'atelier';
  assert.strictEqual(Exp.enter(r2, 1, r2.map[1][0].lane), 'atelier');
  assert(r2.shop && Exp.enter(r2, 2, r2.map[2][0].lane) === null);
  // Fuwagi marchande : la boutique s'ouvre pendant le combat, on y paie en fragments
  const fk = 'fuwagi/traveling merchant/' + W.CHARACTERS.fuwagi.outfits['traveling merchant'].colors[0].id;
  const fu = fight(Exp.newRun({ seed: 2, party: [{ key: fk, profile: W.profile(fk) }, { profile: flatProfile() }] }), [Exp.makeEnemy(1, 'combat', 0, 2, 'tempete')]);
  fu.fragments = 100;
  assert(Exp.useUlt(fu, 0).shop && fu.combat.fuwagi);
  fu.party[1].hp = 20;
  const pot = Exp.buyFuwagi(fu, 'potion', 1);
  assert(pot && pot.heal === 75 && fu.fragments === 100 - Exp.fuwagiPrice(fu));
  assert(Exp.buyFuwagi(fu, 'epee', 0) && Exp.hasBuff(fu.party[0], 'epee_aventurier'));
  assert.strictEqual(Exp.buyFuwagi(fu, 'bombe', 0), null, 'plus assez de fragments');
  assert(Exp.closeFuwagi(fu) && !fu.combat.fuwagi);
  // Pillage : des fragments volés si l'attaque touche
  const kp = 'komugi/pirate/' + W.CHARACTERS.komugi.outfits.pirate.colors[0].id;
  const pl = fight(Exp.newRun({ seed: 2, party: [{ key: kp, profile: { ...W.profile(kp), pre: 0 } }] }), [Exp.makeEnemy(1, 'combat', 0, 1, 'tempete')]);
  pl.combat.enemies[0].cd = 99;
  Exp.useUlt(pl, 0);
  assert.strictEqual(Exp.resolveTurn(pl, { ok: true, genres: [] }).plunder, Exp.VAL.fragments.pillage);
  assert.strictEqual(pl.fragments, Exp.VAL.fragments.pillage);
});

test('expédition : places dans l\'équipe, échanges, Croix-bouclier', () => {
  const W = require('../src/wardrobe');
  const run = fight(Exp.newRun({ seed: 8, party: [0, 1, 2].map(() => ({ profile: flatProfile() })) }), [Exp.makeEnemy(1, 'combat', 0, 3, 'tempete')]);
  run.combat.enemies[0].cd = 99;
  assert.deepStrictEqual(Exp.order(run), [0, 1, 2]);
  // échange demandé : il se fait à la fin du tour ; les tours suivent les places
  assert(Exp.requestMove(run, 2, -1));
  assert.deepStrictEqual(Exp.order(run), [0, 1, 2], 'pas avant la fin du tour');
  run.party[2].items.push('cross_shield');
  Exp.resolveTurn(run, { ok: false, genres: [] });
  assert.deepStrictEqual(Exp.order(run), [0, 2, 1]);
  assert(run.party[2].shield > 0, 'Croix-bouclier : un bouclier après avoir bougé');
  assert.strictEqual(run.combat.turn, 2, 'au tour du héros passé en 2e place');
  assert(!Exp.requestMove(run, 0, -1), 'personne devant le premier');
  // Entravé : plus de changement de place
  Exp.addBuff(run, run.party[1], 'entrave');
  assert(!Exp.requestMove(run, 1, -1));
  // la brute frappe le héros placé devant
  const b = fight(Exp.newRun({ seed: 8, party: [0, 1].map(() => ({ profile: flatProfile() })) }), [Exp.makeEnemy(1, 'combat', 0, 2, 'brute')]);
  b.party[0].pos = 1; b.party[1].pos = 0;
  b.combat.enemies[0].cd = 1;
  const hit = Exp.resolveTurn(b, { ok: false, genres: [] }).attacks[0];
  assert.strictEqual(hit.hero, 1);
  assert(Exp.hasBuff(b.party[1], 'entrave'), 'la brute entrave sa cible');
  // Manœuvre éclair (Sachiko) : échange tout de suite ; Sprinteuse née (Etsuko) : avance d'une place
  const sk = 'sachiko/standard/' + W.CHARACTERS.sachiko.outfits.standard.colors[0].id;
  const ek = 'etsuko/standard/' + W.CHARACTERS.etsuko.outfits.standard.colors[0].id;
  const m = fight(Exp.newRun({ seed: 1, party: [{ profile: flatProfile() }, { key: sk, profile: W.profile(sk) }, { key: ek, profile: W.profile(ek) }] }), [Exp.makeEnemy(1, 'combat', 0, 3, 'tempete')]);
  assert(Exp.useUlt(m, 1, { i: 0 }).moved);
  assert.deepStrictEqual(Exp.order(m), [1, 0, 2]);
  assert(Exp.useUlt(m, 2).moved && Exp.hasBuff(m.party[2], 'sprint'));
  assert.deepStrictEqual(Exp.order(m), [1, 2, 0]);
});

test('expédition : victoire, récompenses, étages, records', () => {
  const run = fight(Exp.newRun('barde', 7, flatProfile()), [Exp.makeEnemy(1, 'elite', 0, 1)], { kind: 'elite' });
  run.combat.enemies[0].cd = 99;
  while (run.combat) Exp.resolveTurn(run, { ok: true, genres: [] });
  assert(run.reward, 'récompense après la victoire');
  assert.strictEqual(run.stats.defeated, 1);
  assert.strictEqual(run.stats.elites, 1);
  Exp.takeReward(run, run.reward.relics[0] || null);
  assert(!run.reward);
  // anciennes expéditions (3 étages) : boss, étage suivant, soins, héros KO relevés
  const b = fight(Exp.newRun({ party: [{ profile: flatProfile() }, { profile: flatProfile() }], seed: 11 }), [Exp.makeEnemy(1, 'boss', 0, 2)], { kind: 'boss' });
  b.mode = 'ancien';
  b.party[1].ko = true; b.party[1].hp = 0; b.party[0].hp = 40;
  b.combat.enemies[0].cd = 99;
  while (b.combat) { b.combat.enemies[0].cd = 99; Exp.resolveTurn(b, { ok: true, genres: [] }); }
  assert(b.reward && b.reward.next);
  Exp.takeReward(b, null);
  assert.strictEqual(b.floor, 2);
  assert(b.party[0].hp > 40 && !b.party[1].ko && b.party[1].hp > 0);
  const w = fight(Exp.newRun('barde', 9, flatProfile()), [Exp.makeEnemy(3, 'boss', 0, 1)], { kind: 'boss' });
  w.floor = 3; w.mode = 'ancien';
  while (!w.over) { if (w.combat) w.combat.enemies[0].cd = 99; Exp.resolveTurn(w, { ok: true, genres: [] }); }
  assert(w.won);
  const meta = Exp.finish({}, w);
  assert.strictEqual(meta.wins, 1);
  assert.strictEqual(meta.bestFloor, 4);
  assert.strictEqual(meta.fullWins || 0, 0, 'un seul héros : pas « Toute la troupe »');
  assert.strictEqual(Exp.finish({}, { ...w, party: [1, 2, 3, 4].map(() => w.party[0]) }).fullWins, 1);
  assert.strictEqual(Exp.combatLevel(1, 'combat', 0.1), 'facile');
  assert.strictEqual(Exp.combatLevel(3, 'boss', 0.9), 'difficile');
});

test('expédition : la tour (difficultés, étages, règles, Infini)', () => {
  const P = () => [{ profile: flatProfile() }, { profile: flatProfile() }];
  // Standard : un étage ; battre le boss finit l'expédition et débloque l'étage suivant
  const st = Exp.newRun({ party: P(), seed: 5, rating: 'moyen', floor: 1 });
  assert.strictEqual(st.mode, 'standard');
  assert.deepStrictEqual(st.mods, [], "l'étage 1 n'a pas de règle en plus");
  fight(st, [Exp.makeEnemy(1, 'boss', 0, 2)], { kind: 'boss' });
  while (!st.over) { if (st.combat) st.combat.enemies[0].cd = 99; Exp.resolveTurn(st, { ok: true, genres: [] }); }
  assert(st.won && st.cleared === 1);
  let meta = Exp.finish({}, st);
  assert.strictEqual(Exp.towerFloor(meta, 'moyen'), 2);
  assert.strictEqual(Exp.towerFloor(meta, 'facile'), 2, 'les difficultés plus faciles aussi');
  assert.strictEqual(Exp.towerFloor(meta, 'difficile'), 1, 'pas les plus dures');
  // perdre ne débloque rien
  meta = Exp.finish(meta, { ...Exp.newRun({ party: P(), seed: 6, rating: 'difficile' }), over: true });
  assert.strictEqual(Exp.towerFloor(meta, 'difficile'), 1);
  // les règles s'ajoutent étage par étage
  assert.deepStrictEqual(Exp.floorMods(3), ['enemy_hp', 'enemy_damage']);
  const hard = Exp.newRun({ party: P(), seed: 7, floor: 14 });
  assert.strictEqual(hard.mods.length, Exp.FLOOR_MODS.length);
  assert(hard.party.every(h => h.hp < h.maxHp), "l'équipe commence blessée");
  assert.strictEqual(Exp.maxItems(hard), 3);
  assert(Exp.duration(hard) < Exp.RATINGS.facile.temps, 'moins de temps pour répondre');
  assert.deepStrictEqual(['facile', 'moyen', 'difficile'].map(r => Exp.duration(Exp.newRun({ party: P(), seed: 1, rating: r }))), [30, 25, 20]);
  const easy = Exp.newRun({ party: P(), seed: 7, floor: 1 });
  const e1 = Exp.makeEnemies(easy, 'combat')[0];
  const e14 = Exp.makeEnemies(Exp.newRun({ party: P(), seed: 7, floor: 2 }), 'combat')[0];
  assert(e14.maxHp > e1.maxHp, 'plus de PV aux étages du dessus');
  // la difficulté choisit les extraits
  assert.strictEqual(Exp.combatLevel(9, 'combat', 0.1, 'facile'), 'facile');
  assert.strictEqual(Exp.combatLevel(1, 'combat', 0.9, 'difficile'), 'difficile');
  assert.strictEqual(Exp.combatLevel(1, 'combat', 0.05, 'difficile'), 'facile', 'des faciles passent aussi en Difficile');
  assert.strictEqual(Exp.combatLevel(1, 'boss', 0.05, 'difficile'), 'facile');
  // Infini : taxe de 50 %, soin de 20 % ou un objet gardé
  const inf = Exp.newRun({ party: P(), seed: 8, mode: 'infini', floor: 2 });
  inf.fragments = 101;
  inf.party[0].items = ['stone_mask', 'sugoi_bun'];
  inf.party[1].hp = 100;
  fight(inf, [Exp.makeEnemy(2, 'boss', 0, 2)], { kind: 'boss' });
  while (inf.combat) { inf.combat.enemies[0].cd = 99; Exp.resolveTurn(inf, { ok: true, genres: [] }); }
  assert(!inf.over && inf.nextFloor, "écran de l'étage suivant");
  const before = inf.fragments;
  assert(Exp.goNextFloor(inf, ['sugoi_bun', 'soin']));
  assert.strictEqual(inf.floor, 3);
  assert.strictEqual(inf.fragments, before - Math.floor(before / 2));
  assert.deepStrictEqual(inf.party[0].items, ['sugoi_bun'], 'un seul objet gardé');
  assert.strictEqual(inf.party[1].hp, 100 + Math.round(inf.party[1].maxHp * 0.2));
  assert.deepStrictEqual(inf.mods, Exp.floorMods(3));
  meta = Exp.finish({}, { ...inf, over: true });
  assert.strictEqual(Exp.towerFloor(meta, 'facile'), 3, "l'étage 2 fini en Infini débloque le 3");
});

test('expédition : anciennes sauvegardes reprises avec les stats d\'AMQ', () => {
  const old = { v: 4, seed: 4, room: false, relics: ['bouclier'], floor: 2, map: Exp.makeMap(2, () => 0.3), pos: null, visited: [],
    party: [{ owner: 'moi', key: 'hibiki/standard/rouge', profile: { con: 130 }, hp: 65, maxHp: 130, ult: 30, items: ['melomane'] }, { owner: 'moi', key: 'miyu/standard/rose', hp: 0, maxHp: 90, ko: true }],
    stats: { defeated: 1, elites: 0, bosses: 1, correct: 3, answered: 4, damage: 90 }, score: 300, used: [],
    combat: { kind: 'combat', enemies: [{ name: 'Slime', hp: 20, maxHp: 60, atk: 12 }], turn: 0, target: 0 }, reward: null, event: null, over: false, won: false, rolls: 3 };
  const W = require('../src/wardrobe');
  const run = Exp.migrate(old, k => W.profile(k, 1));
  assert.strictEqual(run.v, 6);
  assert.strictEqual(run.mode, 'ancien', 'elle finit comme avant (3 étages)');
  assert.strictEqual(run.party[0].maxHp, 340);
  assert.strictEqual(run.party[0].hp, 170, 'même part de PV');
  assert(run.party[1].ko);
  assert.deepStrictEqual(run.party[0].items, [], 'les anciens objets disparaissent');
  assert.strictEqual(run.combat, null, 'le combat en cours est abandonné');
  assert.strictEqual(run.score, 300);
  assert.strictEqual(Exp.migrate(run), run, 'une sauvegarde v6 ne bouge pas');
});

function loadExpRoom() {
  const window = { Quiz: Q, Exp };
  const ctx = vm.createContext({ window, Quiz: Q, Exp, setTimeout, clearTimeout, console, Date, Math, JSON, Promise, Set, Map });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'expedition-room.js'), 'utf8'), ctx);
  return window;
}
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('trop long'); await new Promise(r => setTimeout(r, 5)); } };

test('expédition en room : 4 joueurs au plus, un héros chacun, combat partagé', async () => {
  const W = loadExpRoom();
  const cat = fakeCatalogue(30);
  const bus = new Bus();
  const api = fakeApi(cat);
  const chars = { h: 'hibiki/standard/rouge', g1: 'miyu/standard/rose', g2: 'noel/standard/bleu', g3: 'kuriko/standard/gris', g4: 'ritsu/standard/orange' };
  const pick = (role, uid) => ({ key: chars[uid], role, profile: flatProfile() });
  const mk = (uid, host) => new W.ExpRoom({ room: bus.room(uid), me: { uid, name: uid.toUpperCase() }, host, api, seen: [1, 2, 3, 4, 5, 6, 8, 9], mode: 'room' });
  const host = mk('h', true);
  const guests = ['g1', 'g2', 'g3', 'g4'].map(u => mk(u, false));
  await host.start({ pick: pick('barde', 'h') });
  for (const [i, g] of guests.entries()) { await g.start({ pick: pick(i === 0 ? 'gardien' : 'barde', g.me.uid) }); await new Promise(r => setTimeout(r, 15)); }
  await until(() => host.state.players.length === 5 && Object.keys(host.state.picks).length >= 4);
  await until(() => guests[3].state.phase === 'closed');
  assert(guests[3].state.full, 'le 5e joueur trouve la room pleine');
  guests[3].leave();
  await until(() => host.state.players.length === 4);
  // chaque joueur charge l'extrait et répond : l'hôte et g1 juste, les autres faux
  for (const [g, good] of [[host, true], [guests[0], true], [guests[1], false], [guests[2], false]]) {
    g.on('turn', t => setTimeout(() => g.loadedTurn(t.i, true), 2));
    g.on('go', t => setTimeout(() => {
      const id = Number(t.audio.url.split('/').pop());
      g.answer(good ? 'Anime ' + id : 'Naruto');
    }, 5));
  }
  host.resultMs = 10;
  await host.begin(77);
  await until(() => guests[2].state.run);
  const run = host.state.run;
  assert.strictEqual(run.party.length, 4);
  assert.deepStrictEqual([...run.party.map(h => h.owner)], ['h', 'g1', 'g2', 'g3']);
  assert.strictEqual(guests[1].state.run.party[1].player, 'G1');
  // un invité ne choisit pas la route ; l'hôte, si
  guests[0].act('room', { row: 1, lane: 2 });
  await new Promise(r => setTimeout(r, 30));
  assert.strictEqual(run.pos.row, 0, "seul l'hôte choisit la salle");
  host.act('room', { row: 1, lane: 2 });
  await until(() => run.combat || run.reward || run.over);
  const turns = [];
  guests[2].on('result', t => turns.push(t));
  await until(() => !run.combat);
  assert(turns.length >= 1);
  assert(turns.every(t => t.ok && t.outcome.hits.length >= 1), 'deux joueurs ont trouvé : le héros attaque (pas de bonus de coéquipier dans le Nexus)');
  assert(turns.some(t => t.outcome.actor !== turns[0].outcome.actor) || turns.length === 1, 'les héros jouent chacun leur tour');
  await until(() => guests[2].state.run.stats.defeated === run.stats.defeated && !guests[2].state.run.combat);
  host.leave();
  await until(() => guests[0].state.phase === 'closed');
});

test('expédition : un personnage une seule fois (équipe, room)', async () => {
  const party = ['hibiki/standard/rouge', 'hibiki/street/rose', 'miyu/standard/rose'].map(key => ({ key, role: 'barde', profile: flatProfile() }));
  const run = Exp.newRun({ party, seed: 1 });
  assert.deepStrictEqual(run.party.map(h => h.key), ['hibiki/standard/rouge', 'miyu/standard/rose'], 'Hibiki une seule fois, même dans une autre tenue');
  assert(Exp.charTaken([{ key: 'hibiki/street/bleu' }], 'hibiki/standard/rouge'));
  assert(!Exp.charTaken([{ key: 'miyu/standard/rose' }], 'hibiki/standard/rouge'));
  // room : un invité ne peut pas prendre le personnage de l'hôte
  const W = loadExpRoom();
  const bus = new Bus();
  const api = fakeApi(fakeCatalogue(10));
  const host = new W.ExpRoom({ room: bus.room('h'), me: { uid: 'h', name: 'H' }, host: true, api, seen: [1], mode: 'room' });
  const guest = new W.ExpRoom({ room: bus.room('g'), me: { uid: 'g', name: 'G' }, host: false, api, seen: [1], mode: 'room' });
  let refused = 0;
  guest.on('taken', () => refused++);
  await host.start({ pick: { key: 'hibiki/standard/rouge', role: 'barde', profile: flatProfile() } });
  await guest.start({ pick: { key: 'hibiki/street/rose', role: 'barde', profile: flatProfile() } });
  await until(() => refused >= 1);
  assert(!host.state.picks.g, 'choix refusé');
  guest.setPick({ key: 'miyu/standard/rose', role: 'barde', profile: flatProfile() });
  await until(() => host.state.picks.g);
  assert.deepStrictEqual([...host.team().map(x => x.uid)], ['h', 'g']);
  assert.strictEqual(host.setPick({ key: 'miyu/fall/rouge', role: 'barde', profile: flatProfile() }), false, "l'hôte non plus");
  host.leave(); guest.leave();
});

test('expédition en room : plusieurs héros par joueur, 4 places partagées', async () => {
  const W = loadExpRoom();
  const bus = new Bus();
  const api = fakeApi(fakeCatalogue(10));
  const mk = (uid, host) => new W.ExpRoom({ room: bus.room(uid), me: { uid, name: uid.toUpperCase() }, host, api, seen: [1], mode: 'room' });
  const heroes = (...chars) => chars.map(c => ({ key: c + '/standard/rouge', profile: flatProfile() }));
  const host = mk('h', true);
  await host.start({ pick: heroes('hibiki', 'miyu', 'noel', 'kuriko') });
  await until(() => host.state.players.length === 1);
  assert.deepStrictEqual([...host.team().map(x => Exp.charOf(x.pick.key))], ['hibiki', 'miyu', 'noel', 'kuriko'], 'seul : ses 4 héros');
  const guest = mk('g', false);
  await guest.start({ pick: heroes('ritsu', 'mizuki') });
  await until(() => host.state.players.length === 2 && host.state.picks.g);
  assert.deepStrictEqual([...host.team().map(x => x.uid + ':' + Exp.charOf(x.pick.key))], ['h:hibiki', 'g:ritsu', 'h:miyu', 'g:mizuki'], 'un par joueur d\'abord');
  await host.begin(5);
  await until(() => guest.state.run);
  assert.deepStrictEqual([...guest.state.run.party.map(h => h.owner)], ['h', 'g', 'h', 'g']);
  host.leave(); guest.leave();
});

test('expédition solo : équipe de 4 héros, une seule réponse, sauvegarde', async () => {
  const W = loadExpRoom();
  const cat = fakeCatalogue(20);
  const g = new W.ExpRoom({ room: new (loadGame().LocalRoom)('moi'), me: { uid: 'moi', name: 'Toi' }, host: true, api: fakeApi(cat), seen: [1, 2, 3], mode: 'solo' });
  let saved = null;
  g.onSave = r => { saved = JSON.parse(JSON.stringify(r)); };
  g.on('turn', t => setTimeout(() => g.loadedTurn(t.i, true), 2));
  g.on('go', () => setTimeout(() => g.skip(), 3));
  g.on('result', () => setTimeout(() => g.act('next'), 3));
  await g.start({});
  g.soloParty = ['hibiki', 'miyu', 'noel', 'kuriko', 'ritsu'].map((c, i) => ({ key: c + '/standard/x', role: ['barde', 'duelliste', 'gardien', 'barde', 'barde'][i], profile: flatProfile() }));
  await g.begin(12);
  const run = g.state.run;
  assert.strictEqual(run.party.length, 4);
  assert(run.party.every(h => h.owner === 'moi'));
  g.act('room', { row: 1, lane: 1 });
  await until(() => run.over || (run.combat && run.combat.turns >= 3));
  assert(saved && saved.party.length === 4, 'partie sauvegardée');
  const hurt = run.party.some(h => h.hp < h.maxHp) || run.over;
  assert(hurt, 'sans réponse, les ennemis attaquent');
  g.leave();
});

/* ----------------------------------- Succès ----------------------------------- */
const Succes = require('../src/succes');
const Wardrobe = require('../src/wardrobe');

test('garde-robe : tenue de base offerte, achats, coloris, notes', () => {
  const w = Wardrobe.normalize({});
  const hib = list => list.filter(k => k.startsWith('hibiki/')).sort();
  assert.deepStrictEqual(hib(w.owned), ['hibiki/standard/rouge']);
  assert.strictEqual(w.owned.length, Object.keys(Wardrobe.CHARACTERS).length, 'la tenue de base de chaque personnage est offerte');
  assert(w.owned.includes('miyu/standard/rose'));
  assert.deepStrictEqual(w.equipped, { char: 'hibiki', outfit: 'standard', color: 'rouge' });
  assert.strictEqual(w.points, 0);
  // notes : solo, salon gagné, Expédition, générique du jour
  assert.strictEqual(Wardrobe.gainForGame({ mode: 'solo', rounds: 15, correct: 10 }), 25);
  assert.strictEqual(Wardrobe.gainForGame({ mode: 'salon', rounds: 15, correct: 10, rank: 1, players: 3 }), 35);
  assert.strictEqual(Wardrobe.gainForGame({ mode: 'salon', rounds: 15, correct: 10, rank: 1, players: 1 }), 25);
  assert.strictEqual(Wardrobe.gainForGame({ mode: 'expedition', points: 1250 }), 67);
  assert.strictEqual(Wardrobe.gainForDaily(true, 1), 30);
  assert.strictEqual(Wardrobe.gainForDaily(true, 6), 15);
  assert.strictEqual(Wardrobe.gainForDaily(false, 6), 5);
  // achats : pas assez de notes, puis coloris, puis tenue Street avant ses coloris
  assert.match(Wardrobe.cannotBuy(w, 'hibiki/standard/violet'), /manque 150 notes/);
  Wardrobe.add(w, 700);
  assert.strictEqual(w.earned, 700);
  assert.deepStrictEqual(Wardrobe.buy(w, 'hibiki/standard/violet'), { ok: true, price: 150 });
  assert.strictEqual(w.points, 550);
  assert.strictEqual(Wardrobe.buy(w, 'hibiki/standard/violet').error, 'Déjà à toi.');
  assert.match(Wardrobe.buy(w, 'hibiki/street/bleu-canard').error, /d'abord la tenue Street/);
  assert.deepStrictEqual(Wardrobe.buy(w, 'hibiki/street/rouge'), { ok: true, price: 400 });
  assert(Wardrobe.buy(w, 'hibiki/street/bleu-canard').error.includes('manque 50'));
  assert.strictEqual(w.points, 150);
  assert(!Wardrobe.equip(w, 'hibiki/street/bleu-canard')); // pas à toi
  assert(Wardrobe.equip(w, 'hibiki/street/rouge'));
  assert.deepStrictEqual(w.equipped, { char: 'hibiki', outfit: 'street', color: 'rouge' });
  // sauvegarde relue : articles inconnus retirés, tenue portée gardée
  const back = Wardrobe.normalize(JSON.parse(JSON.stringify({ ...w, owned: [...w.owned, 'hibiki/pirate/rouge'] })));
  assert.deepStrictEqual(hib(back.owned), ['hibiki/standard/rouge', 'hibiki/standard/violet', 'hibiki/street/rouge']);
  assert.deepStrictEqual(back.equipped, w.equipped);
  assert.deepStrictEqual(Wardrobe.normalize({ equipped: { char: 'hibiki', outfit: 'street', color: 'minuit' } }).equipped, Wardrobe.FIRST);
  // coloris renommés (1.3.0, puis noms AMQ) : achats et tenue portée gardés
  const old = Wardrobe.normalize({ owned: ['hibiki/street/asphalte', 'hibiki/street/graffiti'], equipped: { char: 'hibiki', outfit: 'street', color: 'graffiti' } });
  assert.deepStrictEqual(hib(old.owned), ['hibiki/standard/rouge', 'hibiki/street/rose', 'hibiki/street/rouge']);
  assert.deepStrictEqual(old.equipped, { char: 'hibiki', outfit: 'street', color: 'rose' });
  // silhouette dessinée pour chaque article, et emplacement des illustrations
  for (const [o, x] of Object.entries(Wardrobe.CHARACTERS.hibiki.outfits)) for (const co of x.colors) {
    const svg = Wardrobe.svg(Wardrobe.key('hibiki', o, co.id));
    assert(svg.startsWith('<svg') && svg.includes(co.main), co.id);
  }
  assert.deepStrictEqual(Wardrobe.imagePaths('hibiki/street/bleu-canard'), ['assets/personnages/hibiki/street/bleu-canard.png', 'assets/personnages/hibiki/street/bleu-canard.webp']);
  // succès de la garde-robe
  assert.deepStrictEqual(Succes.earned({ wardrobe: Wardrobe.normalize({}) }), []);
  assert.deepStrictEqual(Succes.earned({ wardrobe: w }), ['premier-achat']);
});

test('garde-robe : personnages AMQ, niveaux', () => {
  const C = Wardrobe.CHARACTERS;
  assert.strictEqual(Object.keys(C).length, 64);
  // Hibiki : réglages d'origine gardés, tenues et coloris AMQ ajoutés
  assert.strictEqual(C.hibiki.outfits.standard.colors.find(c => c.id === 'violet').price, 150);
  assert.strictEqual(C.hibiki.outfits.standard.colors.length, 30);
  assert(C.hibiki.outfits.winter && C.hibiki.outfits.fall.colors.length === 25);
  // chaque tenue : nom, stats, coloris uniques et images au bon endroit
  for (const [c, ch] of Object.entries(C)) for (const [o, of] of Object.entries(ch.outfits)) {
    const ids = of.colors.map(x => x.id);
    assert.strictEqual(new Set(ids).size, ids.length, `${c}/${o} : coloris en double`);
    const sh = Wardrobe.outfitSheet(c, o);
    assert(sh && sh.stats.length === 5 && sh.ultime && sh.forts.length === 3 && sh.faibles.length === 2, `${c}/${o} : stats`);
    for (const g of [...sh.forts.map(f => f[0]), ...sh.faibles]) assert(Wardrobe.GENRES[g]);
    assert.strictEqual(Wardrobe.item(Wardrobe.key(c, o, ids[0])).price, of.price);
  }
  assert.deepStrictEqual(Wardrobe.imagePaths('miyu/ice princess/givre'), ['assets/personnages/miyu/ice princess/givre.png', 'assets/personnages/miyu/ice princess/givre.webp']);
  assert.strictEqual(C.miyu.outfits['ice princess'].name, 'Princesse des glaces');
  // niveaux : 1 à 50 ; comme dans le Nexus, les stats ne bougent pas (genres et recharge seulement)
  assert.deepStrictEqual(Wardrobe.levelOf(0), { level: 1, into: 0, need: 60, max: false });
  assert.strictEqual(Wardrobe.levelOf(60).level, 2);
  assert.strictEqual(Wardrobe.levelOf(1e9).level, Wardrobe.LEVEL_MAX);
  const w = Wardrobe.normalize({});
  const r = Wardrobe.addXp(w, 'miyu', 200);
  assert.deepStrictEqual(r, { char: 'miyu', gained: 200, before: 1, after: 3 });
  assert.strictEqual(Wardrobe.charLevel(w, 'miyu'), 3);
  Wardrobe.addXp(w, 'miyu', 1e9);
  assert.strictEqual(Wardrobe.charLevel(w, 'miyu'), 50);
  assert.strictEqual(Wardrobe.normalize(JSON.parse(JSON.stringify(w))).levels.miyu, w.levels.miyu, 'niveaux sauvegardés');
  const p1 = Wardrobe.profile('hibiki/standard/rouge');
  const p50 = Wardrobe.profile('hibiki/standard/rouge', 50);
  assert.strictEqual(p50.level, 50);
  assert.deepStrictEqual([p50.con, p50.def, p50.esq, p50.atk, p50.pre], [p1.con, p1.def, p1.esq, p1.atk, p1.pre]);
  assert(p50.forts.length > p1.forts.length);
  assert(Wardrobe.xpForExpedition({ score: 1000, won: true, stats: { bosses: 3 } }) > Wardrobe.xpForExpedition({ score: 100, stats: {} }));
});

test('succès : manifeste lu par le launcher (format de cleanAchievements)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ednid-game.json'), 'utf8'));
  assert.strictEqual(m.name, 'AniQuizz');
  assert.strictEqual(m.executable, 'AniQuizz.exe');
  const ids = new Set();
  for (const a of m.achievements) {
    assert(/^[\w.-]{1,64}$/.test(a.id), a.id);
    assert(!ids.has(a.id), 'doublon ' + a.id);
    ids.add(a.id);
    assert(a.name && a.name.length <= 80 && (a.description || '').length <= 200, a.id);
    assert(['bronze', 'argent', 'or', 'platine'].includes(a.tier), a.id);
  }
  assert.strictEqual(m.achievements.filter(a => a.tier === 'platine').length, 1);
  // chaque succès (hors platine) a sa règle
  const all = Succes.earned({
    counts: { games: 30, correct: 1200, salon: 12, salonWins: 11, perfect: 1 },
    dailyDays: Object.fromEntries(Array.from({ length: 31 }, (_, i) => { const day = Daily.addDays('2026-12-05', i); return [day, { day, guesses: [{ text: 'x', ok: true }], won: true }]; })),
    expedition: { run: null, meta: { wins: 3, bosses: 9, bestFloor: 4, heroWins: { barde: 1, duelliste: 1, gardien: 1 } } },
    wardrobe: { owned: Object.entries(Wardrobe.CHARACTERS.hibiki.outfits).flatMap(([o, x]) => x.colors.map(co => Wardrobe.key('hibiki', o, co.id))) },
  });
  assert.deepStrictEqual(all.sort(), m.achievements.map(a => a.id).filter(id => id !== 'maestro').sort());
});

test('succès : parties, salon, générique du jour, Expédition', () => {
  let c = Succes.countsFromHistory([]);
  assert.deepStrictEqual(Succes.earned({ counts: c }), []);
  c = Succes.addGame(c, { mode: 'solo', rounds: 10, correct: 10 });
  c = Succes.addGame(c, { mode: 'salon', rounds: 15, correct: 4, rank: 1, players: 1 }); // seul dans le salon : pas une victoire
  assert.deepStrictEqual(c, { games: 2, correct: 14, salon: 1, salonWins: 0, perfect: 1 });
  c = Succes.addGame(c, { mode: 'salon', rounds: 15, correct: 9, rank: 1, players: 3 });
  c = Succes.addGame(c, { mode: 'expedition', rounds: 8, correct: 8 }); // l'Expédition ne compte pas pour « Sans fausse note »
  assert.strictEqual(c.perfect, 1);
  assert.deepStrictEqual(Succes.earned({ counts: c }).sort(), ['premier-salon', 'premiere-partie', 'sans-faute', 'victoire-salon']);
  // générique du jour : trouvé au 2e essai, puis 7 jours de suite dont un au premier essai
  const days = {};
  for (let i = 0; i < 7; i++) {
    const day = Daily.addDays('2026-12-05', i);
    days[day] = { day, guesses: i === 3 ? [{ text: 'a', ok: true }] : [{ skip: true }, { text: 'a', ok: true }], won: true };
  }
  assert.deepStrictEqual(Succes.earned({ dailyDays: days }).sort(), ['jour-premier', 'jour-trouve', 'serie-7']);
  // Expédition : boss battu pendant la partie en cours, puis 3e étage
  const run = Exp.newRun('barde', 42);
  run.stats.bosses = 1;
  assert.deepStrictEqual(Succes.earned({ expedition: { run, meta: {} } }), ['exp-boss']);
  run.floor = 3;
  assert.deepStrictEqual(Succes.earned({ expedition: { run, meta: {} } }), ['exp-boss', 'exp-etage3']);
  run.over = true; run.won = true; run.stats.bosses = 3;
  let meta = Exp.finish({}, run);
  assert.strictEqual(meta.bosses, 3);
  assert(!Succes.earned({ expedition: { run: null, meta } }).includes('exp-trois-heros'));
  // « Toute la troupe » : victoire avec 4 héros (ou les 3 anciennes classes, gagnées avant)
  const four = Exp.newRun({ party: ['hibiki', 'miyu', 'noel', 'kuriko'].map(c => ({ key: c + '/standard/rouge' })), seed: 7 });
  meta = Exp.finish(meta, { ...four, won: true, over: true });
  assert(Succes.earned({ expedition: { run: null, meta } }).includes('exp-trois-heros'));
  assert(Succes.earned({ expedition: { run: null, meta: { heroWins: { barde: 1, duelliste: 1, gardien: 2 } } } }).includes('exp-trois-heros'));
});

test('succès : déblocage une fois, platine, recopie pour le launcher', () => {
  const unlocked = {};
  const ctx = { counts: { games: 1 } };
  const fresh = Succes.update(unlocked, ctx, new Date('2026-12-05T10:00:00Z'));
  assert.deepStrictEqual(fresh.map(a => a.name), ['Lever de rideau']);
  assert.strictEqual(unlocked['premiere-partie'], '2026-12-05T10:00:00.000Z');
  assert.deepStrictEqual(Succes.update(unlocked, ctx), []); // déjà débloqué
  // platine quand tout le reste est là
  for (const a of Succes.DEFS) if (a.id !== 'maestro') unlocked[a.id] = '2026-12-05T10:00:00.000Z';
  assert.deepStrictEqual(Succes.update(unlocked, ctx).map(a => a.id), ['maestro']);
  // dossier du launcher : celui donné au lancement, sinon le sien s'il existe
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aq-succes-'));
  assert.strictEqual(Succes.launcherDir({ EDNID_DATA_DIR: 'X', EDNID_GAME_ID: 'aniquizz' }, tmp), 'X');
  assert.strictEqual(Succes.launcherDir({}, tmp), null);
  fs.mkdirSync(path.join(tmp, 'Ednid Factory', 'donnees-jeux'), { recursive: true });
  const dir = Succes.launcherDir({}, tmp);
  assert.strictEqual(dir, path.join(tmp, 'Ednid Factory', 'donnees-jeux', 'aniquizz'));
  // le fichier du launcher garde ce qu'il avait (format tableau du SDK accepté) et reçoit le reste
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'succes.json'), JSON.stringify({ unlocked: ['autre'] }));
  assert(Succes.mirror(dir, { 'premiere-partie': '2026-12-05T10:00:00.000Z' }));
  const back = JSON.parse(fs.readFileSync(path.join(dir, 'succes.json'), 'utf8'));
  assert.deepStrictEqual(Object.keys(back.unlocked).sort(), ['autre', 'premiere-partie']);
  assert.strictEqual(back.unlocked['premiere-partie'], '2026-12-05T10:00:00.000Z');
  fs.rmSync(tmp, { recursive: true, force: true });
});

(async () => {
  // TEST_ONLY=texte : seulement les tests dont le nom contient ce texte
  const only = process.env.TEST_ONLY;
  const list = only ? tests.filter(t => t.name.includes(only)) : tests;
  for (const t of list) {
    try {
      await t.fn();
      passed++;
      console.log('  ok  ' + t.name);
    } catch (e) {
      console.log('ÉCHEC ' + t.name + '\n      ' + (e.stack || e.message));
      process.exitCode = 1;
    }
  }
  console.log(`\n${passed} / ${list.length} tests réussis`);
})();
