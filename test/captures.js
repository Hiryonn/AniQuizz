// Captures de chaque écran, sans afficher de fenêtre (fenêtres transparentes, hors écran, son coupé).
//   electron test/captures.js <dossier de sortie>
// Salon : deux fenêtres de l'appli (hôte et invité) reliées par Supabase Realtime ; il faut
// l'URL et la clé publique du projet dans AQ_SUPABASE_URL et AQ_SUPABASE_KEY.
'use strict';
const Module = require('module');
const electron = require('electron');
const fs = require('fs');
const path = require('path');
const { app } = electron;

// Toutes les fenêtres de l'appli sont rendues hors écran (rien ne s'affiche, minuteurs non ralentis)
class HiddenWindow extends electron.BrowserWindow {
  constructor(o = {}) {
    super({ ...o, show: false, webPreferences: { ...(o.webPreferences || {}), offscreen: true, backgroundThrottling: false } });
  }
}
const patched = new Proxy(electron, { get: (t, k) => (k === 'BrowserWindow' ? HiddenWindow : t[k]) });
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? patched : load.call(this, req, ...rest); };

const OUT = path.resolve(process.argv[process.argv.length - 1]);
fs.mkdirSync(OUT, { recursive: true });
// Succès : écrits dans un dossier de test, pas dans celui du vrai launcher
process.env.EDNID_GAME_ID = 'aniquizz';
process.env.EDNID_DATA_DIR = path.join(OUT, 'donnees-launcher');
// Données de l'appli : une copie dans le dossier de sortie (le catalogue déjà construit sert,
// mais parties, notes et achats des captures ne touchent pas aux vraies données)
{
  const real = path.join(app.getPath('userData'), 'data');
  const copy = path.join(OUT, 'userdata');
  if (!fs.existsSync(path.join(copy, 'data')) && fs.existsSync(real)) fs.cpSync(real, path.join(copy, 'data'), { recursive: true });
  app.setPath('userData', copy);
}
const launcherSucces = () => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.EDNID_DATA_DIR, 'succes.json'), 'utf8')).unlocked); } catch { return []; } };
const wins = [];
app.on('browser-window-created', (_e, w) => {
  w.webContents.setAudioMuted(true);
  w.webContents.setFrameRate(10);
  w.webContents.on('console-message', (_ev, level, msg) => { if (level >= 2) console.log('[page]', msg); });
  wins.push(w);
});
require('../main.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const js = (w, code) => w.webContents.executeJavaScript(code, true);
async function shot(w, name) {
  await sleep(400);
  const img = await w.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
  console.log('capture', name);
}
async function until(w, code, ms = 120000, step = 500) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await js(w, code).catch(() => false)) return true;
    await sleep(step);
  }
  throw new Error('délai dépassé : ' + code);
}

function roomScript(code, uid, name, host) {
  return `(async () => {
    S.account = { signedIn: true, user: { id: ${JSON.stringify(uid)}, displayName: ${JSON.stringify(name)} } };
    const room = new Realtime.RealtimeRoom({ url: ${JSON.stringify(process.env.AQ_SUPABASE_URL)}, anonKey: ${JSON.stringify(process.env.AQ_SUPABASE_KEY)}, topic: 'aniquizz:${code}', key: ${JSON.stringify(uid)} });
    S.mode = 'salon'; S.code = '${code}';
    const g = new Game({ room, me: me(), host: ${host}, api, seen: await api.seenIds(), mode: 'salon' });
    attachGame(g);
    await g.start(${host} ? { ...S.st.settings.last, rounds: 3, duration: 10, discovery: 0.2 } : null);
    $('#roomBadge').textContent = '${code}'; $('#roomBadge').classList.remove('hidden');
    renderLobby();
    return true;
  })()`;
}

app.whenReady().then(async () => {
  try {
    while (!wins.length) await sleep(100);
    const host = wins[0];
    host.setSize(1280, 820);
    await until(host, 'typeof S !== "undefined" && !!S.st');
    console.log('catalogue…');
    await until(host, 'S.st.catalogue.playable > 0 && (!S.st.catalogue.state.step || S.st.catalogue.state.step === "Prêt")', 300000, 2000);
    await js(host, 'refreshState().then(() => renderHome())');
    console.log(JSON.stringify(await js(host, 'S.st.catalogue')), JSON.stringify(await js(host, 'S.st.seen')), JSON.stringify(await js(host, 'S.st.community')));
    // licences du catalogue réel
    console.log('licences :', JSON.stringify(await js(host, `api.titles().then(l => ({ entrees: l.length, groupes: Object.fromEntries(['Shingeki', 'Monogatari', 'Fate/', 'Toaru', 'Gintama', 'Kimetsu', 'Naruto'].map(q => [q, l.filter(e => (e.all || []).some(t => t.includes(q))).map(e => e.label + ' (' + e.all.length + ' titres)')])) }))`)));
    console.log('AoT saison 3 partie 2 :', JSON.stringify(await js(host, `api.reveal(104578, 'OP1').then(i => i && ({ licence: i.franchise, titres: i.accept.length, saison1: Quiz.isCorrect("L'Attaque des Titans", i), romaji: Quiz.isCorrect('Shingeki no Kyojin', i), autre: Quiz.isCorrect('Naruto', i) }))`)));
    console.log('suggestions « shingeki » :', JSON.stringify(await js(host, `Quiz.suggest(S.dict, 'shingeki', 7).map(d => d.label)`)));
    await shot(host, '1-accueil');
    await js(host, 'openSettings()');
    await shot(host, '2-reglages');
    await js(host, "document.querySelector('#modalRoot').innerHTML = ''; renderSetup('solo')");
    await shot(host, '3-partie-solo');

    // Partie solo, 2 manches
    await js(host, "S.draft.rounds = 5; S.draft.duration = 10; startSolo({ ...S.draft, rounds: 2, duration: 10 })");
    await until(host, 'S.game && S.game.state.phase === "round"', 90000);
    await js(host, `(() => { const i = document.querySelector('#answer'); i.value = 'shingeki'; i.dispatchEvent(new Event('input')); return true; })()`);
    await shot(host, '4-manche-solo');
    const audioState = () => js(host, 'JSON.stringify({ src: player.currentSrc, ready: player.readyState, t: Math.round(player.currentTime * 10) / 10, paused: player.paused, err: player.error && player.error.code })');
    console.log('audio solo :', await audioState());
    await sleep(2000);
    console.log('audio solo 2 s après :', await audioState());
    await js(host, "S.game.answer('One Piece')");
    await until(host, 'S.game.state.phase === "reveal"', 30000);
    await shot(host, '5-revelation-solo');
    await until(host, 'S.view === "end"', 120000, 1000);
    await until(host, '!!document.querySelector(".succes-pop.show")', 5000).catch(() => console.log('pas de bannière de succès'));
    await shot(host, '6-fin-solo');
    console.log('succès (launcher) après la partie solo :', JSON.stringify(launcherSucces()));
    await js(host, 'leaveGame()');
    await until(host, 'S.view === "home"', 20000);

    // Générique du jour
    await js(host, 'openDaily()');
    await until(host, '!!document.querySelector("#play") || !!document.querySelector("#share")', 60000);
    if (await js(host, '!!document.querySelector("#play")')) {
      await js(host, 'guess("Naruto")');
      await sleep(600);
      await js(host, 'guess(null)');
      await sleep(2500);
      await js(host, `(() => { const i = document.querySelector('#answer'); i.value = 'dra'; i.dispatchEvent(new Event('input')); return true; })()`);
      console.log('audio jour :', await audioState());
      await shot(host, '12-jour-essais');
      await js(host, 'document.querySelector("#answer").blur(); guess(mainTitle(D.data.info.titles))');
      await until(host, '!!document.querySelector("#share")', 10000);
      await sleep(1500);
    }
    await shot(host, '13-jour-trouve');
    await js(host, 'document.querySelector("#listen").click()');
    await sleep(2500);
    console.log('audio jour (écoute depuis 0 s) :', await audioState());
    await js(host, 'Clip.stop()');
    console.log('partage :', JSON.stringify(await js(host, 'Daily.shareText(D.data.result)')));

    // Expédition
    // expédition en cours dans la copie des données : on repart de zéro
    await js(host, 'api.expGet().then(d => api.expSave({ run: null, meta: (d && d.meta) || {} }))');
    await js(host, 'Clip.reset(); openExpedition()');
    await until(host, '!!document.querySelector("#go") || !!document.querySelector(".exp-bar")', 20000);
    await shot(host, '14-expedition-heros');
    if (await js(host, '!!document.querySelector("#go")')) await js(host, 'document.querySelector("#go").click()');
    await until(host, '!!document.querySelector(".node.can")', 20000);
    await shot(host, '15-expedition-carte');
    await js(host, 'document.querySelector(".node.can").click()');
    await until(host, 'X.turn && X.turn.phase === "play"', 90000);
    await js(host, `(() => { const i = document.querySelector('#answer'); i.value = 'sp'; i.dispatchEvent(new Event('input')); return true; })()`);
    await sleep(1200);
    console.log('audio expédition (début prévu', await js(host, 'X.turn.start'), 's) :', await audioState());
    await shot(host, '16-expedition-combat');
    // jauge d'ultime pleine : bouton prêt, puis déclenché
    await js(host, `(() => { X.run.ult = Exp.ULT_MAX; document.querySelector('.exp-bar').outerHTML = xBar(); document.querySelector('#ult').outerHTML = xUltButton(); document.querySelector('#ult').onclick = () => xUseUlt(); return true; })()`);
    await shot(host, '16b-expedition-ultime-pret');
    await js(host, 'document.querySelector("#ult").click()');
    await sleep(300);
    await shot(host, '16c-expedition-ultime');
    console.log('ultime :', JSON.stringify(await js(host, '({ profil: X.run.profile.name, ultime: X.run.profile.ultime && X.run.profile.ultime.name, jauge: X.run.ult, boost: X.run.boost, hp: X.run.hp, genres: X.turn.info.genres })')));
    await js(host, 'xAnswer(mainTitle(X.turn.info.titles))');
    await sleep(500);
    await shot(host, '17-expedition-coup');
    console.log('coup :', JSON.stringify(await js(host, 'X.turn.outcome')));
    // on termine le combat
    for (let k = 0; k < 12 && await js(host, '!!(X.run && X.run.combat)'); k++) {
      await js(host, 'document.querySelector("#cont") && document.querySelector("#cont").click()');
      await until(host, '(X.turn && X.turn.phase === "play") || !(X.run && X.run.combat)', 90000);
      if (await js(host, '!!(X.turn && X.turn.phase === "play")')) {
        // une erreur, pour voir les dégâts subis (et le point faible si le genre en est un)
        await js(host, k === 0 ? 'xAnswer("zzz")' : 'xAnswer(mainTitle(X.turn.info.titles))');
        if (k === 0) { await sleep(500); await shot(host, '17b-expedition-rate'); console.log('raté :', JSON.stringify(await js(host, '({ o: X.turn.outcome, genres: X.turn.info.genres })'))); }
      }
      await sleep(300);
    }
    await js(host, 'document.querySelector("#cont") && document.querySelector("#cont").click()');
    await sleep(600);
    await shot(host, '18-expedition-atout');
    console.log('expédition :', JSON.stringify(await js(host, '({ hp: X.run && X.run.hp, score: X.run && X.run.score, reward: X.run && X.run.reward, stats: X.run && X.run.stats })')));
    console.log('succès (launcher) après l\'Expédition :', JSON.stringify(launcherSucces()));
    await js(host, 'xLeave()');
    await until(host, 'S.view === "home"', 20000);
    await shot(host, '19-accueil-apres');
    // Garde-robe : notes gagnées par les parties ci-dessus, achat d'un coloris puis de la tenue Street
    console.log('notes :', JSON.stringify(await js(host, 'api.wardrobeGet().then(w => ({ points: w.points, earned: w.earned, owned: w.owned }))')));
    await js(host, 'openWardrobe()');
    await until(host, '!!document.querySelector(".wr-stage")', 10000);
    await shot(host, '20-garde-robe');
    await js(host, 'document.querySelector(\'.wr-color[data-outfit="street"][data-color="rose"]\').click()');
    await shot(host, '21-garde-robe-apercu');
    const cheap = await js(host, `(async () => { const w = await api.wardrobeGet(); const k = ['hibiki/standard/violet', 'hibiki/street/rouge'].find(k => !w.owned.includes(k)); return k ? { k, r: await api.wardrobeBuy(k).then(r => r.ok || r.error) } : 'déjà tout'; })()`);
    console.log('achat :', JSON.stringify(cheap));
    await js(host, 'openWardrobe()');
    await sleep(600);
    await shot(host, '22-garde-robe-achat');
    await js(host, 'openExpedition()');
    await until(host, '!!document.querySelector(".exp-who, .exp-avatar")', 20000);
    await shot(host, '23-expedition-personnage');
    await js(host, 'xLeave()');
    await until(host, 'S.view === "home"', 20000);

    if (process.env.AQ_SUPABASE_URL) {
      // Salon : une deuxième fenêtre joue l'invité
      const code = 'TEST' + Math.floor(Math.random() * 90 + 10);
      const guest = new HiddenWindow({ width: 1280, height: 820, webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, sandbox: true } });
      await guest.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
      await until(guest, 'typeof S !== "undefined" && !!S.st');
      await js(host, roomScript(code, 'capture-hote', 'Xarrin', true));
      await js(guest, roomScript(code, 'capture-invite', 'Invité', false));
      await until(host, 'S.game.state.players.length === 2', 30000);
      await sleep(1500);
      await shot(host, '7-salon-hote');
      await shot(guest, '8-salon-invite');
      await js(host, 'S.game.run(); true');
      await until(host, 'S.game.state.phase === "round"', 120000);
      await js(guest, "S.game.answer('Naruto')");
      await sleep(800);
      await shot(host, '9-manche-salon');
      await until(host, 'S.game.state.phase === "reveal"', 30000);
      await shot(host, '10-revelation-salon');
      await until(host, 'S.view === "end"', 180000, 1000);
      await shot(host, '11-classement-salon');
      await js(guest, 'leaveGame()');
      await js(host, 'leaveGame()');
    }
    console.log('terminé');
  } catch (e) {
    console.log('ERREUR', e.message);
    for (const [i, w] of wins.entries()) await shot(w, 'erreur-' + i).catch(() => {});
    process.exitCode = 1;
  }
  setTimeout(() => app.exit(process.exitCode || 0), 500);
});
