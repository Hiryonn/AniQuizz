// Garde-robe d'AniQuizz : personnages, tenues, coloris et points (« notes ») gagnés en jouant.
// Partagé entre le processus principal (achats, points) et la page (affichage).
//
// Les illustrations : assets/personnages/<personnage>/<tenue>/<coloris>.png (ou .webp).
// Tant qu'un fichier manque, le jeu dessine une silhouette (svg() plus bas) aux couleurs du coloris.
// Pour ajouter un coloris ou une tenue : une ligne dans CHARACTERS, puis l'image au bon endroit.
'use strict';
(function () {
  // Prix en notes. La tenue « standard » de base de chaque personnage est offerte.
  const CHARACTERS = {
    hibiki: {
      name: 'Hibiki',
      desc: 'Chanteuse de génériques, toujours une mélodie en tête.',
      outfits: {
        standard: {
          name: 'Standard', price: 0, style: 'standard',
          colors: [
            { id: 'rouge', name: 'Rouge', price: 0, hair: '#e8606c', main: '#d8434f', accent: '#f4f1f2', dark: '#2a2530' },
            { id: 'violet', name: 'Violet', price: 150, hair: '#4f8fe8', main: '#2f5fa6', accent: '#e9f0fb', dark: '#1d2433' },
            { id: 'bleu-canard', name: 'Bleu canard', price: 150, hair: '#8fe3d6', main: '#3e9a8e', accent: '#f1fbf9', dark: '#1f2b2a' },
            { id: 'rose', name: 'Rose', price: 150, hair: '#f6a8c8', main: '#e07aa6', accent: '#fff4f8', dark: '#3a2631' },
            { id: 'violine', name: 'Violine', price: 200, hair: '#9a5ce0', main: '#6f2fb0', accent: '#efe6fb', dark: '#22192f' },
            { id: 'blanc-rouge', name: 'Blanc et rouge', price: 200, hair: '#eef1f5', main: '#a9b2c0', accent: '#ffffff', dark: '#3a3f48' },
            { id: 'jaune', name: 'Jaune', price: 250, hair: '#f2b544', main: '#c9672c', accent: '#fff6e3', dark: '#3a2818' },
            { id: 'noir-blanc', name: 'Noir et blanc', price: 300, hair: '#3a3844', main: '#24222b', accent: '#c8c3d0', dark: '#121116' },
          ],
        },
        street: {
          name: 'Street', price: 400, style: 'street',
          colors: [
            { id: 'rouge', name: 'Rouge', price: 0, hair: '#e8606c', main: '#c94450', accent: '#f4f1f2', dark: '#1e1f26' },
            { id: 'rose', name: 'Rose', price: 200, hair: '#f07ab8', main: '#e0559c', accent: '#fff4fa', dark: '#2b2230' },
            { id: 'bleu-canard', name: 'Bleu canard', price: 200, hair: '#5fd6d0', main: '#2aa9b8', accent: '#f5fdff', dark: '#18262a' },
            { id: 'or', name: 'Or', price: 200, hair: '#d9b48a', main: '#c9b08a', accent: '#6b4e2e', dark: '#2e2619' },
            { id: 'bleu', name: 'Bleu', price: 250, hair: '#5b8fe0', main: '#3b7fcd', accent: '#e8f1fc', dark: '#17233a' },
            { id: 'violet', name: 'Violet', price: 300, hair: '#5a4f7a', main: '#232634', accent: '#a58cf0', dark: '#0f1017' },
          ],
        },
      },
    },
  };

  // Tous les personnages d'AnimeMusicQuiz (src/personnages.js, généré) : les réglages ci-dessus
  // (Hibiki Standard et Street) passent devant ; leurs coloris gardent leurs prix.
  const EXTRA = (typeof window !== 'undefined' && window.AQ_PERSONNAGES) || (typeof require === 'function' ? require('./personnages') : {});
  // Stats d'Expédition par personnage (toutes tenues confondues)
  const CHAR_STATS = (typeof window !== 'undefined' && window.AQ_STATS) || (typeof require === 'function' ? require('./stats-personnages') : {});
  for (const [c, x] of Object.entries(EXTRA)) {
    const mine = CHARACTERS[c];
    if (!mine) { CHARACTERS[c] = x; continue; }
    const outfits = {};
    for (const [o, gen] of Object.entries(x.outfits)) {
      const own = mine.outfits[o];
      if (!own) { outfits[o] = gen; continue; }
      const byId = Object.fromEntries(own.colors.map(co => [co.id, co]));
      const colors = gen.colors.map(co => byId[co.id] || co);
      for (const co of own.colors) if (!colors.includes(co)) colors.push(co);
      outfits[o] = { ...gen, ...own, colors };
    }
    for (const [o, own] of Object.entries(mine.outfits)) if (!outfits[o]) outfits[o] = own;
    CHARACTERS[c] = { ...x, ...mine, outfits };
  }

  /* ------------------------------- Expédition : stats ------------------------------- */
  // Les stats du Nexus d'AnimeMusicQuiz (src/stats-personnages.js), une fiche par tenue :
  //   con : Constitution (PV max = 1,1 × Constitution + 10)
  //   def : Défense (dégâts subis : selon Attaque de l'ennemi ÷ Défense)
  //   esq : Esquive (chance d'esquiver : Esquive ÷ 45 contre un tirage de 0 à 20 ; dégâts ÷ 2 et un bonus)
  //   atk : Attaque (dégâts : selon Attaque ÷ Défense de l'ennemi)
  //   pre : Précision (chance de critique : Précision ÷ 67,5 contre un tirage de 0 à 20 ; ×1,5 et un malus)
  //   forts / faibles : genres AniList (liste dans GENRES) et saisons. Chaque genre fort de l'extrait :
  //     +20 % de dégâts infligés ; chaque genre faible : +20 % de dégâts subis.
  //   ultime : capacité d'AMQ, avec sa recharge en tours (src/expedition.js, CAPACITES)
  const STATS = {
    con: { name: 'Constitution', hint: 'points de vie', max: 650, unit: '' },
    def: { name: 'Défense', hint: 'dégâts subis en moins', max: 650, unit: '' },
    esq: { name: 'Esquive', hint: "chance d'esquive", max: 650, unit: '' },
    atk: { name: 'Attaque', hint: 'dégâts infligés', max: 650, unit: '' },
    pre: { name: 'Précision', hint: 'chance de critique', max: 650, unit: '' },
  };
  const GENRES = {
    Action: 'Action', Adventure: 'Aventure', Comedy: 'Comédie', Drama: 'Drame', Ecchi: 'Ecchi', Fantasy: 'Fantasy',
    Horror: 'Horreur', 'Mahou Shoujo': 'Magical girl', Mecha: 'Mecha', Music: 'Musique', Mystery: 'Mystère',
    Psychological: 'Psychologique', Romance: 'Romance', 'Sci-Fi': 'Science-fiction', 'Slice of Life': 'Tranche de vie',
    Sports: 'Sport', Supernatural: 'Surnaturel', Thriller: 'Thriller',
    // saisons de diffusion (tenues de saison, comme dans le Nexus)
    Winter: 'Hiver', Spring: 'Printemps', Summer: 'Été', Fall: 'Automne',
  };
  const genreName = g => GENRES[g] || g;
  const SEASON_OUTFITS = { winter: 'Winter', spring: 'Spring', summer: 'Summer', fall: 'Fall' };

  /* ------------------------------------ Niveaux ------------------------------------ */
  // Chaque personnage gagne de l'expérience en Expédition (toutes tenues confondues), niveau 50 au plus.
  // Comme dans le Nexus, le niveau ne change pas les stats : il débloque les 2e et 3e genres forts et
  // raccourcit la recharge de la capacité (un tour de moins au niveau 20, puis au niveau 40).
  const LEVEL_MAX = 50;
  const LEVEL_BONUS = 0;
  const xpStep = level => 60 + 25 * (level - 1); // XP pour passer du niveau « level » au suivant
  function levelOf(xp) {
    let level = 1, left = Math.max(0, Math.floor(+xp || 0));
    while (level < LEVEL_MAX && left >= xpStep(level)) { left -= xpStep(level); level++; }
    return { level, into: level >= LEVEL_MAX ? 0 : left, need: level >= LEVEL_MAX ? 0 : xpStep(level), max: level >= LEVEL_MAX };
  }
  const charLevel = (w, c) => levelOf(w && w.levels ? w.levels[c] : 0).level;
  /** Ajoute de l'XP à un personnage. Renvoie { char, gained, before, after }. */
  function addXp(w, c, n) {
    if (!CHARACTERS[c]) return null;
    w.levels = w.levels || {};
    const before = levelOf(w.levels[c]).level;
    const cap = Array.from({ length: LEVEL_MAX - 1 }, (_, i) => xpStep(i + 1)).reduce((a, b) => a + b, 0);
    const gained = Math.max(0, Math.floor(n || 0));
    w.levels[c] = Math.min(cap, (w.levels[c] || 0) + gained);
    return { char: c, gained, before, after: levelOf(w.levels[c]).level };
  }
  // XP d'une expédition pour chaque personnage de l'équipe du joueur
  function xpForExpedition(run) {
    const st = (run && run.stats) || {};
    return 50 + Math.floor(Math.max(0, +run.score || 0) / 4) + 25 * (+st.bosses || 0) + (run.won ? 150 : 0);
  }

  const key = (c, o, k) => `${c}/${o}/${k}`;
  // Coloris renommés : les achats restent valables.
  // 1.2.0 -> 1.3.0, puis noms des coloris d'AnimeMusicQuiz traduits en français.
  const RENAMED = {
    'hibiki/street/asphalte': 'hibiki/street/rouge', 'hibiki/street/graffiti': 'hibiki/street/rose', 'hibiki/street/cyan': 'hibiki/street/bleu-canard',
    'hibiki/street/braise': 'hibiki/street/rouge', 'hibiki/street/bonbon': 'hibiki/street/rose', 'hibiki/street/lagon': 'hibiki/street/bleu-canard',
    'hibiki/street/sable': 'hibiki/street/or', 'hibiki/street/ocean': 'hibiki/street/bleu', 'hibiki/street/minuit': 'hibiki/street/violet',
    'hibiki/standard/scene': 'hibiki/standard/rouge', 'hibiki/standard/nuit': 'hibiki/standard/violet', 'hibiki/standard/menthe': 'hibiki/standard/bleu-canard',
    'hibiki/standard/sakura': 'hibiki/standard/rose', 'hibiki/standard/neon': 'hibiki/standard/violine', 'hibiki/standard/neige': 'hibiki/standard/blanc-rouge',
    'hibiki/standard/soleil': 'hibiki/standard/jaune', 'hibiki/standard/encre': 'hibiki/standard/noir-blanc',
  };
  const migrate = k => RENAMED[k] || k;
  const split = k => { const [c, o, col] = String(k || '').split('/'); return { char: c, outfit: o, color: col }; };

  function item(k) {
    const { char, outfit, color } = split(k);
    const ch = CHARACTERS[char];
    const of = ch && ch.outfits[outfit];
    const co = of && of.colors.find(x => x.id === color);
    if (!co) return null;
    const base = of.colors[0].id === color;
    return { key: k, char, outfit, color, ch, of, co, base, price: base ? of.price : co.price };
  }

  // Tout ce qu'on possède dès le début : coloris de base de la tenue gratuite de chaque personnage
  function freeItems() {
    const out = [];
    for (const [c, ch] of Object.entries(CHARACTERS)) {
      for (const [o, of] of Object.entries(ch.outfits)) {
        if (!of.price) out.push(key(c, o, of.colors[0].id));
        for (const co of of.colors.slice(1)) if (!co.price && !of.price) out.push(key(c, o, co.id));
      }
    }
    return out;
  }

  const FIRST = (() => { const c = Object.keys(CHARACTERS)[0]; const o = Object.keys(CHARACTERS[c].outfits)[0]; return { char: c, outfit: o, color: CHARACTERS[c].outfits[o].colors[0].id }; })();

  function normalize(w) {
    const s = w && typeof w === 'object' ? w : {};
    const owned = new Set((Array.isArray(s.owned) ? s.owned : []).map(migrate).filter(k => item(k)));
    for (const k of freeItems()) owned.add(k);
    const ek = s.equipped ? migrate(key(s.equipped.char, s.equipped.outfit, s.equipped.color)) : '';
    const eq = item(ek) && owned.has(ek) ? split(ek) : { ...FIRST };
    const levels = {};
    if (s.levels && typeof s.levels === 'object') for (const [c, xp] of Object.entries(s.levels)) if (CHARACTERS[c] && +xp > 0) levels[c] = Math.floor(+xp);
    return {
      levels,
      points: Math.max(0, Math.floor(+s.points || 0)),
      earned: Math.max(0, Math.floor(+s.earned || 0)),
      owned: [...owned],
      equipped: eq,
      daily: s.daily && typeof s.daily === 'object' ? s.daily : {}, // jours du générique déjà payés
    };
  }

  /** Peut-on acheter cet article ? Renvoie '' si oui, sinon la raison. */
  function cannotBuy(w, k) {
    const it = item(k);
    if (!it) return 'Article inconnu.';
    if (w.owned.includes(k)) return 'Déjà à toi.';
    if (!it.base && it.of.price && !w.owned.includes(key(it.char, it.outfit, it.of.colors[0].id))) return `Achète d'abord la tenue ${it.of.name}.`;
    if (w.points < it.price) return `Il te manque ${it.price - w.points} notes.`;
    return '';
  }

  function buy(w, k) {
    const why = cannotBuy(w, k);
    if (why) return { ok: false, error: why };
    const it = item(k);
    w.points -= it.price;
    w.owned.push(k);
    return { ok: true, price: it.price };
  }

  function equip(w, k) {
    if (!item(k) || !w.owned.includes(k)) return false;
    w.equipped = split(k);
    return true;
  }

  // Notes gagnées : à chaque partie, sans limite par jour
  function gainForGame(g) {
    if (!g) return 0;
    const correct = Math.max(0, +g.correct || 0);
    if (g.mode === 'expedition') return 5 + Math.floor(Math.max(0, +g.points || 0) / 20);
    let n = 5 + 2 * correct;
    if (g.mode === 'salon' && (+g.rank || 1) === 1 && (+g.players || 1) >= 2) n += 10;
    return n;
  }
  function gainForDaily(won, tries) { return won ? 15 + 3 * Math.max(0, 6 - (+tries || 6)) : 5; }

  function add(w, n) { n = Math.max(0, Math.floor(n || 0)); w.points += n; w.earned += n; return n; }

  /** Fiche du Nexus d'une tenue : la sienne, celle de saison, sinon la fiche « standard » du personnage. */
  function outfitSheet(c, o) {
    const cs = CHAR_STATS[c];
    if (!cs || !cs.tenues) return null;
    if (cs.tenues[o]) return cs.tenues[o];
    const std = cs.tenues.standard || Object.values(cs.tenues)[0];
    const season = SEASON_OUTFITS[o];
    // tenue de saison : stats et capacité de la tenue standard, la saison en premier genre fort
    if (season && std && (cs.source === 'aniquizz' || (cs.saisons || []).includes(o))) {
      const lv = std.forts.map(f => f[1]);
      return { ...std, forts: [[season, 1], ...std.forts.slice(0, 2).map((f, i) => [f[0], lv[i + 1] || f[1]])], saison: season };
    }
    return std;
  }

  // Profil de combat de la tenue d'un article (copie : l'Expédition le garde dans sa sauvegarde)
  // level : niveau du personnage (1 par défaut) : genres forts débloqués, recharge de la capacité
  function profile(k, level = 1) {
    const it = item(migrate(k)) || item(key(FIRST.char, FIRST.outfit, FIRST.color));
    const sh = outfitSheet(it.char, it.outfit) || { stats: [300, 300, 300, 300, 300], forts: [], faibles: [], ultime: null };
    const lv = Math.max(1, Math.min(LEVEL_MAX, Math.floor(+level || 1)));
    const [con, def, esq, atk, pre] = sh.stats;
    return {
      key: key(it.char, it.outfit, it.color),
      char: it.char,
      level: lv,
      name: `${it.ch.name} · ${it.of.name}`,
      con, def, esq, atk, pre,
      forts: sh.forts.filter(f => lv >= (+f[1] || 1)).map(f => f[0]),
      faibles: (sh.faibles || []).slice(),
      // genres forts débloqués plus tard (affichage)
      fortsAVenir: sh.forts.filter(f => lv < (+f[1] || 1)).map(f => ({ genre: f[0], niveau: +f[1] })),
      ultime: sh.ultime ? JSON.parse(JSON.stringify(sh.ultime)) : null,
      source: (CHAR_STATS[it.char] || {}).source || 'aniquizz',
    };
  }

  // Chemins d'image possibles d'un article, relatifs à la racine de l'appli
  function imagePaths(k) {
    const it = item(k);
    if (!it) return [];
    return ['png', 'webp'].map(ext => `assets/personnages/${it.char}/${it.outfit}/${it.color}.${ext}`);
  }

  /* ----------------------------- Silhouette de remplacement ----------------------------- */
  // Dessin original et volontairement simple (vue de face, style « chibi »), aux couleurs du coloris.
  function svg(k, { size = 200 } = {}) {
    const it = item(k) || item(key(FIRST.char, FIRST.outfit, FIRST.color));
    const p = it.co;
    const street = it.of.style === 'street';
    const skin = '#f6dcd0';
    const top = street
      ? `<path d="M62 132 Q100 116 138 132 L146 196 Q100 206 54 196 Z" fill="${p.main}"/>
         <path d="M86 128 Q100 146 114 128" fill="none" stroke="${p.accent}" stroke-width="4"/>
         <rect x="80" y="162" width="40" height="16" rx="5" fill="${p.dark}" opacity=".35"/>
         <line x1="92" y1="136" x2="90" y2="158" stroke="${p.accent}" stroke-width="3"/><line x1="108" y1="136" x2="110" y2="158" stroke="${p.accent}" stroke-width="3"/>`
      : `<path d="M64 132 Q100 118 136 132 L142 188 Q100 196 58 188 Z" fill="${p.accent}"/>
         <path d="M84 130 L100 150 L116 130 L116 186 L84 186 Z" fill="${p.main}"/>
         <rect x="62" y="182" width="76" height="9" rx="3" fill="${p.dark}"/>`;
    const bottom = street
      ? `<path d="M58 196 L142 196 L136 262 L106 262 L100 214 L94 262 L64 262 Z" fill="${p.dark}"/>
         <rect x="60" y="258" width="36" height="14" rx="6" fill="${p.accent}"/><rect x="104" y="258" width="36" height="14" rx="6" fill="${p.accent}"/>`
      : `<path d="M58 190 L142 190 L154 226 Q100 236 46 226 Z" fill="${p.main}"/>
         <path d="M46 226 Q100 236 154 226 L152 232 Q100 242 48 232 Z" fill="${p.accent}"/>
         <rect x="72" y="232" width="20" height="34" rx="6" fill="${p.dark}"/><rect x="108" y="232" width="20" height="34" rx="6" fill="${p.dark}"/>`;
    const hat = street
      ? `<path d="M50 62 Q100 18 150 62 Z" fill="${p.main}"/><path d="M44 62 L164 62 Q160 72 140 70 L48 70 Z" fill="${p.dark}"/>`
      : `<g transform="translate(140 42) rotate(14)"><circle cx="0" cy="14" r="7" fill="${p.accent}"/><rect x="5" y="-10" width="3.5" height="25" fill="${p.accent}"/><path d="M8.5 -10 Q18 -6 16 4" fill="none" stroke="${p.accent}" stroke-width="3.5"/></g>`;
    return `<svg class="avatar-svg" viewBox="0 0 200 280" width="${size}" height="${size * 1.4}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${it.ch.name}, ${it.of.name}, ${it.co.name}">
      <ellipse cx="100" cy="272" rx="58" ry="7" fill="#000" opacity=".25"/>
      <path d="M44 84 Q40 150 70 150 L130 150 Q160 150 156 84 Q150 34 100 32 Q50 34 44 84 Z" fill="${p.hair}"/>
      ${bottom}
      <rect x="40" y="140" width="22" height="46" rx="11" fill="${skin}" transform="rotate(14 51 140)"/>
      <rect x="138" y="140" width="22" height="46" rx="11" fill="${skin}" transform="rotate(-14 149 140)"/>
      ${top}
      <rect x="91" y="118" width="18" height="16" fill="${skin}"/>
      <circle cx="100" cy="88" r="44" fill="${skin}"/>
      <path d="M56 84 Q60 44 100 42 Q140 44 144 84 Q128 66 112 70 Q100 56 86 70 Q70 64 56 84 Z" fill="${p.hair}"/>
      <ellipse cx="84" cy="94" rx="7" ry="9" fill="${p.dark}"/><ellipse cx="116" cy="94" rx="7" ry="9" fill="${p.dark}"/>
      <circle cx="86" cy="91" r="2.4" fill="#fff"/><circle cx="118" cy="91" r="2.4" fill="#fff"/>
      <ellipse cx="74" cy="108" rx="7" ry="4" fill="#f29a9a" opacity=".5"/><ellipse cx="126" cy="108" rx="7" ry="4" fill="#f29a9a" opacity=".5"/>
      <path d="M93 112 Q100 118 107 112" fill="none" stroke="${p.dark}" stroke-width="2.5" stroke-linecap="round"/>
      ${hat}
    </svg>`;
  }

  module.exports = { outfitSheet, SEASON_OUTFITS, LEVEL_MAX, LEVEL_BONUS, xpStep, levelOf, charLevel, addXp, xpForExpedition, CHARACTERS, FIRST, STATS, GENRES, genreName, key, split, item, freeItems, normalize, cannotBuy, buy, equip, gainForGame, gainForDaily, add, profile, imagePaths, svg };
})();
