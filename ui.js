// Menus, lobby, settings, HUD and input (keyboard, mouse, touch).
import { settings, setSetting, isTouch } from './settings.js';
import { ZOOMS } from './camera.js';
import { SKINS } from './tank.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const SETTING_DEFS = {
  graphics: [
    ['preset', 'Quality preset', ['low', 'medium', 'high', 'ultra', 'custom']], ['lighting', 'Lighting (practice / host)', ['afternoon', 'overcast']],
    ['textureSize', 'Texture quality (reload)', [256, 512, 1024]], ['shadows', 'Shadow quality', [0, 1024, 2048, 4096]], ['aa', 'Anti-aliasing', ['none', 'smaa', 'msaa']],
    ['ao', 'Ambient occlusion', 'bool'], ['reflections', 'Sky reflections', 'bool'], ['bloom', 'Bloom', 'bool'], ['post', 'Post-processing', 'bool'],
    ['resolution', 'Render resolution', [0.5, 2, 0.05]], ['viewDistance', 'View distance (m)', [250, 900, 50]], ['particles', 'Particle quality', [0.2, 1.5, 0.1]],
    ['fpsLimit', 'FPS limit', [0, 30, 60, 120]], ['showFps', 'Show FPS', 'bool'],
  ],
  settings: [
    ['name', 'Player name', 'text'], ['mouseSens', 'Mouse sensitivity', [0.2, 3, 0.1]], ['cameraSens', 'Camera sensitivity', [0.2, 3, 0.1]], ['aimSens', 'Aim sensitivity', [0.2, 3, 0.1]],
    ['camDistance', 'Camera distance', [7, 24, 1]], ['camHeight', 'Camera height', [2, 8, 0.2]], ['camShake', 'Camera shake', [0, 2, 0.1]], ['invertY', 'Invert aiming', 'bool'], ['autoReload', 'Auto reload', 'bool'],
    ['swapSticks', 'Mirror touch layout', 'bool'], ['master', 'Master volume', [0, 1, 0.05]], ['engine', 'Engine volume', [0, 1, 0.05]], ['weapons', 'Weapon volume', [0, 1, 0.05]], ['environment', 'Environment volume', [0, 1, 0.05]], ['ui', 'UI volume', [0, 1, 0.05]],
  ],
};

export function createUI(app) {
  const root = $('ui');
  root.innerHTML = `
  <div id="hud" class="hidden">
    <div id="damage"></div><canvas id="optics" class="hidden"></canvas>
    <div id="cross"></div><div id="gunmark"></div><div id="hitmark"></div><div id="damagedir"></div><div id="note"></div>
    <canvas id="compass" width="300" height="34"></canvas><div id="fps"></div>
    <div id="status" class="box"></div><div id="gun" class="box"></div><div id="squad" class="box"></div>
    <div id="practice" class="box hidden"><select id="activity"></select><div id="pinfo"></div><button id="preset">Reset session</button></div>
    <div id="dead" class="hidden"><h2>TANK DESTROYED</h2><div id="killer"></div><button id="respawn" disabled>Respawn</button></div>
    <div id="touch" class="hidden"><div class="stick" id="stickL"><i></i></div><div class="stick" id="stickR"><i></i></div>
      <button class="tbtn" id="tFire">FIRE</button><button class="tbtn" id="tAim">AIM /<br>ZOOM</button><button class="tbtn" id="tCam">CAM</button><button class="tbtn" id="tReload">LOAD</button><button class="tbtn" id="tBrake">BRAKE</button></div>
    <button id="menubtn">Menu</button>
  </div>
  <div id="screens"></div>
  <div id="loader" class="screen"><h1>STEEL DOMINION<small>ARMOURED WARFARE</small></h1><div class="bar"><i id="loadbar"></i></div><div id="loadtext">Starting…</div></div>`;

  const screens = $('screens');
  const show = html => { screens.innerHTML = html; };
  const on = (id, fn) => $(id)?.addEventListener('click', () => { app.audio.resume(); app.audio.ui(); fn(); });
  let current = 'none';

  function menu() {
    current = 'menu';
    show(`<div class="screen shade"><h1>STEEL DOMINION<small>ARMOURED WARFARE</small></h1><nav class="menu">
      <button id="mMulti">Play Multiplayer</button><button id="mPractice">Practice Mode</button><button id="mSettings">Settings</button>
      <button id="mGraphics">Graphics Settings</button><button id="mControls">Controls</button><button id="mAbout">About</button></nav></div>`);
    on('mMulti', () => multiplayer()); on('mPractice', () => app.startPractice()); on('mSettings', () => options('settings', menu));
    on('mGraphics', () => options('graphics', menu)); on('mControls', () => controls(menu)); on('mAbout', about);
  }
  function panel(title, body, back) {
    show(`<div class="screen shade"><div class="panel"><h2>${title}</h2>${body}<div class="row"><button id="back">Back</button></div></div></div>`);
    on('back', back);
  }
  function options(kind, back) {
    current = kind;
    const body = SETTING_DEFS[kind].map(([k, label, type]) => {
      const v = settings[k]; let input;
      if (type === 'bool') input = `<input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}>`;
      else if (type === 'text') input = `<input data-k="${k}" maxlength="16" value="${esc(v)}">`;
      else if (kind === 'graphics' && ['preset', 'lighting', 'textureSize', 'shadows', 'aa', 'fpsLimit'].includes(k)) input = `<select data-k="${k}">${type.map(o => `<option ${o === v ? 'selected' : ''} value="${o}">${o === 0 ? (k === 'fpsLimit' ? 'unlimited' : 'off') : o}</option>`).join('')}</select>`;
      else input = `<input type="range" data-k="${k}" min="${type[0]}" max="${type[1]}" step="${type[2]}" value="${v}"><span>${v}</span>`;
      return `<div class="row"><label>${label}</label>${input}</div>`;
    }).join('');
    panel(kind === 'graphics' ? 'GRAPHICS' : 'SETTINGS', body, back);
    screens.querySelectorAll('[data-k]').forEach(el => el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
      const k = el.dataset.k;
      let v = el.type === 'checkbox' ? el.checked : el.type === 'range' || typeof settings[k] === 'number' ? Number(el.value) : el.value;
      setSetting(k, v);
      if (el.type === 'range') el.nextElementSibling.textContent = v;
      if (k === 'preset') options(kind, back);
    }));
  }
  function controls(back) {
    current = 'controls';
    const keys = [['W / S', 'Drive forward / reverse'], ['A / D', 'Turn left / right'], ['Mouse', 'Aim turret'], ['Left mouse', 'Fire'], ['Right mouse', 'Gunner sight on / off'], ['Wheel', 'Zoom sight / camera distance'], ['V', 'Third person → driver → gunner'], ['R', 'Reload'], ['Space', 'Brake'], ['Shift', 'Engine boost'], ['Esc', 'Release mouse / menu'], ['Touch', 'Left stick drives, right stick aims; buttons on screen']];
    panel('CONTROLS', `<table>${keys.map(k => `<tr><td>${k[0]}</td><td>${k[1]}</td></tr>`).join('')}</table>`, back);
  }
  function about() {
    panel('ABOUT', `<div class="about"><p>A browser tank combat game built with Three.js, Rapier and PeerJS.</p>
      <p>Models, textures and sounds are generated by the game's own code. Lighting is rasterised (shadow maps, image-based light, ambient occlusion). There is no ray tracing.</p>
      <p>Multiplayer is peer-to-peer. The room host referees damage, so play with people you trust.</p></div>`, menu);
  }
  function multiplayer(message = '') {
    current = 'multi';
    panel('MULTIPLAYER', `<div class="row"><label>Player name</label><input id="pname" maxlength="16" value="${esc(settings.name)}"></div>
      <div class="row"><button id="create">Create Room</button></div>
      <div class="row"><input id="code" class="grow" maxlength="12" placeholder="Enter Room ID" autocomplete="off"><button id="join">Join Room</button></div>
      <div class="status" id="netstatus">${esc(message)}</div>`, () => { app.leave(); });
    const name = () => { const v = $('pname').value.trim().slice(0, 16) || 'Commander'; setSetting('name', v); return v; };
    const busy = () => { $('create').disabled = $('join').disabled = true; };
    on('create', () => { busy(); app.host(name()); });
    on('join', () => { const c = $('code').value.trim().toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(c)) return netStatus('Room IDs are 6 letters and numbers.'); busy(); app.join(c, name()); });
    const c = new URLSearchParams(location.search).get('room');
    if (c) $('code').value = c.slice(0, 6).toUpperCase();
  }
  function netStatus(text) {
    const el = $('netstatus'); if (el) el.textContent = text;
    if (/fail|error|could not|full|not found|timed out|refused/i.test(text)) { if ($('create')) $('create').disabled = false; if ($('join')) $('join').disabled = false; }
  }
  function lobby(state) {
    if (current !== 'lobby') {
      current = 'lobby';
      panel('LOBBY', `<div class="row"><label>Room ID</label><span id="roomid"></span><button id="copy">Copy Room ID</button></div>
        <div id="slots"></div><div class="status" id="netstatus"></div>
        <div class="row"><button id="ready">Ready</button><button id="start">Start Match</button></div>`, () => app.leave());
      on('copy', () => navigator.clipboard?.writeText(state.room).then(() => netStatus('Room ID copied.'), () => netStatus('Copy blocked — select the ID by hand.')));
      on('ready', () => app.toggleReady());
      on('start', () => app.startMatch());
    }
    $('roomid').textContent = state.room;
    $('slots').innerHTML = [0, 1, 2, 3].map(i => {
      const p = state.players.find(p => p.slot === i);
      return p ? `<div class="slot"><span style="color:${SKINS[i].color}">${SKINS[i].name}</span><span>${esc(p.name)}${p.slot === 0 ? ' · HOST' : ''}${p.id === state.me ? ' (you)' : ''}</span><span>${p.connected === false ? 'RECONNECTING' : p.ready ? 'READY' : 'NOT READY'}</span></div>`
        : `<div class="slot empty">Slot ${i + 1} — open</div>`;
    }).join('');
    const me = state.players.find(p => p.id === state.me);
    $('ready').textContent = me?.ready ? 'Not ready' : 'Ready';
    $('start').classList.toggle('hidden', !state.isHost);
    $('start').disabled = !(state.players.length >= 2 && state.players.every(p => p.ready && p.connected !== false));
    $('netstatus').textContent = state.isHost ? (state.players.length < 2 ? 'Waiting for players. Share the Room ID.' : 'Start when everyone is ready.') : 'Connected. Waiting for the host to start.';
  }
  function pause() {
    current = 'pause';
    show(`<div class="screen shade"><nav class="menu"><button id="resume">Resume</button><button id="pSet">Settings</button><button id="pGfx">Graphics Settings</button><button id="pCtl">Controls</button><button id="quit">Leave to main menu</button></nav></div>`);
    on('resume', () => app.resume()); on('pSet', () => options('settings', pause)); on('pGfx', () => options('graphics', pause)); on('pCtl', () => controls(pause)); on('quit', () => app.leave());
  }
  function close() { current = 'none'; screens.innerHTML = ''; }

  // ---------------- HUD ----------------
  const compass = $('compass').getContext('2d');
  const optics = $('optics'), ox = optics.getContext('2d');
  let opticsKey = '';
  const cache = {};
  const setHTML = (id, html) => { if (cache[id] !== html) { cache[id] = html; $(id).innerHTML = html; } };
  let hitTimer = 0, dmgTimer = 0, noteTimer = 0, dmgAngle = 0;

  function drawOptics(zoom, range) {
    const w = innerWidth, h = innerHeight, key = [w, h, zoom, range].join();
    if (key === opticsKey) return; opticsKey = key;
    optics.width = w; optics.height = h;
    const r = Math.min(w, h) * 0.46, cx = w / 2, cy = h / 2;
    const g = ox.createRadialGradient(cx, cy, r * 0.82, cx, cy, r * 1.08);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(2,4,3,.97)');
    ox.fillStyle = g; ox.fillRect(0, 0, w, h);
    ox.strokeStyle = 'rgba(12,20,10,.9)'; ox.lineWidth = 1.5; ox.beginPath();
    for (const [a, b, c, d] of [[-r * .8, 0, -18, 0], [18, 0, r * .8, 0], [0, 14, 0, r * .75]]) { ox.moveTo(cx + a, cy + b); ox.lineTo(cx + c, cy + d); }
    ox.moveTo(cx - 9, cy + 9); ox.lineTo(cx, cy); ox.lineTo(cx + 9, cy + 9);
    for (let i = -6; i <= 6; i++) if (i) { ox.moveTo(cx + i * r * 0.1, cy - (i % 2 ? 4 : 9)); ox.lineTo(cx + i * r * 0.1, cy); }
    ox.stroke();
    ox.fillStyle = '#b8e08a'; ox.font = '600 15px monospace'; ox.textAlign = 'center';
    ox.fillText(`${ZOOMS[zoom]}×   RANGE ${range ? range + ' m' : '----'}`, cx, cy + r * 0.86);
    // drop ladder: holdover below centre for each range, at this magnification
    const px = h / 2 / Math.tan(30 * Math.PI / 180 / 1) * ZOOMS[zoom];
    for (const d of [200, 300, 400]) { const y = cy + (9.81 * d / (2 * 260 * 260)) * px; if (y < cy + r * 0.75) { ox.fillRect(cx - 12, y, 24, 1.5); ox.textAlign = 'left'; ox.fillText(d, cx + 18, y + 5); } }
  }

  const ui = {
    get screen() { return current; },
    menu, multiplayer, lobby, pause, close, netStatus,
    loading(p, text) { $('loadbar').style.width = Math.round(p * 100) + '%'; $('loadtext').textContent = text; },
    loaded() { $('loader').classList.add('hidden'); },
    fatal(text) { $('loader').classList.remove('hidden'); $('loadtext').textContent = text; },
    showHud(v) { $('hud').classList.toggle('hidden', !v); $('touch').classList.toggle('hidden', !isTouch); document.body.classList.toggle('touch', isTouch); },
    showPractice(v) { $('practice').classList.toggle('hidden', !v); $('squad').classList.toggle('hidden', v); },
    note(text, secs = 2.5) { $('note').textContent = text; noteTimer = secs; },
    hit(text) { $('hitmark').textContent = text; hitTimer = 1.4; },
    damaged(angle) { dmgTimer = 1.3; dmgAngle = angle; },
    dead(info) {
      $('dead').classList.toggle('hidden', !info);
      if (info) { $('killer').textContent = info.text; $('respawn').disabled = info.wait > 0; $('respawn').textContent = info.wait > 0 ? `Respawn in ${Math.ceil(info.wait)}` : 'Respawn'; }
    },
    update(dt, s) {
      hitTimer -= dt; dmgTimer -= dt; noteTimer -= dt;
      $('hitmark').style.opacity = Math.max(0, Math.min(1, hitTimer * 2));
      $('damage').style.opacity = Math.max(0, dmgTimer);
      $('damagedir').style.opacity = Math.max(0, dmgTimer); $('damagedir').style.transform = `rotate(${dmgAngle}rad)`;
      $('note').style.opacity = noteTimer > 0 ? 1 : 0;
      const gunner = s.mode === 'gunner';
      optics.classList.toggle('hidden', !gunner);
      if (gunner) drawOptics(s.zoom, s.range);
      $('cross').style.display = gunner ? 'none' : '';
      const gm = $('gunmark');
      gm.style.display = s.gunScreen && !gunner ? '' : 'none';
      if (s.gunScreen) gm.style.transform = `translate(${s.gunScreen.x}px,${s.gunScreen.y}px)`;
      const hpPct = s.hp / 10;
      setHTML('status', `<div class="lbl">${esc(s.name)} · ${SKINS[s.skin].name}</div><div class="big" style="color:${s.hp < 300 ? '#e0533f' : 'inherit'}">${Math.ceil(s.hp)} <span class="lbl">HP</span></div><div class="meter"><i style="width:${hpPct}%;background:${s.hp < 300 ? 'var(--red)' : 'var(--green)'}"></i></div>
        <div><b>${Math.round(Math.abs(s.speed) * 3.6)}</b> <span class="lbl">km/h</span> &nbsp; <b>${Math.round(s.temp)}°</b> <span class="lbl">engine ${s.engine}</span></div>`);
      setHTML('gun', `<div class="lbl">120 mm AP</div><div class="big">${s.ammo}</div><div class="meter"><i style="width:${Math.round(s.reload * 100)}%;background:${s.reload >= 1 ? 'var(--green)' : 'var(--amber)'}"></i></div>
        <div>${s.reload >= 1 ? 'LOADED' : s.loading ? 'LOADING' : 'PRESS R TO LOAD'}</div><div class="lbl">Turret ${Math.round(s.turretDeg)}° · Elev ${s.elevDeg.toFixed(1)}°<br>Range ${s.range || '----'} m · ${s.mode === 'third' ? 'external' : s.mode}${s.net ? '<br>' + esc(s.net) : ''}</div>`);
      if (s.squad) setHTML('squad', [0, 1, 2, 3].map(i => {
        const p = s.squad.find(p => p.slot === i);
        if (!p) return `<div class="lbl">${SKINS[i].name} — empty</div>`;
        return `<div><span style="color:${SKINS[i].color}">${SKINS[i].name}</span> ${esc(p.name)} <span class="lbl">${p.connected === false ? 'link lost' : p.hp > 0 ? 'active' : 'destroyed'} · ${p.kills || 0} K</span><div class="meter"><i style="width:${p.hp / 10}%"></i></div></div>`;
      }).join(''));
      $('fps').textContent = settings.showFps ? Math.round(s.fps) + ' FPS' : '';
      // compass strip
      compass.clearRect(0, 0, 300, 34); compass.fillStyle = '#d9ddd0'; compass.strokeStyle = '#8d9584'; compass.font = '600 12px monospace'; compass.textAlign = 'center';
      for (let deg = 0; deg < 360; deg += 15) {
        const rel = ((deg - s.heading + 540) % 360) - 180;
        if (Math.abs(rel) > 70) continue;
        const x = 150 + rel * 2.1;
        compass.fillRect(x, 0, 1, deg % 45 ? 5 : 9);
        if (deg % 45 === 0) compass.fillText(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][deg / 45], x, 24);
      }
      compass.fillStyle = '#d8a33a'; compass.fillRect(149, 0, 2, 13); compass.fillText(String(Math.round(s.heading) % 360).padStart(3, '0'), 150, 33);
    },
  };

  // ---------------- input ----------------
  const keys = new Set();
  const input = { throttle: 0, steer: 0, brake: false, boost: false, firing: false };
  const touch = { x: 0, y: 0, ax: 0, ay: 0, brake: false, fire: false };
  const canvas = $('view');
  const playing = () => current === 'none' && app.mode !== 'menu';
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    keys.add(e.code);
    if (e.code === 'Escape') { if (current === 'pause') app.resume(); else if (playing()) pause(); }
    if (!playing()) return;
    if (e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyV') app.camera.cycle();
    if (e.code === 'KeyR') app.reload();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); input.firing = false; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => {
    app.audio.resume();
    if (!playing() || isTouch) return;
    if (document.pointerLockElement !== canvas) return void canvas.requestPointerLock?.()?.catch?.(() => {});
    if (e.button === 0) app.fire();
    if (e.button === 2) app.camera.set(app.camera.mode === 'gunner' ? 'third' : 'gunner');
  });
  addEventListener('mousemove', e => { if (playing() && (document.pointerLockElement === canvas || e.buttons & 1)) app.camera.look(e.movementX, e.movementY); });
  addEventListener('wheel', e => {
    if (!playing()) return;
    const c = app.camera;
    if (c.mode === 'gunner') c.zoom = Math.max(0, Math.min(2, c.zoom - Math.sign(e.deltaY)));
    else setSetting('camDistance', Math.max(7, Math.min(24, settings.camDistance + Math.sign(e.deltaY))));
  }, { passive: true });
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && playing() && !isTouch && !app.isDead) pause(); });

  function stick(id, set) {
    const el = $(id), knob = el.firstElementChild; let pid = null;
    const move = e => {
      const r = el.getBoundingClientRect(), max = r.width / 2;
      let x = (e.clientX - r.left - max) / max, y = (e.clientY - r.top - max) / max;
      const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      knob.style.transform = `translate(${x * max * 0.6}px,${y * max * 0.6}px)`; set(x, y);
    };
    el.addEventListener('pointerdown', e => { e.preventDefault(); app.audio.resume(); pid = e.pointerId; el.setPointerCapture(pid); move(e); });
    el.addEventListener('pointermove', e => { if (e.pointerId === pid) move(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, e => { if (e.pointerId === pid) { pid = null; knob.style.transform = ''; set(0, 0); } });
  }
  stick('stickL', (x, y) => { touch.x = x; touch.y = y; });
  stick('stickR', (x, y) => { touch.ax = x; touch.ay = y; });
  const hold = (id, down, up) => {
    $(id).addEventListener('pointerdown', e => { e.preventDefault(); app.audio.resume(); $(id).setPointerCapture(e.pointerId); down(); });
    for (const ev of ['pointerup', 'pointercancel']) $(id).addEventListener(ev, () => up?.());
  };
  hold('tFire', () => app.fire()); hold('tCam', () => app.camera.cycle()); hold('tReload', () => app.reload());
  hold('tAim', () => { const c = app.camera; if (c.mode !== 'gunner') { c.zoom = 0; c.set('gunner'); } else if (c.zoom < 2) c.zoom++; else c.set('third'); });
  hold('tBrake', () => touch.brake = true, () => touch.brake = false);
  $('menubtn').addEventListener('click', () => { if (playing()) pause(); });
  $('respawn').addEventListener('click', () => app.respawn());
  $('preset').addEventListener('click', () => app.practice.reset());
  $('activity').addEventListener('change', e => { app.practice.select(Number(e.target.value)); e.target.blur(); });
  document.body.classList.toggle('swap', settings.swapSticks);

  ui.input = dt => {
    const k = c => keys.has(c) ? 1 : 0;
    const dead = v => Math.abs(v) < 0.15 ? 0 : v;
    input.throttle = Math.max(-1, Math.min(1, k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown') - dead(touch.y)));
    input.steer = Math.max(-1, Math.min(1, k('KeyA') + k('ArrowLeft') - k('KeyD') - k('ArrowRight') - dead(touch.x)));
    input.brake = keys.has('Space') || touch.brake;
    input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
    if (touch.ax || touch.ay) app.camera.look(dead(touch.ax) * Math.abs(touch.ax) * dt * 650, dead(touch.ay) * Math.abs(touch.ay) * dt * 450);
    if (current !== 'none') { input.throttle = input.steer = 0; input.brake = true; }
    return input;
  };
  return ui;
}
