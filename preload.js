'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => { const h = (_e, ...a) => fn(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

// Launcher Ednid Factory : compte, thème, présence (src/ednid-link.js)
contextBridge.exposeInMainWorld('ednid', {
  prefs: () => call('ednid:prefs'),
  account: () => call('ednid:account'),
  presence: a => call('ednid:presence', a || null),
  resume: r => call('ednid:resume', r || null),
  stat: (key, amount, item) => call('ednid:stat', key, amount, item || null),
  takeResume: () => call('ednid:take-resume'),
  on: (ch, cb) => {
    if (!['prefs', 'account', 'resume-open'].includes(ch)) return;
    ipcRenderer.on('ednid:' + ch, (_e, d) => cb(d));
  },
});

contextBridge.exposeInMainWorld('api', {
  getState: () => call('state:get'),
  refreshSeen: () => call('seen:refresh'),
  seenIds: () => call('seen:ids'),
  ensureCatalogue: ids => call('catalogue:ensure', ids || []),
  titles: () => call('catalogue:titles'),
  animes: ids => call('catalogue:animes', ids),

  pick: (settings, players) => call('game:pick', settings, players),
  audio: (animeId, slug, source) => call('game:audio', animeId, slug, source || null),
  reveal: (animeId, slug) => call('game:reveal', animeId, slug),
  gameActive: on => call('game:active', !!on),
  report: (animeId, slug) => call('game:report', animeId, slug),
  finished: summary => call('game:finished', summary),

  dailyToday: () => call('daily:today'),
  dailySave: result => call('daily:save', result),
  dailyBoard: () => call('daily:board'),
  copy: text => call('clipboard:write', text),
  expGet: () => call('exp:get'),
  expSave: data => call('exp:save', data),
  expArt: () => call('exp:art'),
  wardrobeGet: () => call('wardrobe:get'),
  wardrobeBuy: k => call('wardrobe:buy', k),
  wardrobeEquip: k => call('wardrobe:equip', k),

  setSettings: patch => call('settings:set', patch),
  supabase: () => call('supabase:config'),
  takeJoin: () => call('room:take-join'),
  openExternal: url => call('open:external', url),
  accountChanged: () => ipcRenderer.send('account:changed'),

  onCatalogue: fn => on('catalogue:progress', fn),
  onSeen: fn => on('seen:changed', fn),
  onCommunity: fn => on('community:changed', fn),
  onJoin: fn => on('room:join', fn),
  onSucces: fn => on('succes:unlocked', fn),
});
