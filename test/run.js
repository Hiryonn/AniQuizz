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
  const mk = (id, pop) => ({ id, titles: { fr: '', romaji: 'A' + id, english: '', synonyms: [] }, popularity: pop, rel: [], genres: ['Action'] });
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
const flatProfile = (o = {}) => ({ ...Exp.BASE_PROFILE, pre: 0, rap: 0, ...o });

test('expédition : carte, salles accessibles, héros débloqués', () => {
  const run = Exp.newRun('barde', 42);
  assert.strictEqual(run.map.length, Exp.ROWS);
  assert.strictEqual(run.map[Exp.ROWS - 1][0].type, 'boss');
  assert(run.map[0].every(n => n.type === 'combat'));
  assert.strictEqual(Exp.nextRooms(run).length, 3);
  assert.strictEqual(Exp.enter(run, 2, 0), null, 'pas de saut de rangée');
  assert.strictEqual(Exp.enter(run, 0, 0), 'combat');
  assert(run.combat && run.combat.enemies.length >= 1 && run.combat.enemies.every(e => e.hp > 0));
  // plus de classes : un ancien rôle ne change plus rien
  const g = Exp.newRun('gardien', 1);
  assert.strictEqual(g.party[0].maxHp, 100);
  assert.deepStrictEqual(g.party[0].items, []);
  assert.deepStrictEqual(Exp.newRun('barde', 42).map, Exp.newRun('barde', 42).map);
});

test('expédition : équipe de 4 au plus, ennemis selon la taille de l\'équipe', () => {
  const party = ['barde', 'duelliste', 'gardien', 'barde', 'barde'].map((role, i) => ({ owner: 'j' + i, player: 'J' + i, role, profile: flatProfile() }));
  const run = Exp.newRun({ party, seed: 5, room: true });
  assert.strictEqual(run.party.length, Exp.MAX_PARTY, '4 héros au plus');
  assert.deepStrictEqual(run.party.map(h => h.owner), ['j0', 'j1', 'j2', 'j3']);
  assert.deepStrictEqual(run.party.map(h => h.items), [[], [], [], []], 'plus de bouclier de classe');
  Exp.enter(run, 0, 0);
  assert(run.combat.enemies.length >= 2, 'au moins 2 ennemis contre 4 héros');
  const solo = Exp.newRun({ party: [{ role: 'barde', profile: flatProfile() }], seed: 5 });
  Exp.enter(solo, 0, 0);
  assert(solo.combat.enemies.length <= 2);
  assert(run.combat.enemies[0].maxHp > Exp.makeEnemy(1, 'combat', 0, 1, run.combat.enemies[0].type).maxHp, 'plus solides contre une grande équipe');
  // boss : un par étage, avec un garde à 3 héros et plus
  const b = Exp.makeEnemies({ ...run, floor: 2 }, 'boss');
  assert.strictEqual(b[b.length - 1].kind, 'boss');
  assert.strictEqual(b[b.length - 1].name, Exp.BOSSES[2].name);
  assert.strictEqual(b.length, 2);
});

test('expédition : tour par tour, cible, attaques des ennemis', () => {
  const party = ['a', 'b', 'c'].map(o => ({ owner: o, role: 'barde', profile: flatProfile() }));
  const run = Exp.newRun({ party, seed: 3 });
  run.combat = null;
  run.combat = { kind: 'combat', level: 'facile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0,
    enemies: [Exp.makeEnemy(1, 'combat', 0, 3, 'tempete'), Exp.makeEnemy(1, 'combat', 0, 3, 'assassin')] };
  // bonne réponse : le héros actif frappe la cible, puis c'est au suivant
  const t1 = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile', finders: 1 });
  assert.strictEqual(t1.actor, 0);
  assert.strictEqual(t1.dealt, 25);
  assert.strictEqual(run.combat.enemies[0].hp, run.combat.enemies[0].maxHp - 25);
  assert.strictEqual(run.combat.turn, 1);
  // cible changée
  assert(Exp.setTarget(run, 1));
  const t2 = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile', finders: 3 });
  assert.strictEqual(t2.target, 1);
  assert.strictEqual(t2.assist, 2);
  assert.strictEqual(t2.dealt, Math.round(25 * (1 + 2 * Exp.ASSIST)), 'bonus quand plusieurs joueurs trouvent');
  // personne ne trouve : chaque ennemi (compte à rebours 1) attaque ; l'assassin vise le plus faible
  run.party[0].hp = 30;
  const t3 = Exp.resolveTurn(run, { ok: false, genres: [] });
  assert.strictEqual(t3.attacks.length, 2);
  const assassin = t3.attacks.find(a => a.enemy === 1);
  assert.strictEqual(assassin.hero, 0, "l'assassin vise le héros le plus faible");
  // KO : le héros ne joue plus ; toute l'équipe KO = défaite
  for (const h of run.party) { h.hp = 1; }
  const t4 = Exp.resolveTurn(run, { ok: false, genres: [] });
  assert(t4.attacks.some(a => a.ko));
  while (!run.over) Exp.resolveTurn(run, { ok: false, genres: [] });
  assert(run.over && !run.won && run.party.every(h => h.ko));
});

test('expédition : brute protectrice, énergiseur, sort de zone', () => {
  const run = Exp.newRun({ party: [{ role: 'barde', profile: flatProfile() }, { role: 'barde', profile: flatProfile() }], seed: 9 });
  run.combat = { kind: 'combat', level: 'facile', turn: 0, target: 1, streak: 0, turns: 0, attacks: 0,
    enemies: [Exp.makeEnemy(1, 'combat', 0, 1, 'brute'), Exp.makeEnemy(1, 'combat', 0, 1, 'lanceur'), Exp.makeEnemy(1, 'combat', 0, 1, 'energiseur')] };
  const hit = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile' });
  assert.strictEqual(hit.dealt, Math.round(25 * 0.7), 'derrière la brute : -30 %');
  // erreurs : la brute et le lanceur attaquent toutes les 2 erreurs, l'énergiseur à chaque fois
  const m1 = Exp.resolveTurn(run, { ok: false, genres: [] });
  assert.strictEqual(m1.attacks.length, 1, "seul l'énergiseur attaque");
  const m2 = Exp.resolveTurn(run, { ok: false, genres: [] });
  const zone = m2.attacks.filter(a => a.enemy === 1);
  assert.strictEqual(zone.length, 2, 'le sort de zone touche les deux héros');
  const lanceur = run.combat.enemies[1];
  assert.strictEqual(zone[0].taken, Math.max(1, Math.round(lanceur.atk * 0.5 * 1.25)), 'moitié de sa force, +25 % avec l\'énergiseur');
});

test('expédition : dégâts, atouts, victoire, récompenses', () => {
  const run = Exp.newRun('barde', 7);
  run.combat = { kind: 'elite', level: 'facile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(1, 'elite', 0, 1)] };
  const e = run.combat.enemies[0];
  const slow = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile', type: 'OP' });
  assert.strictEqual(slow.dealt, 25, 'lent et facile : 25');
  const fast = Exp.resolveTurn(run, { ok: true, ms: 0, level: 'difficile', type: 'OP' });
  assert(fast.dealt > slow.dealt * 2, 'rapide et difficile : bien plus');
  const h = run.party[0];
  const hp = h.hp;
  const miss = Exp.resolveTurn(run, { ok: false });
  assert.strictEqual(miss.attacks[0].taken, e.atk);
  assert.strictEqual(h.hp, hp - e.atk);
  run.relics.push('bouclier', 'seconde', 'vampire', 'eclair');
  assert(Exp.resolveTurn(run, { ok: false }).saved, 'seconde chance');
  assert.strictEqual(Exp.resolveTurn(run, { ok: false }).attacks[0].taken, Math.round(e.atk * 0.7));
  h.hp = 50;
  const crit = Exp.resolveTurn(run, { ok: true, ms: 1000, level: 'facile', type: 'OP' });
  assert(crit.crit && crit.heal === 6);
  while (run.combat) Exp.resolveTurn(run, { ok: true, ms: 0, level: 'difficile', type: 'OP' });
  assert(run.reward, 'récompense après la victoire');
  assert.strictEqual(run.stats.defeated, 1);
  assert.strictEqual(run.stats.elites, 1);
  const choice = run.reward.relics[0];
  Exp.takeReward(run, choice || null);
  assert(!run.reward);
  // boss : étage suivant, soins, héros KO relevés
  const b = Exp.newRun({ party: [{ role: 'barde' }, { role: 'barde' }], seed: 11 });
  b.party[1].ko = true; b.party[1].hp = 0; b.party[0].hp = 40;
  b.combat = { kind: 'boss', level: 'moyen', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(1, 'boss', 0, 2)] };
  while (b.combat) Exp.resolveTurn(b, { ok: true, ms: 0, level: 'moyen', type: 'OP' });
  assert(b.reward && b.reward.next);
  Exp.takeReward(b, null);
  assert.strictEqual(b.floor, 2);
  assert(b.party[0].hp > 40 && !b.party[1].ko && b.party[1].hp > 0);
  // dernier boss : victoire, records
  const w = Exp.newRun('barde', 9);
  w.floor = 3;
  w.combat = { kind: 'boss', level: 'difficile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(3, 'boss', 0, 1)] };
  while (!w.over) Exp.resolveTurn(w, { ok: true, ms: 0, level: 'difficile', type: 'OP' });
  assert(w.won);
  const meta = Exp.finish({}, w);
  assert.strictEqual(meta.wins, 1);
  assert.strictEqual(meta.bestFloor, 4);
  assert.strictEqual(meta.fullWins || 0, 0, 'un seul héros : pas « Toute la troupe »');
  const full = Exp.finish({}, { ...w, party: [1, 2, 3, 4].map(() => w.party[0]) });
  assert.strictEqual(full.fullWins, 1);
  assert.strictEqual(Exp.combatLevel(1, 'combat', 0.1), 'facile');
  assert.strictEqual(Exp.combatLevel(3, 'boss', 0.9), 'difficile');
});

test('expédition : objets portés par un héros jusqu\'au boss', () => {
  const run = Exp.newRun({ party: [{ role: 'barde', profile: flatProfile() }, { role: 'gardien', profile: flatProfile() }], seed: 4 });
  run.combat = { kind: 'combat', level: 'facile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(1, 'elite', 0, 2)] };
  // le mélomane ne sert qu'à son porteur
  run.party[1].items.push('melomane');
  const a = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile' });
  assert.strictEqual(a.dealt, 25, 'le premier héros frappe sans bonus');
  const b = Exp.resolveTurn(run, { ok: true, ms: 15000, level: 'facile' });
  assert.strictEqual(b.dealt, Math.round(25 * 1.25), 'le second, avec');
  // récompense : choisir le héros qui porte l'objet ; 3 objets au plus
  run.combat = null;
  run.reward = { from: 'tresor', relics: ['vampire', 'trousse', 'echo'], heal: 0 };
  assert(Exp.takeReward(run, 'trousse', 0));
  assert.deepStrictEqual(run.party[0].items, ['trousse']);
  assert.strictEqual(run.party[0].maxHp, 125);
  run.party[1].items.push('echo', 'combo');
  assert(!Exp.canHold(run, 1, 'vampire'), 'déjà 3 objets');
  run.reward = { from: 'tresor', relics: ['vampire'], heal: 0 };
  assert.strictEqual(Exp.takeReward(run, 'vampire', 1), false);
  assert(run.reward, 'récompense pas prise');
  // boss : les objets de l'étage sont rendus, l'objet du boss part à l'étage suivant
  run.reward = { from: 'boss', relics: ['eclair'], heal: 0.5, next: true };
  assert(Exp.takeReward(run, 'eclair', 1));
  assert.strictEqual(run.floor, 2);
  assert.deepStrictEqual(run.party[0].items, []);
  assert.strictEqual(run.party[0].maxHp, 100, 'la trousse rendue');
  assert.deepStrictEqual(run.party[1].items, ['eclair'], "l'objet du boss reste");
  assert(!Exp.relicChoices(run, false, 12).includes('eclair'), 'pas deux fois le même objet');
});

test('expédition : stats de tenue, forces, faiblesses, esquive, critique, ultimes', () => {
  const W = require('../src/wardrobe');
  // stats par personnage : les mêmes pour toutes ses tenues ; genres forts débloqués avec les niveaux
  const hib = W.profile('hibiki/standard/rouge');
  assert.deepStrictEqual({ ...W.profile('hibiki/street/rose'), key: '', name: '' }, { ...hib, key: '', name: '' });
  assert.notStrictEqual(W.profile('kyouko/standard/rouge').con, hib.con, 'chaque personnage a les siennes');
  assert.deepStrictEqual(hib.forts, ['Music']);
  assert.deepStrictEqual(W.profile('hibiki/standard/rouge', 20).forts, ['Music', 'Fantasy']);
  for (const c of Object.keys(W.CHARACTERS)) {
    const p = W.profile(`${c}/${Object.keys(W.CHARACTERS[c].outfits)[0]}/x`, 50);
    for (const g of [...p.forts, ...p.faibles]) assert(W.GENRES[g], 'genre AniList connu : ' + g);
    assert(p.con >= 60 && p.atk >= 15 && p.ultime, c);
  }
  // profils de test (indépendants des réglages du jeu)
  const std = { ...hib, con: 95, def: 8, atk: 23, rap: 5, pre: 8, forts: ['Romance', 'Music'], faibles: ['Horror', 'Thriller'], ultime: { name: 'Ovation', icon: '', desc: '', effet: { soin: 0.2 } } };
  const str = { ...hib, con: 90, def: 0, atk: 26, rap: 12, pre: 15, forts: ['Action'], faibles: ['Music'], ultime: { name: 'Freestyle', icon: '', desc: '', effet: { degats: 2.5 } } };
  assert.strictEqual(Exp.newRun('gardien', 1, std).party[0].maxHp, std.con, 'les stats viennent du personnage seul');
  assert.strictEqual(Exp.heroStats('duelliste', str).atk, str.atk);
  const one = (prof, seed = 5) => {
    const r = Exp.newRun('barde', seed, prof);
    r.combat = { kind: 'combat', level: 'facile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(1, 'combat', 0, 1, 'tempete')] };
    return r;
  };
  const flat = { ...std, pre: 0, rap: 0, def: 20 };
  const a = one(flat);
  assert.strictEqual(Exp.resolveTurn(a, { ok: true, ms: 15000, level: 'facile', type: 'OP', genres: ['Action'] }).dealt, flat.atk);
  const strong = Exp.resolveTurn(a, { ok: true, ms: 15000, level: 'facile', type: 'OP', genres: ['Romance', 'Action'] });
  assert.strictEqual(strong.dealt, Math.round(flat.atk * Exp.STRONG));
  assert.deepStrictEqual(strong.strong, ['Romance']);
  const atk = a.combat.enemies[0].atk;
  assert.strictEqual(Exp.resolveTurn(a, { ok: false, genres: ['Comedy'] }).attacks[0].taken, Math.round(atk * 0.8));
  const weak = Exp.resolveTurn(a, { ok: false, genres: ['Horror'] }).attacks[0];
  assert(weak.weak.length && weak.taken === Math.round(atk * Exp.WEAK * 0.8));
  const dodgy = one({ ...str, rap: 100, pre: 100 }, 8);
  const d1 = Exp.resolveTurn(dodgy, { ok: false, genres: [] }).attacks[0];
  assert(d1.dodged && d1.taken === 0);
  assert(Exp.resolveTurn(dodgy, { ok: true, ms: 15000, level: 'facile', genres: [] }).crit);
  // ultimes : par héros
  const o = one(std, 3);
  assert(!Exp.canUlt(o, 0) && Exp.useUlt(o, 0) === null);
  o.party[0].ult = Exp.ULT_MAX; o.party[0].hp = 10;
  assert.strictEqual(Exp.useUlt(o, 0).heal, Math.round(o.party[0].maxHp * std.ultime.effet.soin));
  assert.strictEqual(o.party[0].ult, 0);
  const u = one({ ...std, ultime: { name: 'Test', icon: '', desc: '', effet: { garde: 1 } } }, 3);
  u.party[0].ult = Exp.ULT_MAX;
  assert(Exp.useUlt(u, 0).guard === 1 && u.party[0].guard === 1);
  const g = Exp.resolveTurn(u, { ok: false, genres: [] }).attacks[0];
  assert(g.guarded && g.taken === 0 && u.party[0].guard === 0);
  const s = one({ ...str, pre: 0 }, 3);
  s.party[0].ult = Exp.ULT_MAX;
  assert.strictEqual(Exp.useUlt(s, 0).boost, 2.5);
  const boosted = Exp.resolveTurn(s, { ok: true, ms: 15000, level: 'facile', genres: [] });
  assert(boosted.boosted && boosted.dealt === Math.round(str.atk * 2.5) && !s.party[0].boost);
  // ultimes inspirés d'AMQ : étourdir, provocation, soin d'équipe, indices, effet au hasard
  const ult = (effet, seed = 3) => { const r = one({ ...std, ultime: { name: 'T', icon: '', desc: '', effet } }, seed); r.party[0].ult = Exp.ULT_MAX; return r; };
  const st = ult({ etourdir: 1 });
  assert.strictEqual(Exp.useUlt(st, 0).stun, 1);
  const sa = Exp.resolveTurn(st, { ok: false, genres: [] }).attacks[0];
  assert(sa.stunned && sa.hero === -1 && st.combat.enemies[0].stun === 0);
  const all = ult({ etourdirTous: 1 });
  all.combat.enemies.push(Exp.makeEnemy(1, 'combat', 1, 1, 'tempete'));
  assert.strictEqual(Exp.useUlt(all, 0).stunAll, 1);
  assert(all.combat.enemies.every(e => e.stun === 1));
  const ind = ult({ indice: 2 });
  assert(Exp.useUlt(ind, 0).hints === 2 && ind.combat.indice === 2);
  const team = Exp.newRun({ seed: 9, party: [{ key: 'kyouko', profile: { ...std, key: 'kyouko', ultime: { name: 'T', icon: '', desc: '', effet: { provoc: 3, soinEquipe: 0.2 } } } }, { key: 'hibiki', profile: { ...std, key: 'hibiki' } }] });
  team.combat = { kind: 'combat', level: 'facile', turn: 0, target: 0, streak: 0, turns: 0, attacks: 0, enemies: [Exp.makeEnemy(1, 'combat', 0, 1, 'assassin')] };
  team.party[0].ult = Exp.ULT_MAX;
  team.party[1].hp = 10;
  const tu = Exp.useUlt(team, 0);
  assert(tu.taunt === 3 && tu.teamHeal > 0 && team.party[1].hp > 10);
  team.party[1].hp = 5;
  const ta = Exp.resolveTurn(team, { ok: false, genres: [] }).attacks[0];
  assert(ta.hero === 0 && team.party[0].taunt === 2);
  const rnd = ult({ aleatoire: [{ garde: 2 }] });
  const ru = Exp.useUlt(rnd, 0);
  assert(ru.random && ru.guard === 2);
});

test('expédition : anciennes sauvegardes (un seul héros) reprises', () => {
  const old = { v: 2, seed: 4, hero: 'gardien', profile: flatProfile(), hp: 50, maxHp: 130, ult: 30, guard: 0, boost: 0, relics: ['bouclier'],
    floor: 2, map: Exp.makeMap(2, () => 0.3), pos: null, visited: [], stats: { defeated: 1, elites: 0, bosses: 1, correct: 3, answered: 4, damage: 90 },
    score: 300, used: [], combat: { enemy: { name: 'Slime', icon: '🟢', kind: 'combat', hp: 20, maxHp: 60, atk: 12 }, level: 'facile', streak: 0, turns: 1 }, reward: null, event: null, over: false, won: false, rolls: 3 };
  const run = Exp.migrate(old);
  assert.strictEqual(run.v, 3);
  assert.strictEqual(run.party.length, 1);
  assert.strictEqual(run.party[0].hp, 50);
  assert.strictEqual(run.party[0].maxHp, 130, 'les PV de la sauvegarde sont gardés');
  assert.strictEqual(run.combat.enemies[0].hp, 20);
  while (run.combat) Exp.resolveTurn(run, { ok: true, ms: 0, level: 'difficile' });
  assert(run.reward);
  assert.strictEqual(Exp.migrate(run), run, 'une sauvegarde v3 ne bouge pas');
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
  guests[0].act('room', { row: 0, lane: 1 });
  await new Promise(r => setTimeout(r, 30));
  assert(!run.pos, "seul l'hôte choisit la salle");
  host.act('room', { row: 0, lane: 1 });
  await until(() => run.combat || run.reward || run.over);
  const turns = [];
  guests[2].on('result', t => turns.push(t));
  await until(() => !run.combat);
  assert(turns.length >= 1);
  assert(turns.every(t => t.ok && t.outcome.assist === 1), 'deux joueurs ont trouvé : bonus de coéquipier');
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
  g.act('room', { row: 0, lane: 0 });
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
  assert.strictEqual(C.hibiki.outfits.standard.combat.ultime.name, 'Ovation');
  assert.strictEqual(C.hibiki.outfits.standard.colors.find(c => c.id === 'violet').price, 150);
  assert.strictEqual(C.hibiki.outfits.standard.colors.length, 30);
  assert(C.hibiki.outfits.winter && C.hibiki.outfits.fall.colors.length === 25);
  // chaque tenue : nom, stats, coloris uniques et images au bon endroit
  for (const [c, ch] of Object.entries(C)) for (const [o, of] of Object.entries(ch.outfits)) {
    const ids = of.colors.map(x => x.id);
    assert.strictEqual(new Set(ids).size, ids.length, `${c}/${o} : coloris en double`);
    assert(of.combat && of.combat.ultime && of.combat.forts.length === 4, `${c}/${o} : stats`);
    for (const g of [...of.combat.forts, ...of.combat.faibles]) assert(Wardrobe.GENRES[g]);
    assert.strictEqual(Wardrobe.item(Wardrobe.key(c, o, ids[0])).price, of.price);
  }
  assert.deepStrictEqual(Wardrobe.imagePaths('miyu/ice princess/givre'), ['assets/personnages/miyu/ice princess/givre.png', 'assets/personnages/miyu/ice princess/givre.webp']);
  assert.strictEqual(C.miyu.outfits['ice princess'].name, 'Princesse des glaces');
  // niveaux : 1 à 50, +1,5 % de Constitution et d'Attaque par niveau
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
  assert.strictEqual(p50.con, Math.round(p1.con * (1 + 49 * Wardrobe.LEVEL_BONUS)));
  assert(p50.atk > p1.atk && p50.def === p1.def);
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
