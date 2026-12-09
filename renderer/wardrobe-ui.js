/* global api, Wardrobe, S, $, esc, view, toast, setPresence, refreshState, renderHome */
// Garde-robe : personnages, tenues et coloris achetés avec les notes (règles : src/wardrobe.js).
'use strict';

const W = { data: null, char: null, outfit: null, color: null };

// Image d'un article : l'illustration si elle existe, sinon la silhouette dessinée
function avatarArt(k, size = 200, data = W.data) {
  const src = data && data.art && data.art[k];
  if (src) return `<img class="avatar-img" src="${esc(src)}" alt="" style="width:${size}px;height:${Math.round(size * 1.4)}px">`;
  return Wardrobe.svg(k, { size });
}
window.avatarArt = avatarArt;

// Fiche de combat d'une tenue (garde-robe, Expédition) : p = Wardrobe.profile() ou Exp.heroStats()
function statsCard(p, { title = '', note = '' } = {}) {
  const chips = (list, cls) => list.length ? list.map(g => `<span class="gchip ${cls}">${esc(Wardrobe.genreName(g))}</span>`).join('') : '<span class="muted small">—</span>';
  const u = p.ultime;
  return `<div class="stats-card">
    ${title ? `<h3>${esc(title)}</h3>` : ''}
    ${Object.entries(Wardrobe.STATS).map(([id, s]) => `<div class="stat" title="${esc(s.name)} : ${esc(s.hint)}">
      <span>${esc(s.name)} <span class="muted small">${esc(s.hint)}</span></span>
      <div class="sbar"><i style="width:${Math.min(100, (p[id] / s.max) * 100)}%"></i></div>
      <b>${p[id]}${s.unit}</b></div>`).join('')}
    <div class="genres"><span class="glabel">💥 Forces</span>${chips(p.forts, 'good')}${(p.fortsAVenir || []).map(f => `<span class="gchip" title="Débloqué au niveau ${f.niveau}">🔒 ${esc(Wardrobe.genreName(f.genre))} · niv. ${f.niveau}</span>`).join('')}</div>
    <div class="genres"><span class="glabel">⚠️ Faiblesses</span>${chips(p.faibles, 'bad')}</div>
    <div class="muted small">PV max : <b>${Math.round(1.1 * p.con + 10)}</b> (1,1 × Constitution + 10, comme dans le Nexus)</div>
    ${u ? `<div class="ult-desc"><img class="ult-ico" src="../assets/nexus/ultimes/${esc(u.icone)}.webp" alt=""><div><b>Capacité : ${esc(u.nom)}</b> <span class="muted small">· recharge ${u.cd} tours${p.level >= 20 ? ` (${Math.max(1, u.cd - (p.level >= 40 ? 2 : 1))} à ce niveau)` : ''}</span><div class="muted small">${esc(u.desc)}</div></div></div>` : ''}
    ${note ? `<div class="muted small" style="margin-top:6px">${esc(note)}</div>` : ''}
  </div>`;
}
window.statsCard = statsCard;

// Personnage équipé (pour l'accueil et l'Expédition)
async function equippedArt(size) {
  if (!W.data) W.data = await api.wardrobeGet();
  const e = W.data.equipped;
  return avatarArt(Wardrobe.key(e.char, e.outfit, e.color), size);
}
window.equippedArt = equippedArt;

/* ------------------------- Choix d'un personnage (liste façon Discord) ------------------------- */
// Icône ronde d'un personnage : la tête (assets …/icone/) si elle est là, sinon l'illustration ou la silhouette
function charIcon(k, data = W.data) {
  const art = (data && data.art) || {};
  const src = art[`${k}@head`] || art[k];
  if (src) return `<span class="cp-ico"><img src="${esc(src)}" alt=""></span>`;
  return `<span class="cp-ico svg">${Wardrobe.svg(k, { size: 40 })}</span>`;
}
window.charIcon = charIcon;

const ownedIn = (data, c, o) => Wardrobe.CHARACTERS[c].outfits[o].colors.filter(co => (data.owned || []).includes(Wardrobe.key(c, o, co.id)));
// Coloris à montrer pour un personnage ou une tenue : le porté, sinon le premier possédé, sinon le premier
function showKey(data, c, o) {
  const eq = data.equipped || {};
  const outs = o ? [o] : Object.keys(Wardrobe.CHARACTERS[c].outfits);
  if (eq.char === c && outs.includes(eq.outfit)) return Wardrobe.key(c, eq.outfit, eq.color);
  for (const oo of outs) { const m = ownedIn(data, c, oo); if (m.length) return Wardrobe.key(c, oo, m[0].id); }
  const oo = outs[0];
  return Wardrobe.key(c, oo, Wardrobe.CHARACTERS[c].outfits[oo].colors[0].id);
}

/** Liste des personnages (colonne de gauche). taken : personnages déjà pris (grisés). */
function charListHtml(data, sel, { taken = [], filter = '' } = {}) {
  const blocked = new Set(taken);
  const f = filter.trim().toLowerCase();
  return Object.entries(Wardrobe.CHARACTERS).filter(([, ch]) => !f || ch.name.toLowerCase().includes(f)).map(([c, ch]) => {
    const n = Object.keys(ch.outfits).reduce((t, o) => t + ownedIn(data, c, o).length, 0);
    const tot = Object.values(ch.outfits).reduce((t, x) => t + x.colors.length, 0);
    const off = blocked.has(c);
    return `<button class="cp-row ${c === sel ? 'on' : ''} ${off ? 'off' : ''}" data-char="${c}" ${off ? 'disabled' : ''}>
      ${charIcon(showKey(data, c), data)}
      <span class="cp-name"><b>${esc(ch.name)}</b><span class="muted small">${off ? 'Déjà pris' : `Niv. ${Wardrobe.charLevel(data, c)} · ${n} / ${tot} coloris`}</span></span>
    </button>`;
  }).join('') || '<div class="muted small" style="padding:10px">Aucun personnage.</div>';
}

/** Tenues d'un personnage (vignettes). onlyOwned : tenues sans coloris possédé grisées. */
function outfitsHtml(data, c, selOutfit, { onlyOwned = false } = {}) {
  const ch = Wardrobe.CHARACTERS[c];
  return `<div class="cp-grid">${Object.entries(ch.outfits).map(([o, x]) => {
    const mine = ownedIn(data, c, o).length;
    const lock = onlyOwned && !mine;
    const hasBase = (data.owned || []).includes(Wardrobe.key(c, o, x.colors[0].id));
    return `<button class="cp-card ${o === selOutfit ? 'on' : ''} ${lock ? 'locked' : ''}" data-outfit="${esc(o)}" ${lock ? 'disabled' : ''}>
      <span class="cp-art">${avatarArt(showKey(data, c, o), 74, data)}</span>
      <b>${esc(x.name)}</b>
      <span class="muted small">${mine ? `${mine} / ${x.colors.length} coloris` : hasBase ? '' : `🎵 ${x.price}`}${lock ? ' · 🔒' : ''}</span>
    </button>`;
  }).join('')}</div>`;
}

/** Coloris d'une tenue. onlyOwned : seuls les coloris possédés sont cliquables. */
function colorsHtml(data, c, o, selColor, { onlyOwned = false } = {}) {
  const x = Wardrobe.CHARACTERS[c].outfits[o];
  const eq = data.equipped || {};
  return `<div class="cp-grid colors">${x.colors.map((co, i) => {
    const k = Wardrobe.key(c, o, co.id);
    const mine = (data.owned || []).includes(k);
    const lock = onlyOwned && !mine;
    const price = i === 0 ? x.price : co.price;
    const worn = eq.char === c && eq.outfit === o && eq.color === co.id;
    return `<button class="cp-card color ${co.id === selColor ? 'on' : ''} ${mine ? 'mine' : ''} ${lock ? 'locked' : ''}" data-color="${esc(co.id)}" ${lock ? 'disabled' : ''} title="${esc(co.name)}">
      <span class="cp-art">${avatarArt(k, 60, data)}</span>
      <span class="small">${esc(co.name)}</span>
      <span class="small ${mine ? 'muted' : ''}">${mine ? (worn ? 'Porté' : 'À toi') : `🎵 ${price}`}</span>
    </button>`;
  }).join('')}</div>`;
}

/**
 * Fenêtre de choix d'un héros : personnage à gauche, tenue puis coloris à droite.
 *   openCharPicker({ data, value: 'perso/tenue/coloris', taken: ['perso'], title, onPick(key) })
 */
function openCharPicker({ data, value, taken = [], title = 'Choisis un personnage', onPick }) {
  const cur = Wardrobe.split(value || '');
  const st = { char: Wardrobe.CHARACTERS[cur.char] && !taken.includes(cur.char) ? cur.char : Object.keys(Wardrobe.CHARACTERS).find(c => !taken.includes(c)), outfit: null, filter: '' };
  if (st.char === cur.char) st.outfit = cur.outfit;
  const root = $('#modalRoot');
  const close = () => { root.innerHTML = ''; };
  const draw = () => {
    const ch = Wardrobe.CHARACTERS[st.char];
    root.innerHTML = `<div class="modal-bg"><div class="modal cp-modal">
      <div class="cp-head"><h2>${esc(title)}</h2><span class="grow"></span><button class="icon-btn" id="cpClose" title="Fermer">✕</button></div>
      <div class="cp-body">
        <div class="cp-list"><input class="text-input cp-search" id="cpSearch" placeholder="Rechercher…" value="${esc(st.filter)}"><div id="cpRows">${charListHtml(data, st.char, { taken, filter: st.filter })}</div></div>
        <div class="cp-main">
          ${ch ? `<div class="cp-title">${charIcon(showKey(data, st.char), data)}<div><h3>${esc(ch.name)}</h3><span class="muted small">Niveau ${Wardrobe.charLevel(data, st.char)}</span></div>
            ${st.outfit ? `<span class="grow"></span><button class="btn ghost" id="cpBack">← Tenues</button>` : ''}</div>
          ${st.outfit ? `<div class="muted small cp-step">Tenue ${esc(ch.outfits[st.outfit].name)} · choisis le coloris</div>${colorsHtml(data, st.char, st.outfit, cur.char === st.char && cur.outfit === st.outfit ? cur.color : '', { onlyOwned: true })}`
            : `<div class="muted small cp-step">Choisis une tenue</div>${outfitsHtml(data, st.char, cur.char === st.char ? cur.outfit : '', { onlyOwned: true })}`}` : ''}
        </div>
      </div>
    </div></div>`;
    $('#cpClose').onclick = close;
    root.querySelector('.modal-bg').onclick = e => { if (e.target === e.currentTarget) close(); };
    const bindRows = () => root.querySelectorAll('.cp-row:not(.off)').forEach(b => { b.onclick = () => { st.char = b.dataset.char; st.outfit = null; draw(); }; });
    bindRows();
    const search = $('#cpSearch');
    search.oninput = () => { st.filter = search.value; $('#cpRows').innerHTML = charListHtml(data, st.char, { taken, filter: st.filter }); bindRows(); };
    root.querySelectorAll('[data-outfit]').forEach(b => { b.onclick = () => { st.outfit = b.dataset.outfit; draw(); }; });
    root.querySelectorAll('[data-color]').forEach(b => { b.onclick = () => { close(); onPick(Wardrobe.key(st.char, st.outfit, b.dataset.color)); }; });
    const back = $('#cpBack');
    if (back) back.onclick = () => { st.outfit = null; draw(); };
  };
  draw();
}
window.openCharPicker = openCharPicker;

/* ------------------------------------ Garde-robe ------------------------------------ */
async function openWardrobe() {
  S.view = 'wardrobe';
  S.onLeave = null;
  W.data = await api.wardrobeGet();
  const e = W.data.equipped;
  W.char = e.char; W.outfit = e.outfit; W.color = e.color;
  W.filter = '';
  setPresence({ details: 'Garde-robe', state: 'Choisit sa tenue' });
  renderWardrobe();
}
window.openWardrobe = openWardrobe;

function renderWardrobe() {
  if (S.view !== 'wardrobe') return;
  const d = W.data;
  const ch = Wardrobe.CHARACTERS[W.char];
  const of = ch.outfits[W.outfit];
  const k = Wardrobe.key(W.char, W.outfit, W.color);
  const it = Wardrobe.item(k);
  const owned = d.owned.includes(k);
  const worn = d.equipped.char === W.char && d.equipped.outfit === W.outfit && d.equipped.color === W.color;
  const why = Wardrobe.cannotBuy(d, k);
  const lv = Wardrobe.levelOf((d.levels || {})[W.char]);
  view.innerHTML = `<div class="page wardrobe">
    <div class="wr-head">
      <div><h1>Garde-robe</h1><p class="muted">Gagne des notes en jouant (solo, salon, générique du jour, Expédition) et habille tes personnages.</p></div>
      <span class="grow"></span>
      <div class="wallet" title="Notes gagnées depuis le début : ${d.earned}">🎵 <b id="wallet">${d.points}</b> notes</div>
      <button class="btn ghost" id="back">Accueil</button>
    </div>
    <div class="wr-body three">
      <div class="card cp-list wr-list"><input class="text-input cp-search" id="wrSearch" placeholder="Rechercher un personnage…" value="${esc(W.filter || '')}"><div id="wrRows">${charListHtml(d, W.char, { filter: W.filter || '' })}</div></div>
      <div class="card wr-stage">
        <div class="wr-art ${owned ? '' : 'preview'}">${avatarArt(k, 200)}</div>
        <h2>${esc(ch.name)} <span class="tag">Niv. ${lv.level}</span></h2>
        ${lv.max ? '<div class="muted small">Niveau maximum</div>' : `<div class="lvl" style="justify-content:center"><div class="xpbar"><i style="width:${(lv.into / lv.need) * 100}%"></i></div><span class="muted small">${lv.into} / ${lv.need} XP · gagnée en Expédition</span></div>`}
        <div class="muted">${esc(of.name)} · ${esc(it.co.name)}</div>
        <div class="actions" style="justify-content:center">
          ${worn ? '<span class="tag">Porté</span>'
            : owned ? '<button class="btn primary" id="wear">Porter</button>'
            : `<button class="btn primary" id="buy" ${why ? 'disabled' : ''}>Acheter · 🎵 ${it.price}</button>`}
        </div>
        ${!owned && why ? `<div class="muted small">${esc(why)}</div>` : ''}
        ${statsCard(Wardrobe.profile(k, lv.level), { title: `Expédition · ${(Wardrobe.item(k) || { ch: { name: '' } }).ch.name} · niveau ${lv.level}`, note: (Wardrobe.profile(k, lv.level).source === 'amq' ? "Stats de cette tenue dans le Nexus d'AnimeMusicQuiz." : "Personnage absent du Nexus d'AnimeMusicQuiz : fiche créée pour AniQuizz, sur la même échelle.") + ' Comme dans le Nexus, le niveau ne change pas les stats : il débloque les autres genres forts et raccourcit la recharge de la capacité.' })}
      </div>
      <div class="card wr-shop">
        <div class="cp-title">${charIcon(showKey(d, W.char), d)}<div><h3>${esc(ch.name)}</h3><span class="muted small">${esc(ch.desc || '')}</span></div></div>
        <div class="muted small cp-step">Tenues</div>
        ${outfitsHtml(d, W.char, W.outfit)}
        <div class="muted small cp-step">Coloris de la tenue ${esc(of.name)}</div>
        ${colorsHtml(d, W.char, W.outfit, W.color)}
      </div>
    </div>
  </div>`;
  $('#back').onclick = () => refreshState().then(renderHome);
  const bindRows = () => view.querySelectorAll('.cp-row').forEach(b => { b.onclick = () => {
    W.char = b.dataset.char;
    const sk = Wardrobe.split(showKey(d, W.char));
    W.outfit = sk.outfit; W.color = sk.color;
    renderWardrobe();
  }; });
  bindRows();
  const search = $('#wrSearch');
  search.oninput = () => { W.filter = search.value; $('#wrRows').innerHTML = charListHtml(d, W.char, { filter: W.filter }); bindRows(); };
  view.querySelectorAll('[data-outfit]').forEach(b => { b.onclick = () => {
    W.outfit = b.dataset.outfit;
    const sk = Wardrobe.split(showKey(d, W.char, W.outfit));
    W.color = sk.color;
    renderWardrobe();
  }; });
  view.querySelectorAll('[data-color]').forEach(b => { b.onclick = () => { W.color = b.dataset.color; renderWardrobe(); }; });
  const wear = $('#wear');
  if (wear) wear.onclick = async () => { const r = await api.wardrobeEquip(k); if (r.ok) { W.data = { ...W.data, ...r.wardrobe }; renderWardrobe(); } };
  const buyBtn = $('#buy');
  if (buyBtn) buyBtn.onclick = async () => {
    buyBtn.disabled = true;
    const r = await api.wardrobeBuy(k);
    if (!r.ok) { toast(r.error || 'Achat impossible.'); buyBtn.disabled = false; return; }
    W.data = { ...W.data, ...r.wardrobe };
    toast(`${it.co.name} (${of.name}) est à toi !`);
    renderWardrobe();
  };
}

// Notes gagnées : petit message après une partie
function notesToast(r) {
  if (r && r.gained) setTimeout(() => toast(`🎵 +${r.gained} notes (${r.points} en tout) : à dépenser dans la garde-robe`, 3600), 900);
  if (W.data && r && typeof r.points === 'number') W.data.points = r.points;
}
window.notesToast = notesToast;
