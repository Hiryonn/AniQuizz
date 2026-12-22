// Les animés que j'ai vus : ma liste AniRate (sur ce PC et en ligne) et l'historique d'AniWatch.
// Sert à tirer des génériques d'animés que les joueurs connaissent. Rien n'est modifié.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const aniwatch = require('./aniwatch');

// Statuts qui comptent comme « vu » : Terminé, En cours, Revisionnage
const SEEN = new Set(['COMPLETED', 'CURRENT', 'REPEATING']);

function appData() { return process.env.APPDATA || path.join(os.homedir(), ...(process.platform === 'darwin' ? ['Library', 'Application Support'] : ['AppData', 'Roaming'])); }

function anirateLocal(dir = path.join(appData(), 'AniRate', 'data')) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'list.json'), 'utf8'));
    return Object.values((j && j.entries) || {}).filter(e => e && +e.id && SEEN.has(e.status)).map(e => +e.id);
  } catch { return []; }
}

function aniwatchLocal(dirs) {
  try { return aniwatch.read(dirs).items.filter(i => i.watched > 0).map(i => i.anilistId); } catch { return []; }
}

/** { ids, sources: { anirate, aniwatch, cloud } } (cloudIds : ma liste en ligne, déjà lue) */
function collect({ cloudIds = [], anirateDir, aniwatchDirs } = {}) {
  const a = anirateLocal(anirateDir);
  const w = aniwatchLocal(aniwatchDirs);
  const ids = [...new Set([...a, ...w, ...cloudIds].map(Number).filter(n => n > 0))];
  return { ids, sources: { anirate: a.length, aniwatch: w.length, cloud: cloudIds.length } };
}

module.exports = { collect, anirateLocal, aniwatchLocal, SEEN };
