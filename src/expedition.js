// « Expédition » : aventure en trois étages, en équipe de 1 à 4 héros, comme le donjon du Nexus
// d'AnimeMusicQuiz. Seul, on mène jusqu'à 4 héros ; en room, chaque joueur (4 au plus) en amène un.
// On avance sur une carte (combats, élites, repos, trésors, mystères, boss). En combat, tour par
// tour : à chaque extrait, c'est le tour d'un héros ; si l'équipe trouve l'animé, il frappe
// l'ennemi visé. Sinon, le compte à rebours des ennemis baisse et ceux qui arrivent à zéro attaquent.
// Règles pures, partagées par le processus principal (Node, tests) et la page.
'use strict';

const FLOORS = 3;
const ROWS = 6;        // 5 rangées de salles puis le boss
const LANES = 3;
const BASE_DURATION = 15; // secondes d'extrait en combat
const MAX_PARTY = 4;
const MAX_ITEMS = 3; // objets portés par un héros

// Plus de classes (Barde, Duelliste, Gardien) : chaque personnage a ses propres stats. Un seul
// profil neutre reste, sous l'ancien identifiant, pour les sauvegardes et les messages d'avant.
const HEROES = {
  barde: { name: 'Héros', icon: '', hpMul: 1, dmg: 1, relics: [], desc: '', unlock: 0, unlockText: '' },
};

// Profil sans tenue (anciennes sauvegardes, tests) : les règles d'avant les stats
const BASE_PROFILE = { key: '', name: '', con: 100, def: 0, atk: 25, rap: 0, pre: 0, forts: [], faibles: [], ultime: null };
const STRONG = 1.3;     // bonne réponse sur un genre fort
const WEAK = 1.3;       // erreur sur un genre faible
const CRIT = 1.5;       // coup critique (Précision)
const ASSIST = 0.2;     // en room : +20 % de dégâts par coéquipier qui a aussi trouvé
const ULT_MAX = 100;
const ULT_GAIN = { correct: 15, fast: 10, strong: 5, hurt: 10, team: 5 }; // remplissage de la jauge d'ultime

/** Stats réelles du héros (role : ignoré, gardé pour les anciens appels). */
function heroStats(role, profile) {
  const h = HEROES[role] || HEROES.barde;
  const p = { ...BASE_PROFILE, ...(profile || {}) };
  return { ...p, con: Math.round(p.con * h.hpMul), atk: Math.round(p.atk * h.dmg * 10) / 10 };
}
const hits = (list, genres) => (genres || []).filter(g => (list || []).includes(g));

const RELICS = {
  metronome: { name: 'Métronome', icon: '⏱️', desc: '+5 s pour chaque extrait.', rare: false },
  partition: { name: 'Partition', icon: '📜', desc: "L'année de l'animé s'affiche pendant l'extrait.", rare: false },
  initiale: { name: 'Loupe', icon: '🔎', desc: "L'initiale du titre s'affiche pendant l'extrait.", rare: false },
  bouclier: { name: 'Bouclier', icon: '🛡️', desc: '-30 % de dégâts reçus par son porteur.', rare: false },
  echo: { name: 'Écho', icon: '🌙', desc: 'Son porteur : dégâts ×1,5 sur les endings.', rare: false },
  melomane: { name: 'Mélomane', icon: '🎧', desc: 'Son porteur : +25 % de dégâts.', rare: false },
  trousse: { name: 'Trousse de soin', icon: '🩹', desc: '+25 PV max pour son porteur (et soigne 25 PV).', rare: false },
  eclair: { name: 'Éclair', icon: '⚡', desc: 'Son porteur : réponse en moins de 4 s, dégâts ×2.', rare: true },
  vampire: { name: 'Vampire', icon: '🦇', desc: 'Chaque frappe de son porteur le soigne de 6 PV.', rare: true },
  seconde: { name: 'Seconde chance', icon: '🍀', desc: 'Une fois par combat, une erreur ne déclenche aucune attaque.', rare: true },
  combo: { name: 'Combo', icon: '🔥', desc: "Son porteur : +15 % de dégâts par bonne réponse d'affilée de l'équipe.", rare: true },
  joker: { name: 'Joker', icon: '🃏', desc: 'Une fois par combat : passer un extrait sans conséquence.', rare: true },
};

// Ennemis du donjon du Nexus (AnimeMusicQuiz). img : dossier dans assets/ennemis ou assets/boss.
//   every : l'ennemi attaque toutes les « every » erreurs de l'équipe (compte à rebours affiché)
//   trait : protecteur (les ennemis derrière lui prennent -30 % de dégâts), energie (+25 % d'attaque
//   aux autres ennemis), assassin (vise le héros le plus faible), zone (touche toute l'équipe à 50 %)
const ENEMY_TYPES = {
  assassin: { name: 'Assassin', icon: '🗡️', img: 'assassin', hp: 48, atk: 15, every: 1, trait: 'assassin' },
  tempete: { name: 'Tempête de bits', icon: '⚡', img: 'tempete-de-bits', hp: 58, atk: 10, every: 1, trait: '' },
  brute: { name: 'Brute', icon: '🪨', img: 'brute', hp: 90, atk: 20, every: 2, trait: 'protecteur' },
  lanceur: { name: 'Lanceur de sorts', icon: '🔮', img: 'lanceur-de-sorts', hp: 52, atk: 14, every: 2, trait: 'zone' },
  energiseur: { name: 'Énergiseur', icon: '🔋', img: 'energiseur', hp: 66, atk: 8, every: 1, trait: 'energie' },
  noyau: { name: 'Noyau ennemi', icon: '💠', img: 'noyau-ennemi', hp: 120, atk: 17, every: 1, trait: '' },
};
const BOSSES = {
  1: { name: 'Tempête de données', icon: '🌪️', img: 'tempete-de-donnees', hp: 190, atk: 20, every: 1, trait: 'zone-boss' },
  2: { name: 'Singularité', icon: '🌀', img: 'singularite', hp: 230, atk: 24, every: 1, trait: '' },
  3: { name: 'Le Créateur', icon: '👁️', img: 'le-createur', hp: 280, atk: 28, every: 1, trait: 'zone-boss' },
};
const TRAITS = {
  protecteur: 'Protecteur : les ennemis derrière lui prennent -30 % de dégâts.',
  energie: 'Énergie : +25 % d\'attaque aux autres ennemis tant qu\'il est debout.',
  assassin: 'Assassin : vise le héros le plus faible.',
  zone: 'Sort de zone : touche toute l\'équipe, à moitié de sa force.',
  'zone-boss': 'Une attaque sur deux touche toute l\'équipe, à moitié de sa force.',
};
// Ennemis possibles à chaque étage (combats simples)
const FLOOR_POOL = {
  1: ['tempete', 'assassin', 'energiseur'],
  2: ['tempete', 'assassin', 'energiseur', 'brute', 'lanceur'],
  3: ['assassin', 'brute', 'lanceur', 'energiseur', 'tempete'],
};

const ROOMS = {
  combat: { name: 'Combat', icon: '⚔️' },
  elite: { name: 'Élite', icon: '💀' },
  repos: { name: 'Repos', icon: '🔥' },
  tresor: { name: 'Trésor', icon: '🎁' },
  mystere: { name: 'Mystère', icon: '❓' },
  boss: { name: 'Boss', icon: '👑' },
};

function xrng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pickW = (rand, weights) => {
  const tot = Object.values(weights).reduce((a, b) => a + b, 0);
  let x = rand() * tot;
  for (const [k, w] of Object.entries(weights)) { x -= w; if (x < 0) return k; }
  return Object.keys(weights)[0];
};

/* ------------------------------------- Carte ------------------------------------- */
// map[row] = [{ lane, type }] ; on va d'une salle à une salle de la rangée suivante, voie ±1.
function makeMap(floor, rand) {
  const map = [];
  for (let r = 0; r < ROWS - 1; r++) {
    const row = [];
    for (let lane = 0; lane < LANES; lane++) {
      let type;
      if (r === 0) type = 'combat';
      else if (r === ROWS - 2) type = pickW(rand, { repos: 5, combat: 3, tresor: 2 });
      else type = pickW(rand, { combat: 45, elite: r >= 2 ? 16 : 0, repos: 12, tresor: 10, mystere: 17 });
      row.push({ lane, type });
    }
    if (r > 0 && r < ROWS - 2 && !row.some(x => x.type === 'combat')) row[Math.floor(rand() * LANES)].type = 'combat';
    map.push(row);
  }
  map.push([{ lane: 1, type: 'boss' }]);
  return map;
}

function nextRooms(run) {
  const map = run.map;
  if (!run.pos) return map[0].map(x => ({ row: 0, lane: x.lane }));
  const r = run.pos.row + 1;
  if (r >= map.length) return [];
  if (r === map.length - 1) return [{ row: r, lane: map[r][0].lane }];
  return map[r].filter(x => Math.abs(x.lane - run.pos.lane) <= 1).map(x => ({ row: r, lane: x.lane }));
}
const roomAt = (run, row, lane) => (run.map[row] || []).find(x => x.lane === lane) || null;

/* ------------------------------------ Équipe ------------------------------------ */
function unlockedHeroes(meta) {
  const best = (meta && meta.bestFloor) || 1;
  return Object.keys(HEROES).filter(id => (meta && meta.wins) || best >= HEROES[id].unlock);
}

/** Personnage d'un article de la garde-robe (« hibiki/standard/rouge » -> « hibiki »). */
const charOf = key => String(key || '').split('/')[0] || '';

/** Le personnage est-il déjà pris par un autre membre de l'équipe ? picks : [{ key }] */
function charTaken(picks, key, except = -1) {
  const c = charOf(key);
  return !!c && (picks || []).some((p, i) => i !== except && p && charOf(p.key) === c);
}

/**
 * Un héros de l'équipe.
 *   owner : identifiant du joueur qui le contrôle · player : son pseudo
 *   key : article de la garde-robe (personnage/tenue/coloris) · role : ignoré (plus de classes)
 *   profile : profil de combat de la tenue (Wardrobe.profile), figé pour toute l'expédition
 */
function makeHero({ owner = 'moi', player = '', key = '', profile = null } = {}) {
  const r = 'barde';
  const prof = { ...BASE_PROFILE, ...(profile || {}) };
  const hp = Math.round(prof.con * HEROES[r].hpMul);
  return { owner: String(owner), player: String(player || ''), key: String(key || prof.key || ''), role: r, profile: prof, hp, maxHp: hp, ult: 0, guard: 0, boost: 0, ko: false, items: HEROES[r].relics.slice(), native: HEROES[r].relics.slice() };
}

/**
 * Nouvelle expédition.
 *   newRun({ party: [{ owner, player, key, role, profile }], seed, room })
 *   newRun('barde', seed, profile) : un seul héros (forme d'avant les équipes)
 */
function newRun(a, seed = Date.now(), profile = null) {
  let opts = a;
  if (typeof a === 'string' || a == null) opts = { party: [{ role: a || 'barde', profile }], seed };
  const sd = opts.seed != null ? opts.seed : seed;
  // un personnage ne peut être qu'une fois dans l'équipe (tenues et coloris différents compris)
  const seen = new Set();
  const party = (opts.party || []).filter(h => {
    const c = charOf(h.key || (h.profile && h.profile.key));
    if (!c) return true;
    if (seen.has(c)) return false;
    seen.add(c);
    return true;
  }).slice(0, MAX_PARTY).map(makeHero);
  if (!party.length) party.push(makeHero({}));
  return {
    v: 4, seed: sd, room: !!opts.room, party, relics: [],
    floor: 1, map: makeMap(1, xrng(sd)), pos: null, visited: [],
    stats: { defeated: 0, elites: 0, bosses: 0, correct: 0, answered: 0, damage: 0 },
    score: 0, used: [], combat: null, reward: null, event: null,
    over: false, won: false, startedAt: Date.now(), rolls: 0,
  };
}

/** Ancienne sauvegarde (un seul héros, v2) -> équipe d'un héros. Ne touche pas aux sauvegardes v3. */
function migrate(run) {
  if (run && Array.isArray(run.party)) {
    for (const h of run.party) { if (!Array.isArray(h.items)) h.items = []; if (!Array.isArray(h.native)) h.native = []; }
    return run;
  }
  if (!run || run.v >= 3) return run;
  const h = makeHero({ role: run.hero, profile: run.profile });
  h.items = []; // les atouts de l'ancienne partie restent ceux de l'équipe (run.relics)
  Object.assign(h, { hp: run.hp, maxHp: run.maxHp, ult: run.ult || 0, guard: run.guard || 0, boost: run.boost || 0, ko: run.hp <= 0 });
  const out = { ...run, v: 3, room: false, party: [h] };
  for (const k of ['hero', 'profile', 'hp', 'maxHp', 'ult', 'guard', 'boost', 'log']) delete out[k];
  if (run.combat && run.combat.enemy) {
    const e = run.combat.enemy;
    out.combat = { ...run.combat, enemies: [{ type: 'ancien', name: e.name, icon: e.icon, img: '', kind: e.kind, hp: e.hp, maxHp: e.maxHp, atk: e.atk, every: 1, cd: 1, trait: '' }], turn: 0, target: 0, attacks: 0 };
    delete out.combat.enemy;
  }
  return out;
}

const alive = run => run.party.filter(h => !h.ko);
const aliveEnemies = c => c.enemies.filter(e => e.hp > 0);

// Tirage reproductible pour la n-ième décision de la partie (sauvegarde = même résultat)
function roll(run) { run.rolls = (run.rolls || 0) + 1; return xrng((run.seed ^ Math.imul(run.rolls, 2654435761)) >>> 0)(); }

// Objets : chaque héros porte les siens (3 au plus) jusqu'au boss de l'étage.
// run.relics : atouts d'équipe des anciennes sauvegardes, toujours valables.
const heldBy = (run, h, id) => !!h && ((h.items || []).includes(id) || (run.relics || []).includes(id));
// Un héros debout porte-t-il cet objet ? (effets d'équipe : métronome, indices, seconde chance, joker)
const has = (run, id) => (run.relics || []).includes(id) || run.party.some(h => !h.ko && (h.items || []).includes(id));

/* ------------------------------------ Ennemis ------------------------------------ */
const partyMul = n => 1 + 0.12 * (Math.max(1, n) - 1);

function enemyFrom(base, floor, kind, n) {
  const scale = (1 + 0.35 * (floor - 1)) * partyMul(n);
  const hp = Math.round(base.hp * scale);
  const atk = base.atk + 4 * (floor - 1);
  return { type: base.type, name: base.name, icon: base.icon, img: base.img, kind, hp, maxHp: hp, atk, every: base.every, cd: base.every, trait: base.trait || '' };
}

/** Un ennemi. kind : combat | elite | boss ; r : tirage [0, 1) ; n : taille de l'équipe */
function makeEnemy(floor, kind, r = 0, n = 1, type = null) {
  if (kind === 'boss') return enemyFrom({ ...BOSSES[floor] || BOSSES[3], type: 'boss' }, floor, 'boss', n);
  if (kind === 'elite') return enemyFrom({ ...ENEMY_TYPES.noyau, type: 'noyau', hp: ENEMY_TYPES.noyau.hp }, floor, 'elite', n);
  const pool = FLOOR_POOL[floor] || FLOOR_POOL[3];
  const t = type || pool[Math.floor(r * pool.length) % pool.length];
  return enemyFrom({ ...ENEMY_TYPES[t], type: t }, floor, 'combat', n);
}

/** Groupe d'ennemis d'une salle, selon l'étage et la taille de l'équipe. */
function makeEnemies(run, kind) {
  const n = run.party.length;
  const f = run.floor;
  const list = [];
  if (kind === 'boss') {
    list.push(makeEnemy(f, 'boss', 0, n));
    if (n >= 3) list.unshift(makeEnemy(f, 'combat', roll(run), n, f >= 2 ? 'brute' : 'energiseur'));
  } else if (kind === 'elite') {
    list.push(makeEnemy(f, 'elite', 0, n));
    list.unshift(makeEnemy(f, 'combat', roll(run), n));
    if (n >= 3) list.push(makeEnemy(f, 'combat', roll(run), n));
  } else {
    const count = n <= 2 ? 1 + (roll(run) < 0.45 ? 1 : 0) : 2 + (roll(run) < 0.4 ? 1 : 0);
    for (let i = 0; i < count; i++) list.push(makeEnemy(f, 'combat', roll(run), n));
    // la brute se met devant
    list.sort((a, b) => (b.trait === 'protecteur') - (a.trait === 'protecteur'));
  }
  return list;
}

// Niveau des génériques d'un combat
function combatLevel(floor, kind, r) {
  const shift = kind === 'boss' || kind === 'elite' ? 1 : 0;
  const tiers = ['facile', 'moyen', 'difficile'];
  const table = { 1: [70, 30, 0], 2: [20, 60, 20], 3: [0, 45, 55] }[floor] || [0, 45, 55];
  let x = r * 100, i = 0;
  while (i < 2 && x >= table[i]) { x -= table[i]; i++; }
  return tiers[Math.min(2, i + shift)];
}

function duration(run) { return BASE_DURATION + (has(run, 'metronome') ? 5 : 0); }

function startCombat(run, kind, ambush = false) {
  const enemies = makeEnemies(run, kind);
  const first = run.party.findIndex(h => !h.ko);
  run.combat = {
    kind, enemies, level: combatLevel(run.floor, kind, roll(run)),
    turn: Math.max(0, first), target: 0, streak: 0, secondUsed: false, jokerUsed: false, turns: 0, attacks: 0, ambush,
  };
  // embuscade : les ennemis frappent plus tôt
  if (ambush) for (const e of enemies) e.cd = 1;
}

/** Entrer dans une salle. Renvoie le type de la salle. */
function enter(run, row, lane) {
  if (run.over || run.combat || run.reward || run.event) return null;
  const ok = nextRooms(run).some(x => x.row === row && x.lane === lane);
  if (!ok) return null;
  const room = roomAt(run, row, lane);
  run.pos = { row, lane };
  run.visited.push(`${run.floor}:${row}:${lane}`);
  const r = roll(run);
  if (room.type === 'combat' || room.type === 'elite' || room.type === 'boss') {
    startCombat(run, room.type);
  } else if (room.type === 'repos') {
    const healed = healParty(run, 0.3, true);
    run.event = { kind: 'repos', text: `L'équipe se repose au coin du feu : ${healed}.` };
  } else if (room.type === 'tresor') {
    run.reward = { from: 'tresor', relics: relicChoices(run, false), heal: 0 };
  } else if (room.type === 'mystere') {
    mystery(run, r);
  }
  return room.type;
}

// Soigne l'équipe d'une part de ses PV max ; revive : relève les héros KO avec cette part
function healParty(run, part, revive = false) {
  let total = 0, up = 0;
  for (const h of run.party) {
    if (h.ko) {
      if (!revive) continue;
      h.ko = false;
      h.hp = Math.max(1, Math.round(h.maxHp * part));
      up++;
      continue;
    }
    const b = h.hp;
    h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * part));
    total += h.hp - b;
  }
  return `+${total} PV${up ? `, ${up} héros relevé${up > 1 ? 's' : ''}` : ''}`;
}

function relicChoices(run, rareFirst, n = 3) {
  const free = Object.keys(RELICS).filter(id => !has(run, id));
  const out = [];
  const pool = free.slice();
  while (out.length < n && pool.length) {
    const rares = pool.filter(id => RELICS[id].rare);
    const src = rareFirst && rares.length && out.length === 0 ? rares : pool;
    const id = src[Math.floor(roll(run) * src.length) % src.length];
    out.push(id);
    pool.splice(pool.indexOf(id), 1);
  }
  return out;
}

function mystery(run, r) {
  if (r < 0.3) {
    let total = 0;
    for (const h of alive(run)) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + 15); total += h.hp - b; }
    run.event = { kind: 'mystere', text: `Une fan tend des boissons énergisantes à l'équipe : +${total} PV.` };
  } else if (r < 0.55) {
    run.reward = { from: 'mystere', relics: relicChoices(run, false, 2), heal: 0, text: 'Un coffre oublié dans les coulisses !' };
  } else if (r < 0.8) {
    startCombat(run, 'combat', true);
  } else {
    for (const h of alive(run)) h.hp = Math.max(1, h.hp - 10);
    run.reward = { from: 'mystere', relics: relicChoices(run, true, 2), heal: 0, text: 'Un pacte étrange : -10 PV pour chaque héros contre un atout rare.' };
  }
}

/** Héros dont c'est le tour (null hors combat). */
function activeHero(run) {
  const c = run.combat;
  if (!c) return null;
  const h = run.party[c.turn];
  return h && !h.ko ? h : run.party.find(x => !x.ko) || null;
}

/** Changer d'ennemi visé (le joueur du héros actif, ou l'hôte). */
function setTarget(run, i) {
  const c = run.combat;
  if (!c || !c.enemies[i] || c.enemies[i].hp <= 0) return false;
  c.target = i;
  return true;
}

function nextTurn(run) {
  const c = run.combat;
  if (!c) return;
  const n = run.party.length;
  for (let k = 1; k <= n; k++) {
    const i = (c.turn + k) % n;
    if (!run.party[i].ko) { c.turn = i; return; }
  }
}

function fixTarget(c) {
  if (c.enemies[c.target] && c.enemies[c.target].hp > 0) return;
  const i = c.enemies.findIndex(e => e.hp > 0);
  c.target = Math.max(0, i);
}

const charge = (h, n) => { if (h.profile && h.profile.ultime) h.ult = Math.min(ULT_MAX, (h.ult || 0) + n); };

// Cible d'une attaque ennemie
function enemyTarget(run, e) {
  const team = run.party.map((h, i) => ({ h, i })).filter(x => !x.h.ko);
  if (!team.length) return -1;
  // provocation (ultime) : le héros attire les prochaines attaques, même celles de l'assassin
  const taunt = team.find(x => x.h.taunt > 0);
  if (taunt) { taunt.h.taunt--; return taunt.i; }
  if (e.trait === 'assassin') return team.reduce((a, b) => (b.h.hp / b.h.maxHp < a.h.hp / a.h.maxHp ? b : a)).i;
  if (e.trait === 'protecteur') return team[0].i;
  return team[Math.min(team.length - 1, Math.floor(roll(run) * team.length))].i;
}

// Dégâts d'un ennemi sur un héros
function hitHero(run, e, hi, mul, res, energized) {
  const h = run.party[hi];
  const p = h.profile;
  const hit = { enemy: run.combat.enemies.indexOf(e), hero: hi, taken: 0, dodged: false, guarded: false, weak: [], ko: false };
  if (h.guard > 0) { h.guard--; hit.guarded = true; return hit; }
  if (p.rap > 0 && roll(run) < p.rap / 100) { hit.dodged = true; return hit; }
  let t = e.atk * mul * (energized ? 1.25 : 1);
  hit.weak = hits(p.faibles, res.genres);
  if (hit.weak.length) t *= WEAK;
  if (heldBy(run, h, 'bouclier')) t *= 0.7;
  if (p.def > 0) t *= 1 - Math.min(80, p.def) / 100;
  hit.taken = Math.max(1, Math.round(t));
  charge(h, ULT_GAIN.hurt);
  h.hp = Math.max(0, h.hp - hit.taken);
  if (h.hp <= 0) { h.ko = true; hit.ko = true; h.ult = 0; h.guard = 0; h.boost = 0; }
  return hit;
}

/**
 * Résultat d'un extrait en combat.
 *   res : { ok, ms, level, type: 'OP'|'ED', joker, genres, finders (nombre de joueurs qui ont trouvé) }
 * Renvoie { actor, target, dealt, crit, strong, boosted, killed, heal, assist, joker, saved,
 *           attacks: [{ enemy, hero, taken, dodged, guarded, weak, ko }], win, dead }.
 */
function resolveTurn(run, res) {
  const c = run.combat;
  if (!c || run.over) return null;
  fixTarget(c);
  const actorIdx = run.party.indexOf(activeHero(run));
  const h = run.party[actorIdx];
  const p = h.profile;
  const role = HEROES[h.role] || HEROES.barde;
  const out = { actor: actorIdx, target: c.target, dealt: 0, crit: false, strong: [], weak: [], boosted: false, killed: false, heal: 0, assist: 0, joker: false, saved: false, attacks: [], win: false, dead: false };
  c.turns++;
  run.stats.answered++;
  if (res.joker && has(run, 'joker') && !c.jokerUsed) {
    c.jokerUsed = true;
    out.joker = true;
    c.streak = 0;
    nextTurn(run);
    return out;
  }
  if (res.ok) {
    const e = c.enemies[c.target];
    const dur = duration(run) * 1000;
    const left = Math.max(0, Math.min(1, 1 - (res.ms || 0) / dur));
    let d = p.atk * ({ facile: 1, moyen: 1.3, difficile: 1.6 }[res.level] || 1.3) * (1 + 0.5 * left) * role.dmg;
    out.strong = hits(p.forts, res.genres);
    if (out.strong.length) d *= STRONG;
    if (p.pre > 0 && roll(run) < p.pre / 100) { d *= CRIT; out.crit = true; }
    if (heldBy(run, h, 'melomane')) d *= 1.25;
    if (heldBy(run, h, 'echo') && res.type === 'ED') d *= 1.5;
    if (heldBy(run, h, 'combo')) d *= 1 + 0.15 * c.streak;
    if (heldBy(run, h, 'eclair') && (res.ms || 0) < 4000) { d *= 2; out.crit = true; }
    out.assist = Math.max(0, Math.min(MAX_PARTY, +res.finders || 1) - 1);
    if (out.assist) d *= 1 + ASSIST * out.assist;
    if (h.boost) { d *= h.boost; h.boost = 0; out.boosted = true; }
    // protégé par une brute placée devant lui
    const guardIdx = c.enemies.findIndex((x, i) => i < c.target && x.hp > 0 && x.trait === 'protecteur');
    if (guardIdx >= 0) { d *= 0.7; out.protectedBy = guardIdx; }
    out.dealt = Math.max(1, Math.round(d));
    charge(h, ULT_GAIN.correct + (left >= 0.5 ? ULT_GAIN.fast : 0) + (out.strong.length ? ULT_GAIN.strong : 0));
    for (const o of alive(run)) if (o !== h) charge(o, ULT_GAIN.team);
    c.streak++;
    e.hp = Math.max(0, e.hp - out.dealt);
    run.stats.correct++;
    run.stats.damage += out.dealt;
    run.score += out.dealt;
    if (heldBy(run, h, 'vampire')) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + 6); out.heal = h.hp - b; }
    if (e.hp <= 0) out.killed = true;
    if (!aliveEnemies(c).length) { out.win = true; win(run); return out; }
    fixTarget(c);
    nextTurn(run);
    return out;
  }
  // personne n'a trouvé : les comptes à rebours baissent, ceux à zéro attaquent
  c.streak = 0;
  out.weak = hits(p.faibles, res.genres);
  if (has(run, 'seconde') && !c.secondUsed) { c.secondUsed = true; out.saved = true; nextTurn(run); return out; }
  const energized = c.enemies.some(x => x.hp > 0 && x.trait === 'energie');
  for (const e of c.enemies) {
    if (e.hp <= 0) continue;
    e.cd--;
    if (e.cd > 0) continue;
    e.cd = e.every;
    // étourdi (ultime) : il perd cette attaque
    if (e.stun > 0) { e.stun--; out.attacks.push({ enemy: c.enemies.indexOf(e), hero: -1, taken: 0, stunned: true, dodged: false, guarded: false, weak: [], ko: false }); continue; }
    c.attacks++;
    const boost = energized && e.trait !== 'energie';
    const zone = e.trait === 'zone' || (e.trait === 'zone-boss' && c.attacks % 2 === 0);
    if (zone) {
      for (const hi of run.party.map((x, i) => i).filter(i => !run.party[i].ko)) out.attacks.push(hitHero(run, e, hi, 0.5, res, boost));
    } else {
      const hi = enemyTarget(run, e);
      if (hi >= 0) out.attacks.push(hitHero(run, e, hi, 1, res, boost));
    }
    if (!alive(run).length) break;
  }
  if (!alive(run).length) { out.dead = true; run.over = true; run.won = false; run.combat = null; return out; }
  nextTurn(run);
  return out;
}

/** Ultime prêt pour ce héros ? (jauge pleine, en combat) */
function canUlt(run, i = 0) {
  const h = run.party[i];
  return !!(h && !h.ko && h.profile.ultime && run.combat && !run.over && (h.ult || 0) >= ULT_MAX);
}

/** Déclencher l'ultime d'un héros. Renvoie { heal, guard, boost } ou null. */
function useUlt(run, i = 0) {
  if (!canUlt(run, i)) return null;
  const h = run.party[i];
  const c = run.combat;
  let e = h.profile.ultime.effet || {};
  const out = { hero: i, heal: 0, guard: 0, boost: 0, teamHeal: 0, taunt: 0, stun: 0, stunAll: 0, hints: 0 };
  // aléatoire : un des effets de la liste, tiré au sort
  if (Array.isArray(e.aleatoire) && e.aleatoire.length) { e = e.aleatoire[Math.floor(roll(run) * e.aleatoire.length)] || {}; out.random = true; }
  if (e.soin) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * e.soin)); out.heal = h.hp - b; }
  if (e.soinEquipe) {
    for (const o of alive(run)) { const b = o.hp; o.hp = Math.min(o.maxHp, o.hp + Math.round(o.maxHp * e.soinEquipe)); out.teamHeal += o.hp - b; }
  }
  if (e.garde) { h.guard = (h.guard || 0) + e.garde; out.guard = e.garde; }
  if (e.degats) { h.boost = Math.max(h.boost || 0, e.degats); out.boost = e.degats; }
  if (e.provoc) { h.taunt = (h.taunt || 0) + e.provoc; out.taunt = e.provoc; }
  if (e.etourdir && c) { fixTarget(c); const t = c.enemies[c.target]; if (t && t.hp > 0) { t.stun = (t.stun || 0) + e.etourdir; out.stun = e.etourdir; } }
  if (e.etourdirTous && c) { for (const t of c.enemies) if (t.hp > 0) t.stun = (t.stun || 0) + e.etourdirTous; out.stunAll = e.etourdirTous; }
  if (e.indice && c) { c.indice = (c.indice || 0) + e.indice; out.hints = e.indice; }
  h.ult = 0;
  run.stats.ults = (run.stats.ults || 0) + 1;
  return out;
}

function win(run) {
  const c = run.combat;
  const kind = c.kind;
  run.stats.defeated += c.enemies.length;
  run.combat = null;
  if (kind === 'elite') { run.stats.elites++; run.score += 150; run.reward = { from: 'elite', relics: relicChoices(run, true), heal: 0 }; }
  else if (kind === 'boss') {
    run.stats.bosses++;
    run.score += 400 * run.floor;
    if (run.floor >= FLOORS) { run.over = true; run.won = true; return; }
    run.reward = { from: 'boss', relics: relicChoices(run, true), heal: 0.5, next: true };
  } else {
    run.score += 50;
    if (roll(run) < 0.5) run.reward = { from: 'combat', relics: relicChoices(run, false), heal: 0 };
    else run.reward = { from: 'combat', relics: [], heal: 0.15 };
  }
}

/** Ce héros peut-il recevoir cet objet ? (debout, de la place, pas déjà le même) */
function canHold(run, i, id) {
  const h = run.party[i];
  return !!h && !h.ko && (h.items || []).length < MAX_ITEMS && !(h.items || []).includes(id);
}

// Fin d'étage : les objets trouvés sont rendus (chaque héros garde ceux de son rôle)
function dropItems(run) {
  for (const h of run.party) {
    for (const id of h.items || []) if (id === 'trousse' && !(h.native || []).includes(id)) { h.maxHp -= 25; h.hp = Math.min(h.hp, h.maxHp); }
    h.items = (h.native || []).slice();
  }
}

/**
 * Choisir sa récompense : id d'objet et héros qui le porte (index dans l'équipe), ou null pour la passer.
 * Le héros garde l'objet jusqu'au boss de l'étage ; l'objet du boss part avec lui à l'étage suivant.
 */
function takeReward(run, relicId, heroIdx) {
  const rw = run.reward;
  if (!rw) return false;
  let to = -1;
  if (relicId && rw.relics.includes(relicId)) {
    to = heroIdx != null ? +heroIdx : run.party.findIndex((h, i) => canHold(run, i, relicId));
    if (!rw.next && !canHold(run, to, relicId)) return false;
  }
  // boss : soigne la moitié des PV et relève les héros KO ; combat : petits soins
  if (rw.heal) healParty(run, rw.heal, !!rw.next);
  run.reward = null;
  if (rw.next) { dropItems(run); nextFloor(run); }
  if (to >= 0 && canHold(run, to, relicId)) {
    const h = run.party[to];
    h.items = (h.items || []).concat(relicId);
    if (relicId === 'trousse') { h.maxHp += 25; h.hp += 25; }
  }
  return true;
}

function closeEvent(run) { run.event = null; }

function nextFloor(run) {
  run.floor++;
  run.map = makeMap(run.floor, xrng((run.seed + run.floor * 7919) >>> 0));
  run.pos = null;
}

function progress(run) {
  return { floor: run.floor, row: run.pos ? run.pos.row : -1, rows: ROWS };
}

/** Records et déblocages d'un joueur en fin de partie. role : le rôle de son héros. */
function finish(meta, run, role) {
  const m = { bestScore: 0, bestFloor: 1, runs: 0, wins: 0, bosses: 0, ...(meta || {}) };
  m.runs++;
  m.bosses += (run.stats && run.stats.bosses) || 0;
  if (run.won) {
    m.wins++;
    if ((run.party || []).length >= MAX_PARTY) m.fullWins = (m.fullWins || 0) + 1; // succès « Toute la troupe »
  }
  if (run.room) m.roomRuns = (m.roomRuns || 0) + 1;
  m.bestScore = Math.max(m.bestScore, run.score);
  m.bestFloor = Math.max(m.bestFloor, run.won ? FLOORS + 1 : run.floor);
  return m;
}

// Animé déjà joué dans la partie : pas deux fois le même
function useAnime(run, id) { if (!run.used.includes(id)) run.used.push(id); if (run.used.length > 400) run.used.shift(); }

module.exports = {
  FLOORS, ROWS, LANES, BASE_DURATION, MAX_PARTY, MAX_ITEMS, canHold, heldBy, HEROES, RELICS, ENEMY_TYPES, BOSSES, TRAITS, ROOMS,
  BASE_PROFILE, STRONG, WEAK, CRIT, ASSIST, ULT_MAX, ULT_GAIN, heroStats, makeHero, migrate,
  makeMap, nextRooms, roomAt, unlockedHeroes, newRun, makeEnemy, makeEnemies, combatLevel, duration,
  enter, relicChoices, resolveTurn, activeHero, setTarget, canUlt, useUlt, takeReward, closeEvent, nextFloor, progress,
  finish, useAnime, has, alive, charOf, charTaken,
};
