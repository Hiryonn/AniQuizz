// « Expédition » : aventure solo en trois étages. On avance sur une carte (combats, élites,
// repos, trésors, mystères, boss) ; en combat, chaque bonne réponse frappe l'ennemi, chaque
// erreur coûte des points de vie. Atouts à gagner en route, héros à débloquer.
// Règles pures, partagées par le processus principal (Node, tests) et la page.
'use strict';

const FLOORS = 3;
const ROWS = 6;        // 5 rangées de salles puis le boss
const LANES = 3;
const BASE_DURATION = 15; // secondes d'extrait en combat

// Les stats de base viennent de la tenue du personnage (src/wardrobe.js, « combat ») ;
// le rôle choisi les modifie : hpMul sur la Constitution, dmg sur l'Attaque.
const HEROES = {
  barde: { name: 'Barde', icon: '🎸', hpMul: 1, dmg: 1, relics: [], desc: 'Équilibré : garde les stats de ta tenue.', unlock: 0, unlockText: '' },
  duelliste: { name: 'Duelliste', icon: '🗡️', hpMul: 0.75, dmg: 1.25, relics: [], desc: 'Attaque +25 %, mais Constitution -25 %.', unlock: 2, unlockText: 'Bats le boss du 1er étage' },
  gardien: { name: 'Gardien', icon: '🛡️', hpMul: 1.3, dmg: 0.9, relics: ['bouclier'], desc: 'Constitution +30 % et Bouclier au départ, Attaque -10 %.', unlock: 3, unlockText: 'Atteins le 3e étage' },
};

// Profil sans tenue (anciennes sauvegardes, tests) : les règles d'avant les stats
const BASE_PROFILE = { key: '', name: '', con: 100, def: 0, atk: 25, rap: 0, pre: 0, forts: [], faibles: [], ultime: null };
const STRONG = 1.3;     // bonne réponse sur un genre fort
const WEAK = 1.3;       // erreur sur un genre faible
const CRIT = 1.5;       // coup critique (Précision)
const ULT_MAX = 100;
const ULT_GAIN = { correct: 15, fast: 10, strong: 5, hurt: 10 }; // remplissage de la jauge d'ultime

const profileOf = run => ({ ...BASE_PROFILE, ...((run && run.profile) || {}) });

/** Stats réelles (tenue + rôle) : pour l'affichage avant de partir et en combat. */
function heroStats(heroId, profile) {
  const h = HEROES[heroId] || HEROES.barde;
  const p = { ...BASE_PROFILE, ...(profile || {}) };
  return { ...p, con: Math.round(p.con * h.hpMul), atk: Math.round(p.atk * h.dmg * 10) / 10 };
}
const hits = (list, genres) => (genres || []).filter(g => (list || []).includes(g));

const RELICS = {
  metronome: { name: 'Métronome', icon: '⏱️', desc: '+5 s pour chaque extrait.', rare: false },
  partition: { name: 'Partition', icon: '📜', desc: "L'année de l'animé s'affiche pendant l'extrait.", rare: false },
  initiale: { name: 'Loupe', icon: '🔎', desc: "L'initiale du titre s'affiche pendant l'extrait.", rare: false },
  bouclier: { name: 'Bouclier', icon: '🛡️', desc: '-30 % de dégâts reçus.', rare: false },
  echo: { name: 'Écho', icon: '🌙', desc: 'Dégâts ×1,5 sur les endings.', rare: false },
  melomane: { name: 'Mélomane', icon: '🎧', desc: '+25 % de dégâts.', rare: false },
  trousse: { name: 'Trousse de soin', icon: '🩹', desc: '+25 PV max (et soigne 25 PV).', rare: false },
  eclair: { name: 'Éclair', icon: '⚡', desc: 'Réponse en moins de 4 s : dégâts ×2.', rare: true },
  vampire: { name: 'Vampire', icon: '🦇', desc: 'Chaque bonne réponse soigne 6 PV.', rare: true },
  seconde: { name: 'Seconde chance', icon: '🍀', desc: 'Une fois par combat, une erreur ne coûte aucun PV.', rare: true },
  combo: { name: 'Combo', icon: '🔥', desc: "+15 % de dégâts par bonne réponse d'affilée.", rare: true },
  joker: { name: 'Joker', icon: '🃏', desc: 'Une fois par combat : passer un extrait sans dégâts.', rare: true },
};

const ENEMIES = {
  1: [['Slime du générique', '🟢'], ['Chibi grincheux', '😾'], ['Mascotte rebelle', '🐧'], ['Fantôme du karaoké', '👻']],
  2: [['Idole déchue', '🎤'], ["Rival de l'arc final", '😤'], ['Golem de cellulo', '🗿'], ['Ninja du doublage', '🥷']],
  3: [['Chevalier du dernier épisode', '⚔️'], ['Sorcière du récap', '🧙'], ['Mecha sans pilote', '🤖'], ['Kitsune des fillers', '🦊']],
  elite: [["Garde de l'opening", '💂'], ['Chœur maudit', '🎭'], ['Démon du hiatus', '👹']],
  boss: { 1: ['Seigneur des Openings', '👑'], 2: ['Reine des Endings', '🌹'], 3: ['Le Dernier Cour', '🐉'] },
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
    // au moins une salle de combat par rangée du milieu, pas trois élites
    if (r > 0 && r < ROWS - 2 && !row.some(x => x.type === 'combat')) row[Math.floor(rand() * LANES)].type = 'combat';
    map.push(row);
  }
  map.push([{ lane: 1, type: 'boss' }]);
  return map;
}

// Salles où l'on peut aller ensuite
function nextRooms(run) {
  const map = run.map;
  if (!run.pos) return map[0].map(x => ({ row: 0, lane: x.lane }));
  const r = run.pos.row + 1;
  if (r >= map.length) return [];
  if (r === map.length - 1) return [{ row: r, lane: map[r][0].lane }];
  return map[r].filter(x => Math.abs(x.lane - run.pos.lane) <= 1).map(x => ({ row: r, lane: x.lane }));
}
const roomAt = (run, row, lane) => (run.map[row] || []).find(x => x.lane === lane) || null;

/* ------------------------------------ Partie ------------------------------------ */
function unlockedHeroes(meta) {
  const best = (meta && meta.bestFloor) || 1;
  return Object.keys(HEROES).filter(id => (meta && meta.wins) || best >= HEROES[id].unlock);
}

/** profile : profil de combat de la tenue portée (Wardrobe.profile), figé pour toute l'expédition. */
function newRun(heroId, seed = Date.now(), profile = null) {
  const hero = HEROES[heroId] || HEROES.barde;
  const rand = xrng(seed);
  const prof = { ...BASE_PROFILE, ...(profile || {}) };
  const hp = Math.round(prof.con * hero.hpMul);
  const run = {
    v: 2, seed, hero: HEROES[heroId] ? heroId : 'barde', profile: prof, ult: 0, guard: 0, boost: 0,
    hp, maxHp: hp, relics: hero.relics.slice(),
    floor: 1, map: makeMap(1, rand), pos: null, visited: [],
    stats: { defeated: 0, elites: 0, bosses: 0, correct: 0, answered: 0, damage: 0 },
    score: 0, used: [], combat: null, reward: null, event: null,
    over: false, won: false, log: [], startedAt: Date.now(), rolls: 0,
  };
  return run;
}

// Tirage reproductible pour la n-ième décision de la partie (sauvegarde = même résultat)
function roll(run) { run.rolls = (run.rolls || 0) + 1; return xrng((run.seed ^ Math.imul(run.rolls, 2654435761)) >>> 0)(); }

const has = (run, id) => run.relics.includes(id);

function makeEnemy(floor, kind, r) {
  const k = kind === 'boss' ? 'boss' : kind === 'elite' ? 'elite' : 'combat';
  let name, icon;
  if (k === 'boss') [name, icon] = ENEMIES.boss[floor];
  else {
    const list = k === 'elite' ? ENEMIES.elite : ENEMIES[floor];
    [name, icon] = list[Math.floor(r * list.length) % list.length];
  }
  const scale = 1 + 0.35 * (floor - 1);
  const hp = Math.round({ combat: 60, elite: 100, boss: 170 }[k] * scale);
  const atk = { combat: 12, elite: 16, boss: 20 }[k] + 4 * (floor - 1);
  return { name, icon, kind: k, hp, maxHp: hp, atk };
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
    run.combat = { enemy: makeEnemy(run.floor, room.type, r), level: combatLevel(run.floor, room.type, roll(run)), streak: 0, secondUsed: false, jokerUsed: false, turns: 0 };
  } else if (room.type === 'repos') {
    const heal = Math.round(run.maxHp * 0.3);
    const before = run.hp;
    run.hp = Math.min(run.maxHp, run.hp + heal);
    run.event = { kind: 'repos', text: `Tu te reposes au coin du feu : +${run.hp - before} PV.` };
  } else if (room.type === 'tresor') {
    run.reward = { from: 'tresor', relics: relicChoices(run, false), heal: 0 };
  } else if (room.type === 'mystere') {
    mystery(run, r);
  }
  return room.type;
}

function relicChoices(run, rareFirst, n = 3) {
  const free = Object.keys(RELICS).filter(id => !run.relics.includes(id));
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
    const heal = 15;
    const before = run.hp;
    run.hp = Math.min(run.maxHp, run.hp + heal);
    run.event = { kind: 'mystere', text: `Une fan te tend une boisson énergisante : +${run.hp - before} PV.` };
  } else if (r < 0.55) {
    run.reward = { from: 'mystere', relics: relicChoices(run, false, 2), heal: 0, text: 'Un coffre oublié dans les coulisses !' };
  } else if (r < 0.8) {
    run.combat = { enemy: makeEnemy(run.floor, 'combat', roll(run)), level: combatLevel(run.floor, 'combat', roll(run)), streak: 0, secondUsed: false, jokerUsed: false, turns: 0, ambush: true };
  } else {
    const loss = Math.min(run.hp - 1, 10);
    run.hp -= loss;
    run.reward = { from: 'mystere', relics: relicChoices(run, true, 2), heal: 0, text: `Un pacte étrange : -${loss} PV contre un atout rare.` };
  }
}

/**
 * Résultat d'un extrait en combat.
 *   res : { ok, ms, level, type: 'OP'|'ED', joker, genres: [genres AniList de l'animé] }
 * Renvoie { dealt, taken, heal, killed, dead, crit, saved, strong, weak, dodged, guarded, boosted, ult }.
 */
function resolveTurn(run, res) {
  const c = run.combat;
  if (!c || run.over) return null;
  const hero = HEROES[run.hero] || HEROES.barde;
  const p = profileOf(run);
  const out = { dealt: 0, taken: 0, heal: 0, killed: false, dead: false, crit: false, saved: false, joker: false, strong: [], weak: [], dodged: false, guarded: false, boosted: false, ult: run.ult || 0 };
  const charge = n => { if (p.ultime) run.ult = Math.min(ULT_MAX, (run.ult || 0) + n); };
  c.turns++;
  run.stats.answered++;
  if (res.joker && has(run, 'joker') && !c.jokerUsed) {
    c.jokerUsed = true;
    out.joker = true;
    c.streak = 0;
    return out;
  }
  if (res.ok) {
    const dur = duration(run) * 1000;
    const left = Math.max(0, Math.min(1, 1 - (res.ms || 0) / dur));
    let d = p.atk * ({ facile: 1, moyen: 1.3, difficile: 1.6 }[res.level] || 1.3) * (1 + 0.5 * left) * hero.dmg;
    out.strong = hits(p.forts, res.genres);
    if (out.strong.length) d *= STRONG;
    if (p.pre > 0 && roll(run) < p.pre / 100) { d *= CRIT; out.crit = true; }
    if (has(run, 'melomane')) d *= 1.25;
    if (has(run, 'echo') && res.type === 'ED') d *= 1.5;
    if (has(run, 'combo')) d *= 1 + 0.15 * c.streak;
    if (has(run, 'eclair') && (res.ms || 0) < 4000) { d *= 2; out.crit = true; }
    if (run.boost) { d *= run.boost; run.boost = 0; out.boosted = true; }
    out.dealt = Math.max(1, Math.round(d));
    charge(ULT_GAIN.correct + (left >= 0.5 ? ULT_GAIN.fast : 0) + (out.strong.length ? ULT_GAIN.strong : 0));
    c.streak++;
    c.enemy.hp = Math.max(0, c.enemy.hp - out.dealt);
    run.stats.correct++;
    run.stats.damage += out.dealt;
    run.score += out.dealt;
    if (has(run, 'vampire')) { const b = run.hp; run.hp = Math.min(run.maxHp, run.hp + 6); out.heal = run.hp - b; }
    if (c.enemy.hp <= 0) { out.killed = true; win(run); }
  } else {
    c.streak = 0;
    out.weak = hits(p.faibles, res.genres);
    if (has(run, 'seconde') && !c.secondUsed) { c.secondUsed = true; out.saved = true; out.ult = run.ult || 0; return out; }
    if (run.guard > 0) { run.guard--; out.guarded = true; out.ult = run.ult || 0; return out; }
    if (p.rap > 0 && roll(run) < p.rap / 100) { out.dodged = true; out.ult = run.ult || 0; return out; }
    let t = c.enemy.atk;
    if (out.weak.length) t *= WEAK;
    if (has(run, 'bouclier')) t *= 0.7;
    if (p.def > 0) t *= 1 - Math.min(80, p.def) / 100;
    out.taken = Math.max(1, Math.round(t));
    charge(ULT_GAIN.hurt);
    run.hp = Math.max(0, run.hp - out.taken);
    if (run.hp <= 0) { out.dead = true; run.over = true; run.won = false; run.combat = null; }
  }
  out.ult = run.ult || 0;
  return out;
}

/** Ultime prêt ? (jauge pleine, en combat) */
function canUlt(run) {
  const p = profileOf(run);
  return !!(p.ultime && run.combat && !run.over && (run.ult || 0) >= ULT_MAX);
}

/** Déclencher l'ultime de la tenue. Renvoie { heal, guard, boost } ou null. */
function useUlt(run) {
  if (!canUlt(run)) return null;
  const e = profileOf(run).ultime.effet || {};
  const out = { heal: 0, guard: 0, boost: 0 };
  if (e.soin) { const b = run.hp; run.hp = Math.min(run.maxHp, run.hp + Math.round(run.maxHp * e.soin)); out.heal = run.hp - b; }
  if (e.garde) { run.guard = (run.guard || 0) + e.garde; out.guard = e.garde; }
  if (e.degats) { run.boost = Math.max(run.boost || 0, e.degats); out.boost = e.degats; }
  run.ult = 0;
  run.stats.ults = (run.stats.ults || 0) + 1;
  return out;
}

function win(run) {
  const c = run.combat;
  const kind = c.enemy.kind;
  run.stats.defeated++;
  run.combat = null;
  if (kind === 'elite') { run.stats.elites++; run.score += 150; run.reward = { from: 'elite', relics: relicChoices(run, true), heal: 0 }; }
  else if (kind === 'boss') {
    run.stats.bosses++;
    run.score += 400 * run.floor;
    if (run.floor >= FLOORS) { run.over = true; run.won = true; return; }
    const heal = Math.round(run.maxHp * 0.5);
    run.reward = { from: 'boss', relics: relicChoices(run, true), heal, next: true };
  } else {
    run.score += 50;
    // combat simple : un atout une fois sur deux, sinon quelques PV
    if (roll(run) < 0.5) run.reward = { from: 'combat', relics: relicChoices(run, false), heal: 0 };
    else run.reward = { from: 'combat', relics: [], heal: 12 };
  }
}

/** Choisir sa récompense (id d'atout, ou null pour la passer). */
function takeReward(run, relicId) {
  const rw = run.reward;
  if (!rw) return;
  if (relicId && rw.relics.includes(relicId) && !run.relics.includes(relicId)) {
    run.relics.push(relicId);
    if (relicId === 'trousse') { run.maxHp += 25; run.hp += 25; }
  }
  if (rw.heal) run.hp = Math.min(run.maxHp, run.hp + rw.heal);
  run.reward = null;
  if (rw.next) nextFloor(run);
}

function closeEvent(run) { run.event = null; }

function nextFloor(run) {
  run.floor++;
  run.map = makeMap(run.floor, xrng((run.seed + run.floor * 7919) >>> 0));
  run.pos = null;
}

// Fin de la salle en cours (combat gagné et récompense prise, repos lu…) : rien à faire,
// on choisit la salle suivante. Le boss vaincu fait monter d'étage (takeReward).
function progress(run) {
  return { floor: run.floor, row: run.pos ? run.pos.row : -1, rows: ROWS };
}

// Mise à jour des records et des déblocages en fin de partie
function finish(meta, run) {
  const m = { bestScore: 0, bestFloor: 1, runs: 0, wins: 0, bosses: 0, ...(meta || {}) };
  m.runs++;
  m.bosses += (run.stats && run.stats.bosses) || 0;
  if (run.won) {
    m.wins++;
    m.heroWins = { ...(m.heroWins || {}), [run.hero]: ((m.heroWins || {})[run.hero] || 0) + 1 };
  }
  m.bestScore = Math.max(m.bestScore, run.score);
  m.bestFloor = Math.max(m.bestFloor, run.won ? FLOORS + 1 : run.floor);
  return m;
}

// Animé déjà joué dans la partie : pas deux fois le même
function useAnime(run, id) { if (!run.used.includes(id)) run.used.push(id); if (run.used.length > 400) run.used.shift(); }

module.exports = {
  FLOORS, ROWS, LANES, BASE_DURATION, HEROES, RELICS, ENEMIES, ROOMS,
  BASE_PROFILE, STRONG, WEAK, CRIT, ULT_MAX, ULT_GAIN, heroStats, profileOf,
  makeMap, nextRooms, roomAt, unlockedHeroes, newRun, makeEnemy, combatLevel, duration,
  enter, relicChoices, resolveTurn, canUlt, useUlt, takeReward, closeEvent, nextFloor, progress, finish, useAnime, has,
};
