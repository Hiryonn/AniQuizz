// « Expédition » : aventure en trois étages, en équipe de 1 à 4 héros, calquée sur le donjon du Nexus
// d'AnimeMusicQuiz. Seul, on mène jusqu'à 4 héros ; en room, chaque joueur (4 au plus) en amène un.
// On avance sur une carte (combats, élites, repos, trésors, mystères, boss). En combat, tour par
// tour : à chaque extrait, c'est le tour d'un héros ; si l'équipe trouve l'animé, il attaque l'ennemi
// visé. Comme dans le Nexus, chaque ennemi a un compte à rebours qui baisse à chaque extrait raté :
// à zéro, il attaque.
// Règles pures, partagées par le processus principal (Node, tests) et la page.
//
// Ce qui vient d'AMQ (relevé dans le jeu le 9 décembre 2026, et page « Damage » du wiki) :
//   - les 5 stats et leurs valeurs (src/stats-personnages.js), PV max = 1,1 × Constitution + 10
//   - les dégâts : (111 × multiplicateur + 25) × tirage 0,85–1 × (1 + 0,2 par genre), arrondi au
//     supérieur ; multiplicateur selon Attaque ÷ Défense ; ×0,9 sur un avatar ; esquive (Esquive ÷ 45
//     contre un tirage de 0 à 20) : dégâts ÷ 2 et un bonus au hasard ; critique (Précision ÷ 67,5) :
//     dégâts ×1,5 et un malus au hasard ; les ennemis n'esquivent pas et ne font pas de critique
//   - les bonus et malus, les objets, les capacités et leurs recharges, les noms et icônes
//   - les PV des ennemis du premier étage (Tempête de bits 347, Lanceur de sorts 297) et leur compte
//     à rebours (3 tours) ; leur attaque est calée sur un coup observé (17 dégâts esquivés)
// Ce qu'AMQ ne montre pas (valeurs posées, regroupées dans VAL) : l'ampleur des bonus et malus de
// stats, les dégâts de Virus, la taille des boucliers et les stats des ennemis au-delà du premier étage.
'use strict';
// (dans une fonction : la page charge ce fichier comme un simple script, à côté des autres)
(function () {
const FLOORS = 3;
const ROWS = 15;       // comme un étage du Nexus : l'entrée, 13 rangées de salles, la salle du boss
const LANES = 5;       // 5 colonnes ; on monte tout droit ou en diagonale
const BASE_DURATION = 15; // secondes d'extrait en combat
const MAX_PARTY = 4;
const MAX_ITEMS = 5; // objets portés par un héros (3 avec la règle d'étage « 3 objets au plus »)

// Valeurs qu'AMQ n'affiche pas (voir plus haut)
const VAL = {
  statBuff: 0.2,       // bonus / malus d'attaque et de défense : ±20 % de dégâts (le wiki : malus d'attaque -20 %)
  statMul: 1.25,       // bonus d'esquive et de précision : stat ×1,25
  dureeHasard: 6,      // durée des bonus reçus en esquivant (observée : 6 tours)
  dureeMalus: 3,       // durée des malus reçus sur un critique
  virus: 0.05,         // Virus : 5 % des PV max au début de chaque tour
  bouclier: 0.15,      // boucliers des objets : 15 % des PV max
  cible: 3,            // « Ciblé » : 3 fois plus de chances d'être visé
  // fragments (monnaie du donjon d'AMQ) : gagnés en combat, dépensés dans les ateliers et chez Fuwagi
  fragments: { combat: 40, elite: 80, boss: 120, pillage: 30, mystere: 60, turf: 100, ring: 60 },
  prixObjet: 90,       // objet d'atelier (rare : prixRare)
  prixRare: 150,
  prixSoin: 50,        // soin de 20 % des PV (prix d'AMQ entre deux étages, mode Endless)
  prixFuwagi: 45,      // objet de la boutique de Fuwagi
  // règles d'étage de la tour (AMQ ne montre pas ces valeurs)
  tour: { pv: 1.3, degats: 1.25, temps: 0.7, malusEnPlus: 2, bonusEnMoins: 2 },
  // événements du donjon (AMQ ne montre pas ces valeurs)
  evt: {
    bug: 60,               // Objet buggé : fragments attrapés
    conteneur: [0.3, 0.35], // Conteneur mystère : chance d'objet, puis de rien (le reste : blessure)
    conteneurDegats: 0.2,  // ... part des PV max perdue
    offrande: 50,          // Boîte à offrandes : prix
    offrandeSoin: 0.25,    // ... soin de l'équipe
    offrandeMalus: 0.1,    // ... PV perdus si on l'ignore
    vente: 80,             // Chasseuse de raretés : prix d'un objet (rare : venteRare)
    venteRare: 120,
    cercleFrag: 60,        // Cercle de transmutation : fragments à poser pour un objet
    cercleObjet: 110,      // ... fragments contre un objet
    cercleVie: 0.15,       // ... PV perdus pour un objet rare
    cadeau: [20, 40, 60, 80, 100], // Jeu-cadeau : gains après chaque bonne réponse
    cadeauSecondes: 10,
    ring: 60,              // Le Ring : fragments de la victoire
  },
};

// Profil sans tenue (anciennes sauvegardes, tests) : Hibiki Standard
const BASE_PROFILE = { key: '', name: '', con: 300, def: 300, esq: 300, atk: 300, pre: 300, forts: [], faibles: [], ultime: null };

/** PV max d'AMQ : 1,1 × Constitution + 10 (relevé : 300 -> 340, 270 -> 307, 240 -> 274). */
const hpOf = con => Math.round(1.1 * (+con || 0) + 10);

/* --------------------------------- Formule de dégâts --------------------------------- */
/** Multiplicateur d'AMQ selon Attaque ÷ Défense (rendements décroissants au-delà de 1). */
function damageMultiplier(atk, def) {
  const r = Math.max(0, atk) / Math.max(1, def);
  if (r <= 1) return 0.5 * r * r + 0.5 * r;
  let m = 1;
  for (let step = 1; step < r; step++) {
    const part = Math.min(1, r - step);
    m += (step === 1 ? 0.7 : 0.3 / (step - 1)) * part;
  }
  return m;
}
/** Dégâts de base d'AMQ : (111 × multiplicateur + 25) × tirage (0,85 à 1) × (1 + 0,2 par genre), arrondi au supérieur. */
const baseDamage = (atk, def, rng, genres) => Math.ceil((111 * damageMultiplier(atk, def) + 25) * (0.85 + 0.15 * rng) * (1 + 0.2 * genres));
// Esquive et critique : la stat divisée contre un tirage de 0 à 20
const dodgeChance = esq => Math.min(1, Math.max(0, esq / 45 / 20));
const critChance = pre => Math.min(1, Math.max(0, pre / 67.5 / 20));

const hits = (list, genres) => (genres || []).filter(g => (list || []).includes(g));

/* ------------------------------------ Bonus et malus ------------------------------------ */
// icone : fichier de assets/nexus/buffs (ou /ultimes) ; tours : durée par défaut ; null = sans fin
const BUFFS = {
  attaque: { nom: "Bonus d'attaque", icone: 'buffs/AttackBuff', desc: 'Attaque en hausse.', tours: 6 },
  defense: { nom: 'Bonus de défense', icone: 'buffs/DefenseBuff', desc: 'Défense en hausse.', tours: 6 },
  esquive: { nom: "Bonus d'esquive", icone: 'buffs/DodgeBuff', desc: "Plus de chances d'esquiver.", tours: 6 },
  precision: { nom: 'Bonus de précision', icone: 'buffs/AccuracyBuff', desc: 'Plus de chances de coup critique.', tours: 6 },
  attaque_moins: { nom: "Malus d'attaque", icone: 'buffs/AttackDebuff', desc: 'Attaque en baisse.', tours: 3, malus: true, commun: true },
  defense_moins: { nom: 'Malus de défense', icone: 'buffs/DefenseDebuff', desc: 'Défense en baisse.', tours: 3, malus: true, commun: true },
  breche: { nom: 'Brèche', icone: 'buffs/BypassBuff', desc: 'La prochaine attaque reçue fait 50 % de dégâts en plus.', tours: 3, malus: true, commun: true },
  crash: { nom: 'Crash', icone: 'buffs/CrashDebuff', desc: 'La prochaine action est perdue.', tours: 3, malus: true, commun: true },
  virus: { nom: 'Virus', icone: 'buffs/VirusDebuff', desc: 'Perd des PV au début de chaque tour.', tours: 3, malus: true, commun: true },
  expose: { nom: 'Exposé', icone: 'buffs/ExposedDebuff', desc: 'Chaque attaque reçue inflige un malus au hasard.', tours: 8, malus: true },
  cible: { nom: 'Ciblé', icone: 'buffs/FocusedDebuff', desc: 'Les ennemis visent ce personnage plus souvent.', tours: 6, malus: true },
  charme: { nom: 'Charmé', icone: 'buffs/CharmedDebuff', desc: 'Ne vise plus que celui qui l\'a charmé, et fait 30 % de dégâts en moins.', tours: 3, malus: true },
  ensorcele: { nom: 'Ensorcelé', icone: 'buffs/BewitchedBuff', desc: 'Au début de chaque tour : Crash, Virus ou Brèche pour 1 tour.', tours: 3, malus: true },
  rappel_malus: { nom: 'Rappel', icone: 'buffs/EncoreDebuff', desc: 'La prochaine attaque de celui qui l\'a infligé est un coup critique.', tours: null, malus: true },
  prison: { nom: 'Prison de glace', icone: 'buffs/IcePrisonDebuff', desc: 'Perd toutes ses actions, mais subit 90 % de dégâts en moins.', tours: 3, malus: true },
  bombe: { nom: 'Bombe rapide', icone: 'buffs/QuickBombDebuff', desc: 'Explose à la fin du tour.', tours: 1, malus: true },
  spectral_malus: { nom: 'Tours spectraux', icone: 'buffs/SpectralTricksDebuff', desc: "Subit les dégâts évités si l'équipe rate l'extrait suivant.", tours: 1, malus: true },
  pacte_malus: { nom: 'Pacte des ténèbres', icone: 'buffs/DarkContractDebuff', desc: 'Plus de dégâts, mais retombe à la fin du pacte si personne ne tombe d\'ici là.', tours: 4, malus: true },
  // capacités
  genre: { nom: 'Bonus de genre', icone: 'buffs/MusicBuff', desc: 'Plus de dégâts sur ce genre.', tours: 6 },
  plongee: { nom: 'Plongée', icone: 'ultimes/HibikiStandard', desc: "Le prochain extrait donne un bonus de genre.", tours: null },
  infusion_nature: { nom: 'Infusion de la nature', icone: 'buffs/NaturesInfusionBuff', desc: "Attaque en hausse ; la prochaine attaque reçue fait moitié moins de dégâts et consomme le bonus.", tours: 6 },
  feu_follet: { nom: 'Feu follet', icone: 'buffs/FoxFireBuff', desc: 'Les attaques infligent un malus au hasard.', tours: 4 },
  assaut_ardent: { nom: 'Assaut ardent', icone: 'buffs/FieryOnslaughtBuff', desc: 'Précision en hausse, les attaques infligent Virus ; une attaque ratée inflige Virus.', tours: 4 },
  pillage: { nom: 'Pillage', icone: 'buffs/PlunderBuff', desc: 'Si la prochaine attaque touche : des fragments volés.', tours: null },
  buster: { nom: 'Buster', icone: 'buffs/BusterBuff', desc: 'Se charge pendant le tour des alliés. Subir des dégâts l\'interrompt.', tours: null },
  bombardement: { nom: 'Bombardement magique', icone: 'buffs/MagicalBombardmentBuff', desc: 'La prochaine attaque touche tous les ennemis, moins fort.', tours: null },
  point_de_mire: { nom: 'Point de mire', icone: 'ultimes/ShiinaStandard', desc: 'Les attaques prévues visent ce héros.', tours: 1 },
  encouragements: { nom: 'Encouragements', icone: 'buffs/CheeringBuff', desc: "Les bonnes réponses renforcent un allié au lieu d'attaquer.", tours: 3 },
  encourage: { nom: 'Encouragé', icone: 'buffs/CheeredBuff', desc: 'Toutes les stats fortement en hausse.', tours: 4 },
  frappes_martiales: { nom: 'Frappes martiales', icone: 'buffs/MartialStrikesBuff', desc: "Une charge par attaque réussie, chacune ajoute des dégâts. Jusqu'à une attaque ratée.", tours: null },
  defi: { nom: 'Défi du chevalier', icone: 'ultimes/KyoukoKnight', desc: 'Toutes les nouvelles attaques ennemies visent ce héros.', tours: 3 },
  malice: { nom: 'Malice de sorcière', icone: 'ultimes/KurikoStandard', desc: 'La prochaine attaque ensorcelle la cible.', tours: null },
  metamorphose: { nom: 'Métamorphose', icone: 'ultimes/KurikoSorceress', desc: "A pris l'apparence d'un allié.", tours: 1 },
  rythme: { nom: 'Dans le rythme', icone: 'buffs/InTheRhythmBuff', desc: "Attaque et esquive en hausse, jusqu'à une attaque ratée ou une esquive manquée.", tours: null },
  deluge: { nom: 'Déluge de tirs', icone: 'ultimes/MarineStandard', desc: 'Attaque et précision en hausse.', tours: 4 },
  pleine_charge: { nom: 'Pleine charge', icone: 'buffs/FullChargeBuff', desc: 'Prochaine attaque : dégâts doublés, puis Crash.', tours: null },
  rappel: { nom: 'Rappel', icone: 'buffs/EncoreBuff', desc: 'La prochaine attaque inflige Rappel.', tours: null },
  maitre_armes: { nom: "Maître d'armes", icone: 'buffs/WeaponMasterBuff', desc: 'Les objets offensifs font deux fois plus d\'effet.', tours: 4 },
  chat_chanceux: { nom: 'Chance du chat', icone: 'buffs/CatsLuckBuff', desc: 'La prochaine attaque reçue ne fait aucun dégât, mais inflige un malus au hasard.', tours: null },
  infusion_magique: { nom: 'Infusion magique', icone: 'buffs/MagicalInfusionBuff', desc: "Un bonus au hasard à chaque attaque réussie, jusqu'à une attaque ratée.", tours: null },
  lapin: { nom: 'Lapin porte-malheur', icone: 'buffs/UnluckyLuckyRabbitBuff', desc: 'Esquive fortement augmentée, mais visé plus souvent.', tours: 4 },
  frenesie: { nom: 'Frénésie sauvage', icone: 'buffs/NatureFrenzyBuff', desc: 'Attaque fortement augmentée, défense et esquive divisées par deux.', tours: 4 },
  reconnaissance: { nom: 'Reconnaissance en force', icone: 'ultimes/AsukaStandard', desc: 'Esquive en hausse, les attaques infligent Brèche.', tours: 4 },
  rage: { nom: 'Rage du dragon', icone: 'buffs/DragonRageBuff', desc: "Quand ce héros est touché, son attaque augmente de 50 %.", tours: 6 },
  enrage: { nom: 'Enragé', icone: 'buffs/DragonRageBuff', desc: 'Attaque +50 %.', tours: 3 },
  spectral: { nom: 'Tours spectraux', icone: 'buffs/SpectralTricksBuff', desc: 'Les attaques de ce tour ne font aucun dégât.', tours: 1 },
  entrave: { nom: 'Entravé', icone: 'buffs/ShieldDebuff', desc: 'Ne peut pas changer de place.', tours: 2, malus: true },
  cache: { nom: 'Caché', icone: 'buffs/HiddenBuff', desc: 'Impossible à cibler ; la prochaine attaque fait plus de dégâts.', tours: null },
  vampire: { nom: 'Baiser du vampire', icone: 'buffs/VampiresKissBuff', desc: 'Soigne si la prochaine attaque achève un ennemi.', tours: null },
  flamme_noire: { nom: 'Frappe de la flamme noire', icone: 'buffs/DarkFlameStrike', desc: 'Prochaine attaque plus forte ; si elle rate, deux malus.', tours: null },
  pacte: { nom: 'Pacte des ténèbres', icone: 'buffs/DarkContractBuff', desc: "Plus de dégâts, et revient à la vie s'il tombe.", tours: 6 },
  charme_serpent: { nom: 'Charme du serpent', icone: 'buffs/SnakeCharmBuff', desc: 'Les attaques charment leur cible.', tours: 4 },
  sprint: { nom: 'Sprinteuse née', icone: 'buffs/NaturalSprinterBuff', desc: 'Attaque et précision en hausse.', tours: 4 },
  yang: { nom: 'Force du Yang', icone: 'ultimes/YinYanStandard', desc: 'Défense en hausse, attaque en baisse.', tours: null },
  yin: { nom: 'Force du Yin', icone: 'ultimes/YinYanStandard', desc: 'Attaque en hausse, défense en baisse.', tours: null },
  // objets
  etoile_berserker: { nom: 'Étoile du berserker', icone: 'buffs/BerserkerStarBuff', desc: "+20 % de dégâts, jusqu'à une attaque ratée.", tours: null },
  baton_charge: { nom: 'Bâton de charge', icone: 'buffs/ChargeStaffBuff', desc: 'La prochaine attaque réussie donne un bouclier.', tours: null },
  echarpe: { nom: 'Écharpe douillette', icone: 'buffs/ComfyScarfBuff', desc: 'Contre le prochain malus commun.', tours: null },
  orbe_calcul: { nom: 'Orbe de calcul', icone: 'buffs/ComputationOrbBuff', desc: '+20 % de dégâts sous 50 % des PV.', tours: null },
  dard_frelon: { nom: 'Dard de frelon', icone: 'buffs/HornetStingerBuff', desc: 'Prochaine attaque : coup critique assuré.', tours: null },
  bouclier_legende: { nom: 'Bouclier de légende', icone: 'buffs/LegendsShieldBuff', desc: 'Un bouclier à la prochaine attaque reçue.', tours: null },
  epees: { nom: 'Épées de vérité et de lumière', icone: 'buffs/SwordsOfTruthAndLight', desc: 'Prochaine attaque : dégâts doublés.', tours: null },
  ancetre: { nom: 'Ancêtre', icone: 'objets/Ancestor', desc: 'Toutes les stats en hausse.', tours: 6 },
  epee_aventurier: { nom: "Épée d'aventurier", icone: 'buffs/FuwagiSword', desc: 'Plus de dégâts.', tours: 5 },
  bouclier_aventurier: { nom: "Bouclier d'aventurier", icone: 'buffs/FuwagiShield', desc: 'Moins de dégâts subis.', tours: 5 },
  // ennemis
  protecteur: { nom: 'Protecteur', icone: 'buffs/ProtectorBuff', desc: 'Les ennemis derrière lui prennent sa défense.', tours: null },
  protege: { nom: 'Protégé', icone: 'buffs/ProtectedBuff', desc: 'Défense renforcée par le protecteur.', tours: null },
  energise: { nom: 'Énergisé', icone: 'buffs/AttackBuff', desc: "Attaque en hausse tant que l'énergiseur est debout.", tours: null },
};
const RANDOM_BUFFS = ['attaque', 'defense', 'esquive', 'precision'];
const RANDOM_DEBUFFS = ['attaque_moins', 'defense_moins', 'breche', 'crash', 'virus'];

/* ------------------------------------- Objets ------------------------------------- */
// Artefacts du Nexus (noms et effets traduits d'AMQ). icone : assets/nexus/objets/<icone>.webp
// off : objet offensif (renforcé par Maître d'armes).
const RELICS = {
  ancestor: { name: 'Ancêtre', icone: 'Ancestor', desc: 'Après avoir été attaqué : toutes les stats en hausse pendant 6 tours.', rare: false },
  bounty_bracelet: { name: 'Bracelet de prime', icone: 'BountyBracelet', desc: 'Les victoires rapportent plus de fragments (+50 %).', rare: false },
  cross_shield: { name: 'Croix-bouclier', icone: 'CrossShield', desc: 'Un petit bouclier après chaque changement de place.', rare: false },
  midas_favor: { name: 'Faveur de Midas', icone: 'MidasFavor', desc: 'Les ateliers et la boutique de Fuwagi coûtent moins de fragments (-30 %).', rare: false },
  noble_favour: { name: 'Faveur noble', icone: 'NobleFavour', desc: '+150 fragments en le ramassant.', rare: false },
  wise_wolf_pouch: { name: 'Bourse du loup sage', icone: 'WiseWolfPouch', desc: 'Les ateliers proposent plus d\'objets.', rare: false },
  berserker_star: { name: 'Étoile du berserker', icone: 'BerserkerStar', desc: "+20 % de dégâts sur toutes les attaques, jusqu'à une attaque ratée.", rare: false, off: true },
  charge_staff: { name: 'Bâton de charge', icone: 'ChargeStaff', desc: "Deux attaques réussies d'affilée donnent un bouclier.", rare: false },
  comfy_scarf: { name: 'Écharpe douillette', icone: 'ComfyScarf', desc: 'Contre le premier malus commun reçu à chaque combat.', rare: false },
  computation_orb: { name: 'Orbe de calcul', icone: 'ComputationOrb', desc: '+20 % de dégâts sous 50 % des PV.', rare: false, off: true },
  corruption_seal: { name: 'Sceau de corruption', icone: 'CorruptionSeal', desc: '-30 % de dégâts reçus des ennemis qui ont un malus.', rare: false },
  dark_nights_imitation: { name: 'Imitation du Chevalier noir', icone: 'DarkNightsImitation', desc: 'Un bouclier au début de chaque combat.', rare: false },
  detective_loupe: { name: 'Loupe de détective', icone: 'DetectiveLoupe', desc: 'La longueur de la réponse s\'affiche pendant l\'extrait.', rare: false },
  energy_jar: { name: "Bocal d'énergie", icone: 'EnergyJar', desc: 'Un bouclier au début du combat, qui reste d\'un combat à l\'autre.', rare: true },
  hornet_stinger: { name: 'Dard de frelon', icone: 'HornetStinger', desc: "Deux attaques réussies d'affilée : la deuxième est un coup critique.", rare: false, off: true },
  legends_shield: { name: 'Bouclier de légende', icone: 'LegendsShield', desc: 'Un bouclier la première fois que tu subis des dégâts à chaque combat.', rare: false },
  mystery_food: { name: 'Nourriture mystère', icone: 'MysteryFood', desc: 'Quand tu infliges un malus, un autre malus au hasard en plus.', rare: true, off: true },
  pipe_of_the_golden_fairy: { name: 'Flûte de la fée dorée', icone: 'PipeOfTheGoldenFairy', desc: '+50 % de dégâts sur les ennemis qui ont un malus.', rare: true, off: true },
  ruler_piece: { name: 'Pièce du souverain', icone: 'RulerPiece', desc: 'Un bonus au hasard à chaque capacité utilisée.', rare: false },
  sealed_watch: { name: 'Montre scellée', icone: 'SealedWatch', desc: 'Recharge de la capacité : 2 tours de moins.', rare: false },
  song_euphonium: { name: 'Euphonium du chant', icone: 'SongEuphonium', desc: 'Les ennemis te visent plus souvent.', rare: false },
  soul_container: { name: "Réceptacle d'âme", icone: 'SoulContainer', desc: 'Revient à la vie avec 50 % des PV en tombant, puis disparaît.', rare: true },
  spiked_guards: { name: 'Protections à pointes', icone: 'SpikedGuards', desc: "Renvoie une partie des dégâts subis à l'attaquant.", rare: false },
  stealth_bunny_hat: { name: 'Bonnet du lapin furtif', icone: 'StealthBunnyHat', desc: 'Les ennemis te visent moins souvent.', rare: false },
  stone_mask: { name: 'Masque de pierre', icone: 'StoneMask', desc: 'Soigne un peu quand tu achèves un ennemi.', rare: false },
  sugoi_bun: { name: 'Brioche sugoi', icone: 'SugoiBun', desc: 'Soigne un peu à la fin du combat sous 50 % des PV.', rare: false },
  swords_of_truth_and_light: { name: 'Épées de vérité et de lumière', icone: 'SwordsOfTruthAndLight', desc: "Trois attaques réussies d'affilée : la troisième fait des dégâts doublés.", rare: true, off: true },
  time_disk: { name: 'Disque du temps', icone: 'TimeDisk', desc: '+5 secondes pendant chaque extrait.', rare: false },
  unexpected_supporter: { name: 'Supporter inattendu', icone: 'UnexpectedSupporter', desc: 'Un objet de plus au choix après les combats.', rare: false },
  villains_glasses: { name: 'Lunettes du méchant', icone: 'VillainsGlasses', desc: '+15 % de dégâts par malus sur la cible.', rare: false, off: true },
};
// Objets de la boutique de Fuwagi (Traveling Merchant)
const FUWAGI = [
  { id: 'epee', nom: "Épée d'aventurier", icone: 'buffs/FuwagiSword', desc: "Plus de dégâts pendant 5 tours pour le héros qui l'utilise." },
  { id: 'bouclier', nom: "Bouclier d'aventurier", icone: 'buffs/FuwagiShield', desc: 'Moins de dégâts subis pendant 5 tours.' },
  { id: 'bombe', nom: 'Bombe rapide', icone: 'buffs/FuwagiBomb', desc: "Lancée sur l'ennemi ciblé : explose à la fin du tour." },
  { id: 'potion', nom: 'Potion de soin', icone: 'buffs/FuwagiHealthPotion', desc: "Soigne 75 PV à l'allié le plus blessé." },
  { id: 'potion_bouclier', nom: 'Potion de bouclier', icone: 'buffs/FuwagiShieldPotion', desc: "100 de bouclier à l'allié le plus blessé." },
  { id: 'paix', nom: 'Potion « Fichez-moi la paix »', icone: 'buffs/FuwagiPeacePotion', desc: "Les ennemis ne visent plus l'allié le plus blessé ce tour." },
  { id: 'phenix', nom: 'Plume de phénix', icone: 'buffs/FuwagiPhoenixFeather', desc: 'Relève un allié KO avec 20 % de ses PV.' },
];

// Ennemis du donjon du Nexus (AnimeMusicQuiz). img : dossier dans assets/ennemis ou assets/boss.
//   hp / atk / def : premier étage, contre une équipe de 4 héros · every : compte à rebours (tours)
//   trait : protecteur (les ennemis derrière lui prennent sa défense), energie (+25 % de dégâts aux
//   autres ennemis), assassin (vise le héros le plus faible), zone (touche toute l'équipe à 50 %)
const ENEMY_TYPES = {
  assassin: { name: 'Assassin', icon: '🗡️', img: 'assassin', hp: 287, atk: 16, def: 280, every: 3, trait: 'assassin' },
  tempete: { name: 'Tempête de bits', icon: '⚡', img: 'tempete-de-bits', hp: 347, atk: 12, def: 300, every: 3, trait: '' },
  brute: { name: 'Brute', icon: '🪨', img: 'brute', hp: 450, atk: 14, def: 420, every: 4, trait: 'protecteur' },
  lanceur: { name: 'Lanceur de sorts', icon: '🔮', img: 'lanceur-de-sorts', hp: 297, atk: 12, def: 260, every: 3, trait: 'zone' },
  energiseur: { name: 'Énergiseur', icon: '🔋', img: 'energiseur', hp: 330, atk: 10, def: 300, every: 3, trait: 'energie' },
  noyau: { name: 'Noyau ennemi', icon: '💠', img: 'noyau-ennemi', hp: 560, atk: 18, def: 340, every: 3, trait: '' },
};
// Boss : attaque propre à chaque étage (le boss du premier étage frappe déjà plus fort)
const BOSSES = {
  1: { name: 'Tempête de données', icon: '🌪️', img: 'tempete-de-donnees', hp: 760, atk: 90, def: 340, every: 2, trait: 'zone-boss' },
  2: { name: 'Singularité', icon: '🌀', img: 'singularite', hp: 820, atk: 270, def: 360, every: 2, trait: '' },
  3: { name: 'Le Créateur', icon: '👁️', img: 'le-createur', hp: 900, atk: 380, def: 380, every: 2, trait: 'zone-boss' },
};
// Attaque des ennemis selon l'étage (AMQ ne la montre pas : le 1er étage est calé sur le coup
// observé, les suivants sont posés pour que l'équipe puisse tomber)
const ATK_FLOOR = { 1: 1, 2: 11, 3: 18 };
const TRAITS = {
  protecteur: 'Protecteur : les ennemis derrière lui prennent sa défense ; il frappe le héros placé devant et l\'entrave.',
  energie: 'Énergie : +25 % de dégâts aux autres ennemis tant qu\'il est debout.',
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

// Cases du donjon du Nexus (noms et icônes d'AMQ). Les autres viennent des anciennes cartes.
const ROOMS = {
  entree: { name: "Entrée de l'étage", icon: '🚪', img: 'cases/entrance' },
  combat: { name: 'Rencontre ennemie', icon: '⚔️', img: 'cases/enemy' },
  evenement: { name: 'Événement inconnu', icon: '❓', img: 'cases/event' },
  atelier: { name: 'Atelier', icon: '🛠️', img: 'cases/store' },
  boss: { name: 'Salle du boss', icon: '👑', img: 'cases/boss' },
  // anciennes cartes (sauvegardes d'avant)
  elite: { name: 'Élite', icon: '💀', old: true },
  repos: { name: 'Repos', icon: '🔥', old: true },
  tresor: { name: 'Trésor', icon: '🎁', old: true },
  mystere: { name: 'Mystère', icon: '❓', old: true },
};

// Zones de genre du Nexus : chaque étage en a quatre ; les extraits y viennent de préférence du genre
const ZONE_GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];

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
// Comme le donjon du Nexus : 15 rangées de 5 colonnes, l'entrée en bas au milieu, le boss en haut.
// Depuis une case, on monte tout droit ou en diagonale (gauche, droite) vers les cases reliées.
// map[row] = [{ lane, type, genre, out: [colonnes reliées dans la rangée du dessus] }]
const MID = 2;
function makeMap(floor, rand) {
  const last = ROWS - 1;
  const cells = {}; // « rangée:colonne » -> case
  const cell = (r, c) => (cells[`${r}:${c}`] = cells[`${r}:${c}`] || { row: r, lane: c, out: [] });
  const linked = (r, a, b) => !!cells[`${r}:${a}`] && cells[`${r}:${a}`].out.includes(b);
  cell(0, MID);
  // 4 chemins partent de l'entrée (à gauche, tout droit, à droite, puis un au hasard), se croisent et se rejoignent
  const starts = [-1, 0, 1, [-1, 0, 1][Math.floor(rand() * 3)]];
  for (const first of starts) {
    let c = MID;
    for (let r = 0; r < last - 1; r++) {
      const left = last - 1 - (r + 1); // rangées restantes avant celle d'avant le boss
      let opts = r === 0 ? [first] : [-1, 0, 1];
      opts = opts.filter(d => {
        const n = c + d;
        if (n < 0 || n >= LANES) return false;
        if (Math.abs(n - MID) - 1 > left) return false; // il faut pouvoir rejoindre le boss
        // pas de chemins qui se croisent en X
        if (d === 1 && linked(r, c + 1, c)) return false;
        if (d === -1 && linked(r, c - 1, c)) return false;
        return true;
      });
      if (!opts.length) opts = [Math.sign(MID - c)];
      const w = opts.map(d => (d === 0 ? 4 : 3));
      let x = rand() * w.reduce((a, b) => a + b, 0), d = opts[opts.length - 1];
      for (let k = 0; k < opts.length; k++) { x -= w[k]; if (x < 0) { d = opts[k]; break; } }
      const from = cell(r, c);
      if (!from.out.includes(c + d)) from.out.push(c + d);
      c += d;
      cell(r + 1, c);
    }
    const end = cell(last - 1, c);
    if (!end.out.includes(MID)) end.out.push(MID);
  }
  cell(last, MID);
  // types des cases
  const list = Object.values(cells);
  const at = r => list.filter(x => x.row === r);
  for (const x of list) {
    if (x.row === 0) x.type = 'entree';
    else if (x.row === last) x.type = 'boss';
    else if (x.row === 1) x.type = 'combat';
    else x.type = rand() < (x.row === last - 1 ? 0.6 : 0.47) ? 'evenement' : 'combat';
  }
  // un atelier au milieu de l'étage (parfois deux)
  const mids = list.filter(x => x.row >= 5 && x.row <= 8);
  const shop1 = mids[Math.floor(rand() * mids.length)];
  if (shop1) shop1.type = 'atelier';
  if (rand() < 0.4) {
    const far = list.filter(x => x.row >= 3 && x.row <= last - 2 && Math.abs(x.row - shop1.row) >= 3 && x.type !== 'atelier');
    if (far.length) far[Math.floor(rand() * far.length)].type = 'atelier';
  }
  // sur un chemin : jamais plus de trois combats ni de deux événements à la suite
  const parents = x => list.filter(p => p.row === x.row - 1 && p.out.includes(x.lane));
  for (let r = 1; r < last; r++) {
    for (const x of at(r)) {
      const ps = parents(x);
      const runC = 1 + Math.max(0, ...ps.map(p => p.runC || 0));
      const runE = 1 + Math.max(0, ...ps.map(p => p.runE || 0));
      if (x.type === 'combat' && runC > 3 && runE <= 2) x.type = 'evenement';
      else if (x.type === 'evenement' && runE > 2) x.type = 'combat';
      x.runC = x.type === 'combat' ? runC : 0;
      x.runE = x.type === 'evenement' ? runE : 0;
    }
  }
  // zones de genre : 4 genres, chacun sur un groupe de cases voisines
  const pool = ZONE_GENRES.slice();
  const bands = [[2, 4], [5, 7], [8, 10], [11, 12]];
  const near = x => [...list.filter(y => y.row === x.row + 1 && x.out.includes(y.lane)), ...parents(x)];
  for (const [a, b] of bands) {
    const genre = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    const seeds = list.filter(x => x.row >= a && x.row <= b && !x.genre);
    if (!seeds.length) continue;
    const zone = [seeds[Math.floor(rand() * seeds.length)]];
    const size = 4 + Math.floor(rand() * 4);
    for (let k = 0; k < zone.length && zone.length < size; k++) {
      for (const y of near(zone[k])) if (zone.length < size && !y.genre && !zone.includes(y) && y.row > 0 && y.row < last) zone.push(y);
    }
    for (const x of zone) x.genre = genre;
  }
  const map = [];
  for (let r = 0; r <= last; r++) map.push(at(r).sort((p, q) => p.lane - q.lane).map(x => ({ lane: x.lane, type: x.type, genre: x.genre || null, out: x.out.slice().sort((p, q) => p - q) })));
  return map;
}

// Cases où l'on peut aller ensuite (les anciennes cartes, sans liens, suivent l'ancienne règle)
function nextRooms(run) {
  const map = run.map;
  if (!run.pos) {
    if (map[0].length === 1 && map[0][0].type === 'entree') return [];
    return map[0].map(x => ({ row: 0, lane: x.lane }));
  }
  const r = run.pos.row + 1;
  if (r >= map.length) return [];
  const here = roomAt(run, run.pos.row, run.pos.lane);
  if (here && Array.isArray(here.out)) return map[r].filter(x => here.out.includes(x.lane)).map(x => ({ row: r, lane: x.lane }));
  if (r === map.length - 1) return [{ row: r, lane: map[r][0].lane }];
  return map[r].filter(x => Math.abs(x.lane - run.pos.lane) <= 1).map(x => ({ row: r, lane: x.lane }));
}
const roomAt = (run, row, lane) => (run.map[row] || []).find(x => x.lane === lane) || null;

/* ------------------------------------ Équipe ------------------------------------ */
/** Personnage d'un article de la garde-robe (« hibiki/standard/rouge » -> « hibiki »). */
const charOf = key => String(key || '').split('/')[0] || '';

/** Le personnage est-il déjà pris par un autre membre de l'équipe ? picks : [{ key }] */
function charTaken(picks, key, except = -1) {
  const c = charOf(key);
  return !!c && (picks || []).some((p, i) => i !== except && p && charOf(p.key) === c);
}

/** Stats réelles d'un profil (les arguments d'avant restent acceptés : heroStats(role, profile)). */
function heroStats(role, profile) {
  const p = { ...BASE_PROFILE, ...((typeof role === 'object' && role) || profile || {}) };
  return { ...p, hp: hpOf(p.con) };
}

/** Recharge de la capacité selon le niveau (comme AMQ : -1 tour au niveau 20, puis au niveau 40). */
function abilityCooldown(profile, items = []) {
  const u = profile && profile.ultime;
  if (!u) return 0;
  const lv = +profile.level || 1;
  let cd = (+u.cd || 0) - (lv >= 20 ? 1 : 0) - (lv >= 40 ? 1 : 0);
  if ((items || []).includes('sealed_watch')) cd -= 2;
  return Math.max(u.cd ? 1 : 0, cd);
}
/** Réglage de capacité selon le niveau : [niveau 1, niveau 20, niveau 40] ou une valeur seule. */
function byLevel(v, level) {
  if (!Array.isArray(v)) return v;
  const lv = +level || 1;
  return v[lv >= 40 ? 2 : lv >= 20 ? 1 : 0] != null ? v[lv >= 40 ? 2 : lv >= 20 ? 1 : 0] : v[v.length - 1];
}

/**
 * Un héros de l'équipe.
 *   owner : identifiant du joueur qui le contrôle · player : son pseudo
 *   key : article de la garde-robe (personnage/tenue/coloris)
 *   profile : profil de combat de la tenue (Wardrobe.profile), figé pour toute l'expédition
 */
function makeHero({ owner = 'moi', player = '', key = '', profile = null } = {}) {
  const prof = { ...BASE_PROFILE, ...(profile || {}) };
  const hp = hpOf(prof.con);
  return { owner: String(owner), player: String(player || ''), key: String(key || prof.key || ''), role: 'barde', profile: prof, hp, maxHp: hp, shield: 0, buffs: [], cd: 0, streak: 0, ko: false, items: [], native: [], pos: 0 };
}


/* ------------------------------------- La tour ------------------------------------- */
// Comme le donjon du Nexus : on choisit une difficulté (la difficulté des extraits) et un étage.
// Finir un étage débloque le suivant dans cette difficulté et les plus faciles (AMQ : « on débloque
// un étage en finissant le précédent dans la même difficulté ou une plus haute »).
// Chaque étage au-dessus du 1er ajoute une règle d'AMQ, dans l'ordre de la liste du Nexus.
const RATINGS = {
  // chances (%) d'un extrait facile, moyen, difficile, tirées à chaque extrait ; boss : plus durs.
  // Il reste toujours des extraits faciles : personne ne reconnaît que des animés qu'il n'a pas vus.
  facile: { name: 'Facile', table: [70, 25, 5], boss: [50, 35, 15], score: 1, temps: 30 },
  moyen: { name: 'Moyen', table: [30, 50, 20], boss: [20, 45, 35], score: 1.25, temps: 25 },
  difficile: { name: 'Difficile', table: [15, 35, 50], boss: [10, 30, 60], score: 1.5, temps: 20 },
};
const RATING_ORDER = ['facile', 'moyen', 'difficile'];
const FLOOR_MODS = [
  { id: 'enemy_hp', text: 'Les ennemis ont plus de PV' },
  { id: 'enemy_damage', text: 'Les ennemis font plus de dégâts' },
  { id: 'avatar_debuffs_longer', text: 'Les malus des héros durent plus longtemps' },
  { id: 'reduced_guessing_time', text: 'Moins de temps pour répondre' },
  { id: 'crafting_fewer_artifacts', text: "Les ateliers ont moins d'objets" },
  { id: 'start_damaged', text: "L'équipe commence blessée" },
  { id: 'avatar_buffs_expire_quicker', text: 'Les bonus des héros durent moins longtemps' },
  { id: 'enemy_random_buff', text: 'Les ennemis commencent avec un bonus au hasard' },
  { id: 'enemy_debuffs_shorter', text: 'Les malus des ennemis durent moins longtemps' },
  { id: 'avatar_max_three_artifacts', text: 'Les héros portent 3 objets au plus' },
  { id: 'enemies_quicker', text: 'Les ennemis attaquent plus vite' },
  { id: 'fewer_combat_reward_artifacts', text: "Moins d'objets en récompense des combats" },
  { id: 'more_enemies', text: "Les rencontres peuvent avoir plus d'ennemis" },
];
/** Règles d'un étage de la tour (toutes celles des étages du dessous, plus la sienne). */
const floorMods = f => FLOOR_MODS.slice(0, Math.max(0, Math.min(FLOOR_MODS.length, f - 1))).map(m => m.id);
const mod = (run, id) => !!(run && run.mods && run.mods.includes(id));
const maxItems = run => (mod(run, 'avatar_max_three_artifacts') ? 3 : MAX_ITEMS);
// Infini (AMQ) : entre deux étages, la moitié des fragments part (taxe d'étage), et chaque héros
// soit se soigne de 20 %, soit garde un de ses objets ; les autres objets sont perdus
const INFINI = { taxe: 0.5, soin: 0.2 };

/** Étage le plus haut débloqué pour une difficulté (progression d'un joueur, voir finish). */
function towerFloor(meta, rating) {
  const t = (meta && meta.tower) || {};
  return Math.max(1, +t[rating] || 1);
}

/**
 * Nouvelle expédition.
 *   newRun({ party: [{ owner, player, key, profile }], seed, room })
 *   newRun('barde', seed, profile) : un seul héros (forme d'avant les équipes)
 */
function newRun(a, seed = Date.now(), profile = null) {
  let opts = a;
  if (typeof a === 'string' || a == null) opts = { party: [{ profile }], seed };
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
  party.forEach((h, i) => { h.pos = i; });
  const rating = RATINGS[opts.rating] ? opts.rating : 'facile';
  const mode = opts.mode === 'infini' ? 'infini' : 'standard';
  const floor = Math.max(1, Math.floor(+opts.floor || 1));
  const mods = floorMods(floor);
  // « L'équipe commence blessée »
  if (mods.includes('start_damaged')) for (const h of party) h.hp = Math.round(h.maxHp * 0.75);
  return {
    v: 6, seed: sd, room: !!opts.room, party, relics: [], fragments: 0, shop: null,
    rating, mode, startFloor: floor, cleared: 0, mods,
    floor, map: makeMap(floor, xrng(sd)), pos: { row: 0, lane: MID }, visited: [`${floor}:0:${MID}`],
    stats: { defeated: 0, elites: 0, bosses: 0, correct: 0, answered: 0, damage: 0 },
    score: 0, used: [], combat: null, reward: null, event: null,
    over: false, won: false, startedAt: Date.now(), rolls: 0,
  };
}

/**
 * Sauvegarde d'avant les stats d'AMQ (v < 5) : les héros reprennent le profil de leur tenue
 * (reprofile(key) -> profil, fourni par la page) en gardant leur part de PV ; les objets d'avant
 * disparaissent ; un combat en cours est abandonné (la salle compte comme faite).
 */
function migrate(run, reprofile = null) {
  if (!run || typeof run !== 'object') return run;
  if (run.v >= 6) return run;
  // v5 (expédition de 3 étages, d'avant la tour) : elle se termine comme avant
  const old = { mode: 'ancien', rating: 'facile', mods: [], startFloor: 1, cleared: 0 };
  if (run.v === 5) return { ...run, ...old, v: 6 };
  if (!Array.isArray(run.party)) {
    // v2 : un seul héros
    const h = { key: (run.profile && run.profile.key) || '', profile: run.profile, hp: run.hp, maxHp: run.maxHp };
    run = { ...run, party: [h] };
    for (const k of ['hero', 'profile', 'hp', 'maxHp', 'ult', 'guard', 'boost', 'log']) delete run[k];
  }
  const out = { ...run, ...old, v: 6, room: !!run.room, relics: [], combat: null, fragments: 0, shop: null };
  out.party = run.party.map(old => {
    const prof = (reprofile && old.key && reprofile(old.key)) || { ...BASE_PROFILE, key: old.key || '' };
    const h = makeHero({ owner: old.owner || 'moi', player: old.player, key: old.key, profile: prof });
    const part = old.maxHp ? Math.max(0, Math.min(1, (+old.hp || 0) / old.maxHp)) : 1;
    h.ko = !!old.ko || part <= 0;
    h.hp = h.ko ? 0 : Math.max(1, Math.round(h.maxHp * part));
    return h;
  });
  out.party.forEach((h, i) => { h.pos = i; });
  return out;
}

const alive = run => run.party.filter(h => !h.ko);
const aliveEnemies = c => c.enemies.filter(e => e.hp > 0);

// Tirage reproductible pour la n-ième décision de la partie (sauvegarde = même résultat)
function roll(run) { run.rolls = (run.rolls || 0) + 1; return xrng((run.seed ^ Math.imul(run.rolls, 2654435761)) >>> 0)(); }
const pick = (run, list) => list[Math.floor(roll(run) * list.length) % list.length];

// Objets : chaque héros porte les siens (3 au plus) jusqu'au boss de l'étage.
const heldBy = (run, h, id) => !!h && ((h.items || []).includes(id) || (run.relics || []).includes(id));
// Un héros debout porte-t-il cet objet ? (effets d'équipe : disque du temps, loupe)
const has = (run, id) => (run.relics || []).includes(id) || run.party.some(h => !h.ko && (h.items || []).includes(id));

/* ------------------------------------ Bonus, malus ------------------------------------ */
const buffOf = (u, id) => (u.buffs || []).find(b => b.id === id) || null;
const hasBuff = (u, id) => !!buffOf(u, id);
const debuffCount = u => (u.buffs || []).filter(b => BUFFS[b.id] && BUFFS[b.id].malus).length;
function removeBuff(u, id) { u.buffs = (u.buffs || []).filter(b => b.id !== id); }

/**
 * Pose un bonus ou un malus (remplace celui du même nom). opts : { tours, val, src, genre, charges }
 * Renvoie le bonus posé, ou null s'il est contré (Écharpe douillette).
 */
function addBuff(run, u, id, opts = {}) {
  const def = BUFFS[id];
  if (!def || !u) return null;
  // Écharpe douillette : contre le premier malus commun du combat
  if (def.commun && u.items && hasBuff(u, 'echarpe')) { removeBuff(u, 'echarpe'); return null; }
  const b = { id, tours: opts.tours !== undefined ? opts.tours : def.tours };
  // règles d'étage : malus des héros plus longs, bonus des héros plus courts, malus des ennemis plus courts
  if (run && typeof b.tours === 'number' && b.tours > 0) {
    const hero = run.party.includes(u);
    if (def.malus && hero && mod(run, 'avatar_debuffs_longer')) b.tours += VAL.tour.malusEnPlus;
    else if (def.malus && !hero && mod(run, 'enemy_debuffs_shorter')) b.tours = Math.max(1, b.tours - 1);
    else if (!def.malus && hero && mod(run, 'avatar_buffs_expire_quicker')) b.tours = Math.max(1, b.tours - VAL.tour.bonusEnMoins);
  }
  for (const k of ['val', 'src', 'genre', 'charges']) if (opts[k] !== undefined) b[k] = opts[k];
  u.buffs = (u.buffs || []).filter(x => !(x.id === id && (id !== 'genre' || x.genre === b.genre)));
  u.buffs.push(b);
  return b;
}
/** Malus infligé par un héros (Nourriture mystère : un malus au hasard en plus). */
function inflict(run, h, target, id, opts = {}) {
  const b = addBuff(run, target, id, opts);
  if (b && h && heldBy(run, h, 'mystery_food')) addBuff(run, target, pick(run, RANDOM_DEBUFFS));
  return b;
}
const randomBuff = (run, u, tours = VAL.dureeHasard) => { const id = pick(run, RANDOM_BUFFS); addBuff(run, u, id, { tours }); return id; };
const randomDebuff = (run, by, u, tours = VAL.dureeMalus) => { const id = pick(run, RANDOM_DEBUFFS); inflict(run, by, u, id, { tours }); return id; };

// Stats effectives d'un héros (bonus et malus d'AMQ, Métamorphose)
function heroView(run, h) {
  let p = h.profile;
  const meta = buffOf(h, 'metamorphose');
  if (meta && run.party[meta.val]) p = run.party[meta.val].profile;
  let esq = +p.esq || 0, pre = +p.pre || 0, def = +p.def || 0;
  if (hasBuff(h, 'esquive')) esq *= VAL.statMul;
  if (hasBuff(h, 'precision')) pre *= VAL.statMul;
  if (hasBuff(h, 'deluge') || hasBuff(h, 'sprint') || hasBuff(h, 'assaut_ardent')) pre *= VAL.statMul;
  if (hasBuff(h, 'reconnaissance')) esq *= VAL.statMul;
  if (hasBuff(h, 'ancetre') || hasBuff(h, 'encourage')) { esq *= VAL.statMul; pre *= VAL.statMul; }
  const ry = buffOf(h, 'rythme');
  if (ry) esq *= 1 + (+ry.val || 0);
  if (hasBuff(h, 'lapin')) esq *= 2;
  if (hasBuff(h, 'frenesie')) { esq /= 2; def /= 2; }
  return { ...p, esq, pre, def };
}

/* ------------------------------------ Ennemis ------------------------------------ */
const partyMul = n => 1 + 0.12 * (Math.max(1, n) - 1);

function enemyFrom(base, floor, kind, n) {
  // les PV relevés dans AMQ valent pour une équipe de 4 avatars : moins de héros, moins de PV
  // au-dessus du 3e étage, les ennemis continuent de grandir ; les boss reviennent, plus forts
  const lap = Math.floor((floor - 1) / 3);
  const scale = (kind === 'boss' ? 1 + 0.3 * lap : 1 + 0.2 * (floor - 1)) * (partyMul(n) / partyMul(MAX_PARTY));
  const hp = Math.round(base.hp * scale);
  const atk = kind === 'boss' ? Math.round(base.atk * (1 + 0.3 * lap)) : Math.round(base.atk * (ATK_FLOOR[floor] || ATK_FLOOR[3] + 4 * (floor - 3)));
  const def = base.def;
  return { type: base.type, name: base.name, icon: base.icon, img: base.img, kind, hp, maxHp: hp, shield: 0, atk, def, every: base.every, cd: base.every, trait: base.trait || '', buffs: [] };
}

/** Un ennemi. kind : combat | elite | boss ; r : tirage [0, 1) ; n : taille de l'équipe */
function makeEnemy(floor, kind, r = 0, n = 1, type = null) {
  if (kind === 'boss') return enemyFrom({ ...BOSSES[((floor - 1) % 3) + 1], type: 'boss' }, floor, 'boss', n);
  if (kind === 'elite') return enemyFrom({ ...ENEMY_TYPES.noyau, type: 'noyau' }, floor, 'elite', n);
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
  } else if (kind === 'ring') {
    // un noyau ennemi, à la taille d'un seul héros
    list.push(enemyFrom({ ...ENEMY_TYPES.noyau, type: 'noyau' }, f, 'combat', 1));
  } else if (kind === 'turf') {
    // Territoire ennemi : les quatre noyaux du type louche
    for (let i = 0; i < 4; i++) list.push(makeEnemy(f, 'combat', roll(run), n));
    list.sort((a, b) => (b.trait === 'protecteur') - (a.trait === 'protecteur'));
  } else if (kind === 'elite') {
    list.push(makeEnemy(f, 'elite', 0, n));
    list.unshift(makeEnemy(f, 'combat', roll(run), n));
    if (n >= 3) list.push(makeEnemy(f, 'combat', roll(run), n));
  } else {
    let count = n <= 2 ? 1 + (roll(run) < 0.45 ? 1 : 0) : 2 + (roll(run) < 0.4 ? 1 : 0);
    if (mod(run, 'more_enemies') && roll(run) < 0.5) count = Math.min(4, count + 1);
    for (let i = 0; i < count; i++) list.push(makeEnemy(f, 'combat', roll(run), n));
    // la brute se met devant
    list.sort((a, b) => (b.trait === 'protecteur') - (a.trait === 'protecteur'));
  }
  // règles d'étage de la tour
  for (const e of list) {
    if (mod(run, 'enemy_hp')) { e.hp = e.maxHp = Math.round(e.maxHp * VAL.tour.pv); }
    if (mod(run, 'enemy_damage')) e.atk = Math.round(e.atk * VAL.tour.degats);
    if (mod(run, 'enemies_quicker')) e.every = Math.max(1, e.every - 1);
  }
  // les comptes à rebours ne partent pas tous ensemble (comme dans le Nexus)
  list.forEach((e, i) => { e.cd = Math.max(1, e.every - (i % e.every)); });
  if (mod(run, 'enemy_random_buff')) for (const e of list) randomBuff(run, e);
  for (const e of list) if (e.trait === 'protecteur') addBuff(run, e, 'protecteur');
  return list;
}

// Défense d'un ennemi (Protégé : celle du protecteur placé devant lui, si elle est plus forte)
function enemyDef(c, e) {
  let def = e.def;
  const i = c.enemies.indexOf(e);
  const prot = c.enemies.find((x, j) => j < i && x.hp > 0 && x.trait === 'protecteur');
  if (prot) def = Math.max(def, prot.def);
  if (hasBuff(e, 'defense_moins')) def *= 1 - VAL.statBuff;
  return def;
}

// Niveau des génériques d'un combat
function combatLevel(floor, kind, r, rating = null) {
  const big = kind === 'boss' || kind === 'elite';
  const tiers = ['facile', 'moyen', 'difficile'];
  // la difficulté choisie donne les chances ; les anciennes expéditions suivent l'étage
  const R = RATINGS[rating];
  const shift = big && !R ? 1 : 0;
  const table = R ? (big ? R.boss : R.table) : ({ 1: [70, 30, 0], 2: [20, 60, 20], 3: [0, 45, 55] }[floor] || [0, 45, 55]);
  let x = r * 100, i = 0;
  while (i < 2 && x >= table[i]) { x -= table[i]; i++; }
  return tiers[Math.min(2, i + shift)];
}

// temps pour répondre : selon la difficulté (Facile 30 s, Moyen 25 s, Difficile 20 s ; anciennes expéditions : 15 s)
const baseTime = run => (run.mode && run.mode !== 'ancien' && RATINGS[run.rating] ? RATINGS[run.rating].temps : BASE_DURATION);
function duration(run) { return Math.round((baseTime(run) + (has(run, 'time_disk') ? 5 : 0)) * (mod(run, 'reduced_guessing_time') ? VAL.tour.temps : 1)); }

/** Niveau du prochain extrait (tiré à chaque extrait, avec les chances de la difficulté). */
function songLevel(run, r = Math.random()) {
  const c = run.combat;
  if (!c) return 'moyen';
  if (!run.mode || run.mode === 'ancien') return c.level;
  return combatLevel(run.floor, c.kind, r, run.rating);
}

const shieldOf = h => Math.round(h.maxHp * VAL.bouclier);

function startCombat(run, kind, ambush = false) {
  const enemies = makeEnemies(run, kind);
  const first = order(run).find(i => !run.party[i].ko);
  run.combat = {
    kind, enemies, level: combatLevel(run.floor, kind, roll(run), run.mode === 'ancien' ? null : run.rating),
    turn: first == null ? 0 : first, target: 0, turns: 0, attacks: 0, ambush, reveal: [], moves: [], fuwagi: null,
  };
  // embuscade : les ennemis frappent plus tôt
  if (ambush) for (const e of enemies) e.cd = 1;
  for (const h of alive(run)) {
    h.streak = 0;
    // objets de début de combat
    if (heldBy(run, h, 'comfy_scarf')) addBuff(run, h, 'echarpe');
    if (heldBy(run, h, 'legends_shield')) addBuff(run, h, 'bouclier_legende');
    if (heldBy(run, h, 'dark_nights_imitation')) h.shield = Math.max(h.shield || 0, shieldOf(h));
    if (heldBy(run, h, 'energy_jar') && !h.jar) { h.shield = (h.shield || 0) + shieldOf(h); h.jar = true; }
  }
  refreshAims(run);
}

/** Entrer dans une salle. Renvoie le type de la salle. */
function enter(run, row, lane) {
  if (run.over || run.combat || run.reward || run.event || run.shop) return null;
  const ok = nextRooms(run).some(x => x.row === row && x.lane === lane);
  if (!ok) return null;
  const room = roomAt(run, row, lane);
  run.pos = { row, lane };
  run.visited.push(`${run.floor}:${row}:${lane}`);
  const r = roll(run);
  if (room.type === 'combat' || room.type === 'elite' || room.type === 'boss') {
    startCombat(run, room.type);
    run.combat.zone = room.genre || null;
  } else if (room.type === 'evenement') {
    startEvent(run);
  } else if (room.type === 'repos') {
    const healed = healParty(run, 0.3, true);
    run.event = { kind: 'repos', text: `L'équipe se repose au coin du feu : ${healed}.` };
  } else if (room.type === 'tresor') {
    run.reward = { from: 'tresor', relics: relicChoices(run, false), heal: 0 };
  } else if (room.type === 'mystere') {
    mystery(run, r);
  } else if (room.type === 'atelier') {
    openShop(run);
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
  if (has(run, 'unexpected_supporter')) n++;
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
  if (r < 0.15) {
    const n = gainFragments(run, VAL.fragments.mystere);
    run.event = { kind: 'mystere', text: `Une bourse oubliée sous un siège : +${n} fragments.` };
  } else if (r < 0.3) {
    let total = 0;
    for (const h of alive(run)) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + 75); total += h.hp - b; }
    run.event = { kind: 'mystere', text: `Une fan tend des boissons énergisantes à l'équipe : +${total} PV.` };
  } else if (r < 0.55) {
    run.reward = { from: 'mystere', relics: relicChoices(run, false, 2), heal: 0, text: 'Un coffre oublié dans les coulisses !' };
  } else if (r < 0.8) {
    startCombat(run, 'combat', true);
  } else {
    for (const h of alive(run)) h.hp = Math.max(1, h.hp - Math.round(h.maxHp * 0.1));
    run.reward = { from: 'mystere', relics: relicChoices(run, true, 2), heal: 0, text: 'Un pacte étrange : -10 % de PV pour chaque héros contre un objet rare.' };
  }
}

/* ----------------------------------- Événements ----------------------------------- */
// Les « Événements inconnus » du donjon du Nexus (textes d'AMQ, adaptés). Chaque événement a des
// choix ; certains demandent quel héros agit. run.event = { kind: 'evt', id, step, title, text,
// options: [{ id, label, off }], data, after } ; after : ce qui suit « Continuer » (objets à
// choisir, combat). Les valeurs qu'AMQ n'affiche pas sont dans VAL.evt.
const EVENTS = {
  turf: { title: 'Territoire ennemi', icon: 'buffs/ExposedDebuff' },
  glitch: { title: 'Objet buggé', icon: 'buffs/MysteryBuff' },
  container: { title: 'Conteneur mystère', icon: 'buffs/MysteryBuff' },
  offering: { title: 'Boîte à offrandes', icon: 'buffs/AngelsGraceBuff' },
  hunter: { title: 'Chasseuse de raretés', icon: 'buffs/PlunderBuff' },
  goddess: { title: 'La Déesse', icon: 'buffs/AngelsGraceBuff' },
  pedestal: { title: 'Le Piédestal', icon: 'buffs/MagicalInfusionBuff' },
  ring: { title: 'Le Ring', icon: 'buffs/AttackBuff' },
  circle: { title: 'Cercle de transmutation', icon: 'buffs/DarkContractBuff' },
  gift: { title: 'Jeu-cadeau : les genres', icon: 'buffs/CheeredBuff' },
};

// Objets trouvés pendant l'étage (ceux que les héros portent, hors objets de départ)
const foundItems = run => run.party.flatMap((h, i) => (h.items || []).filter(id => RELICS[id] && !(h.native || []).includes(id)).map(id => ({ id, hero: i })));
const heroName = h => (h && (h.profile && h.profile.name)) || h.player || 'Le héros';
const sellPrice = id => (RELICS[id] && RELICS[id].rare ? VAL.evt.venteRare : VAL.evt.vente);
const heroOpts = (run, prefix, label, pred = h => !h.ko) => run.party.map((h, i) => ({ id: `${prefix}:${i}`, label: label(h), off: !pred(h) }));
const removeItem = (run, hero, id) => { const h = run.party[hero]; h.items = (h.items || []).filter(x => x !== id); };

/** Événements possibles maintenant (selon les fragments, les objets, les PV). */
function eventPool(run) {
  const found = foundItems(run).length;
  const hurt = run.party.some(h => h.ko || h.hp < h.maxHp);
  const up = alive(run).length;
  return {
    turf: run.fragments >= 20 ? 8 : 0,
    glitch: 10,
    container: 10,
    offering: run.fragments >= VAL.evt.offrande ? 9 : 0,
    hunter: found ? 8 : 0,
    goddess: hurt ? 9 : 0,
    pedestal: found ? 7 : 0,
    ring: up >= 2 ? 8 : 0,
    circle: 9,
    gift: 9,
  };
}

/** Ouvre un événement au hasard (ou celui demandé). */
function startEvent(run, id = null) {
  const pool = eventPool(run);
  const ids = Object.keys(pool).filter(k => pool[k] > 0);
  if (!id) {
    let x = roll(run) * ids.reduce((a, k) => a + pool[k], 0);
    id = ids.find(k => (x -= pool[k]) < 0) || ids[0];
  }
  run.event = { kind: 'evt', id, step: 'base', title: EVENTS[id].title, text: '', options: [], data: {}, after: null };
  baseStep(run);
  return id;
}

function baseStep(run) {
  const e = run.event;
  const d = e.data;
  const opt = (id, label, off = false) => ({ id, label, off });
  switch (e.id) {
    case 'turf':
      e.text = "Un type louche en costume violet, cheveux verts dressés sur la tête, barre le passage : « Ici, c'est mon territoire. Laisse tous tes fragments et je te laisse passer, sinon tu t'expliques avec mes gars. » Quatre noyaux ennemis flottent à côté de lui.";
      e.options = [opt('pay', `Payer ${run.fragments} fragments`), opt('ignore', "Ignorer l'avertissement")];
      break;
    case 'glitch':
      e.text = "Une forme étrange flotte au milieu de la salle. Elle clignote : une poignée de fragments, puis un objet… Avec le bon timing, on doit pouvoir en attraper un.";
      e.options = [opt('frag', 'Attraper les fragments'), opt('item', "Attraper l'objet")];
      break;
    case 'container':
      e.text = d.tries ? 'Le conteneur bugue toujours. On retente ?' : "Un drôle de conteneur trône au centre de la salle, rempli d'objets qui changent sans arrêt : couteaux, braises, fleurs, peluches… De temps en temps, un vrai objet apparaît. Avec du timing et de la chance, on peut l'attraper.";
      e.options = [...heroOpts(run, 'reach', h => `${heroName(h)} plonge la main`), opt('ignore', 'Ignorer le conteneur')];
      break;
    case 'offering':
      e.text = 'Une boîte à offrandes de sanctuaire, en bois, est posée bizarrement au milieu de la salle.';
      e.options = [opt('pay', `Jeter ${VAL.evt.offrande} fragments`, run.fragments < VAL.evt.offrande), opt('ignore', 'Ignorer la boîte')];
      break;
    case 'hunter': {
      const list = foundItems(run).slice(0, 3);
      d.list = list;
      const names = list.map(x => RELICS[x.id].name);
      e.text = `Une fille aux cheveux roses en robe de mage blanche se précipite vers l'équipe : « C'est ${names.join(' ? Et ')} ?! Il faut que tu me ${list.length > 1 ? 'les' : 'le'} vendes ! »${list.length > 1 ? " … « Mais je n'ai pas beaucoup de fragments, je ne pourrai en prendre qu'un ! »" : ''}`;
      e.options = list.map((x, k) => opt(`sell:${k}`, `Vendre ${RELICS[x.id].name} pour ${sellPrice(x.id)} fragments`));
      if (list.length >= 3) e.options.push(opt('all', `Tout vendre (3 objets) pour ${list.reduce((a, x) => a + sellPrice(x.id), 0)} fragments`));
      e.options.push(opt('ignore', 'Refuser son offre'));
      break;
    }
    case 'goddess':
      e.text = "Une fille aux longs cheveux bleus, assise sur un grand fauteuil blanc, accueille l'équipe : « Bienvenue, aventuriers. Approchez, je vais partager mes pouvoirs divins pour vous rétablir. »";
      e.options = heroOpts(run, 'heal', h => `${heroName(h)} s'avance${h.ko ? ' (KO)' : ` (${h.hp} / ${h.maxHp} PV)`}`, h => h.ko || h.hp < h.maxHp);
      break;
    case 'pedestal': {
      const list = foundItems(run);
      d.list = list;
      e.text = "Un piédestal solitaire se dresse au centre de la salle. Quand l'équipe s'approche, certains de ses objets se mettent à briller, comme attirés par lui.";
      e.options = [...list.map((x, k) => opt(`place:${k}`, `Poser ${RELICS[x.id].name}`)), opt('ignore', 'Ignorer le piédestal')];
      break;
    }
    case 'ring':
      e.text = "Un type louche, casquette et bandeau sur l'œil, s'approche : « Vous tombez bien, une place vient de se libérer. Quelqu'un veut faire un round sur le ring ? » Un noyau ennemi flotte entre les cordes.";
      e.options = [...heroOpts(run, 'fight', h => `${heroName(h)} monte sur le ring`), opt('ignore', 'Refuser')];
      break;
    case 'circle': {
      const list = foundItems(run);
      d.list = list;
      e.text = "Un cercle mystérieux couvert de symboles occupe le centre de la salle. Une voix résonne : « Pour obtenir quelque chose, il faut céder quelque chose de même valeur. »";
      e.options = [
        opt('frag', `Poser ${VAL.evt.cercleFrag} fragments dans le cercle`, run.fragments < VAL.evt.cercleFrag),
        ...list.slice(0, 3).map((x, k) => opt(`item:${k}`, `Poser ${RELICS[x.id].name} dans le cercle`)),
        opt('life', 'Entrer dans le cercle'),
        opt('ignore', 'Contourner le cercle'),
      ];
      break;
    }
    case 'gift':
      e.text = "Une fille-lapin aux cheveux bleus accueille l'équipe : « Vous êtes invités à un petit jeu sur les genres ! Je montre un animé et quatre genres : vous avez 10 secondes pour trouver le sien. Chaque bonne réponse fait grimper vos gains ; 5 sur 5, et je vous offre un objet en plus ! »";
      e.options = [opt('accept', "Accepter l'invitation", !(d.questions && d.questions.length)), opt('ignore', "Refuser l'invitation")];
      break;
  }
}

// Fin d'un événement : texte du résultat, puis « Continuer »
function doneStep(run, text, after = null) {
  const e = run.event;
  e.step = 'done';
  e.text = text;
  e.options = [{ id: 'ok', label: 'Continuer' }];
  e.after = after;
  e.question = null;
}

/**
 * Choisir une option de l'événement en cours. Renvoie true si le choix est valable.
 * « ok » ferme l'événement (et ouvre ce qui suit : objets à choisir, combat).
 */
function chooseEvent(run, optId) {
  const e = run.event;
  if (!e || e.kind !== 'evt') { if (e) run.event = null; return !!e; }
  const o = (e.options || []).find(x => x.id === optId);
  if (!o || o.off) return false;
  const [act, arg] = String(optId).split(':');
  const n = arg != null ? +arg : -1;
  const h = n >= 0 ? run.party[n] : null;
  const d = e.data;
  if (act === 'ok') {
    const after = e.after;
    run.event = null;
    if (after && after.relics && after.relics.length) run.reward = { from: 'event', relics: after.relics, heal: 0, text: after.text || '' };
    else if (after && after.combat) startCombat(run, after.combat);
    else if (after && after.ring != null) startRing(run, after.ring);
    return true;
  }
  if (act === 'ignore') {
    if (e.id === 'turf') return doneStep(run, "« Tu vas le regretter ! » Le type file par la porte pendant que les noyaux ennemis s'activent.", { combat: 'turf' }), true;
    if (e.id === 'offering') {
      for (const x of alive(run)) x.hp = Math.max(1, x.hp - Math.round(x.maxHp * VAL.evt.offrandeMalus));
      return doneStep(run, `L'équipe passe sans s'arrêter. Une vague d'énergie sombre jaillit de la boîte et l'engloutit : chaque héros perd ${Math.round(VAL.evt.offrandeMalus * 100)} % de ses PV.`), true;
    }
    const txt = { container: "Trop risqué : l'équipe reprend sa route.", hunter: "« Pas même un seul ? » Elle fait la moue, puis repart en courant : « Pas le temps d'être triste, il y a d'autres objets à trouver ! »", pedestal: "Le prix possible ne vaut pas l'objet : l'équipe continue.", ring: "« C'est pas avec cette attitude que tu gagneras gros », grommelle le type.", circle: "L'équipe contourne largement le cercle, sans prendre de risque.", gift: "« Vous ne voulez vraiment pas jouer ? Vous n'aviez rien à perdre… » La fille-lapin repart, déçue." };
    return doneStep(run, txt[e.id] || "L'équipe reprend sa route."), true;
  }
  switch (e.id) {
    case 'turf':
      if (act === 'pay') { const f = run.fragments; run.fragments = 0; doneStep(run, `Le type attrape les ${f} fragments au vol : « Un plaisir de faire affaire avec vous. »`); }
      break;
    case 'glitch': {
      const who = heroName(pick(run, alive(run)));
      if (act === 'frag') { const f = gainFragments(run, VAL.evt.bug); doneStep(run, `D'un geste décidé, ${who} attrape les fragments juste avant qu'ils changent : +${f} fragments.`); }
      else doneStep(run, `D'un geste décidé, ${who} attrape l'objet juste avant qu'il change. Il ne bouge plus !`, { relics: relicChoices(run, false, 1), text: "L'objet buggé s'est stabilisé." });
      break;
    }
    case 'container': {
      if (act !== 'reach' || !h || h.ko) return false;
      d.tries = (d.tries || 0) + 1;
      const r = roll(run);
      if (r < VAL.evt.conteneur[0]) return doneStep(run, `${heroName(h)} attrape quelque chose et sort un objet ! Les objets buggés deviennent bien plus agressifs : personne ne veut retenter.`, { relics: relicChoices(run, false, 1) }), true;
      if (r < VAL.evt.conteneur[0] + VAL.evt.conteneur[1]) {
        e.text = `${heroName(h)} fouille le conteneur mais ne trouve rien, et retire sa main. On retente ?`;
      } else {
        h.hp = Math.max(0, h.hp - Math.round(h.maxHp * VAL.evt.conteneurDegats));
        if (h.hp <= 0) { h.ko = true; h.buffs = []; h.shield = 0; }
        if (!alive(run).length) { run.over = true; run.won = false; return doneStep(run, `${heroName(h)} retire sa main en vitesse, couverte d'égratignures : les objets ont pris des formes moins sympathiques. Plus personne n'est debout, l'expédition s'arrête là.`), true; }
        e.text = `${heroName(h)} retire sa main en vitesse, couverte d'égratignures : les objets ont pris des formes moins sympathiques (-${Math.round(VAL.evt.conteneurDegats * 100)} % de PV${h.ko ? ', KO' : ''}). On retente ?`;
      }
      e.options = [...heroOpts(run, 'reach', x => `${heroName(x)} plonge la main`), { id: 'ignore', label: 'Laisser le conteneur' }];
      break;
    }
    case 'offering': {
      if (act !== 'pay') return false;
      run.fragments -= VAL.evt.offrande;
      const ko = run.party.filter(x => x.ko);
      const outs = ['rien', 'objet', ko.length ? 'releve' : 'soin', 'soin'];
      const res = outs[Math.floor(roll(run) * outs.length) % outs.length];
      if (res === 'rien') doneStep(run, 'Après les fragments, la boîte brille un instant… puis disparaît dans un éclair. Rien.');
      else if (res === 'objet') doneStep(run, 'Après les fragments, la boîte brille, puis disparaît en laissant un objet à sa place.', { relics: relicChoices(run, false, 1) });
      else if (res === 'releve') { const x = pick(run, ko); x.ko = false; x.hp = Math.round(x.maxHp * 0.5); doneStep(run, `La boîte enveloppe ${heroName(x)} d'une lumière intense. Quand elle s'éteint, la boîte a disparu et ${heroName(x)} est de nouveau debout (50 % de ses PV).`); }
      else { const t = healParty(run, VAL.evt.offrandeSoin); doneStep(run, `La boîte baigne l'équipe d'une lumière chaude qui lui rend des forces (${t}), puis disparaît.`); }
      break;
    }
    case 'hunter': {
      const list = d.list || [];
      if (act === 'sell') {
        const x = list[n];
        if (!x) return false;
        removeItem(run, x.hero, x.id);
        const f = gainFragments(run, sellPrice(x.id));
        doneStep(run, `« Merci, je le garderai précieusement ! » Elle serre ${RELICS[x.id].name} dans ses bras et repart en courant. +${f} fragments.`);
      } else if (act === 'all' && list.length >= 3) {
        let f = 0;
        for (const x of list) { removeItem(run, x.hero, x.id); f += gainFragments(run, sellPrice(x.id)); }
        doneStep(run, `« Tu me vends les trois ?! Vous êtes géniaux ! Pour vous remercier, prenez ça. » +${f} fragments, et un objet rare en cadeau.`, { relics: relicChoices(run, true, 1), text: 'Le cadeau de la chasseuse de raretés.' });
      } else return false;
      break;
    }
    case 'goddess': {
      if (act !== 'heal' || !h) return false;
      h.ko = false;
      h.hp = h.maxHp;
      doneStep(run, `Une lumière divine enveloppe ${heroName(h)} et lui rend toutes ses forces. La déesse grignote déjà un paquet de chips : « Vous êtes encore là ? J'en ai soigné un, ça suffit. Allez, filez. »`);
      break;
    }
    case 'pedestal': {
      const x = (d.list || [])[n];
      if (act !== 'place' || !x) return false;
      removeItem(run, x.hero, x.id);
      const free = Object.keys(RELICS).filter(id => id !== x.id && !has(run, id) && RELICS[id].rare);
      const pool = free.length ? free : Object.keys(RELICS).filter(id => id !== x.id && !has(run, id));
      const nid = pool[Math.floor(roll(run) * pool.length) % pool.length];
      if (nid && canHold(run, x.hero, nid)) giveRelic(run, x.hero, nid);
      doneStep(run, `${RELICS[x.id].name} éclate en fragments au-dessus du piédestal, qui se rassemblent aussitôt en un nouvel objet : ${nid ? RELICS[nid].name : 'rien'}${nid ? ` (porté par ${heroName(run.party[x.hero])})` : ''}.`);
      break;
    }
    case 'ring':
      if (act !== 'fight' || !h || h.ko) return false;
      doneStep(run, `${heroName(h)} enjambe les cordes. Le noyau ennemi s'active : les autres regardent depuis le bord du ring.`, { ring: n });
      break;
    case 'circle': {
      const list = d.list || [];
      if (act === 'frag' && run.fragments >= VAL.evt.cercleFrag) {
        run.fragments -= VAL.evt.cercleFrag;
        doneStep(run, 'Une lumière aveuglante remplit la salle. Quand elle retombe, le cercle a disparu avec les fragments : un objet est apparu à sa place.', { relics: relicChoices(run, false, 1) });
      } else if (act === 'item' && list[n]) {
        const x = list[n];
        removeItem(run, x.hero, x.id);
        const f = gainFragments(run, VAL.evt.cercleObjet);
        doneStep(run, `Une lumière aveuglante remplit la salle. Quand elle retombe, le cercle a disparu avec ${RELICS[x.id].name} : une pile de ${f} fragments est apparue à sa place.`);
      } else if (act === 'life') {
        for (const x of alive(run)) x.hp = Math.max(1, x.hp - Math.round(x.maxHp * VAL.evt.cercleVie));
        doneStep(run, `Une lumière aveuglante remplit la salle et toute l'équipe se sent plus faible (-${Math.round(VAL.evt.cercleVie * 100)} % de PV). Le cercle a disparu : un objet rare est apparu à sa place.`, { relics: relicChoices(run, true, 1) });
      } else return false;
      break;
    }
    case 'gift':
      return giftChoice(run, act, arg);
    default:
      return false;
  }
  return true;
}

// Jeu-cadeau : 5 questions, gains qui montent, on peut encaisser entre deux questions
function giftQuestion(run) {
  const e = run.event;
  const q = e.data.questions[e.data.at];
  e.step = 'question';
  e.question = { anime: q.anime, options: q.options, seconds: VAL.evt.cadeauSecondes, n: e.data.at + 1, total: e.data.questions.length };
  e.text = `Question ${e.data.at + 1} / ${e.data.questions.length} : quel genre va avec cet animé ?`;
  e.options = q.options.map((g, k) => ({ id: `answer:${k}`, label: g }));
  e.options.push({ id: 'answer:-1', label: '(temps écoulé)', hidden: true });
}
function giftChoice(run, act, arg) {
  const e = run.event;
  const d = e.data;
  const gains = VAL.evt.cadeau;
  if (act === 'accept' && d.questions && d.questions.length) { d.at = 0; d.won = 0; giftQuestion(run); return true; }
  if (act === 'next' && e.step === 'correct') { giftQuestion(run); return true; }
  if (act === 'cash' && e.step === 'correct') {
    const f = gainFragments(run, d.won);
    doneStep(run, `« Un bon joueur sait s'arrêter au bon moment. » La fille-lapin tend les gains : +${f} fragments.`);
    return true;
  }
  if (act === 'answer' && e.step === 'question') {
    const q = d.questions[d.at];
    const k = +arg;
    if (k >= 0 && q.options[k] === q.answer) {
      d.won = gains[Math.min(d.at, gains.length - 1)];
      d.at++;
      if (d.at >= d.questions.length) {
        const f = gainFragments(run, d.won);
        doneStep(run, `« Incroyable, 5 sur 5 ! » Elle vous remet les ${f} fragments, et un objet en plus !`, { relics: relicChoices(run, true, 1), text: 'Le prix du jeu-cadeau.' });
      } else {
        e.step = 'correct';
        e.question = null;
        e.text = `« Bonne réponse ! » ${q.anime} : ${q.answer}. Vos gains montent à ${d.won} fragments. On continue ?`;
        e.options = [{ id: 'next', label: 'Question suivante' }, { id: 'cash', label: `Encaisser ${d.won} fragments` }];
      }
      return true;
    }
    doneStep(run, `${k < 0 ? '« Le temps est écoulé ! »' : `« Désolée, ${q.options[k]} n'était pas le bon genre. »`} Pour ${q.anime}, c'était ${q.answer}. Les gains sont perdus… « Bonne chance pour la suite ! »`);
    return true;
  }
  return false;
}

/** Questions du jeu-cadeau, tirées par la page dans le catalogue : [{ anime, answer, options }]. */
function setGiftQuestions(run, list) {
  const e = run.event;
  if (!e || e.id !== 'gift') return false;
  e.data.questions = (list || []).filter(q => q && q.anime && q.answer && (q.options || []).includes(q.answer)).slice(0, 5);
  if (e.step === 'base') baseStep(run);
  return e.data.questions.length > 0;
}

// Le Ring : un seul héros se bat, les autres attendent au bord
function startRing(run, i) {
  const h = run.party[i];
  if (!h || h.ko) return;
  for (const x of run.party) if (x !== h) { x.away = true; x.awayKo = !!x.ko; x.ko = true; }
  startCombat(run, 'ring');
  run.combat.ring = i;
  run.combat.turn = i;
}
// Fin du ring : les autres reviennent
function endRing(run) {
  for (const x of run.party) if (x.away) { x.ko = !!x.awayKo; delete x.away; delete x.awayKo; }
}

/* --------------------------------- Places dans l'équipe --------------------------------- */
// Comme dans le Nexus, l'équipe est en file : place 0 devant. Les tours suivent les places, et un
// héros peut échanger sa place avec un voisin (l'échange se fait à la fin du tour).
const posOf = (run, i) => { const h = run.party[i]; return h && h.pos != null ? h.pos : i; };
/** Rangs des héros dans l'ordre de leurs places (devant d'abord). */
const order = run => run.party.map((h, i) => i).sort((a, b) => posOf(run, a) - posOf(run, b));

// Échange immédiat de deux héros ; Croix-bouclier : un petit bouclier à ceux qui bougent
function swapNow(run, i, j) {
  const a = run.party[i], b = run.party[j];
  if (!a || !b || i === j) return false;
  if (a.pos == null || b.pos == null) run.party.forEach((h, k) => { if (h.pos == null) h.pos = k; });
  [a.pos, b.pos] = [b.pos, a.pos];
  for (const h of [a, b]) if (!h.ko && heldBy(run, h, 'cross_shield')) h.shield = (h.shield || 0) + Math.round(shieldOf(h) / 2);
  return true;
}

/**
 * Demande d'échange de place (en combat) : le héros i avec son voisin (dir -1 devant, +1 derrière).
 * L'échange se fait à la fin du tour, comme dans le Nexus. Entravé : impossible.
 */
function requestMove(run, i, dir) {
  const c = run.combat;
  const h = run.party[i];
  if (!c || !h || h.ko || hasBuff(h, 'entrave')) return false;
  const ord = order(run);
  const k = ord.indexOf(i) + (dir < 0 ? -1 : 1);
  if (k < 0 || k >= ord.length) return false;
  const j = ord[k];
  if (hasBuff(run.party[j], 'entrave')) return false;
  c.moves = (c.moves || []).filter(m => m.a !== i && m.b !== i && m.a !== j && m.b !== j);
  c.moves.push({ a: i, b: j });
  return true;
}
/** Annuler un échange demandé. */
function cancelMove(run, i) { const c = run.combat; if (!c || !c.moves) return false; const n = c.moves.length; c.moves = c.moves.filter(m => m.a !== i && m.b !== i); return c.moves.length !== n; }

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
  const ord = order(run);
  const n = ord.length;
  const at = Math.max(0, ord.indexOf(c.turn));
  for (let k = 1; k <= n; k++) {
    const i = ord[(at + k) % n];
    if (!run.party[i].ko) { c.turn = i; return; }
  }
}

function fixTarget(c) {
  if (c.enemies[c.target] && c.enemies[c.target].hp > 0) return;
  const i = c.enemies.findIndex(e => e.hp > 0);
  c.target = Math.max(0, i);
}

/* ------------------------------------- Attaques ------------------------------------- */
// Héros qui tombe : Réceptacle d'âme, puis Pacte des ténèbres
function knockOut(run, h, out) {
  if (h.hp > 0) return;
  if ((h.items || []).includes('soul_container')) {
    h.items = h.items.filter(x => x !== 'soul_container');
    h.hp = Math.round(h.maxHp * 0.5);
    if (out) out.revived = true;
    return;
  }
  if (hasBuff(h, 'pacte')) {
    removeBuff(h, 'pacte');
    h.hp = Math.round(h.maxHp * 0.5);
    addBuff(run, h, 'pacte_malus');
    if (out) out.revived = true;
    return;
  }
  h.ko = true;
  h.buffs = [];
  h.shield = 0;
  if (out) out.ko = true;
  someoneDied(run);
}
// Un personnage tombe : le malus du Pacte des ténèbres s'efface
function someoneDied(run) { for (const h of run.party) removeBuff(h, 'pacte_malus'); }

// Dégâts reçus par un héros, après bouclier ; renvoie ce qui a touché les PV
function hurtHero(run, h, dmg) {
  let left = dmg;
  if (h.shield > 0) { const s = Math.min(h.shield, left); h.shield -= s; left -= s; }
  h.hp = Math.max(0, h.hp - left);
  return left;
}

// Cible d'une attaque ennemie. peek : seulement regarder (pour l'annoncer), sans rien consommer.
// Le tirage au hasard est gardé (e.aim) : la cible annoncée est bien celle qui sera frappée.
function enemyTarget(run, e, peek = false) {
  const team = run.party.map((h, i) => ({ h, i })).filter(x => !x.h.ko && !hasBuff(x.h, 'cache') && !(run.combat.peace === x.i));
  if (!team.length) return -1;
  // Charmé : vise celui qui l'a charmé · Défi du chevalier, Point de mire : vise le héros
  const ch = buffOf(e, 'charme');
  if (ch && team.some(x => x.i === ch.src)) return ch.src;
  if (e.forced != null && team.some(x => x.i === e.forced)) { const f = e.forced; if (!peek) e.forced = null; return f; }
  const knight = team.find(x => hasBuff(x.h, 'defi'));
  if (knight) return knight.i;
  if (e.trait === 'assassin') return team.reduce((a, b) => (b.h.hp / b.h.maxHp < a.h.hp / a.h.maxHp ? b : a)).i;
  // la brute frappe le héros placé devant
  if (e.trait === 'protecteur') return team.reduce((a, b) => (posOf(run, b.i) < posOf(run, a.i) ? b : a)).i;
  if (e.aim != null && team.some(x => x.i === e.aim)) { const a = e.aim; if (!peek) e.aim = null; return a; }
  // tirage pondéré : Ciblé, Lapin porte-malheur, Euphonium plus souvent ; Bonnet du lapin moins souvent
  const w = team.map(({ h }) => {
    let x = 1;
    if (hasBuff(h, 'cible') || hasBuff(h, 'lapin')) x *= VAL.cible;
    if (heldBy(run, h, 'song_euphonium')) x *= 2;
    if (heldBy(run, h, 'stealth_bunny_hat')) x *= 0.5;
    return x;
  });
  let r = roll(run) * w.reduce((a, b) => a + b, 0);
  let out = team[team.length - 1].i;
  for (let k = 0; k < team.length; k++) { r -= w[k]; if (r < 0) { out = team[k].i; break; } }
  e.aim = peek ? out : null;
  return out;
}

/** Annonce la cible de chaque ennemi (e.vise : rang du héros, -2 : toute l'équipe, -1 : personne). */
function refreshAims(run) {
  const c = run && run.combat;
  if (!c) return;
  for (const e of c.enemies) {
    if (e.hp <= 0) { e.vise = -1; continue; }
    const zone = e.trait === 'zone' || (e.trait === 'zone-boss' && (c.attacks + 1) % 2 === 0);
    e.vise = zone ? -2 : enemyTarget(run, e, true);
  }
}

// Une attaque ennemie sur un héros (formule d'AMQ)
function hitHero(run, e, hi, zoneMul, tags, energized) {
  const c = run.combat;
  const h = run.party[hi];
  const v = heroView(run, h);
  const hit = { enemy: c.enemies.indexOf(e), hero: hi, taken: 0, dodged: false, guarded: false, shielded: 0, weak: [], ko: false, buff: null, debuff: null };
  // Neuf vies : aucun dégât, mais un malus au hasard
  if (hasBuff(h, 'chat_chanceux')) { removeBuff(h, 'chat_chanceux'); hit.guarded = true; hit.debuff = randomDebuff(run, null, h); return hit; }
  hit.weak = hits(v.faibles, tags);
  let dmg = baseDamage(e.atk, v.def, roll(run), hit.weak.length);
  let flat = 1;
  if (energized) flat += 0.25;
  if (hasBuff(e, 'attaque_moins')) flat -= VAL.statBuff;
  if (hasBuff(e, 'charme')) flat -= 0.3;
  if (hasBuff(h, 'defense') || hasBuff(h, 'ancetre') || hasBuff(h, 'encourage') || hasBuff(h, 'bouclier_aventurier')) flat -= VAL.statBuff;
  if (hasBuff(h, 'defense_moins')) flat += VAL.statBuff;
  if (hasBuff(h, 'yang')) flat -= 0.25;
  if (hasBuff(h, 'yin')) flat += 0.25;
  if (heldBy(run, h, 'corruption_seal') && debuffCount(e) > 0) flat -= 0.3;
  if (hasBuff(h, 'breche')) { flat += 0.5; removeBuff(h, 'breche'); }
  if (hasBuff(h, 'infusion_nature')) { flat -= 0.5; removeBuff(h, 'infusion_nature'); }
  dmg *= Math.max(0, flat) * zoneMul * 0.9;
  // esquive : moitié des dégâts et un bonus au hasard (Dans le rythme s'arrête si l'esquive rate)
  if (roll(run) < dodgeChance(v.esq)) { hit.dodged = true; dmg *= 0.5; hit.buff = randomBuff(run, h); } else removeBuff(h, 'rythme');
  dmg = Math.round(dmg);
  // Tours spectraux : rien maintenant, la note arrive au prochain extrait raté
  if (hasBuff(h, 'spectral')) {
    const sp = buffOf(h, 'spectral_malus');
    addBuff(run, h, 'spectral_malus', { val: (sp ? +sp.val || 0 : 0) + dmg, tours: 2 });
    hit.guarded = true;
    return hit;
  }
  const before = h.shield || 0;
  hit.taken = dmg;
  const real = hurtHero(run, h, dmg);
  hit.shielded = Math.min(before, dmg);
  // Bouclier de légende : un bouclier à la première attaque reçue du combat
  if (dmg > 0 && hasBuff(h, 'bouclier_legende')) { removeBuff(h, 'bouclier_legende'); h.shield = (h.shield || 0) + shieldOf(h); }
  if (real > 0) removeBuff(h, 'buster');
  if (dmg > 0) {
    if (hasBuff(h, 'rage')) addBuff(run, h, 'enrage');
    if (heldBy(run, h, 'ancestor')) addBuff(run, h, 'ancetre');
    if (hasBuff(h, 'expose')) hit.debuff = randomDebuff(run, null, h);
    if (heldBy(run, h, 'spiked_guards')) e.hp = Math.max(1, e.hp - Math.round(dmg * 0.2));
    // la brute plaque sa cible : elle ne peut plus changer de place un moment
    if (e.trait === 'protecteur') addBuff(run, h, 'entrave');
  }
  knockOut(run, h, hit);
  return hit;
}

// Dégâts d'une attaque de héros sur un ennemi (formule d'AMQ)
function heroDamage(run, h, e, tags, extra = {}) {
  const c = run.combat;
  const v = heroView(run, h);
  const strong = hits(v.forts, tags);
  // bonus de genre (Plongée) : ces genres comptent en plus
  const gb = (h.buffs || []).filter(b => b.id === 'genre' && tags.includes(b.genre)).map(b => b.genre);
  const genres = strong.length + gb.length;
  let dmg = baseDamage(v.atk, enemyDef(c, e), roll(run), genres);
  const off = hasBuff(h, 'maitre_armes') ? 2 : 1; // Maître d'armes : objets offensifs ×2
  let flat = 1;
  if (hasBuff(h, 'attaque') || hasBuff(h, 'ancetre') || hasBuff(h, 'deluge') || hasBuff(h, 'sprint') || hasBuff(h, 'epee_aventurier')) flat += VAL.statBuff;
  if (hasBuff(h, 'encourage')) flat += 0.5;
  if (hasBuff(h, 'attaque_moins')) flat -= VAL.statBuff;
  if (hasBuff(h, 'infusion_nature')) flat += VAL.statBuff;
  if (hasBuff(h, 'enrage')) flat += 0.5;
  if (hasBuff(h, 'yin')) flat += 0.25;
  if (hasBuff(h, 'yang')) flat -= 0.25;
  if (hasBuff(h, 'pacte') || hasBuff(h, 'pacte_malus')) flat += 0.3;
  const fr = buffOf(h, 'frenesie'); if (fr) flat += +fr.val || 0.4;
  const ry = buffOf(h, 'rythme'); if (ry) flat += +ry.val || 0;
  const ms = buffOf(h, 'frappes_martiales'); if (ms) flat += (+ms.val || 0) * (+ms.charges || 0);
  const bu = buffOf(h, 'buster'); if (bu) flat += (+bu.val || 0) * (+bu.charges || 0);
  if (hasBuff(h, 'flamme_noire')) flat += 0.5;
  if (hasBuff(h, 'cache')) flat += 0.5;
  if (heldBy(run, h, 'berserker_star') && h.streak > 1) flat += 0.2 * off;
  if (heldBy(run, h, 'computation_orb') && h.hp < h.maxHp / 2) flat += 0.2 * off;
  if (heldBy(run, h, 'pipe_of_the_golden_fairy') && debuffCount(e) > 0) flat += 0.5 * off;
  if (heldBy(run, h, 'villains_glasses')) flat += 0.15 * debuffCount(e) * off;
  if (hasBuff(e, 'breche')) { flat += 0.5; removeBuff(e, 'breche'); }
  let mul = Math.max(0, flat);
  if (hasBuff(h, 'pleine_charge') || hasBuff(h, 'epees')) mul *= 2;
  if (hasBuff(e, 'prison')) mul *= 0.1;          // Prison de glace : 90 % de dégâts en moins
  if (extra.zone) mul *= extra.zone;            // Bombardement magique
  // critique : Précision, ou assuré (Dard de frelon, Rappel)
  const enc = buffOf(e, 'rappel_malus');
  const sure = hasBuff(h, 'dard_frelon') || (enc && enc.src === run.party.indexOf(h));
  const crit = sure || roll(run) < critChance(v.pre);
  if (enc && enc.src === run.party.indexOf(h)) removeBuff(e, 'rappel_malus');
  if (crit) mul *= 1.5;
  return { dealt: Math.max(0, Math.round(dmg * mul)), crit, strong: strong.concat(gb) };
}

// Effets « à chaque attaque » des capacités et objets, sur la cible touchée
function onHitEffects(run, h, hi, e) {
  if (hasBuff(h, 'feu_follet')) randomDebuff(run, h, e);
  if (hasBuff(h, 'assaut_ardent')) inflict(run, h, e, 'virus');
  if (hasBuff(h, 'reconnaissance')) inflict(run, h, e, 'breche');
  if (hasBuff(h, 'charme_serpent')) inflict(run, h, e, 'charme', { src: hi });
  if (hasBuff(h, 'malice')) { removeBuff(h, 'malice'); inflict(run, h, e, 'ensorcele'); }
  if (hasBuff(h, 'rappel')) { removeBuff(h, 'rappel'); inflict(run, h, e, 'rappel_malus', { src: hi }); }
}

/**
 * Résultat d'un extrait en combat (règles du Nexus d'AMQ).
 *   res : { ok, genres, season }   (ms, level, type, finders : acceptés, sans effet : pas de bonus de vitesse dans le Nexus)
 * Renvoie { actor, target, dealt, crit, strong, killed, heal, hits: [{ enemy, dealt, crit, killed }],
 *           cheer, attacks: [{ enemy, hero, taken, dodged, guarded, shielded, weak, ko, buff, debuff }],
 *           ticks: [{ hero | enemy, dmg, buff }], win, dead }.
 */
function resolveTurn(run, res) {
  const c = run.combat;
  if (!c || run.over) return null;
  fixTarget(c);
  const tags = [...(res.genres || []), ...(res.season ? [res.season] : [])];
  const actorIdx = run.party.indexOf(activeHero(run));
  const h = run.party[actorIdx];
  const out = { actor: actorIdx, target: c.target, dealt: 0, crit: false, strong: [], weak: [], killed: false, heal: 0, hits: [], cheer: -1, attacks: [], ticks: [], win: false, dead: false, crashed: false };
  c.turns++;
  run.stats.answered++;
  applyDive(run, res.genres);

  // début du tour : Virus, Ensorcelé, Tours spectraux ratés
  for (const u of [...alive(run), ...aliveEnemies(c)]) {
    const isHero = run.party.includes(u);
    const ens = buffOf(u, 'ensorcele');
    if (ens) addBuff(run, u, pick(run, ['crash', 'virus', 'breche']), { tours: 1 });
    if (hasBuff(u, 'virus')) {
      const d = Math.max(1, Math.round(u.maxHp * VAL.virus));
      u.hp = Math.max(0, u.hp - d);
      out.ticks.push({ [isHero ? 'hero' : 'enemy']: isHero ? run.party.indexOf(u) : c.enemies.indexOf(u), dmg: d, buff: 'virus' });
      if (isHero) knockOut(run, u, null);
    }
  }
  if (!res.ok) {
    for (const u of alive(run)) {
      const sp = buffOf(u, 'spectral_malus');
      if (sp && !hasBuff(u, 'spectral')) { removeBuff(u, 'spectral_malus'); const d = hurtHero(run, u, +sp.val || 0); out.ticks.push({ hero: run.party.indexOf(u), dmg: d, buff: 'spectral_malus' }); knockOut(run, u, null); }
    }
  }
  if (!alive(run).length) return endDead(run, out);
  if (!aliveEnemies(c).length) { out.win = true; win(run); return out; }

  // le héros dont c'est le tour
  if (!h.ko && res.ok) {
    if (hasBuff(h, 'crash')) { removeBuff(h, 'crash'); out.crashed = true; }
    else if (hasBuff(h, 'encouragements')) {
      // Encouragements : la bonne réponse renforce l'allié choisi au lieu d'attaquer
      const t = run.party[buffOf(h, 'encouragements').val];
      if (t && !t.ko) { addBuff(run, t, 'encourage'); out.cheer = run.party.indexOf(t); }
    } else {
      h.streak = (h.streak || 0) + 1;
      const bomb = buffOf(h, 'bombardement');
      const targets = bomb ? aliveEnemies(c) : [c.enemies[c.target]];
      for (const e of targets) {
        const r = heroDamage(run, h, e, tags, bomb ? { zone: +bomb.val || 0.4 } : {});
        // Hornet Stinger / Épées : préparés pour la prochaine attaque
        e.hp = Math.max(0, e.hp - r.dealt);
        onHitEffects(run, h, actorIdx, e);
        if (r.crit) out.debuff = randomDebuff(run, h, e); // critique : un malus au hasard
        const killed = e.hp <= 0;
        if (killed) { e.buffs = []; someoneDied(run); }
        out.hits.push({ enemy: c.enemies.indexOf(e), dealt: r.dealt, crit: r.crit, killed });
        out.dealt += r.dealt;
        out.crit = out.crit || r.crit;
        out.strong = r.strong;
        if (killed) out.killed = true;
      }
      // effets consommés par l'attaque
      for (const id of ['bombardement', 'pleine_charge', 'epees', 'dard_frelon', 'flamme_noire', 'cache', 'buster']) removeBuff(h, id);
      if (hasBuff(h, 'pillage')) { removeBuff(h, 'pillage'); run.fragments = (run.fragments || 0) + VAL.fragments.pillage; out.plunder = VAL.fragments.pillage; }
      if (hasBuff(h, 'vampire')) { removeBuff(h, 'vampire'); if (out.killed) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * 0.25)); out.heal += h.hp - b; } }
      const fm = buffOf(h, 'frappes_martiales'); if (fm) fm.charges = (+fm.charges || 0) + 1;
      if (hasBuff(h, 'infusion_magique')) out.buff = randomBuff(run, h);
      if (out.killed && heldBy(run, h, 'stone_mask')) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * 0.1)); out.heal += h.hp - b; }
      // objets d'attaques d'affilée (préparent la suivante)
      if (heldBy(run, h, 'charge_staff') && h.streak % 2 === 0) h.shield = (h.shield || 0) + shieldOf(h);
      if (heldBy(run, h, 'hornet_stinger') && h.streak % 2 === 1) addBuff(run, h, 'dard_frelon');
      if (heldBy(run, h, 'swords_of_truth_and_light') && h.streak % 3 === 2) addBuff(run, h, 'epees');
      run.stats.correct++;
      run.stats.damage += out.dealt;
      run.score += out.dealt;
    }
  } else if (!h.ko) {
    // attaque ratée : la série s'arrête, et ce qui dure « jusqu'à une attaque ratée » aussi
    h.streak = 0;
    for (const id of ['rythme', 'frappes_martiales', 'infusion_magique']) removeBuff(h, id);
    if (hasBuff(h, 'assaut_ardent')) addBuff(run, h, 'virus');
    if (hasBuff(h, 'flamme_noire')) { removeBuff(h, 'flamme_noire'); randomDebuff(run, null, h); randomDebuff(run, null, h); }
    if (hasBuff(h, 'pillage')) removeBuff(h, 'pillage');
  }
  out.weak = hits(h.profile.faibles, tags);
  // Buster : se charge pendant le tour des alliés
  for (const x of alive(run)) { const b = buffOf(x, 'buster'); if (b && x !== h) b.charges = (+b.charges || 0) + 1; }

  // les ennemis : comme dans le Nexus, leur compte à rebours ne baisse que sur une mauvaise réponse
  // (« ils attaquent après assez de réponses fausses ») ; à zéro, ils attaquent
  const energized = c.enemies.some(x => x.hp > 0 && x.trait === 'energie');
  for (const e of c.enemies) {
    if (e.hp <= 0) continue;
    if (energized && e.trait !== 'energie') addBuff(run, e, 'energise'); else removeBuff(e, 'energise');
    if (res.ok) continue;
    e.cd--;
    if (e.cd > 0) continue;
    e.cd = e.every;
    // Prison de glace, Crash : il perd cette attaque
    if (hasBuff(e, 'prison') || hasBuff(e, 'crash')) {
      removeBuff(e, 'crash');
      out.attacks.push({ enemy: c.enemies.indexOf(e), hero: -1, taken: 0, stunned: true, dodged: false, guarded: false, weak: [], ko: false });
      continue;
    }
    c.attacks++;
    const boost = energized && e.trait !== 'energie';
    const zone = e.trait === 'zone' || (e.trait === 'zone-boss' && c.attacks % 2 === 0);
    if (zone) {
      for (const hi of run.party.map((x, i) => i).filter(i => !run.party[i].ko && !hasBuff(run.party[i], 'cache'))) out.attacks.push(hitHero(run, e, hi, 0.5, tags, boost));
    } else {
      const hi = enemyTarget(run, e);
      if (hi >= 0) out.attacks.push(hitHero(run, e, hi, 1, tags, boost));
    }
    if (!alive(run).length) break;
  }
  // bombes de Fuwagi : explosent à la fin du tour
  for (const e of aliveEnemies(c)) if (hasBuff(e, 'bombe')) { removeBuff(e, 'bombe'); e.hp = Math.max(0, e.hp - 100); out.ticks.push({ enemy: c.enemies.indexOf(e), dmg: 100, buff: 'bombe' }); }
  // Pleine charge : Crash à la fin du tour où elle a servi
  if (out.hits.length && h.pleineCharge) { h.pleineCharge = false; addBuff(run, h, 'crash'); }
  if (!alive(run).length) return endDead(run, out);
  endOfTurn(run);
  if (!aliveEnemies(c).length) { out.win = true; win(run); return out; }
  fixTarget(c);
  nextTurn(run);
  refreshAims(run);
  return out;
}

function endDead(run, out) {
  // Le Ring perdu : le héros est KO, les autres reprennent la route
  if (run.combat && run.combat.ring != null) {
    const c = run.combat;
    run.combat = null;
    endRing(run);
    for (const h of run.party) { h.buffs = []; h.streak = 0; if (!heldBy(run, h, 'energy_jar')) h.shield = 0; }
    out.ringLost = true;
    if (alive(run).length) { run.event = { kind: 'evt', id: 'ring', step: 'done', title: EVENTS.ring.title, text: `${heroName(run.party[c.ring])} est mis KO sur le ring. « Pas de chance… » ricane le type à la casquette.`, options: [{ id: 'ok', label: 'Continuer' }], data: {}, after: null }; return out; }
  }
  out.dead = true; run.over = true; run.won = false; run.combat = null; return out;
}

// Fin du tour : durées des bonus et malus, recharges des capacités, Pacte des ténèbres
function endOfTurn(run) {
  const c = run.combat;
  c.peace = null;
  // échanges de place demandés pendant le tour
  for (const m of c.moves || []) {
    const a = run.party[m.a], b = run.party[m.b];
    if (a && b && !hasBuff(a, 'entrave') && !hasBuff(b, 'entrave')) swapNow(run, m.a, m.b);
  }
  c.moves = [];
  for (const u of [...run.party, ...c.enemies]) {
    const keep = [];
    for (const b of u.buffs || []) {
      if (b.tours == null) { keep.push(b); continue; }
      b.tours--;
      if (b.tours > 0) { keep.push(b); continue; }
      // le pacte expire sans qu'un personnage soit tombé : le héros retombe
      if (b.id === 'pacte_malus' && run.party.includes(u) && !u.ko) { u.hp = 0; u.ko = true; u.buffs = []; u.shield = 0; }
    }
    u.buffs = u.ko || u.hp <= 0 ? [] : keep;
  }
  for (const h of run.party) if (h.cd > 0) h.cd--;
}

/* ------------------------------------- Capacités ------------------------------------- */
/** La capacité de ce héros est-elle prête ? (en combat, recharge à zéro) */
function canUlt(run, i = 0) {
  const h = run.party[i];
  return !!(h && !h.ko && h.profile.ultime && run.combat && !run.over && !(h.cd > 0));
}

/** Cible par défaut d'une capacité : allié le plus blessé, ou l'ennemi visé. */
function defaultTarget(run, i, kind) {
  if (kind === 'ennemi') { fixTarget(run.combat); return run.combat.target; }
  const team = run.party.map((h, j) => ({ h, j })).filter(x => !x.h.ko);
  if (kind === 'allie_autre') { const o = team.filter(x => x.j !== i); if (o.length) return o.reduce((a, b) => (b.h.hp / b.h.maxHp < a.h.hp / a.h.maxHp ? b : a)).j; }
  return team.reduce((a, b) => (b.h.hp / b.h.maxHp < a.h.hp / a.h.maxHp ? b : a)).j;
}

// Ce que fait chaque type de capacité. u : capacité, h : héros, i : son rang, t : cible (rang)
const CAPACITES = {
  plongee: (run, h, i, u) => { addBuff(run, h, 'plongee', { val: byLevel(u.n, h.profile.level) || 1 }); return {}; },
  indices: (run, h, i, u) => ({ reveal: { mode: u.mode, n: byLevel(u.n, h.profile.level) || 2 } }),
  infusion_nature: (run, h, i, u, t) => { addBuff(run, run.party[t], 'infusion_nature'); return { ally: t }; },
  feu_follet: (run, h) => { addBuff(run, h, 'feu_follet'); return {}; },
  assaut_ardent: (run, h) => { addBuff(run, h, 'assaut_ardent'); return {}; },
  pillage: (run, h) => { addBuff(run, h, 'pillage'); return { buff: randomBuff(run, h) }; },
  buster: (run, h, i, u) => { addBuff(run, h, 'buster', { val: byLevel(u.pct, h.profile.level), charges: 0 }); return {}; },
  bombardement: (run, h, i, u) => { addBuff(run, h, 'bombardement', { val: byLevel(u.pct, h.profile.level) }); return {}; },
  point_de_mire: (run, h, i) => { for (const e of aliveEnemies(run.combat)) e.forced = i; addBuff(run, h, 'point_de_mire'); return {}; },
  encouragements: (run, h, i, u, t) => { addBuff(run, h, 'encouragements', { val: t }); return { ally: t }; },
  frappes_martiales: (run, h, i, u) => { addBuff(run, h, 'frappes_martiales', { val: byLevel(u.pct, h.profile.level), charges: 0 }); return {}; },
  grand_menage: (run, h, i, u, t) => { const a = run.party[t]; const n = debuffCount(a); a.buffs = a.buffs.filter(b => !(BUFFS[b.id] && BUFFS[b.id].malus)); return { ally: t, cleaned: n }; },
  defi_chevalier: (run, h) => { addBuff(run, h, 'defi'); return {}; },
  malice: (run, h) => { addBuff(run, h, 'malice'); return {}; },
  metamorphose: (run, h, i, u, t) => {
    const a = run.party[t];
    addBuff(run, h, 'metamorphose', { val: t });
    // copie aussi les bonus et malus (sauf ceux qui se chargent)
    for (const b of a.buffs || []) if (!['buster', 'frappes_martiales'].includes(b.id) && !hasBuff(h, b.id)) h.buffs.push({ ...b });
    return { ally: t };
  },
  rythme: (run, h, i, u) => { addBuff(run, h, 'rythme', { val: byLevel(u.pct, h.profile.level) }); return {}; },
  serenade: run => ({ buffs: alive(run).map(x => randomBuff(run, x)) }),
  charme: (run, h, i, u, t) => { inflict(run, h, run.combat.enemies[t], 'charme', { src: i }); return { enemy: t }; },
  prison_glace: (run, h, i, u, t) => { inflict(run, h, run.combat.enemies[t], 'prison'); return { enemy: t }; },
  deluge: (run, h, i, u) => {
    const lv = h.profile.level;
    addBuff(run, h, 'deluge', { tours: byLevel(u.tours, lv) });
    addBuff(run, h, 'cible', { tours: byLevel(u.malus, lv) });
    addBuff(run, h, 'expose', { tours: byLevel(u.malus, lv) });
    return {};
  },
  pleine_charge: (run, h) => { addBuff(run, h, 'pleine_charge'); h.pleineCharge = true; return {}; },
  rappel: (run, h) => { addBuff(run, h, 'rappel'); return {}; },
  maitre_armes: (run, h) => { addBuff(run, h, 'maitre_armes'); return {}; },
  mixture: (run, h, i, u, t, kind) => {
    if (kind === 'ennemi') return { enemy: t, debuff: randomDebuff(run, h, run.combat.enemies[t]) };
    return { ally: t, buff: randomBuff(run, run.party[t]) };
  },
  hibernation: (run, h) => { h.shield = (h.shield || 0) + shieldOf(h) * 2; addBuff(run, h, 'defense'); addBuff(run, h, 'crash'); return { shield: shieldOf(h) * 2 }; },
  coup_de_des: (run, h) => {
    if (h.hp < h.maxHp / 2) { const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * 0.25)); return { heal: h.hp - b }; }
    if (!h.shield) { h.shield = shieldOf(h); return { shield: h.shield }; }
    return { buff: randomBuff(run, h) };
  },
  neuf_vies: (run, h) => { addBuff(run, h, 'chat_chanceux'); return {}; },
  infusion_magique: (run, h) => { addBuff(run, h, 'infusion_magique'); return {}; },
  braver_flammes: (run, h) => { h.buffs = h.buffs.filter(b => !(BUFFS[b.id] && BUFFS[b.id].malus)); addBuff(run, h, 'defense'); return {}; },
  cadeau: (run, h, i, u, t) => ({ ally: t, buff: randomBuff(run, run.party[t]) }),
  lapin: (run, h) => { addBuff(run, h, 'lapin'); return {}; },
  boutique: (run, h, i) => { openFuwagi(run, i); return { shop: true }; },
  frenesie: (run, h, i, u) => { addBuff(run, h, 'frenesie', { val: byLevel(u.pct, h.profile.level) }); return {}; },
  reconnaissance: (run, h) => { addBuff(run, h, 'cible'); addBuff(run, h, 'reconnaissance'); return {}; },
  rage_dragon: (run, h) => { addBuff(run, h, 'rage'); return {}; },
  coriace: (run, h) => { addBuff(run, h, 'defense'); addBuff(run, h, 'cible'); return {}; },
  tours_spectraux: (run, h, i, u, t) => { addBuff(run, run.party[t], 'spectral'); return { ally: t }; },
  // Manœuvre éclair : échange de place tout de suite (pas à la fin du tour)
  manoeuvre: (run, h, i, u, t) => { if (hasBuff(h, 'entrave') || hasBuff(run.party[t], 'entrave')) return { ally: t, blocked: true }; swapNow(run, i, t); cancelMove(run, i); cancelMove(run, t); return { ally: t, moved: true }; },
  shinobi: (run, h) => { addBuff(run, h, 'cache'); return {}; },
  baiser_vampire: (run, h) => { addBuff(run, h, 'vampire'); return {}; },
  flamme_noire: (run, h) => { addBuff(run, h, 'flamme_noire'); return {}; },
  pacte: (run, h, i, u, t) => { addBuff(run, run.party[t], 'pacte'); return { ally: t }; },
  charme_serpent: (run, h) => { addBuff(run, h, 'charme_serpent'); return {}; },
  // Sprinteuse née : avance d'une place (s'il y a quelqu'un devant), puis attaque et précision en hausse
  sprint: (run, h, i) => {
    const ord = order(run);
    const k = ord.indexOf(i);
    let moved = false;
    if (k > 0 && !hasBuff(h, 'entrave') && !hasBuff(run.party[ord[k - 1]], 'entrave')) moved = swapNow(run, i, ord[k - 1]);
    addBuff(run, h, 'sprint');
    return { moved };
  },
  equilibre: (run, h) => { const yin = hasBuff(h, 'yang'); removeBuff(h, 'yin'); removeBuff(h, 'yang'); addBuff(run, h, yin ? 'yin' : 'yang'); return { stance: yin ? 'yin' : 'yang' }; },
  grace_ange: (run, h, i, u, t) => { const a = run.party[t]; const s = Math.round(a.maxHp * 0.5 * (1 - a.hp / a.maxHp)) + shieldOf(a); a.shield = (a.shield || 0) + s; return { ally: t, shield: s }; },
};

/* ------------------------------- Fragments et boutiques ------------------------------- */
const priceMul = run => (has(run, 'midas_favor') ? 0.7 : 1);
const fuwagiPrice = run => Math.round(VAL.prixFuwagi * priceMul(run));
const relicPrice = (run, id) => Math.round((RELICS[id] && RELICS[id].rare ? VAL.prixRare : VAL.prixObjet) * priceMul(run));
function gainFragments(run, n) { run.fragments = Math.max(0, (run.fragments || 0) + Math.round(n)); return Math.round(n); }

// Boutique ambulante (Fuwagi) : la fenêtre s'ouvre pendant le combat, on achète en fragments
function openFuwagi(run, i) { run.combat.fuwagi = { hero: i, bought: [] }; }
function closeFuwagi(run) { if (run.combat) run.combat.fuwagi = null; return true; }

/**
 * Acheter un objet de Fuwagi (boutique ouverte). target : rang de l'allié (potions, plume) ou de
 * l'ennemi (bombe) ; sinon la cible par défaut. Renvoie ce qui s'est passé, ou null.
 */
function buyFuwagi(run, id, target = null) {
  const c = run.combat;
  if (!c || !c.fuwagi) return null;
  const item = FUWAGI.find(x => x.id === id);
  const price = fuwagiPrice(run);
  if (!item || (run.fragments || 0) < price) return null;
  const i = c.fuwagi.hero;
  const out = { item: id, price };
  const ally = t => (run.party[t] && !run.party[t].ko ? t : defaultTarget(run, i, 'allie'));
  if (id === 'epee') addBuff(run, run.party[ally(target)], 'epee_aventurier'), out.ally = ally(target);
  else if (id === 'bouclier') addBuff(run, run.party[ally(target)], 'bouclier_aventurier'), out.ally = ally(target);
  else if (id === 'bombe') { const t = c.enemies[target] && c.enemies[target].hp > 0 ? target : (fixTarget(c), c.target); addBuff(run, c.enemies[t], 'bombe'); out.enemy = t; }
  else if (id === 'potion') { const t = ally(target), h = run.party[t]; const b = h.hp; h.hp = Math.min(h.maxHp, h.hp + 75); out.heal = h.hp - b; out.ally = t; }
  else if (id === 'potion_bouclier') { const t = ally(target); run.party[t].shield = (run.party[t].shield || 0) + 100; out.shield = 100; out.ally = t; }
  else if (id === 'paix') { const t = ally(target); c.peace = t; out.ally = t; }
  else if (id === 'phenix') {
    const t = run.party[target] && run.party[target].ko && !run.party[target].away ? target : run.party.findIndex(x => x.ko && !x.away);
    if (t < 0) return null;
    const x = run.party[t]; x.ko = false; x.hp = Math.max(1, Math.round(x.maxHp * 0.2)); out.ally = t; out.revive = true;
  }
  run.fragments -= price;
  c.fuwagi.bought.push(id);
  return out;
}

// Atelier (station d'artisanat du Nexus) : objets et soins contre des fragments
function openShop(run) {
  const n = 3 + (has(run, 'wise_wolf_pouch') ? 2 : 0) - (mod(run, 'crafting_fewer_artifacts') ? 1 : 0);
  const free = Object.keys(RELICS).filter(id => !has(run, id));
  const items = [];
  while (items.length < n && free.length) items.push(free.splice(Math.floor(roll(run) * free.length) % free.length, 1)[0]);
  run.shop = { items: items.map(id => ({ id, price: relicPrice(run, id), sold: false })), heal: Math.round(VAL.prixSoin * priceMul(run)) };
}
/** Acheter un objet de l'atelier pour un héros. */
function buyShop(run, id, heroIdx) {
  const sh = run.shop;
  const it = sh && sh.items.find(x => x.id === id && !x.sold);
  if (!it || (run.fragments || 0) < it.price || !canHold(run, +heroIdx, id)) return false;
  run.fragments -= it.price;
  it.sold = true;
  giveRelic(run, +heroIdx, id);
  return true;
}
/** Soigner un héros de 20 % de ses PV à l'atelier. */
function healShop(run, heroIdx) {
  const sh = run.shop;
  const h = run.party[+heroIdx];
  if (!sh || !h || h.ko || h.hp >= h.maxHp || (run.fragments || 0) < sh.heal) return false;
  run.fragments -= sh.heal;
  h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * 0.2));
  return true;
}
function closeShop(run) { run.shop = null; return true; }

// Un objet donné à un héros (récompense ou atelier)
function giveRelic(run, to, id) {
  const h = run.party[to];
  h.items = (h.items || []).concat(id);
  // Montre scellée : la recharge en cours raccourcit aussi ; Faveur noble : des fragments tout de suite
  if (id === 'sealed_watch') h.cd = Math.max(0, (h.cd || 0) - 2);
  if (id === 'noble_favour') gainFragments(run, 150);
}

/**
 * Utiliser la capacité d'un héros (comme dans le Nexus, à tout moment du combat, puis recharge).
 *   target : rang de l'allié ou de l'ennemi visé (sinon la cible par défaut)
 * Renvoie { hero, type, ... } ou null.
 */
function useUlt(run, i = 0, target = null) {
  if (!canUlt(run, i)) return null;
  const h = run.party[i];
  const u = h.profile.ultime;
  const fn = CAPACITES[u.type];
  if (!fn) return null;
  // cible : « mixture » peut viser un allié ou un ennemi
  let kind = u.cible || (u.type === 'mixture' ? 'ennemi' : '');
  if (u.type === 'mixture' && target && target.kind) kind = target.kind === 'allie' ? 'allie' : 'ennemi';
  let t = target && typeof target === 'object' ? target.i : target;
  if (kind === 'allie' && !(run.party[t] && !run.party[t].ko)) t = defaultTarget(run, i, u.type === 'metamorphose' || u.type === 'manoeuvre' || u.type === 'encouragements' ? 'allie_autre' : 'allie');
  if (kind === 'ennemi' && !(run.combat.enemies[t] && run.combat.enemies[t].hp > 0)) t = defaultTarget(run, i, 'ennemi');
  const r = fn(run, h, i, u, t, kind) || {};
  if (heldBy(run, h, 'ruler_piece')) r.rulerBuff = randomBuff(run, h);
  if (r.reveal) run.combat.reveal.push(r.reveal);
  h.cd = abilityCooldown(h.profile, h.items);
  run.stats.ults = (run.stats.ults || 0) + 1;
  return { hero: i, type: u.type, name: u.nom, ...r };
}

/* -------------------------------------- Indices -------------------------------------- */
const mainTitleOf = info => { const t = (info && info.titles) || {}; return String(t.fr || t.english || t.romaji || '').trim(); };

/**
 * Indices d'une capacité (Encyclopédie, Détective de génie, Coup d'œil au chat) ou de la Loupe,
 * pour l'extrait en cours. rand : tirage [0, 1). Renvoie des textes courts.
 */
function revealHints(mode, n, info, rand = Math.random) {
  const title = mainTitleOf(info);
  const letters = title.replace(/\s+/g, '');
  const th = (info && info.theme) || {};
  const out = [];
  if (mode === 'longueur') { if (letters) out.push(`📏 ${letters.length} lettres`); return out; }
  if (mode === 'encyclopedie') {
    if (info && info.year) out.push(`📜 ${info.year}`);
    if (th.type) out.push(`🎵 ${th.type === 'ED' ? 'Ending' : 'Opening'}${th.seq ? ' ' + th.seq : ''}`);
    const art = (th.artists || []).map(a => a.name).filter(Boolean);
    if (art.length) out.push(`🎤 ${art.slice(0, 2).join(', ')}`);
    return out;
  }
  if (mode === 'detective') {
    if (!title) return out;
    const idx = [...title].map((ch, k) => (/\s/.test(ch) ? -1 : k)).filter(k => k >= 0);
    const show = new Set();
    while (show.size < Math.min(+n || 2, idx.length)) {
      let k = Math.floor(rand() * idx.length) % idx.length;
      while (show.has(idx[k])) k = (k + 1) % idx.length;
      show.add(idx[k]);
    }
    out.push(`🔍 ${[...title].map((ch, k) => (/\s/.test(ch) ? ' ' : show.has(k) ? ch.toUpperCase() : '_')).join('')}`);
    return out;
  }
  if (mode === 'chat') {
    // le chat : des indices, dont un faux de temps en temps
    const fake = rand() < 0.5;
    const alpha = 'ABCDEFGHIJKLMNOPRSTUY';
    if (title) out.push(`💬 « Ça commence par ${fake ? alpha[Math.floor(rand() * alpha.length)] : title[0].toUpperCase()} »`);
    if (info && info.year) out.push(`💬 « C'est de ${fake && rand() < 0.5 ? info.year + (rand() < 0.5 ? -2 : 3) : info.year} »`);
    if (info && (info.genres || []).length) out.push(`💬 « Genre : ${info.genres[Math.floor(rand() * info.genres.length)]} »`);
    if (letters) out.push(`💬 « ${letters.length + (fake && rand() < 0.4 ? 2 : 0)} lettres »`);
    return out;
  }
  return out;
}

/** Indices à montrer au début d'un extrait : Loupe de détective, capacités utilisées avant lui. */
function clipHints(run, info, rand = Math.random) {
  const out = [];
  if (has(run, 'detective_loupe')) out.push(...revealHints('longueur', 0, info, rand));
  const c = run.combat;
  if (c && c.reveal && c.reveal.length) {
    for (const r of c.reveal.splice(0)) out.push(...revealHints(r.mode, r.n, info, rand));
  }
  return [...new Set(out)];
}

/** Plongée : au premier extrait qui suit, des bonus de genre pour ses genres (n au plus). */
function applyDive(run, genres) {
  for (const h of alive(run)) {
    const b = buffOf(h, 'plongee');
    if (!b) continue;
    removeBuff(h, 'plongee');
    for (const g of (genres || []).slice(0, +b.val || 1)) addBuff(run, h, 'genre', { genre: g });
  }
}

/* ------------------------------------ Fin de combat ------------------------------------ */
function win(run) {
  const c = run.combat;
  const kind = c.kind;
  run.stats.defeated += c.enemies.length;
  run.combat = null;
  if (c.ring != null) endRing(run);
  for (const h of run.party) {
    // les bonus et malus s'arrêtent avec le combat ; le Bocal d'énergie garde son bouclier
    h.buffs = [];
    h.streak = 0;
    if (!h.ko && heldBy(run, h, 'sugoi_bun') && h.hp < h.maxHp / 2) h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * 0.1));
    if (!heldBy(run, h, 'energy_jar')) h.shield = 0;
  }
  // fragments de la victoire (Bracelet de prime : +50 %)
  const frag = gainFragments(run, (VAL.fragments[kind] || VAL.fragments.combat) * (has(run, 'bounty_bracelet') ? 1.5 : 1));
  if (kind === 'ring') { run.score += 80; run.reward = { from: 'ring', relics: relicChoices(run, false, 2), heal: 0, fragments: frag, text: `${heroName(run.party[c.ring])} remporte le combat sur le ring !` }; }
  else if (kind === 'turf') { run.score += 120; run.reward = { from: 'combat', relics: relicChoices(run, true), heal: 0, fragments: frag, text: 'Les quatre noyaux du type louche sont tombés : son butin est à vous.' }; }
  else if (kind === 'elite') { run.stats.elites++; run.score += 150; run.reward = { from: 'elite', relics: relicChoices(run, true), heal: 0, fragments: frag }; }
  else if (kind === 'boss') {
    run.stats.bosses++;
    run.score += Math.round(400 * run.floor * ((RATINGS[run.rating] || RATINGS.facile).score));
    run.cleared = (run.cleared || 0) + 1;
    // Standard : l'étage est fini ; Infini : on passe à l'étage suivant (taxe, soin ou objet gardé)
    if (run.mode === 'standard') { run.over = true; run.won = true; return; }
    if (run.mode === 'infini') { openNextFloor(run); return; }
    if (run.floor >= FLOORS) { run.over = true; run.won = true; return; }
    run.reward = { from: 'boss', relics: relicChoices(run, true), heal: 0.5, next: true, fragments: frag };
  } else {
    run.score += 50;
    if (roll(run) < 0.5) run.reward = { from: 'combat', relics: relicChoices(run, false, mod(run, 'fewer_combat_reward_artifacts') ? 2 : 3), heal: 0, fragments: frag };
    else run.reward = { from: 'combat', relics: [], heal: 0.15, fragments: frag };
  }
}

/** Ce héros peut-il recevoir cet objet ? (debout, de la place, pas déjà le même) */
function canHold(run, i, id) {
  const h = run.party[i];
  return !!h && !h.ko && (h.items || []).length < maxItems(run) && !(h.items || []).includes(id);
}

// Fin d'étage : les objets trouvés sont rendus
function dropItems(run) {
  for (const h of run.party) { h.items = (h.native || []).slice(); h.jar = false; h.shield = 0; }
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
  if (to >= 0 && canHold(run, to, relicId)) giveRelic(run, to, relicId);
  return true;
}

function closeEvent(run) { if (run.event && run.event.kind === 'evt') return chooseEvent(run, 'ok'); run.event = null; return true; }

// Infini : écran d'étage suivant
function openNextFloor(run) {
  run.combat = null;
  run.nextFloor = { taxe: Math.floor((run.fragments || 0) * INFINI.taxe), picks: run.party.map(() => null) };
}
/**
 * Infini : passer à l'étage suivant. picks[i] : 'soin' (soigne le héros de 20 %, le relève s'il
 * était KO) ou l'id d'un objet qu'il garde ; ses autres objets sont perdus. La moitié des fragments part.
 */
function goNextFloor(run, picks = []) {
  const nf = run.nextFloor;
  if (!nf) return false;
  run.fragments = Math.max(0, (run.fragments || 0) - nf.taxe);
  run.party.forEach((h, i) => {
    const p = picks[i];
    const keep = p && p !== 'soin' && (h.items || []).includes(p) ? [p] : [];
    h.items = [...new Set([...(h.native || []), ...keep])];
    h.jar = false;
    h.shield = 0;
    h.buffs = [];
    if (p === 'soin') {
      if (h.ko) { h.ko = false; h.hp = 0; }
      h.hp = Math.min(h.maxHp, h.hp + Math.round(h.maxHp * INFINI.soin));
    }
  });
  run.nextFloor = null;
  nextFloor(run);
  return true;
}

function nextFloor(run) {
  run.floor++;
  if (run.mode !== 'ancien') run.mods = floorMods(run.floor);
  run.map = makeMap(run.floor, xrng((run.seed + run.floor * 7919) >>> 0));
  run.pos = { row: 0, lane: MID };
  run.visited.push(`${run.floor}:0:${MID}`);
}

function progress(run) {
  return { floor: run.floor, row: run.pos ? run.pos.row : -1, rows: ROWS };
}

/** Records et déblocages d'un joueur en fin de partie. */
function finish(meta, run) {
  const m = { bestScore: 0, bestFloor: 1, runs: 0, wins: 0, bosses: 0, ...(meta || {}) };
  m.runs++;
  m.bosses += (run.stats && run.stats.bosses) || 0;
  if (run.won) {
    m.wins++;
    if ((run.party || []).length >= MAX_PARTY) m.fullWins = (m.fullWins || 0) + 1; // succès « Toute la troupe »
  }
  if (run.room) m.roomRuns = (m.roomRuns || 0) + 1;
  m.bestScore = Math.max(m.bestScore, run.score);
  // la tour : finir un étage débloque le suivant, dans cette difficulté et les plus faciles
  if (run.mode && run.mode !== 'ancien' && run.cleared > 0) {
    const top = (run.startFloor || 1) + run.cleared; // premier étage pas encore fini
    m.tower = { ...(m.tower || {}) };
    const r = RATING_ORDER.indexOf(run.rating);
    for (let k = 0; k <= Math.max(0, r); k++) m.tower[RATING_ORDER[k]] = Math.max(towerFloor(m, RATING_ORDER[k]), top);
    m.bestFloor = Math.max(m.bestFloor, top - 1);
  } else if (run.mode === 'ancien' || !run.mode) {
    m.bestFloor = Math.max(m.bestFloor, run.won ? FLOORS + 1 : run.floor);
  }
  return m;
}

// Animé déjà joué dans la partie : pas deux fois le même
function useAnime(run, id) { if (!run.used.includes(id)) run.used.push(id); if (run.used.length > 400) run.used.shift(); }

module.exports = {
  FLOORS, ROWS, LANES, BASE_DURATION, MAX_PARTY, MAX_ITEMS, VAL, RATINGS, RATING_ORDER, FLOOR_MODS, INFINI, floorMods, towerFloor, maxItems, goNextFloor, songLevel, canHold, heldBy, RELICS, FUWAGI, BUFFS, ENEMY_TYPES, BOSSES, TRAITS, ROOMS,
  BASE_PROFILE, CAPACITES, hpOf, damageMultiplier, baseDamage, dodgeChance, critChance, heroStats, heroView, abilityCooldown, byLevel,
  makeHero, migrate, makeMap, nextRooms, roomAt, newRun, makeEnemy, makeEnemies, combatLevel, duration,
  enter, relicChoices, resolveTurn, activeHero, setTarget, canUlt, useUlt, defaultTarget, revealHints, clipHints, applyDive,
  addBuff, buffOf, hasBuff, order, refreshAims, requestMove, cancelMove, openShop, buyShop, healShop, closeShop, buyFuwagi, closeFuwagi, fuwagiPrice, relicPrice, takeReward, closeEvent, EVENTS, startEvent, chooseEvent, setGiftQuestions, eventPool, ZONE_GENRES, nextFloor, progress, finish, useAnime, has, alive, charOf, charTaken,
};
})();
