#!/usr/bin/env node
// Lancé par publier-logiciel.bat juste avant d'enregistrer une version : node scripts/avant-publication.js <version>
// Met à jour la liste des illustrations (src/art-manifest.json) pour qu'elles soient lues au tag de cette version.
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const version = process.argv[2];
if (!version) { console.error('version manquante'); process.exit(1); }
const r = spawnSync(process.execPath, [path.join(__dirname, 'art-manifest.js'), '--tag', 'v' + version], { stdio: 'inherit' });
process.exit(r.status || 0);
