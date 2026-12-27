// Peer-to-peer rooms over PeerJS / WebRTC data channels.
// Star topology: guests connect to the host. Each player owns their own movement;
// the host owns room membership, spawns, health and hit results. This is not a
// cheat-proof server: a modified client or host can lie.
const PREFIX = 'steel-dominion-v1-';
const MAX_PLAYERS = 4, TIMEOUT = 8000, REJOIN_WINDOW = 20000;

const num = (v, lim = 1e4) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;
const vec = (a, n, lim) => Array.isArray(a) && a.length === n && a.every(v => num(v, lim));
const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Commander';
const validState = m => num(m.seq, 1e9) && num(m.ts, 1e13) && vec(m.p, 3, 300) && vec(m.q, 4, 1.01) && num(m.ty, 7) && num(m.ge, 1) && vec(m.tr, 2, 60) && num(m.sp, 60);
const validFire = m => num(m.sid, 1e9) && vec(m.o, 3, 320) && vec(m.d, 3, 1.01) && num(m.vt, 1e13);

function peerOptions() {
  // ?peer=host:port points at your own PeerServer; otherwise the public PeerJS cloud is used.
  const custom = new URLSearchParams(location.search).get('peer');
  const config = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, ...(window.STEEL_ICE_SERVERS || [])] };
  if (!custom) return { config };
  const [host, port] = custom.split(':');
  return { host, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:', config };
}

// handlers: status(text), lobby(state), start(data), state(id,m), fire(id,m), event(m), closed(reason), left(id)
export function createNet(handlers) {
  let peer = null, isHost = false, room = '', me = '', hostConn = null, started = false, lighting = 'afternoon';
  let players = [], conns = new Map(), timer = null, closed = false, offset = 0, rtt = 0, bestRtt = Infinity, retries = 0, name = '', joinTimer = null;
  // token identifies this tab across reconnects
  let token;
  try { token = sessionStorage.getItem('sd-token'); if (!token) sessionStorage.setItem('sd-token', token = crypto.randomUUID?.() || String(Math.random()).slice(2)); } catch { token = String(Math.random()).slice(2); }

  const now = () => performance.now();
  const hostNow = () => now() + offset;
  const send = (c, m) => { if (c?.open) try { c.send(m); } catch { /* channel closing */ } };
  const broadcast = (m, except) => conns.forEach((c, id) => { if (id !== except) send(c, m); });
  const lobbyState = () => ({ room, players: players.map(({ token, lastSeen, conn, ...p }) => p), me, isHost, started });
  const publishLobby = () => { broadcast({ t: 'lobby', players: lobbyState().players }); handlers.lobby(lobbyState()); };

  function close(reason) {
    if (closed) return; closed = true;
    clearInterval(timer); clearTimeout(joinTimer);
    peer?.destroy(); peer = null; conns.clear(); players = [];
    if (reason) handlers.closed(reason);
  }

  function open(id) {
    return new Promise((resolve, reject) => {
      if (!window.Peer) return reject(new Error('PeerJS failed to load.'));
      const p = id ? new window.Peer(id, peerOptions()) : new window.Peer(peerOptions());
      const t = setTimeout(() => { p.destroy(); reject(new Error('Connection to the signalling server timed out.')); }, 12000);
      p.once('open', () => { clearTimeout(t); resolve(p); });
      p.once('error', e => { clearTimeout(t); p.destroy(); reject(e); });
    });
  }
  // signalling socket drops do not kill existing data channels; re-register so others can still join
  const keepSignalling = p => p.on('disconnected', () => { if (!closed && !p.destroyed) setTimeout(() => { if (!closed && !p.destroyed) p.reconnect(); }, 1500); });

  // ---------------- host ----------------
  async function host(playerName) {
    closed = false; isHost = true; name = cleanName(playerName); me = 'p0'; offset = 0;
    handlers.status('Contacting signalling server…');
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 3 && !peer; attempt++) {
      room = [...crypto.getRandomValues(new Uint8Array(6))].map(b => letters[b % letters.length]).join('');
      try { peer = await open(PREFIX + room); }
      catch (e) { if (e.type !== 'unavailable-id' || attempt === 2) { handlers.status('Could not create room: ' + (e.message || e.type)); return; } }
    }
    if (closed) return peer?.destroy();
    keepSignalling(peer);
    players = [{ id: 'p0', slot: 0, name, ready: false, connected: true, hp: 1000, kills: 0, token }];
    peer.on('connection', accept);
    peer.on('error', e => handlers.status('Network error: ' + e.type));
    timer = setInterval(() => {
      for (const p of [...players]) {
        if (p.id === me) continue;
        if (p.connected && now() - p.lastSeen > TIMEOUT) lost(p);
        else if (!p.connected && now() - p.lostAt > REJOIN_WINDOW) remove(p);
      }
    }, 1000);
    publishLobby();
  }
  function accept(conn) {
    let player = null;
    const helloTimer = setTimeout(() => { if (!player) conn.close(); }, 6000);
    conn.on('data', m => {
      if (!m || typeof m !== 'object') return;
      if (!player) {
        if (m.t !== 'hello' || typeof m.token !== 'string') return;
        clearTimeout(helloTimer);
        const reject = reason => { send(conn, { t: 'reject', reason }); setTimeout(() => conn.close(), 500); };
        player = players.find(p => p.token === m.token.slice(0, 64));
        if (player) { // same tab again: reconnect or duplicate
          if (player.id === me || (player.connected && player.conn?.open && now() - player.lastSeen < 2500)) { player = null; return reject('This player is already in the room.'); }
          player.conn?.close();
        } else {
          if (players.length >= MAX_PLAYERS) return reject('Room is full (4 players).');
          const slot = [0, 1, 2, 3].find(s => !players.some(p => p.slot === s));
          let id; do id = 'p' + Math.floor(Math.random() * 1e6); while (players.some(p => p.id === id));
          player = { id, slot, name: cleanName(m.name), ready: false, hp: 1000, kills: 0, token: m.token.slice(0, 64) };
          players.push(player);
        }
        Object.assign(player, { conn, connected: true, lastSeen: now() });
        conns.set(player.id, conn);
        send(conn, { t: 'welcome', id: player.id, started, lighting, hp: player.hp });
        publishLobby();
        if (started) { send(conn, { t: 'start', lighting, players: lobbyState().players }); handlers.joined?.(player); }
        return;
      }
      if (player.conn !== conn) return;
      player.lastSeen = now();
      switch (m.t) {
        case 'ping': if (num(m.c, 1e13)) send(conn, { t: 'pong', c: m.c, h: now() }); break;
        case 'ready': player.ready = !!m.v; publishLobby(); break;
        case 's': if (started && validState(m)) { broadcast({ ...m, id: player.id }, player.id); handlers.state(player.id, m); } break;
        case 'fire': if (started && validFire(m)) handlers.fire(player.id, m); break;
        case 'respawn': if (started) handlers.event({ t: 'respawnRequest', id: player.id }); break;
        case 'bye': remove(player); break;
      }
    });
    conn.on('close', () => { clearTimeout(helloTimer); if (player?.conn === conn && !closed) lost(player); });
  }
  function lost(p) {
    if (!p.connected) return;
    p.connected = false; p.lostAt = now(); p.ready = false;
    p.conn?.close(); conns.delete(p.id);
    if (!started) return remove(p);
    publishLobby();
  }
  function remove(p) {
    p.conn?.close(); conns.delete(p.id);
    players = players.filter(q => q !== p);
    handlers.left(p.id); broadcast({ t: 'left', id: p.id }); publishLobby();
  }

  // ---------------- guest ----------------
  async function join(code, playerName) {
    closed = false; isHost = false; room = code; name = cleanName(playerName); retries = 0;
    handlers.status('Contacting signalling server…');
    try { peer = await open(); } catch (e) { handlers.status('Could not connect: ' + (e.message || e.type)); return; }
    if (closed) return peer.destroy();
    keepSignalling(peer);
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') { if (started) return retry(); const r = 'Room not found.'; close(); handlers.status(r); }
      else handlers.status('Network error: ' + e.type);
    });
    connect();
    let lastPing = 0;
    timer = setInterval(() => {
      if (!hostConn) return;
      if (now() - lastPing > 1000) { lastPing = now(); send(hostConn, { t: 'ping', c: now() }); }
      if (hostConn.lastSeen && now() - hostConn.lastSeen > TIMEOUT) { hostConn.lastSeen = 0; hostConn.close(); retry(); }
    }, 500);
  }
  function connect() {
    handlers.status('Connecting to room ' + room + '…');
    clearTimeout(joinTimer);
    // PeerJS cannot open a connection while its signalling socket is down
    const conn = peer.disconnected ? null : peer.connect(PREFIX + room, { reliable: true, serialization: 'json' });
    if (!conn) {
      try { peer.reconnect(); } catch { /* socket still closing */ }
      joinTimer = setTimeout(retry, 2500);
      return;
    }
    hostConn = conn;
    joinTimer = setTimeout(() => {
      if (conn.welcomed || closed) return;
      if (started) return retry();
      close(); handlers.status('Connection timed out. A firewall or NAT may be blocking peer-to-peer traffic.');
    }, 10000);
    conn.on('open', () => { conn.lastSeen = now(); send(conn, { t: 'hello', name, token }); });
    conn.on('data', m => {
      if (conn !== hostConn || !m || typeof m !== 'object') return;
      conn.lastSeen = now();
      switch (m.t) {
        case 'welcome': conn.welcomed = true; retries = 0; me = String(m.id); clearTimeout(joinTimer); break;
        case 'reject': { const r = String(m.reason).slice(0, 80); close(); handlers.status('Join refused: ' + r); break; }
        case 'lobby': if (Array.isArray(m.players) && m.players.length <= MAX_PLAYERS) { players = m.players.filter(p => p && num(p.slot, 3)).map(p => ({ ...p, name: cleanName(p.name) })); handlers.lobby(lobbyState()); } break;
        case 'pong': if (num(m.c, 1e13) && num(m.h, 1e13)) { rtt = now() - m.c; if (rtt < bestRtt * 1.3) { bestRtt = Math.min(bestRtt, rtt); offset = m.h + rtt / 2 - now(); } } break;
        case 'start': if (Array.isArray(m.players)) { const rejoin = started; started = true; players = m.players; handlers.start({ lighting: m.lighting, players: lobbyState().players, me, rejoin }); } break;
        case 's': if (validState(m) && typeof m.id === 'string') handlers.state(m.id, m); break;
        case 'fire': if (validFire(m) && typeof m.id === 'string') handlers.fire(m.id, m); break;
        case 'hit': case 'spawn': handlers.event(m); break;
        case 'left': handlers.left(String(m.id)); break;
        case 'closing': close('The host ended the match.'); break;
      }
    });
    conn.on('close', () => { if (conn === hostConn && !closed) { if (conn.welcomed || started) retry(); } });
  }
  function retry() {
    if (closed || retry.pending) return;
    if (++retries > 3) return close(started ? 'Lost connection to the host. The room has closed.' : 'Host disconnected.');
    handlers.status(`Connection lost. Reconnecting (${retries}/3)…`);
    retry.pending = true;
    setTimeout(() => { retry.pending = false; if (!closed) { hostConn?.close(); connect(); } }, 1500);
  }

  return {
    host, join,
    get isHost() { return isHost; }, get me() { return me; }, get players() { return players; }, get started() { return started; },
    get active() { return !closed && !!peer; }, get rtt() { return rtt; }, get room() { return room; },
    hostNow,
    ready() {
      const p = players.find(p => p.id === me); if (!p) return;
      if (isHost) { p.ready = !p.ready; publishLobby(); } else send(hostConn, { t: 'ready', v: !p.ready });
    },
    start(light) {
      if (!isHost || players.length < 2 || !players.every(p => p.ready && p.connected)) return;
      started = true; lighting = light;
      players.forEach(p => { p.hp = 1000; p.kills = 0; });
      broadcast({ t: 'start', lighting, players: lobbyState().players });
      handlers.start({ lighting, players: lobbyState().players, me });
    },
    sendState(m) { if (isHost) broadcast({ t: 's', id: me, ...m }); else send(hostConn, { t: 's', ...m }); },
    sendFire(m, from = me) { if (isHost) broadcast({ t: 'fire', ...m, id: from }, from); else send(hostConn, { t: 'fire', ...m }); },
    requestRespawn() { send(hostConn, { t: 'respawn' }); },
    broadcast,
    leave() {
      if (isHost) broadcast({ t: 'closing' }); else send(hostConn, { t: 'bye' });
      const p = peer; peer = null; closed = true; clearInterval(timer); clearTimeout(joinTimer);
      setTimeout(() => p?.destroy(), 150);
      conns.clear(); players = []; started = false;
    },
  };
}
