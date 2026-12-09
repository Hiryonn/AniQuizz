// Génère src/stats-personnages.js : stats d'Expédition calquées sur le Nexus d'AnimeMusicQuiz.
//   node scripts/amq/stats-amq.js
//
// Sources (relevées dans AMQ, voir scripts/amq/) :
//   amq-nexus-inn.json    : stats de base, genres, capacité et recharge de chaque tenue jouable du Nexus
//   amq-nexus-textes.json : textes du jeu (objets, buffs et malus, capacités)
// Les 30 personnages d'AniQuizz absents du Nexus n'ont pas de stats dans AMQ : leurs fiches sont
// créées ici, sur la même échelle (5 stats, environ 1 500 points) et avec des capacités d'AMQ.
'use strict';
const fs = require('fs');
const path = require('path');

const INN = require('./amq-nexus-inn.json');
// Anciennes fiches d'AniQuizz (avant AMQ) : seulement pour placer les 30 personnages créés
const OLD = require('./anciennes-stats-aniquizz.js');

// Niveaux auxquels les 2e et 3e genres forts se débloquent (wiki AMQ ; 20 et 40 par défaut)
const PALIERS = {
  akira: [5, 25], chika: [5, 25], katsu: [5, 25], riku: [5, 25], fuwagi: [5, 25], haruki: [5, 25],
  asuka: [5, 25], yumemi: [5, 25], yukari: [5, 25], yuki: [5, 25],
  hikari: [21, 41], marine: [21, 41], komugi: [21, 41], miyu: [21, 41], noel: [21, 41], kyouko: [21, 41],
  kuriko: [21, 41], ritsu: [21, 41], mizuki: [21, 41], shiina: [21, 41],
};

// Capacités d'AMQ : nom français, type d'effet (src/expedition.js, CAPACITES) et réglages par niveau
// ([niveau 1, niveau 20, niveau 40]). cible : allie | ennemi (sinon le héros lui-même).
const CAPA = {
  HibikiStandard: { nom: 'Plongée', type: 'plongee', n: [1, 2, 3] },
  HonokaStandard: { nom: 'Encyclopédie', type: 'indices', mode: 'encyclopedie' },
  HonokaDruid: { nom: 'Infusion de la nature', type: 'infusion_nature', cible: 'allie' },
  KomugiStandard: { nom: 'Feu follet', type: 'feu_follet' },
  KomugiTribalSorcerer: { nom: 'Assaut ardent', type: 'assaut_ardent' },
  KomugiPirate: { nom: 'Pillage', type: 'pillage' },
  MiyuStandard: { nom: 'Buster', type: 'buster', pct: [0.15, 0.2, 0.25] },
  MiyuValkyrie: { nom: 'Bombardement magique', type: 'bombardement', pct: [0.4, 0.5, 0.6] },
  ShiinaStandard: { nom: 'Point de mire', type: 'point_de_mire' },
  ShiinaCheerleader: { nom: 'Encouragements !', type: 'encouragements', cible: 'allie' },
  NoelStandard: { nom: 'Détective de génie', type: 'indices', mode: 'detective', n: [2, 3, 4] },
  NoelBrawler: { nom: 'Frappes martiales', type: 'frappes_martiales', pct: [0.15, 0.25, 0.35] },
  KyoukoStandard: { nom: 'Grand ménage', type: 'grand_menage', cible: 'allie' },
  KyoukoKnight: { nom: 'Défi du chevalier', type: 'defi_chevalier' },
  KurikoStandard: { nom: 'Malice de sorcière', type: 'malice' },
  KurikoSorceress: { nom: 'Chat aux mille visages', type: 'metamorphose', cible: 'allie' },
  RitsuStandard: { nom: 'Dans le rythme', type: 'rythme', pct: [0.2, 0.25, 0.35] },
  RitsuBard: { nom: 'Sérénade du barde', type: 'serenade' },
  MizukiStandard: { nom: 'Charme du renard', type: 'charme', cible: 'ennemi' },
  MizukiHighPriest: { nom: 'Prison de glace', type: 'prison_glace', cible: 'ennemi' },
  MarineStandard: { nom: 'Déluge de tirs', type: 'deluge', tours: [4, 6, 8], malus: [12, 10, 8] },
  MarineBuccaneer: { nom: 'Pleine charge', type: 'pleine_charge' },
  AkiraStandard: { nom: 'Rappel', type: 'rappel' },
  AlisaStandard: { nom: "Maître d'armes", type: 'maitre_armes' },
  ChikaStandard: { nom: 'Mixture douteuse', type: 'mixture' },
  YumemiStandard: { nom: 'Hibernation', type: 'hibernation' },
  KatsuStandard: { nom: 'Coup de dés', type: 'coup_de_des' },
  YukariStandard: { nom: 'Neuf vies', type: 'neuf_vies' },
  HikariScholar: { nom: 'Infusion magique', type: 'infusion_magique' },
  HikariFireman: { nom: 'Braver les flammes', type: 'braver_flammes' },
  RikuStandard: { nom: 'Coup d\'œil au chat', type: 'indices', mode: 'chat' },
  YukiStandard: { nom: 'Cadeau', type: 'cadeau', cible: 'allie' },
  FuwagiStandard: { nom: 'Lapin porte-malheur', type: 'lapin' },
  FuwagiTravelingMerchant: { nom: 'Boutique ambulante', type: 'boutique' },
  HarukiStandard: { nom: 'Frénésie sauvage', type: 'frenesie', pct: [0.4, 0.5, 0.6] },
  AsukaStandard: { nom: 'Reconnaissance en force', type: 'reconnaissance' },
  FiraStandard: { nom: 'Rage du dragon', type: 'rage_dragon' },
  NaomiStandard: { nom: 'Coriace', type: 'coriace' },
  KumikoStandard: { nom: 'Tours spectraux', type: 'tours_spectraux', cible: 'allie' },
  SachikoStandard: { nom: 'Manœuvre éclair', type: 'manoeuvre', cible: 'allie' },
  KasumiStandard: { nom: 'Shinobi', type: 'shinobi' },
  LilithStandard: { nom: 'Baiser du vampire', type: 'baiser_vampire' },
  MaoStandard: { nom: 'Frappe de la flamme noire', type: 'flamme_noire' },
  MaoDemonLord: { nom: 'Pacte des ténèbres', type: 'pacte', cible: 'allie' },
  AkaneStandard: { nom: 'Charme du serpent', type: 'charme_serpent' },
  EtsukoStandard: { nom: 'Sprinteuse née', type: 'sprint' },
  YinYanStandard: { nom: 'Équilibre des forces', type: 'equilibre' },
  SeraStandard: { nom: "Grâce de l'ange", type: 'grace_ange', cible: 'allie' },
};
// Descriptions françaises (traduites des textes d'AMQ)
const DESC = {
  plongee: 'Gagne un bonus de genre pour {n} des genres de l\'extrait en cours : plus de dégâts sur ces genres.',
  indices_encyclopedie: "Révèle des infos sur l'extrait en cours : année, type de générique et artiste.",
  indices_detective: "Révèle la longueur de la réponse et {n} de ses lettres.",
  indices_chat: 'Le chat souffle plein d\'indices… pas toujours justes.',
  infusion_nature: "Un allié gagne de l'attaque ; la prochaine attaque qu'il reçoit fait moins de dégâts et consomme le bonus.",
  feu_follet: 'Toutes tes attaques infligent un malus au hasard.',
  assaut_ardent: 'Précision en hausse et tes attaques infligent Virus ; rater une attaque te l\'inflige à toi.',
  pillage: 'Gagne un bonus au hasard ; si ta prochaine attaque touche, tu voles des fragments.',
  buster: "Se charge pendant le tour des alliés : +{pct} % de dégâts sur ta prochaine attaque par tour chargé. Subir des dégâts l'interrompt.",
  bombardement: 'Ta prochaine attaque touche tous les ennemis, à {pct} % de sa force.',
  point_de_mire: 'Toutes les attaques ennemies prévues visent ce héros.',
  encouragements: "Tes bonnes réponses renforcent énormément les stats d'un allié au lieu d'attaquer.",
  frappes_martiales: "Chaque attaque réussie d'affilée ajoute +{pct} % de dégâts, jusqu'à une attaque ratée.",
  grand_menage: "Retire tous les malus d'un allié.",
  defi_chevalier: 'Toutes les nouvelles attaques ennemies visent ce héros.',
  malice: 'Ta prochaine attaque ensorcelle la cible : Crash, Virus ou Brèche au hasard à chaque tour.',
  metamorphose: "Prend l'apparence d'un allié pendant un tour : ses stats, ses objets, ses bonus et malus.",
  rythme: "+{pct} % d'attaque et d'esquive, jusqu'à une attaque ratée ou une esquive manquée.",
  serenade: 'Toute l\'équipe gagne un bonus au hasard.',
  charme: "Charme l'ennemi ciblé : il ne vise plus que ce héros et fait 30 % de dégâts en moins.",
  prison_glace: "L'ennemi ciblé perd toutes ses actions pendant quelques tours, mais subit beaucoup moins de dégâts.",
  deluge: 'Attaque et précision en hausse ({tours} tours), mais ce héros devient Ciblé et Exposé ({malus} tours).',
  pleine_charge: 'Prochaine attaque : dégâts doublés, puis Crash à la fin du tour.',
  rappel: 'Ta prochaine attaque inflige Rappel : ta frappe suivante sur cet ennemi sera un coup critique.',
  maitre_armes: 'Renforce l\'effet de tous tes objets offensifs.',
  mixture: 'Un bonus au hasard à un allié, ou un malus au hasard à l\'ennemi ciblé.',
  hibernation: 'Gagne un bouclier et un bonus de défense, mais subit Crash.',
  coup_de_des: 'Un bonus, un bouclier ou un soin, selon la situation.',
  neuf_vies: "La prochaine attaque reçue ne fait aucun dégât, mais inflige un malus au hasard.",
  infusion_magique: "Chaque attaque réussie donne un bonus au hasard, jusqu'à une attaque ratée.",
  braver_flammes: 'Retire tous tes malus et gagne un bonus de défense.',
  cadeau: 'Un allié gagne un bonus au hasard.',
  lapin: "Esquive fortement augmentée, mais les ennemis te visent plus souvent.",
  boutique: 'Ouvre la boutique ambulante : dépense des fragments en objets pour l\'équipe.',
  frenesie: 'Attaque +{pct} %, mais défense et esquive divisées par deux.',
  reconnaissance: 'Devient Ciblé et gagne Reconnaissance : esquive en hausse, tes attaques infligent Brèche.',
  rage_dragon: 'Quand ce héros est touché, son attaque augmente de 50 %.',
  coriace: 'Bonus de défense, et ce héros devient Ciblé.',
  tours_spectraux: "Les attaques sur un allié ne font aucun dégât ce tour ; si l'équipe rate l'extrait suivant, il les subit.",
  manoeuvre: 'Échange tout de suite sa place avec un allié.',
  shinobi: 'Devient caché : impossible à cibler, et la prochaine attaque fait plus de dégâts.',
  baiser_vampire: 'Soigne ce héros si sa prochaine attaque achève un ennemi.',
  flamme_noire: 'Prochaine attaque plus forte ; si elle rate, deux malus au hasard.',
  pacte: "Un allié fait plus de dégâts et revient à la vie s'il tombe ; il devra alors voir un personnage tomber avant la fin du pacte, ou il retombe.",
  charme_serpent: 'Tes attaques charment leur cible.',
  sprint: 'Avance d\'une place dans l\'équipe (s\'il y a quelqu\'un devant), puis bonus d\'attaque et de précision.',
  equilibre: 'Alterne Force du Yang (défense en hausse, attaque en baisse) et Force du Yin (attaque en hausse, défense en baisse).',
  grace_ange: 'Un bouclier sur un allié, d\'autant plus fort qu\'il a peu de PV.',
};
const SAISONS = { Winter: 'winter', Spring: 'spring', Summer: 'summer', Fall: 'fall' };

// AMQ : 30 personnages d'AniQuizz hors du Nexus. Stats (Constitution, Défense, Esquive, Attaque,
// Précision) sur l'échelle d'AMQ, calculées à partir de leurs anciennes forces relatives (voir
// creerStats), et une capacité d'AMQ (même type d'effet et même recharge que l'avatar qui l'a).
const CREES = {
  alexandra: { nom: "Baguette d'étoile", comme: 'RitsuBard' },
  arai: { nom: 'Tir au but', comme: 'MarineBuccaneer' },
  asahi: { nom: 'Aube', comme: 'EtsukoStandard' },
  ayu: { nom: 'Second souffle', comme: 'KatsuStandard' },
  eksu: { nom: 'Mur du son', comme: 'KyoukoKnight' },
  elika: { nom: 'Lame noire', comme: 'MaoStandard' },
  emiri: { nom: 'Déduction', comme: 'HonokaStandard' },
  fukami: { nom: 'Note juste', comme: 'AkiraStandard' },
  hanabi: { nom: 'Bouquet final', comme: 'MiyuValkyrie' },
  hinase: { nom: 'Coup droit', comme: 'NoelBrawler' },
  ichika: { nom: 'Bloc défensif', comme: 'NaomiStandard' },
  ignis: { nom: 'Lanterne', comme: 'HikariFireman' },
  kaori: { nom: 'Pas de danse', comme: 'RitsuStandard' },
  kei: { nom: 'Feinte', comme: 'YukariStandard' },
  kiku: { nom: 'Coup de théâtre', comme: 'ChikaStandard' },
  miku: { nom: "Barrière d'étoiles", comme: 'YumemiStandard' },
  mofuji: { nom: 'Câlin', comme: 'YukiStandard' },
  neoko: { nom: 'Surcharge', comme: 'KomugiTribalSorcerer' },
  nyaka: { nom: 'Flair félin', comme: 'RikuStandard' },
  oro: { nom: 'Frisson', comme: 'KomugiStandard' },
  rin: { nom: 'Fou rire', comme: 'MizukiStandard' },
  rinko: { nom: 'Hypothèse', comme: 'NoelStandard' },
  saki: { nom: 'Contre-chant', comme: 'AkaneStandard' },
  shin: { nom: 'Tête dure', comme: 'ShiinaStandard' },
  tetsuro: { nom: "Poing d'acier", comme: 'HarukiStandard' },
  umi: { nom: 'Marée', comme: 'KumikoStandard' },
  victoria: { nom: 'Couronne', comme: 'AlisaStandard' },
  yasuko: { nom: 'Conte de fées', comme: 'HonokaDruid' },
  yua: { nom: 'Déclaration', comme: 'ShiinaCheerleader' },
  yuuna: { nom: 'Champ de force', comme: 'SeraStandard' },
};

const CD = Object.fromEntries(INN.tenues.map(t => [t.file, t.cd]));

function capacite(file, nom) {
  const c = CAPA[file];
  if (!c) throw new Error('Capacité inconnue : ' + file);
  const key = c.type === 'indices' ? `indices_${c.mode}` : c.type;
  const params = Object.fromEntries(Object.entries(c).filter(([k]) => !['nom', 'type', 'cible'].includes(k)));
  const first = v => (Array.isArray(v) ? v[0] : v);
  let desc = DESC[key];
  for (const [k, v] of Object.entries(params)) desc = desc.replace(`{${k}}`, k === 'pct' ? Math.round(first(v) * 100) : first(v));
  return { nom: nom || c.nom, type: c.type, icone: file, cd: CD[file], ...(c.cible ? { cible: c.cible } : {}), ...params, desc };
}

const paliers = c => PALIERS[c] || [20, 40];
const forts = (c, list) => list.map((g, i) => [g, i === 0 ? 1 : paliers(c)[i - 1]]);

// Ancienne fiche AniQuizz -> échelle d'AMQ : chaque stat garde son rang parmi les 64 personnages,
// placé entre le minimum et le maximum relevés dans le Nexus, puis le total ramené à 1 510
// (total moyen des avatars d'AMQ) et arrondi à la dizaine.
function creerStats(c) {
  const o = OLD[c];
  if (!o || o.con == null) throw new Error('Pas d\'ancienne fiche pour ' + c);
  const all = Object.values(OLD).filter(x => x && x.con != null);
  const nexus = INN.tenues.map(t => t.s);
  const out = [];
  ['con', 'def', 'rap', 'atk', 'pre'].forEach((k, i) => {
    const vals = all.map(x => +x[k]).sort((a, b) => a - b);
    const rank = vals.length > 1 ? vals.filter(v => v < +o[k]).length / (vals.length - 1) : 0.5;
    const col = nexus.map(s => s[i]);
    const lo = Math.min(...col), hi = Math.max(...col);
    out.push(lo + rank * (hi - lo));
  });
  const tot = out.reduce((a, b) => a + b, 0);
  const s = out.map(v => Math.max(20, Math.min(500, Math.round((v * 1510) / tot / 10) * 10)));
  return s;
}

const out = {};
for (const t of INN.tenues) {
  const c = t.av;
  out[c] = out[c] || { source: 'amq', tenues: {} };
  const o = t.outfit.replace(/_/g, ' ');
  const fiche = { stats: t.s, forts: forts(c, t.str), faibles: t.weak.slice(), ultime: capacite(t.file) };
  out[c].tenues[o] = fiche;
  // Hikari n'a pas de tenue « standard » dans le Nexus : la tenue d'érudit en tient lieu
  if (c === 'hikari' && o === 'scholar') out[c].tenues.standard = fiche;
  if (t.saisons) out[c].saisons = t.saisons.map(x => SAISONS[x]).filter(Boolean);
}
for (const [c, x] of Object.entries(CREES)) {
  const o = OLD[c];
  const modele = INN.tenues.find(t => t.file === x.comme);
  out[c] = {
    source: 'aniquizz',
    tenues: {
      standard: {
        stats: creerStats(c),
        forts: forts(c, (o.forts || []).map(f => (Array.isArray(f) ? f[0] : f)).slice(0, 3)),
        faibles: (o.faibles || []).slice(0, 2),
        ultime: { ...capacite(x.comme, x.nom), modele: `${modele.av} ${modele.outfit.replace(/_/g, ' ')}` },
      },
    },
  };
}

const head = `// Stats d'Expédition, calquées sur le Nexus d'AnimeMusicQuiz. Fichier généré : node scripts/amq/stats-amq.js
// Pour chaque personnage, une fiche par tenue jouable dans le Nexus (les autres tenues prennent la
// fiche « standard » ; les tenues de saison aussi, avec la saison en premier genre fort).
//   stats : [Constitution, Défense, Esquive, Attaque, Précision], comme dans l'auberge du Nexus
//   forts : [genre, niveau à partir duquel il compte] · faibles : genres
//   ultime : capacité d'AMQ (type d'effet : src/expedition.js, CAPACITES), cd = recharge en tours
//   source : « amq » (relevé dans le jeu) ou « aniquizz » (personnage absent du Nexus, fiche créée)
'use strict';
`;
const body = 'module.exports = {\n' + Object.entries(out).sort(([a], [b]) => a.localeCompare(b))
  .map(([c, x]) => `  ${JSON.stringify(c)}: ${JSON.stringify(x)},`).join('\n') + '\n};\n';
fs.writeFileSync(path.join(__dirname, '..', '..', 'src', 'stats-personnages.js'), head + body);
console.log(Object.keys(out).length, 'personnages');
