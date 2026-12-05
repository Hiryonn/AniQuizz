/* global api, Quiz, Daily, S, $, esc, view, player, toast, mainTitle, altTitles, avatarHtml, setPresence, refreshState, renderHome */
// « Le générique du jour » (règles : src/daily.js), et deux outils partagés avec l'Expédition :
// la lecture d'un extrait (Clip) et la saisie avec autocomplétion (bindGuess).
'use strict';

/* ------------------------------ Lecture d'un extrait ------------------------------ */
const Clip = {
  url: '', ready: false, poll: null, token: 0,
  load(url) {
    if (this.url === url && this.ready) return Promise.resolve(true);
    this.stop();
    this.url = url;
    this.ready = false;
    const token = ++this.token;
    // les gestionnaires d'une partie solo ou salon (prepareAudio) ne doivent plus déplacer la lecture
    player.oncanplay = null;
    player.onerror = null;
    player.src = url;
    player.load();
    return new Promise(res => {
      let done = false;
      const end = ok => {
        if (done) return;
        done = true;
        clearTimeout(t);
        player.removeEventListener('canplay', onOk);
        player.removeEventListener('error', onKo);
        if (token === this.token) this.ready = ok;
        res(ok);
      };
      const onOk = () => end(true);
      const onKo = () => end(false);
      player.addEventListener('canplay', onOk);
      player.addEventListener('error', onKo);
      const t = setTimeout(() => end(player.readyState >= 2), 9000);
    });
  },
  // Joue de start à start + secs ; onTick(secondes écoulées), onEnd()
  play(start, secs, { onTick, onEnd } = {}) {
    this.stop();
    player.volume = S.st.settings.volume;
    try { player.currentTime = start; } catch { /* pas encore prêt */ }
    // AbortError : lecture interrompue par un nouvel extrait, ce n'est pas une erreur
    player.play().catch(e => { if (!e || e.name !== 'AbortError') toast("L'extrait n'a pas pu être lu."); });
    const t0 = Date.now();
    this.poll = setInterval(() => {
      const el = Math.max(0, player.currentTime - start);
      if (onTick) onTick(Math.min(secs, el));
      if (el >= secs || Date.now() - t0 > secs * 1000 + 4000) {
        this.stop();
        if (onEnd) onEnd();
      }
    }, 40);
  },
  stop() { clearInterval(this.poll); this.poll = null; player.pause(); },
  reset() { this.stop(); this.url = ''; this.ready = false; this.token++; player.removeAttribute('src'); player.load(); },
};
window.Clip = Clip;

/* ------------------------------ Saisie d'une réponse ------------------------------ */
// input + boîte de suggestions ; onSubmit(texte) à Entrée ou au clic sur une suggestion
function bindGuess(input, box, onSubmit) {
  let list = [], sel = -1;
  const draw = () => {
    box.classList.toggle('hidden', !list.length);
    box.innerHTML = list.map((d, i) => `<button data-i="${i}" class="${i === sel ? 'on' : ''}">${esc(d.label)}${d.title && Quiz.norm(d.title) !== Quiz.norm(d.label) ? ` <span class="dim small">${esc(d.title)}</span>` : ''}</button>`).join('');
    box.querySelectorAll('button').forEach(b => { b.onmousedown = e => { e.preventDefault(); submit(list[+b.dataset.i].label); }; });
  };
  const submit = text => {
    const t = String(text || '').trim();
    list = []; sel = -1; draw();
    if (!t) return;
    input.value = t;
    onSubmit(t);
  };
  input.oninput = () => { list = Quiz.suggest(S.dict, input.value, 7); sel = list.length ? 0 : -1; draw(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' && list.length) { sel = (sel + 1) % list.length; draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && list.length) { sel = (sel - 1 + list.length) % list.length; draw(); e.preventDefault(); }
    else if (e.key === 'Tab' && list.length) { input.value = list[Math.max(0, sel)].label; list = []; draw(); e.preventDefault(); }
    else if (e.key === 'Enter') submit(sel >= 0 && list[sel] ? list[sel].label : input.value);
    else if (e.key === 'Escape') { list = []; draw(); }
  };
  input.onblur = () => setTimeout(() => { list = []; draw(); }, 100);
  return { submit: () => submit(sel >= 0 && list[sel] ? list[sel].label : input.value), close: () => { list = []; draw(); } };
}
window.bindGuess = bindGuess;

/* ------------------------------- Générique du jour ------------------------------- */
const D = { data: null, playing: false, board: null };

function fmtWait(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
}

async function openDaily() {
  S.view = 'daily';
  S.onLeave = () => Clip.reset();
  view.innerHTML = '<div class="page"><div class="empty"><div class="spinner" style="margin:0 auto 14px"></div>Préparation du générique du jour…</div></div>';
  const d = await api.dailyToday();
  if (S.view !== 'daily') return;
  D.data = d;
  D.board = null;
  if (d.none || !d.audio) {
    view.innerHTML = `<div class="page"><div class="card empty">Le catalogue est encore en préparation : reviens dans un instant.<div class="actions" style="justify-content:center"><button class="btn" id="back">Accueil</button></div></div></div>`;
    $('#back').onclick = () => { S.onLeave(); S.onLeave = null; refreshState().then(renderHome); };
    return;
  }
  setPresence({ details: 'Générique du jour', state: `Défi n° ${d.number}` });
  renderDaily();
  Clip.load(d.audio).then(ok => { if (!ok && S.view === 'daily') toast("L'extrait n'a pas pu être chargé (connexion ?)."); });
  if (Daily.isDone(d.result)) loadBoard();
}
window.openDaily = openDaily;

function clipBar(unlocked) {
  const total = Daily.CLIPS[Daily.CLIPS.length - 1];
  const marks = Daily.CLIPS.slice(0, -1).map(s => `<i class="mark" style="left:${(s / total) * 100}%"></i>`).join('');
  return `<div class="clipbar"><div class="unlocked" style="width:${(unlocked / total) * 100}%"></div><div class="played" id="played"></div>${marks}</div>
    <div class="clipscale"><span>0 s</span><span>${total} s</span></div>`;
}

function triesHtml(r) {
  const rows = [];
  for (let i = 0; i < Daily.TRIES; i++) {
    const g = r.guesses[i];
    const cls = !g ? '' : g.ok ? 'ok' : g.skip ? 'skip' : 'ko';
    const txt = !g ? '' : g.skip ? 'Passé' : esc(g.text);
    rows.push(`<div class="try ${cls}"><span class="n">${i + 1}</span><span class="t">${txt}</span><span class="s">${g ? (g.ok ? '✓' : g.skip ? '—' : '✗') : Daily.CLIPS[i] + ' s'}</span></div>`);
  }
  return `<div class="tries">${rows.join('')}</div>`;
}

function hintsHtml(info, misses) {
  const h = Daily.hints(info, misses);
  const lockedN = Math.max(0, 5 - h.length);
  if (!h.length && !lockedN) return '';
  return `<div class="hints">${h.map(x => `<div class="hint-box"><span>${esc(x.label)}</span><b>${esc(x.value)}</b></div>`).join('')}${'<div class="hint-box locked"><span>Indice</span><b>🔒</b></div>'.repeat(lockedN)}</div>`;
}

function statsHtml(st) {
  const max = Math.max(1, ...st.dist);
  return `<div class="dstats">
      <div><b>${st.played}</b><span>joués</span></div>
      <div><b>${st.pct} %</b><span>gagnés</span></div>
      <div><b>${st.streak}</b><span>série</span></div>
      <div><b>${st.maxStreak}</b><span>record</span></div>
    </div>
    <div class="dist">${st.dist.map((n, i) => `<div class="drow"><span>${i + 1}</span><div class="dbar"><i style="width:${Math.max(6, (n / max) * 100)}%">${n}</i></div></div>`).join('')}</div>`;
}

function boardHtml() {
  const b = D.board;
  if (!b) return '<div class="muted small">Chargement…</div>';
  if (!b.ok) {
    if (b.reason === 'no-account') return '<div class="muted small" style="line-height:1.5">Ouvre AniQuizz depuis le launcher Ednid Factory, connecté, pour comparer ton résultat avec tes amis.</div>';
    if (b.reason === 'missing') return '<div class="muted small" style="line-height:1.5">Le classement entre amis n\'est pas encore activé sur le serveur. Ton résultat est gardé sur ton PC.</div>';
    return '<div class="muted small">Classement indisponible pour le moment.</div>';
  }
  if (!b.rows.length) return '<div class="muted small">Aucun ami n\'a encore joué aujourd\'hui.</div>';
  return `<div class="players">${b.rows.map((x, i) => `<div class="player ${x.me ? 'me' : ''}"><b style="width:18px">${i + 1}</b>${avatarHtml(x.name, x.avatar, x.uid)}<div class="who"><b>${esc(x.name)}${x.me ? ' (toi)' : ''}</b></div><b>${x.won ? `${x.tries}/6` : 'X/6'}</b></div>`).join('')}</div>`;
}

async function loadBoard() {
  D.board = await api.dailyBoard().catch(() => ({ ok: false }));
  const el = $('#board');
  if (el) el.innerHTML = boardHtml();
}

function renderDaily() {
  const d = D.data;
  const r = d.result;
  const done = Daily.isDone(r);
  const misses = r.guesses.filter(g => !g.ok).length;
  const clip = done ? 30 : Daily.clipFor(r.guesses);
  const info = d.info || {};
  const t = info.theme || {};
  let main;
  if (!done) {
    main = `
      <div class="daily-player">
        <button class="playbtn" id="play" title="Écouter">${'<svg viewBox="0 0 24 24"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>'}</button>
        <div style="flex:1">${clipBar(clip)}</div>
      </div>
      <div class="muted small" style="text-align:center">Essai ${r.guesses.length + 1} sur ${Daily.TRIES} : extrait de <b>${clip} seconde${clip > 1 ? 's' : ''}</b>, depuis le début du générique.</div>
      <div class="answer-box" style="width:100%">
        <div class="sugg hidden" id="sugg"></div>
        <input id="answer" placeholder="Quel est cet animé ?" autocomplete="off" spellcheck="false">
      </div>
      <div class="actions" style="justify-content:space-between;margin-top:0">
        <button class="btn ghost" id="skip">${r.guesses.length < Daily.TRIES - 1 ? `Passer (+${Daily.CLIPS[r.guesses.length + 1] - clip} s)` : 'Abandonner'}</button>
        <button class="btn primary" id="submit">Valider</button>
      </div>`;
  } else {
    main = `
      <div class="reveal" style="grid-template-columns:150px 1fr;width:100%">
        <img src="${esc(info.cover || '')}" alt="" style="width:150px">
        <div>
          <div class="verdict ${r.won ? 'ok' : 'ko'}">${r.won ? `Trouvé en ${r.guesses.length} essai${r.guesses.length > 1 ? 's' : ''} !` : 'Raté pour aujourd\'hui'}</div>
          <h2>${esc(mainTitle(info.titles))}</h2>
          <div class="alt">${altTitles(info.titles || {}).map(esc).join(' · ')}</div>
          <div class="song">${esc(Quiz.themeLabel(t))} · <b>« ${esc(t.song || '')} »</b>${(t.artists || []).length ? ` — ${esc(t.artists.map(a => a.name).join(', '))}` : ''}</div>
        </div>
      </div>
      <div class="share-row">
        <div class="squares">${Daily.squares(r)}</div>
        <button class="btn primary" id="share">Copier mon résultat</button>
        <button class="btn" id="listen">Écouter le générique</button>
      </div>
      <div class="muted small" style="text-align:center">Prochain générique dans ${fmtWait(d.nextAt - Date.now())}.</div>`;
  }
  view.innerHTML = `<div class="page daily">
    <div class="daily-head"><h1>Le générique du jour</h1><span class="tag">n° ${d.number} · ${Daily.dayLabel(d.day)}</span><span class="grow"></span><button class="btn ghost" id="back">Accueil</button></div>
    <div class="daily-grid">
      <section class="card daily-main">
        ${main}
        ${triesHtml(r)}
        ${hintsHtml(info, done ? 5 : misses)}
        <div class="attrib" style="position:static;margin-top:4px"><span>Extraits : <button class="link" id="atLink">AnimeThemes.moe</button></span></div>
      </section>
      <aside class="side-col">
        <div class="card"><h2>Tes stats</h2>${statsHtml(d.stats)}</div>
        <div class="card"><h2>Tes amis aujourd'hui</h2><div id="board">${done ? boardHtml() : '<div class="muted small" style="line-height:1.5">Le classement apparaît quand tu as fini ton défi.</div>'}</div></div>
      </aside>
    </div>
  </div>`;
  $('#back').onclick = () => { Clip.reset(); S.onLeave = null; refreshState().then(renderHome); };
  $('#atLink').onclick = () => api.openExternal('https://animethemes.moe/');
  if (!done) {
    const total = Daily.CLIPS[Daily.CLIPS.length - 1];
    const played = $('#played');
    $('#play').onclick = async () => {
      if (!(await Clip.load(d.audio))) return toast("L'extrait n'a pas pu être chargé (connexion ?).");
      Clip.play(0, clip, { onTick: s => { if (played) played.style.width = `${(s / total) * 100}%`; } });
    };
    const g = bindGuess($('#answer'), $('#sugg'), text => guess(text));
    $('#submit').onclick = () => g.submit();
    $('#skip').onclick = () => guess(null);
    setTimeout(() => { const i = $('#answer'); if (i) i.focus(); }, 30);
  } else {
    $('#share').onclick = async () => { await api.copy(Daily.shareText(r)); toast('Résultat copié : colle-le où tu veux (sans la réponse).'); };
    $('#listen').onclick = async () => { if (await Clip.load(d.audio)) Clip.play(0, 30); };
  }
}

async function guess(text) {
  const d = D.data;
  const r = d.result;
  if (Daily.isDone(r)) return;
  Clip.stop();
  const ok = text ? Quiz.isCorrect(text, { titles: (d.info || {}).titles, accept: (d.info || {}).accept }) : false;
  r.guesses.push(text ? { text, ok } : { skip: true });
  r.won = r.guesses.some(g => g.ok);
  const st = await api.dailySave(r);
  if (st) d.stats = st;
  if (st && st.gained) window.notesToast(st);
  if (!ok && text) toast(`« ${text} » : ce n'est pas ça.`, 2200);
  renderDaily();
  if (Daily.isDone(r)) {
    loadBoard();
    if (await Clip.load(d.audio)) Clip.play(0, 30);
  } else {
    // on fait écouter tout de suite l'extrait plus long
    const btn = $('#play');
    if (btn) btn.click();
  }
}
