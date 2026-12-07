#!/usr/bin/env node
// Liste des illustrations des personnages (src/art-manifest.json).
// Les images ne sont plus dans le logiciel (7 Go) : l'appli les télécharge depuis ce dépôt GitHub
// quand elles s'affichent, puis les garde en cache. Ce fichier dit lesquelles existent et à quel commit.
//
//   node scripts/art-manifest.js            (commit = HEAD, qui doit déjà être envoyé sur GitHub)
//   node scripts/art-manifest.js <commit>
//
// À relancer après avoir ajouté ou modifié des images dans assets/personnages (commit + envoi d'abord).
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

const ref = git('rev-parse', process.argv[2] || 'HEAD').trim();
const files = git('-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', ref, '--', 'assets/personnages')
  .split('\n')
  .filter(f => /\.(png|webp)$/i.test(f))
  .map(f => f.slice('assets/personnages/'.length))
  .sort();
// L'appli lit le commit sur GitHub : il doit y être
const remote = git('branch', '-r', '--contains', ref).trim();
if (!remote) console.warn(`Attention : ${ref.slice(0, 8)} n'est pas encore sur GitHub (envoie-le avant de publier).`);

fs.writeFileSync(path.join(ROOT, 'src', 'art-manifest.json'), JSON.stringify({ repo: 'Hiryonn/AniQuizz', ref, files }) + '\n');
console.log(`src/art-manifest.json : ${files.length} images, commit ${ref.slice(0, 8)}`);
