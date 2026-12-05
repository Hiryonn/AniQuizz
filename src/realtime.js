// Salons en temps réel : Supabase Realtime (diffusion « broadcast » et présence), le même
// projet que le launcher et Midcord. Petit client du protocole Phoenix, sans bibliothèque :
// une connexion WebSocket, un canal par salon. Marche dans la page (WebSocket du navigateur)
// et dans Node (tests).
//
//   const room = new RealtimeRoom({ url, anonKey, accessToken, topic: 'aniquizz:ABC123', key: userId });
//   room.on('broadcast', (event, payload) => …);  room.on('presence', (players) => …);
//   room.on('status', (s) => …)  // 'connecting' | 'joined' | 'closed' | 'error'
//   await room.join(); room.track({ name }); room.send('answer', { … }); room.leave();
'use strict';

class RealtimeRoom {
  constructor({ url, anonKey, accessToken, topic, key, WebSocketImpl }) {
    this.url = String(url || '').replace(/^http/, 'ws').replace(/\/$/, '') + `/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;
    this.anonKey = anonKey;
    this.accessToken = accessToken || anonKey;
    this.topic = 'realtime:' + topic;
    this.key = String(key);
    this.WS = WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    this.ref = 0;
    this.joinRef = null;
    this.handlers = {};
    this.presence = {}; // clé -> [metas]
    this.pending = new Map();
    this.queue = [];
    this.closed = false;
    this.tracked = null;
    this.joined = false;
    this.retries = 0;
  }

  on(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) { try { fn(...a); } catch (e) { console.error(e); } } }

  nextRef() { return String(++this.ref); }

  raw(event, payload, topic = this.topic) {
    const ref = this.nextRef();
    const msg = JSON.stringify({ topic, event, payload, ref, join_ref: topic === this.topic ? this.joinRef : undefined });
    if (this.ws && this.ws.readyState === 1 && (this.joined || event === 'phx_join' || topic === 'phoenix')) this.ws.send(msg);
    else if (event !== 'heartbeat') this.queue.push({ event, payload, topic });
    return ref;
  }

  join() {
    if (!this.WS) return Promise.reject(new Error('WebSocket indisponible'));
    this.closed = false;
    return new Promise((resolve, reject) => {
      this.emit('status', 'connecting');
      const ws = new this.WS(this.url);
      this.ws = ws;
      let settled = false;
      const fail = (err) => { if (!settled) { settled = true; reject(err); } };
      const timer = setTimeout(() => fail(new Error('Le serveur des salons ne répond pas')), 12000);
      ws.onopen = () => {
        this.joinRef = this.nextRef();
        this.ref = +this.joinRef;
        ws.send(JSON.stringify({
          topic: this.topic, event: 'phx_join', ref: this.joinRef, join_ref: this.joinRef,
          payload: { config: { broadcast: { self: true, ack: false }, presence: { key: this.key }, postgres_changes: [], private: false }, access_token: this.accessToken },
        }));
        clearInterval(this.hb);
        this.hb = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: this.nextRef() })); }, 25000);
      };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(typeof e.data === 'string' ? e.data : String(e.data)); } catch { return; }
        if (m.topic !== this.topic) return;
        if (m.event === 'phx_reply' && m.ref === this.joinRef) {
          clearTimeout(timer);
          if (m.payload && m.payload.status === 'ok') {
            this.joined = true;
            this.retries = 0;
            this.emit('status', 'joined');
            if (this.tracked) this.raw('presence', { type: 'presence', event: 'track', payload: this.tracked });
            const q = this.queue.splice(0);
            for (const x of q) this.raw(x.event, x.payload, x.topic);
            if (!settled) { settled = true; resolve(); }
          } else {
            const why = (m.payload && m.payload.response && (m.payload.response.reason || m.payload.response.message)) || 'refusé';
            this.emit('status', 'error', why);
            fail(new Error('Salon : ' + why));
          }
          return;
        }
        if (m.event === 'broadcast' && m.payload) this.emit('broadcast', m.payload.event, m.payload.payload || {});
        else if (m.event === 'presence_state') { this.presence = {}; this.applyDiff({ joins: m.payload || {}, leaves: {} }); }
        else if (m.event === 'presence_diff') this.applyDiff(m.payload || {});
        else if (m.event === 'phx_error' || m.event === 'phx_close') { this.joined = false; if (!this.closed) this.reconnect(); }
        else if (m.event === 'system' && m.payload && m.payload.status === 'error') this.emit('status', 'error', m.payload.message || '');
      };
      ws.onerror = () => { this.emit('status', 'error', 'connexion'); fail(new Error('Connexion au serveur des salons impossible')); };
      ws.onclose = () => {
        clearInterval(this.hb);
        const was = this.joined;
        this.joined = false;
        if (this.closed) { this.emit('status', 'closed'); return; }
        if (was || settled) this.reconnect();
        else fail(new Error('Connexion au serveur des salons fermée'));
      };
    });
  }

  reconnect() {
    if (this.closed || this.reconnecting) return;
    this.reconnecting = true;
    this.emit('status', 'connecting');
    const wait = Math.min(15000, 1000 * 2 ** this.retries++);
    setTimeout(() => {
      this.reconnecting = false;
      if (this.closed) return;
      try { this.ws && this.ws.close(); } catch { /* déjà fermée */ }
      this.join().catch(() => this.reconnect());
    }, wait);
  }

  applyDiff({ joins = {}, leaves = {} }) {
    for (const [k, v] of Object.entries(leaves)) {
      const refs = new Set(((v && v.metas) || []).map(x => x.phx_ref));
      this.presence[k] = (this.presence[k] || []).filter(x => !refs.has(x.phx_ref));
      if (!this.presence[k].length) delete this.presence[k];
    }
    for (const [k, v] of Object.entries(joins)) {
      const cur = (this.presence[k] || []).filter(x => !((v && v.metas) || []).some(y => y.phx_ref === x.phx_ref));
      this.presence[k] = [...cur, ...((v && v.metas) || [])];
    }
    this.emit('presence', this.players());
  }

  // Un joueur par clé (le dernier état envoyé)
  players() {
    return Object.entries(this.presence).map(([key, metas]) => {
      const { phx_ref, phx_ref_prev, ...meta } = metas[metas.length - 1] || {};
      return { key, ...meta };
    });
  }

  track(meta) {
    this.tracked = meta;
    if (this.joined) this.raw('presence', { type: 'presence', event: 'track', payload: meta });
  }

  send(event, payload) {
    this.raw('broadcast', { type: 'broadcast', event, payload });
  }

  leave() {
    this.closed = true;
    clearInterval(this.hb);
    try {
      if (this.ws && this.ws.readyState === 1) {
        this.ws.send(JSON.stringify({ topic: this.topic, event: 'phx_leave', payload: {}, ref: this.nextRef(), join_ref: this.joinRef }));
      }
      if (this.ws) this.ws.close();
    } catch { /* déjà fermée */ }
    this.joined = false;
  }
}

// Code de salon lisible (sans 0/O, 1/I)
function roomCode(rand = Math.random) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += A[Math.floor(rand() * A.length)];
  return s;
}

module.exports = { RealtimeRoom, roomCode };
