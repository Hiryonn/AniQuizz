#!/usr/bin/env node
// Liste des illustrations des personnages (src/art-manifest.json).
// Les images ne sont plus dans le logiciel (7 Go) : l'appli les télécharge depuis ce dépôt GitHub
// quand elles s'affichent, puis les garde en cache. Ce fichier dit lesquelles existent et à quel commit.
//
//   node scripts/art-manifest.js            (commit = HEAD, qui doit déjà être envoyé sur GitHub)
//   node scripts/art-manifest.js <commit>
//   node scripts/art-manifest.js --tag v1.2.6   (images du dossier, lues au tag de la version publiée)
//
// publier-logiciel.bat le lance tout seul (scripts/avant-publication.js) avec --tag : les images
// ajoutées partent dans la version et l'appli les lit à son tag. Rien à faire à la main.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
function findGit() {
  if (spawnSync('git', ['--version']).status === 0) return 'git';
  const base = path.join(process.env.LOCALAPPDATA || '', 'GitHubDesktop');
  for (const d of fs.readdirSync(base).filter(n => n.startsWith('app-')).sort().reverse()) {
    const exe = path.join(base, d, 'resources', 'app', 'git', 'cmd', 'git.exe');
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('git introuvable');
}
const GIT = findGit();
const git = (...a) => {
  const r = spawnSync(GIT, a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} : ${r.stderr}`);
  return r.stdout;
};

// files : chemin -> empreinte git de l'image (le cache de l'appli est rangé par empreinte :
// une image modifiée est retéléchargée, une image inchangée reste en cache d'une version à l'autre)
const tagAt = process.argv.indexOf('--tag');
let ref, lines;
if (tagAt > 0) {
  // Publication : les images du dossier, enregistrées comme le fera « git add -A »
  ref = process.argv[tagAt + 1];
  if (!/^v\d/.test(ref || '')) throw new Error('--tag attend un tag, ex. v1.2.6');
  git('add', '-A', '--', 'assets/personnages');
  // « <mode> <empreinte> <étape>\t<chemin> »
  lines = git('-c', 'core.quotepath=off', 'ls-files', '-s', '--', 'assets/personnages').split('\n').map(l => l.replace(/^\S+ (\S+) \S+\t/, '$1\t'));
} else {
  ref = git('rev-parse', process.argv[2] || 'HEAD').trim();
  // « <mode> blob <empreinte>\t<chemin> »
  lines = git('-c', 'core.quotepath=off', 'ls-tree', '-r', ref, '--', 'assets/personnages').split('\n').map(l => l.replace(/^\S+ \S+ (\S+)\t/, '$1\t'));
  // L'appli lit le commit sur GitHub : il doit y être
  if (!git('branch', '-r', '--contains', ref).trim()) console.warn(`Attention : ${ref.slice(0, 8)} n'est pas encore sur GitHub (envoie-le avant de publier).`);
}
const files = {};
for (const l of lines.filter(l => /\.(png|webp)$/i.test(l)).sort((a, b) => a.split('\t')[1].localeCompare(b.split('\t')[1]))) {
  const [sha, f] = l.split('\t');
  files[f.slice('assets/personnages/'.length)] = sha;
}

fs.writeFileSync(path.join(ROOT, 'src', 'art-manifest.json'), JSON.stringify({ repo: 'Hiryonn/AniQuizz', ref, files }) + '\n');
console.log(`src/art-manifest.json : ${Object.keys(files).length} images, lues sur GitHub à ${ref.slice(0, 8)}`);
