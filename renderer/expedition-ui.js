/* global api, Quiz, Exp, Wardrobe, Clip, bindGuess, S, $, esc, view, toast, mainTitle, setPresence, refreshState, renderHome */
// « Expédition » : écrans (règles : src/expedition.js).
'use strict';

const X = { data: null, run: null, meta: {}, turn: null, seen: [], busy: false, ended: null };

function xSave() {
  return api.expSave({ run: X.run, meta: X.meta });
}

function xLeave() {
  Clip.reset();
  clearInterval(X.tick);
  clearTimeout(X.next);
  X.turn = null;
  S.onLeave = null;
  refreshState().then(renderHome);
}

async function openExpedition() {
  S.view = 'exp';
  S.onLeave = () => { Clip.reset(); clearInterval(X.tick); clearTimeout(X.next); X.turn = null; };
  const d = await api.expGet();
  X.run = d && d.run && !d.run.over ? d.run : null;
  X.meta = (d && d.meta) || {};
  X.ended = null;
  X.seen = await api.seenIds();
  X.avatar = await window.equippedArt(34).catch(() => '');
  X.avatarBig = await window.equippedArt(120).catch(() => '');
  const wr = await api.wardrobeGet().catch(() => null);
  const eq = (wr && wr.equipped) || Wardrobe.FIRST;
  X.profile = Wardrobe.profile(Wardrobe.key(eq.char, eq.outfit, eq.color));
  setPresence({ details: 'Expédition', state: X.run ? `Étage ${X.run.floor} sur ${Exp.FLOORS}` : 'Prépare son équipe' });
  xRender();
}
window.openExpedition = openExpedition;

function xRender() {
  if (S.view !== 'exp') return;
  if (X.ended) return xEnd();
  if (!X.run) return xHub();
  if (X.run.combat) return xCombat();
  if (X.run.reward) return xReward();
  if (X.run.event) return xEvent();
  return xMap();
}

/* ------------------------------------ Accueil ------------------------------------ */
function xHub() {
  const m = X.meta;
  const unlocked = Exp.unlockedHeroes(m);
  if (!X.hero || !unlocked.includes(X.hero)) X.hero = unlocked[unlocked.length - 1] || 'barde';
  view.innerHTML = `<div class="page exp">
    <section class="hero exp-hero">
      <h1>Expédition</h1>
      <p>Trois étages, des ennemis de plus en plus coriaces et un boss au bout de chacun. Chaque bonne réponse frappe l'ennemi, plus fort si tu réponds vite et si le générique est difficile ; chaque erreur te coûte des points de vie. Gagne des atouts en route et va le plus loin possible.</p>
    </section>
    <div class="cols" style="grid-template-columns:1.5fr 1fr">
      <div class="card">
        <div class="exp-who"><span>${X.avatarBig || ''}</span><div><h2 style="margin:0 0 4px">Choisis ton héros</h2><div class="muted small">Ton personnage part avec le rôle choisi. Change sa tenue dans la <button class="link" id="toWr">garde-robe</button>.</div></div></div>
        <div class="heroes">${Object.entries(Exp.HEROES).map(([id, h]) => {
          const ok = unlocked.includes(id);
          return `<button class="hero-card ${id === X.hero ? 'on' : ''} ${ok ? '' : 'locked'}" data-id="${id}" ${ok ? '' : 'disabled'}>
            <span class="big">${ok ? h.icon : '🔒'}</span><b>${esc(h.name)}</b>
            <span class="muted small">${ok ? esc(h.desc) : `À débloquer : ${esc(h.unlockText)}.`}</span>
            ${ok && h.relics.length ? `<span class="tag">${h.relics.map(r => Exp.RELICS[r].icon + ' ' + esc(Exp.RELICS[r].name)).join(', ')}</span>` : ''}
          </button>`;
        }).join('')}</div>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn primary big" id="go" ${S.st.catalogue.playable ? '' : 'disabled'}>${S.st.catalogue.playable ? 'Partir en expédition' : 'Catalogue en préparation…'}</button>
          <button class="btn ghost" id="back">Accueil</button>
        </div>
      </div>
      <div>
      <div class="card" style="margin-bottom:16px">
        ${window.statsCard(Exp.heroStats(X.hero, X.profile), { title: `${X.profile.name} · ${Exp.HEROES[X.hero].name}`, note: 'Stats de ta tenue, modifiées par le rôle choisi. Elles restent les mêmes pendant toute l\'expédition.' })}
      </div>
      <div class="card">
        <h2>Tes records</h2>
        <div class="facts" style="grid-template-columns:repeat(2,1fr)">
          <div class="fact"><b>${m.bestScore || 0}</b><span>meilleur score</span></div>
          <div class="fact"><b>${m.wins ? 'Sommet' : `Étage ${m.bestFloor || 1}`}</b><span>plus loin atteint</span></div>
          <div class="fact"><b>${m.runs || 0}</b><span>expéditions</span></div>
          <div class="fact"><b>${m.wins || 0}</b><span>victoires</span></div>
        </div>
        <div class="note">Salles : ⚔️ combat · 💀 élite (plus dur, atout rare) · 🔥 repos (soins) · 🎁 trésor (atout) · ❓ mystère · 👑 boss. Les génériques viennent surtout des animés que tu as vus.</div>
      </div>
      </div>
    </div>
  </div>`;
  view.querySelectorAll('.hero-card:not(.locked)').forEach(b => { b.onclick = () => { X.hero = b.dataset.id; xHub(); }; });
  $('#back').onclick = xLeave;
  $('#toWr').onclick = () => { S.onLeave = null; window.openWardrobe(); };
  $('#go').onclick = async () => {
    X.run = Exp.newRun(X.hero, Date.now(), X.profile);
    await xSave();
    setPresence({ details: 'Expédition', state: `Étage 1 sur ${Exp.FLOORS}` });
    xRender();
  };
}

/* ------------------------------------ Bandeau ------------------------------------ */
function xBar() {
  const r = X.run;
  const h = Exp.HEROES[r.hero];
  const p = Exp.heroStats(r.hero, Exp.profileOf(r));
  const tip = Object.entries(Wardrobe.STATS).map(([id, s]) => `${s.name} ${p[id]}${s.unit}`).join(' · ');
  const g = (list, cls) => list.map(x => `<span class="gchip ${cls}">${esc(Wardrobe.genreName(x))}</span>`).join('');
  return `<div class="exp-bar">
    <span class="exp-avatar">${X.avatar || ''}</span><span class="big">${h.icon}</span>
    <div class="hpwrap" title="${esc(tip)}"><div class="muted small">${esc(p.name ? p.name + ' · ' : '')}${esc(h.name)} · ${r.hp} / ${r.maxHp} PV${r.guard ? ` · 🛡️ garde ×${r.guard}` : ''}${r.boost ? ` · ${esc((p.ultime && p.ultime.icon) || '✨')} prochaine frappe ×${String(r.boost).replace('.', ',')}` : ''}</div><div class="hp"><i style="width:${(r.hp / r.maxHp) * 100}%"></i></div>
      ${p.ultime ? `<div class="ultbar ${(r.ult || 0) >= Exp.ULT_MAX ? 'full' : ''}" title="Ultime : ${esc(p.ultime.name)} : ${esc(p.ultime.desc)}"><i style="width:${Math.min(100, ((r.ult || 0) / Exp.ULT_MAX) * 100)}%"></i><span>${p.ultime.icon} ${esc(p.ultime.name)} ${Math.round(((r.ult || 0) / Exp.ULT_MAX) * 100)} %</span></div>` : ''}</div>
    ${p.forts.length || p.faibles.length ? `<div class="bar-genres"><div>💥 ${g(p.forts, 'good')}</div><div>⚠️ ${g(p.faibles, 'bad')}</div></div>` : ''}
    <div class="relics">${r.relics.map(id => `<span class="relic" title="${esc(Exp.RELICS[id].name)} : ${esc(Exp.RELICS[id].desc)}">${Exp.RELICS[id].icon}</span>`).join('') || '<span class="muted small">Aucun atout</span>'}</div>
    <span class="grow"></span>
    <span class="tag">Étage ${r.floor} / ${Exp.FLOORS}</span>
    <b>${r.score} pts</b>
  </div>`;
}

/* ------------------------------------- Carte ------------------------------------- */
function xMap() {
  const r = X.run;
  const next = Exp.nextRooms(r);
  const rows = r.map.length;
  const pos = (row, lane) => ({ x: 15 + lane * 35, y: 92 - (row / (rows - 1)) * 84 });
  let lines = '';
  for (let row = 0; row < rows - 1; row++) {
    for (const a of r.map[row]) {
      for (const b of r.map[row + 1]) {
        if (row + 1 < rows - 1 && Math.abs(a.lane - b.lane) > 1) continue;
        const p = pos(row, a.lane), q = pos(row + 1, b.lane);
        const walked = r.visited.includes(`${r.floor}:${row}:${a.lane}`) && r.visited.includes(`${r.floor}:${row + 1}:${b.lane}`);
        lines += `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" class="${walked ? 'walked' : ''}"/>`;
      }
    }
  }
  const nodes = r.map.flatMap((rowList, row) => rowList.map(n => {
    const p = pos(row, n.lane);
    const can = next.some(x => x.row === row && x.lane === n.lane);
    const here = r.pos && r.pos.row === row && r.pos.lane === n.lane;
    const done = r.visited.includes(`${r.floor}:${row}:${n.lane}`);
    const room = Exp.ROOMS[n.type];
    return `<button class="node ${n.type} ${can ? 'can' : ''} ${here ? 'here' : ''} ${done ? 'done' : ''}" style="left:${p.x}%;top:${p.y}%" data-row="${row}" data-lane="${n.lane}" ${can ? '' : 'disabled'} title="${room.name}">${room.icon}</button>`;
  })).join('');
  view.innerHTML = `<div class="page exp">
    ${xBar()}
    <div class="exp-map-wrap">
      <div class="card exp-map"><svg viewBox="0 0 100 100" preserveAspectRatio="none">${lines}</svg>${nodes}</div>
      <div class="card exp-side">
        <h2>Étage ${r.floor} : ${['', 'Les Coulisses', 'Le Studio', 'La Grande Scène'][r.floor] || ''}</h2>
        <p class="muted" style="line-height:1.5">${next.length ? 'Choisis ta prochaine salle sur la carte (en bas, le départ ; en haut, le boss).' : ''}</p>
        <div class="legend">${Object.values(Exp.ROOMS).map(x => `<span>${x.icon} ${x.name}</span>`).join('')}</div>
        <div class="note">Génériques : ${['', 'surtout faciles', 'surtout moyens', 'moyens et difficiles'][r.floor]} ; plus durs contre les élites et le boss.</div>
        <div class="actions" style="justify-content:flex-start">
          <button class="btn ghost" id="pause">Sauvegarder et quitter</button>
          <button class="btn ghost" id="giveup">Abandonner</button>
        </div>
      </div>
    </div>
  </div>`;
  view.querySelectorAll('.node.can').forEach(b => {
    b.onclick = async () => {
      Exp.enter(r, +b.dataset.row, +b.dataset.lane);
      await xSave();
      xRender();
    };
  });
  $('#pause').onclick = async () => { await xSave(); xLeave(); };
  $('#giveup').onclick = async () => {
    if (!confirm("Abandonner l'expédition ? Ton score sera quand même compté.")) return;
    r.over = true;
    await xFinish();
  };
}

/* -------------------------------- Événement, récompense -------------------------------- */
function xEvent() {
  const e = X.run.event;
  view.innerHTML = `<div class="page exp">${xBar()}
    <div class="card exp-panel"><div class="big-ico">${e.kind === 'repos' ? '🔥' : '❓'}</div><h2>${e.kind === 'repos' ? 'Repos' : 'Mystère'}</h2><p>${esc(e.text)}</p>
    <div class="actions" style="justify-content:center"><button class="btn primary big" id="ok">Continuer</button></div></div></div>`;
  $('#ok').onclick = async () => { Exp.closeEvent(X.run); await xSave(); xRender(); };
}

function xReward() {
  const rw = X.run.reward;
  const title = { combat: 'Victoire !', elite: 'Élite vaincue !', boss: 'Boss vaincu !', tresor: 'Un trésor !', mystere: 'Mystère' }[rw.from] || 'Récompense';
  const sub = rw.text || (rw.from === 'boss' ? `Tu montes à l'étage ${X.run.floor + 1} et récupères ${rw.heal} PV. Choisis un atout :` : rw.relics.length ? 'Choisis un atout :' : '');
  view.innerHTML = `<div class="page exp">${xBar()}
    <div class="card exp-panel">
      <div class="big-ico">${rw.from === 'boss' ? '👑' : rw.from === 'tresor' ? '🎁' : rw.from === 'mystere' ? '❓' : '🏆'}</div>
      <h2>${title}</h2>
      ${sub ? `<p>${esc(sub)}</p>` : ''}
      ${rw.relics.length ? `<div class="relic-choice">${rw.relics.map(id => `<button class="relic-card ${Exp.RELICS[id].rare ? 'rare' : ''}" data-id="${id}"><span class="big">${Exp.RELICS[id].icon}</span><b>${esc(Exp.RELICS[id].name)}</b><span class="muted small">${esc(Exp.RELICS[id].desc)}</span>${Exp.RELICS[id].rare ? '<span class="tag">Rare</span>' : ''}</button>`).join('')}</div>` : `<p>Tu récupères ${rw.heal} PV.</p>`}
      <div class="actions" style="justify-content:center"><button class="btn ${rw.relics.length ? 'ghost' : 'primary big'}" id="skipRw">${rw.relics.length ? 'Ne rien prendre' : 'Continuer'}</button></div>
    </div></div>`;
  const take = async id => {
    const boss = rw.from === 'boss';
    Exp.takeReward(X.run, id);
    await xSave();
    if (boss) setPresence({ details: 'Expédition', state: `Étage ${X.run.floor} sur ${Exp.FLOORS}` });
    xRender();
  };
  view.querySelectorAll('.relic-card').forEach(b => { b.onclick = () => take(b.dataset.id); });
  $('#skipRw').onclick = () => take(null);
}

/* ------------------------------------ Combat ------------------------------------ */
function xCombat() {
  const r = X.run;
  const c = r.combat || (X.turn && X.turn.combat); // ennemi vaincu : on l'affiche encore
  const e = c.enemy;
  const t = X.turn;
  let stage;
  if (!t || t.phase === 'loading') {
    stage = `<div class="spinner"></div><div class="loading-text">${t && t.error ? esc(t.error) : c.turns ? 'Prochain extrait…' : `${c.ambush ? 'Embuscade ! ' : ''}${esc(e.name)} approche…`}</div>`;
  } else if (t.phase === 'play') {
    const hints = [];
    if (Exp.has(r, 'partition') && t.info.year) hints.push(`📜 ${t.info.year}`);
    if (Exp.has(r, 'initiale')) { const m = mainTitle(t.info.titles); if (m) hints.push(`🔎 ${esc(m.trim()[0].toUpperCase())}…`); }
    stage = `
      <div class="timer small"><svg viewBox="0 0 100 100"><defs><linearGradient id="tgrad"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--cyan)"/></linearGradient></defs>
        <circle class="track" cx="50" cy="50" r="44"/><circle class="bar" id="tbar" cx="50" cy="50" r="44" stroke-dasharray="276.5" stroke-dashoffset="0"/></svg>
        <div class="num" id="tnum">${t.duration}</div></div>
      ${hints.length ? `<div class="pills" style="margin:0">${hints.map(h => `<span class="pill">${h}</span>`).join('')}</div>` : ''}
      <div class="answer-box">
        <div class="sugg hidden" id="sugg"></div>
        <input id="answer" placeholder="Quel est cet animé ? (une seule réponse)" autocomplete="off" spellcheck="false">
      </div>
      <div style="display:flex;gap:8px">
        <button class="btn ghost" id="skip">Je ne sais pas</button>
        ${Exp.has(r, 'joker') && !c.jokerUsed ? '<button class="btn" id="joker">🃏 Joker</button>' : ''}
        ${xUltButton()}
      </div>`;
  } else if (t.phase === 'result') {
    const o = t.outcome;
    const th = t.info.theme || {};
    stage = `<div class="exp-result">
      <img src="${esc(t.info.cover || '')}" alt="">
      <div>
        <div class="verdict ${t.ok ? 'ok' : 'ko'}">${o.joker ? '🃏 Joker : extrait passé' : t.ok ? `${o.crit ? '⚡ Critique ! ' : ''}-${o.dealt} PV à l'ennemi` : o.saved ? '🍀 Seconde chance : aucun dégât' : `Raté : tu perds ${o.taken} PV`}</div>
        ${o.heal ? `<div class="muted">🦇 +${o.heal} PV</div>` : ''}
        ${xEffects(o)}
        <h2>${esc(mainTitle(t.info.titles))}</h2>
        <div class="song">${esc(Quiz.themeLabel(th))} · <b>« ${esc(th.song || '')} »</b>${(th.artists || []).length ? ` — ${esc(th.artists.map(a => a.name).join(', '))}` : ''}</div>
        <div class="pills"><span class="pill ${t.level}">${Quiz.LEVEL_NAMES[t.level] || ''}</span>${(t.info.genres || []).map(x => `<span class="pill gpill ${o.strong.includes(x) ? 'good' : o.weak.includes(x) ? 'bad' : ''}">${esc(Wardrobe.genreName(x))}</span>`).join('')}${franchisePill(t.info)}${t.text ? `<span class="pill">Ta réponse : ${esc(t.text)}</span>` : ''}</div>
      </div></div>
      <button class="btn primary" id="cont">${o.killed || o.dead || !X.run.combat ? 'Continuer' : 'Extrait suivant'}</button>`;
  }
  view.innerHTML = `<div class="page exp">${xBar()}
    <div class="exp-fight">
      <div class="card enemy ${e.kind} ${t && t.phase === 'result' && t.ok ? 'hit' : ''}">
        <div class="tag">${{ combat: 'Combat', elite: 'Élite', boss: 'Boss' }[e.kind]}</div>
        <div class="enemy-ico">${e.icon}</div>
        <h2>${esc(e.name)}</h2>
        <div class="hp enemy-hp"><i style="width:${(e.hp / e.maxHp) * 100}%"></i></div>
        <div class="muted small">${e.hp} / ${e.maxHp} PV · attaque ${e.atk}</div>
        ${c.streak > 1 ? `<div class="tag" style="margin-top:8px">🔥 ${c.streak} d'affilée</div>` : ''}
      </div>
      <section class="stage exp-stage ${t && t.phase === 'result' && !t.ok && !t.outcome.saved && !t.outcome.joker ? 'hurt' : ''}">${stage}
        <div class="attrib"><span>Extraits : <button class="link" id="atLink">AnimeThemes.moe</button></span><span class="grow"></span><span>Génériques ${esc(Quiz.LEVEL_NAMES[c.level] || '').toLowerCase()}s</span></div>
      </section>
    </div></div>`;
  $('#atLink').onclick = () => api.openExternal('https://animethemes.moe/');
  if (!t) xNextTurn();
  else if (t.phase === 'play') xBindPlay();
  else if (t.phase === 'result') $('#cont').onclick = xAfterTurn;
}

// Forces, faiblesses, esquive, ultime… : ce qui a joué sur ce tour
function xEffects(o) {
  const p = Exp.profileOf(X.run || {});
  const tags = [];
  if (o.strong && o.strong.length) tags.push(`<span class="fx good">💥 Super efficace ! (${esc(o.strong.map(Wardrobe.genreName).join(', '))})</span>`);
  if (o.boosted) tags.push(`<span class="fx ult">${esc((p.ultime && p.ultime.icon) || '✨')} ${esc((p.ultime && p.ultime.name) || 'Ultime')} !</span>`);
  if (o.dodged) tags.push('<span class="fx good">💨 Esquive ! Aucun dégât</span>');
  if (o.guarded) tags.push(`<span class="fx good">🛡️ ${esc((p.ultime && p.ultime.name) || 'Garde')} : aucun dégât</span>`);
  if (o.weak && o.weak.length && !o.dodged && !o.guarded && !o.saved) tags.push(`<span class="fx bad">⚠️ Point faible ! (${esc(o.weak.map(Wardrobe.genreName).join(', '))})</span>`);
  return tags.length ? `<div class="fxs">${tags.join('')}</div>` : '';
}

function xUltButton() {
  const p = Exp.profileOf(X.run);
  if (!p.ultime) return '';
  const pct = Math.round(((X.run.ult || 0) / Exp.ULT_MAX) * 100);
  const ok = Exp.canUlt(X.run);
  return `<button class="btn ult-btn ${ok ? 'ready' : ''}" id="ult" ${ok ? '' : 'disabled'} title="${esc(p.ultime.desc)}">${p.ultime.icon} ${esc(p.ultime.name)}${ok ? '' : ` · ${pct} %`}</button>`;
}

// Ultime pendant l'extrait : on met à jour le bandeau sans relancer l'extrait
async function xUseUlt() {
  const p = Exp.profileOf(X.run);
  const r = Exp.useUlt(X.run);
  if (!r) return;
  const bits = [];
  if (r.heal) bits.push(`+${r.heal} PV`);
  if (r.guard) bits.push(r.guard > 1 ? `tes ${r.guard} prochaines erreurs ne coûtent rien` : 'ta prochaine erreur ne coûte rien');
  if (r.boost) bits.push(`prochaine bonne réponse ×${String(r.boost).replace('.', ',')}`);
  toast(`${p.ultime.icon} ${p.ultime.name} : ${bits.join(', ')}`, 3200);
  const bar = view.querySelector('.exp-bar');
  if (bar) bar.outerHTML = xBar();
  const b = $('#ult');
  if (b) b.outerHTML = xUltButton();
  await xSave();
}

async function xNextTurn() {
  const r = X.run;
  const c = r.combat;
  const turn = X.turn = { phase: 'loading', combat: c };
  const settings = { rounds: 4, types: 'both', difficulty: c.level, discovery: 0.25 };
  for (let attempt = 0; attempt < 3 && X.turn === turn; attempt++) {
    const p = await api.pick(settings, [{ uid: 'moi', seen: X.seen }]);
    const list = p.ok ? p.data : [];
    const fresh = list.filter(x => !r.used.includes(x.animeId));
    for (const cand of (fresh.length ? fresh : list)) {
      if (X.turn !== turn) return;
      const a = await api.audio(cand.animeId, cand.slug);
      if (!a.ok || !a.data || !a.data.url) continue;
      const info = await api.reveal(cand.animeId, cand.slug);
      if (!info) continue;
      if (!(await Clip.load(a.data.url))) continue;
      if (X.turn !== turn) return;
      Exp.useAnime(r, cand.animeId);
      Object.assign(turn, { phase: 'play', cand, info, level: cand.level, duration: Exp.duration(r), start: 5 + Math.floor(Math.random() * 35) });
      xCombat();
      return;
    }
  }
  if (X.turn === turn) { turn.error = "Aucun extrait n'a pu être chargé (connexion ?). Nouvel essai…"; xCombat(); X.next = setTimeout(() => { X.turn = null; xCombat(); }, 4000); }
}

function xBindPlay() {
  const t = X.turn;
  const dur = t.duration;
  t.startedAt = Date.now();
  const g = bindGuess($('#answer'), $('#sugg'), text => xAnswer(text));
  $('#skip').onclick = () => xAnswer(null);
  const j = $('#joker');
  if (j) j.onclick = () => xAnswer(null, true);
  const u = $('#ult');
  if (u) u.onclick = () => xUseUlt();
  setTimeout(() => { const i = $('#answer'); if (i) i.focus(); }, 30);
  Clip.play(t.start, dur + 0.5);
  clearInterval(X.tick);
  X.tick = setInterval(() => {
    if (X.turn !== t || t.phase !== 'play') return clearInterval(X.tick);
    const left = Math.max(0, dur * 1000 - (Date.now() - t.startedAt));
    const n = $('#tnum'), b = $('#tbar');
    if (n) n.textContent = Math.ceil(left / 1000);
    if (b) b.setAttribute('stroke-dashoffset', String(276.5 * (1 - left / (dur * 1000))));
    if (!left) {
      const i = $('#answer');
      g.close();
      xAnswer(i && i.value.trim() ? i.value.trim() : null);
    }
  }, 150);
}

async function xAnswer(text, joker = false) {
  const t = X.turn;
  if (!t || t.phase !== 'play') return;
  clearInterval(X.tick);
  t.phase = 'result';
  const ms = Date.now() - t.startedAt;
  t.text = text || '';
  t.ok = !!text && Quiz.isCorrect(text, { titles: t.info.titles, accept: t.info.accept });
  t.outcome = Exp.resolveTurn(X.run, { ok: t.ok, ms, level: t.level, type: (t.info.theme || {}).type, joker, genres: t.info.genres || [] });
  if (!t.ok) t.ok = false;
  if (t.outcome.dead || (X.run.over && X.run.won)) Clip.stop();
  await xSave();
  xCombat();
}

async function xAfterTurn() {
  Clip.stop();
  X.turn = null;
  if (X.run.over) return xFinish();
  xRender();
}

/* ------------------------------------- Fin ------------------------------------- */
async function xFinish() {
  const before = Exp.unlockedHeroes(X.meta);
  X.meta = Exp.finish(X.meta, X.run);
  const after = Exp.unlockedHeroes(X.meta);
  X.ended = { run: X.run, newHeroes: after.filter(h => !before.includes(h)), record: X.run.score >= X.meta.bestScore && X.run.score > 0 };
  X.run = null;
  await xSave();
  api.finished({ mode: 'expedition', rounds: X.ended.run.stats.answered, correct: X.ended.run.stats.correct, points: X.ended.run.score, rank: 1, players: 1 }).then(r => window.notesToast(r));
  xRender();
}

function xEnd() {
  const { run, newHeroes, record } = X.ended;
  const s = run.stats;
  view.innerHTML = `<div class="page exp">
    <div class="card exp-panel">
      <div class="big-ico">${run.won ? '🏆' : '💫'}</div>
      <h2>${run.won ? 'Expédition réussie !' : run.hp <= 0 ? 'Expédition terminée' : 'Expédition abandonnée'}</h2>
      <p>${run.won ? 'Tu as vaincu les trois boss.' : `Tu es allé jusqu'à l'étage ${run.floor}.`}</p>
      <div style="font-size:44px;font-weight:900;margin:6px 0">${run.score} pts</div>
      ${record ? '<div class="tag">Nouveau record !</div>' : ''}
      <div class="facts" style="margin-top:18px">
        <div class="fact"><b>${s.defeated}</b><span>ennemis vaincus</span></div>
        <div class="fact"><b>${s.correct} / ${s.answered}</b><span>bonnes réponses</span></div>
        <div class="fact"><b>${s.damage}</b><span>dégâts infligés</span></div>
      </div>
      ${newHeroes.length ? `<div class="note" style="font-size:15px">Nouveau héros débloqué : <b>${newHeroes.map(h => Exp.HEROES[h].icon + ' ' + esc(Exp.HEROES[h].name)).join(', ')}</b></div>` : ''}
      <div class="actions" style="justify-content:center">
        <button class="btn primary big" id="again">Nouvelle expédition</button>
        <button class="btn big" id="home">Accueil</button>
      </div>
    </div></div>`;
  $('#again').onclick = () => { X.ended = null; xRender(); };
  $('#home').onclick = () => { X.ended = null; xLeave(); };
}
