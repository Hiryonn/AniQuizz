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
    <div class="genres"><span class="glabel">💥 Forces</span>${chips(p.forts, 'good')}</div>
    <div class="genres"><span class="glabel">⚠️ Faiblesses</span>${chips(p.faibles, 'bad')}</div>
    ${u ? `<div class="ult-desc"><span class="big">${u.icon}</span><div><b>Ultime : ${esc(u.name)}</b><div class="muted small">${esc(u.desc)}</div></div></div>` : ''}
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

async function openWardrobe() {
  S.view = 'wardrobe';
  S.onLeave = null;
  W.data = await api.wardrobeGet();
  const e = W.data.equipped;
  W.char = e.char; W.outfit = e.outfit; W.color = e.color;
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
  const count = (c) => Object.entries(Wardrobe.CHARACTERS[c].outfits).reduce((n, [o, x]) => n + x.colors.filter(co => d.owned.includes(Wardrobe.key(c, o, co.id))).length, 0);
  const total = (c) => Object.values(Wardrobe.CHARACTERS[c].outfits).reduce((n, x) => n + x.colors.length, 0);
  view.innerHTML = `<div class="page wardrobe">
    <div class="wr-head">
      <div><h1>Garde-robe</h1><p class="muted">Gagne des notes en jouant (solo, salon, générique du jour, Expédition) et habille ton personnage.</p></div>
      <span class="grow"></span>
      <div class="wallet" title="Notes gagnées depuis le début : ${d.earned}">🎵 <b id="wallet">${d.points}</b> notes</div>
      <button class="btn ghost" id="back">Accueil</button>
    </div>
    <div class="wr-body">
      <div class="card wr-stage">
        <div class="wr-art ${owned ? '' : 'preview'}">${avatarArt(k, 240)}</div>
        <h2>${esc(ch.name)}</h2>
        <div class="muted">${esc(of.name)} · ${esc(it.co.name)}</div>
        <div class="actions" style="justify-content:center">
          ${worn ? '<span class="tag">Porté</span>'
            : owned ? '<button class="btn primary" id="wear">Porter</button>'
            : `<button class="btn primary" id="buy" ${why ? 'disabled' : ''}>Acheter · 🎵 ${it.price}</button>`}
        </div>
        ${!owned && why ? `<div class="muted small">${esc(why)}</div>` : ''}
        ${statsCard(Wardrobe.profile(k), { title: `Expédition · tenue ${of.name}`, note: 'Mêmes stats pour tous les coloris de cette tenue. Bonne réponse sur un genre fort : dégâts ×1,3 ; erreur sur un genre faible : dégâts subis ×1,3.' })}
      </div>
      <div class="card wr-shop">
        ${Object.keys(Wardrobe.CHARACTERS).length > 1 ? `<div class="wr-chars">${Object.entries(Wardrobe.CHARACTERS).map(([c, x]) => `<button class="chip ${c === W.char ? 'on' : ''}" data-char="${c}">${esc(x.name)} <span class="muted">${count(c)}/${total(c)}</span></button>`).join('')}</div>` : `<div class="muted small" style="margin-bottom:10px">${esc(ch.desc)} · ${count(W.char)} / ${total(W.char)} possédés</div>`}
        ${Object.entries(ch.outfits).map(([o, x]) => {
          const baseKey = Wardrobe.key(W.char, o, x.colors[0].id);
          const hasOutfit = d.owned.includes(baseKey);
          return `<div class="wr-outfit">
            <h3>${esc(x.name)} ${hasOutfit ? '' : `<span class="tag">Tenue · 🎵 ${x.price}</span>`}</h3>
            <div class="wr-colors">${x.colors.map((co, i) => {
              const ck = Wardrobe.key(W.char, o, co.id);
              const mine = d.owned.includes(ck);
              const sel = o === W.outfit && co.id === W.color;
              const price = i === 0 ? x.price : co.price;
              return `<button class="wr-color ${sel ? 'on' : ''} ${mine ? 'mine' : ''}" data-outfit="${o}" data-color="${co.id}" title="${esc(co.name)}">
                <span class="mini">${avatarArt(ck, 64)}</span>
                <span class="small">${esc(co.name)}</span>
                <span class="small ${mine ? 'muted' : ''}">${mine ? (d.equipped.outfit === o && d.equipped.color === co.id && d.equipped.char === W.char ? 'Porté' : 'À toi') : `🎵 ${price}`}</span>
              </button>`;
            }).join('')}</div>
          </div>`;
        }).join('')}
      </div>
    </div>
  </div>`;
  $('#back').onclick = () => refreshState().then(renderHome);
  view.querySelectorAll('[data-char]').forEach(b => { b.onclick = () => { W.char = b.dataset.char; const o = Object.keys(Wardrobe.CHARACTERS[W.char].outfits)[0]; W.outfit = o; W.color = Wardrobe.CHARACTERS[W.char].outfits[o].colors[0].id; renderWardrobe(); }; });
  view.querySelectorAll('.wr-color').forEach(b => { b.onclick = () => { W.outfit = b.dataset.outfit; W.color = b.dataset.color; renderWardrobe(); }; });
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
