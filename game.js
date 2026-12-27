// Application: renderer, game loop, tanks, combat rules and mode switching.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { settings, setSetting, onSettings } from './settings.js';
import { loadAssets } from './assets.js';
import { createTank, createCockpit, TANK } from './tank.js';
import { buildWorld, createSky, heightAt, surfaceAt, SPAWNS } from './environment.js';
import { createPhysics, STEP } from './physics.js';
import { createEffects } from './effects.js';
import { createAudio } from './audio.js';
import { createWeapons, hitTank, RELOAD, MAX_AMMO, MUZZLE_SPEED, SHELL_GRAVITY } from './weapons.js';
import { createCameraRig } from './camera.js';
import { createUI } from './ui.js';
import { createPractice } from './practice.js';
import { createNet } from './multiplayer.js';

const canvas = document.getElementById('view');
const app = { mode: 'menu', audio: createAudio() };
const ui = app.ui = createUI(app);
window.steel = app; // handy for debugging

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const Y = new THREE.Vector3(0, 1, 0);
const INTERP = 110;

async function main() {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
  catch { ui.fatal('This game needs WebGL2. Enable hardware acceleration or try another browser.'); return; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 700);

  const T = await loadAssets(settings.textureSize, (p, t) => ui.loading(p * 0.7, t));
  const stage = async (p, text) => { ui.loading(p, text); await new Promise(r => setTimeout(r, 20)); };
  await stage(0.72, 'Starting physics');
  const physics = await createPhysics();
  await stage(0.76, 'Building the battlefield');
  const world = buildWorld(T, physics); scene.add(world.group);
  physics.step(); // populate the query structures
  await stage(0.86, 'Lighting the sky');
  const sky = createSky(scene, renderer);
  const effects = createEffects(scene, T);
  const weapons = createWeapons(scene, physics, effects, app.audio);
  await stage(0.9, 'Assembling vehicles');
  const cockpit = createCockpit(T); scene.add(cockpit.group); cockpit.group.visible = false;
  const rig = app.camera = createCameraRig(camera, physics, scene); rig.cockpit = cockpit;
  const menuTank = createTank(T, 0); scene.add(menuTank.root);
  menuTank.root.position.set(-4, heightAt(-4, -60), -60); menuTank.root.rotation.y = 0.5; menuTank.turret.rotation.y = -0.35;

  // ---------------- post-processing ----------------
  let composer = null, aoPass = null, bloomPass = null, lighting = settings.lighting;
  function applyGraphics() {
    const pr = Math.min(devicePixelRatio, 2) * settings.resolution;
    renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight; camera.far = settings.viewDistance; camera.updateProjectionMatrix();
    renderer.shadowMap.enabled = settings.shadows > 0;
    sky.sun.castShadow = settings.shadows > 0;
    if (settings.shadows && sky.sun.shadow.mapSize.x !== settings.shadows) { sky.sun.shadow.mapSize.setScalar(settings.shadows); sky.sun.shadow.map?.dispose(); sky.sun.shadow.map = null; }
    composer?.passes.forEach(p => p.dispose?.()); composer?.dispose(); composer = null;
    if (settings.post) {
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: settings.aa === 'msaa' ? 4 : 0 });
      composer = new EffectComposer(renderer, target);
      composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight);
      composer.addPass(new RenderPass(scene, camera));
      if (settings.ao) {
        aoPass = new GTAOPass(scene, camera, innerWidth, innerHeight);
        aoPass.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.5, thickness: 1.5, scale: 1.2, samples: settings.preset === 'ultra' ? 16 : 8 });
        composer.addPass(aoPass);
      }
      if (settings.bloom) { bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.5, 1.6); composer.addPass(bloomPass); }
      composer.addPass(new OutputPass());
      if (settings.aa === 'smaa') composer.addPass(new SMAAPass(size.x, size.y));
    }
    sky.apply(lighting, settings.reflections);
    scene.traverse(o => { if (o.material) [o.material].flat().forEach(m => m.needsUpdate = true); });
  }
  applyGraphics();
  addEventListener('resize', applyGraphics);
  onSettings(key => {
    if (key === 'lighting') { lighting = settings.lighting; if (app.mode !== 'multi') sky.apply(lighting, settings.reflections); }
    if (['preset', 'shadows', 'aa', 'ao', 'bloom', 'post', 'resolution', 'viewDistance', 'reflections'].includes(key)) applyGraphics();
    if (key === 'swapSticks') document.body.classList.toggle('swap', settings.swapSticks);
  });

  // ---------------- tanks ----------------
  let player = null;
  const remotes = new Map();

  function makePlayer(skin, x, z, yaw) {
    const model = createTank(T, skin); scene.add(model.root);
    const y = heightAt(x, z) + 0.15;
    const body = physics.createTankBody(x, y, z, yaw);
    const p = { model, body, skin, hp: TANK.maxHp, ammo: MAX_AMMO, reload: 1, loading: false, turretYaw: 0, turretVel: 0, elev: 0, temp: 60, recoil: 0, seq: 0, shotId: 0,
      pos: new THREE.Vector3(x, y, z), quat: new THREE.Quaternion().setFromAxisAngle(Y, yaw), prevPos: new THREE.Vector3(), prevQuat: new THREE.Quaternion(), curPos: new THREE.Vector3(x, y, z), curQuat: new THREE.Quaternion().setFromAxisAngle(Y, yaw),
      speed: 0, left: 0, right: 0, gunPos: new THREE.Vector3(), gunQuat: new THREE.Quaternion(), gunDir: new THREE.Vector3(), engine: app.audio.engine(skin, { x, y, z }), flipped: 0, deadTime: 0, killer: '' };
    p.prevPos.copy(p.pos); p.prevQuat.copy(p.quat);
    return p;
  }
  function destroyPlayer() {
    if (!player) return;
    player.engine.stop(); player.model.dispose(); physics.removeBody(player.body); player = null;
  }
  app.placePlayer = (x, z, yaw, skin = player?.skin ?? 0) => {
    destroyPlayer();
    player = makePlayer(skin, x, z, yaw);
    rig.aimYaw = yaw; rig.aimPitch = -0.08; rig.blend = 1;
    weapons.clear(); ui.dead(null); app.isDead = false;
  };
  function makeRemote(info) {
    const s = SPAWNS[info.slot], model = createTank(T, info.slot); scene.add(model.root);
    const y = heightAt(s.x, s.z) + 0.1;
    const r = { id: info.id, slot: info.slot, model, body: physics.createTankBody(s.x, y, s.z, s.yaw, true), buf: [], seq: -1, hp: info.hp, engine: app.audio.engine(info.slot, { x: s.x, y, z: s.z }),
      pose: { p: new THREE.Vector3(s.x, y, s.z), q: new THREE.Quaternion().setFromAxisAngle(Y, s.yaw), ty: 0 }, ge: 0, tr: [0, 0], sp: 0, history: [] };
    model.root.position.copy(r.pose.p); model.root.quaternion.copy(r.pose.q);
    if (info.hp <= 0) model.setWrecked(true);
    remotes.set(info.id, r);
    return r;
  }
  function dropRemote(id) {
    const r = remotes.get(id); if (!r) return;
    r.engine.stop(); r.model.dispose(); physics.removeBody(r.body); remotes.delete(id);
  }
  const resetRemotes = () => [...remotes.keys()].forEach(dropRemote);

  // ---------------- combat ----------------
  app.fire = () => {
    const p = player;
    if (!p || app.mode === 'menu' || ui.screen !== 'none' || p.hp <= 0) return;
    if (p.reload < 1) return;
    if (p.ammo <= 0) return ui.note('Out of ammunition — stop at your spawn point to resupply');
    p.ammo--; p.reload = 0; p.loading = false; p.recoil = 1; p.shotId++;
    const muzzle = p.gunDir.clone().multiplyScalar(TANK.barrel).add(p.gunPos);
    // a barrel poked through a wall must not shoot past it
    const blocked = physics.castWorld(p.gunPos, p.gunDir, TANK.barrel);
    const origin = blocked ? p.gunDir.clone().multiplyScalar(Math.max(0, blocked.dist - 0.3)).add(p.gunPos) : muzzle;
    weapons.fire(origin, p.gunDir, { owner: app.mode === 'multi' ? net.me : 'me', id: p.shotId, sighted: rig.mode === 'gunner' });
    p.body.applyImpulseAtPoint(p.gunDir.clone().multiplyScalar(-26000), p.gunPos, true);
    rig.addShake(1);
    if (app.mode === 'practice') app.practice.shot();
    if (app.mode === 'multi') {
      const vt = net.hostNow() - (net.isHost ? 0 : INTERP + net.rtt / 2);
      net.sendFire({ sid: p.shotId, o: origin.toArray(), d: p.gunDir.toArray(), vt });
    }
  };
  app.reload = () => {
    const p = player;
    if (p && p.hp > 0 && p.reload < 1 && !p.loading) { p.loading = true; app.audio.play('reload', null); }
  };
  app.shellsInFlight = () => !!player && weapons.find('me', player.shotId);

  function poseAt(r, time) { // history lookup for host-side lag compensation
    const h = r.history;
    for (let i = h.length - 1; i >= 0; i--) if (h[i].t <= time) return h[i];
    return h[0] || r.pose;
  }
  const playerPose = () => ({ p: player.pos, q: player.quat, ty: player.turretYaw });
  const hostHistory = [];
  function shellTargets(s) {
    if (app.mode === 'practice') return app.practice.targets();
    if (app.mode !== 'multi') return [];
    const list = [];
    const rewind = s.viewTime != null ? s.viewTime + s.age * 1000 : null;
    for (const r of remotes.values()) if (r.id !== s.owner && r.hp > 0) list.push({ ref: r.id, pose: net.isHost && rewind != null ? poseAt(r, rewind) : r.pose });
    if (player && net.me !== s.owner && player.hp > 0) {
      let pose = playerPose();
      if (net.isHost && rewind != null) pose = [...hostHistory].reverse().find(h => h.t <= rewind) || pose;
      list.push({ ref: net.me, pose });
    }
    return list;
  }
  function onShellHit(s, hit) {
    if (app.mode === 'practice') { if (hit.kind === 'target') app.practice.hit(hit.ref, hit.offset); return; }
    if (app.mode !== 'multi' || hit.kind !== 'tank' || !net.isHost) return;
    const victim = net.players.find(p => p.id === hit.ref), attacker = net.players.find(p => p.id === s.owner);
    if (!victim || victim.hp <= 0) return;
    victim.hp = Math.max(0, victim.hp - hit.damage);
    if (victim.hp === 0 && attacker) attacker.kills++;
    const msg = { t: 'hit', victim: victim.id, by: s.owner, sid: s.id, hp: victim.hp, dmg: hit.damage, zone: hit.zone, point: hit.point.toArray(), kills: attacker?.kills || 0 };
    net.broadcast(msg); applyHit(msg);
  }
  function applyHit(m) {
    const attacker = net.players.find(p => p.id === m.by), victim = net.players.find(p => p.id === m.victim);
    if (!victim) return;
    victim.hp = m.hp; if (attacker) attacker.kills = m.kills;
    const point = new THREE.Vector3().fromArray(m.point);
    if (!net.isHost) { // end our visual shell, or show the impact if we missed it locally
      const s = weapons.find(m.by, m.sid);
      if (s) weapons.end(s, { point, normal: s.vel.clone().normalize().negate(), kind: 'tank' });
    }
    if (m.by === net.me) ui.hit(`${m.zone.toUpperCase()} HIT · ${m.dmg} · ${victim.name}${m.hp === 0 ? ' DESTROYED' : ''}`);
    if (m.victim === net.me && player) {
      const was = player.hp; player.hp = m.hp;
      const from = remotes.get(m.by)?.pose.p || point;
      const camYaw = Math.atan2(-camera.matrixWorld.elements[8], -camera.matrixWorld.elements[10]);
      ui.damaged(wrap(camYaw - Math.atan2(from.x - player.pos.x, from.z - player.pos.z)));
      ui.note(`Hit by ${attacker?.name || 'enemy'} — ${m.dmg} damage (${m.zone})`);
      rig.addShake(1.2); app.audio.play('hit', null);
      if (m.hp === 0 && was > 0) { player.killer = `Destroyed by ${attacker?.name || 'enemy'}`; wreck(player.model, player.pos); player.engine.stop(); player.deadTime = 0; app.isDead = true; document.exitPointerLock?.(); }
    } else {
      const r = remotes.get(m.victim);
      if (r) { const was = r.hp; r.hp = m.hp; if (m.hp === 0 && was > 0) { wreck(r.model, r.pose.p); r.engine.stop(); } }
    }
  }
  function wreck(model, pos) {
    const at = pos.clone().setY(pos.y + 1.8);
    effects.explosion(at); app.audio.play('explosion', at); app.audio.play('debris', at, { group: 'environment' });
    model.setWrecked(true); rig.addShake(Math.max(0, 1 - camera.position.distanceTo(at) / 60));
  }

  function spawnPoint(id) { // farthest spawn from living enemies
    const living = [];
    for (const r of remotes.values()) if (r.id !== id && r.hp > 0) living.push(r.pose.p);
    if (player && id !== net.me && player.hp > 0) living.push(player.pos);
    let best = 0, score = -1;
    SPAWNS.forEach((s, i) => { const d = living.length ? Math.min(...living.map(p => Math.hypot(p.x - s.x, p.z - s.z))) : Math.random() * 100; if (d > score) { score = d; best = i; } });
    return best;
  }
  function doRespawn(id) { // host only
    const info = net.players.find(p => p.id === id);
    if (!info || info.hp > 0) return;
    info.hp = TANK.maxHp;
    const msg = { t: 'spawn', id, at: spawnPoint(id) };
    net.broadcast(msg); applySpawn(msg);
  }
  function applySpawn(m) {
    const s = SPAWNS[m.at], info = net.players.find(p => p.id === m.id);
    if (!s || !info) return;
    info.hp = TANK.maxHp;
    if (m.id === net.me) app.placePlayer(s.x, s.z, s.yaw, info.slot);
    else { dropRemote(m.id); const r = makeRemote(info); r.pose.p.set(s.x, heightAt(s.x, s.z) + 0.1, s.z); r.pose.q.setFromAxisAngle(Y, s.yaw); r.model.root.position.copy(r.pose.p); r.model.root.quaternion.copy(r.pose.q); }
  }
  app.respawn = () => {
    if (!player || player.hp > 0 || player.deadTime < 5) return;
    if (app.mode === 'multi') { if (net.isHost) doRespawn(net.me); else net.requestRespawn(); }
    else app.practice.reset();
  };

  // ---------------- multiplayer glue ----------------
  const net = createNet({
    status: text => { ui.netStatus(text); if (app.mode === 'multi') ui.note(text, 3); },
    lobby: state => {
      if (app.mode === 'multi') { // roster changes mid-match
        for (const p of state.players) {
          if (p.id !== net.me && !remotes.has(p.id)) makeRemote(p);
          const r = remotes.get(p.id); if (r && p.connected === false) r.sp = 0;
        }
        for (const id of [...remotes.keys()]) if (!state.players.some(p => p.id === id)) dropRemote(id);
      } else if (ui.screen === 'multi' || ui.screen === 'lobby') ui.lobby(state);
    },
    joined: p => { const r = remotes.get(p.id); if (r) r.seq = -1; ui.note(`${p.name} joined`); },
    start: data => {
      if (data.rejoin && app.mode === 'multi') { for (const r of remotes.values()) { r.seq = -1; r.buf.length = 0; } return ui.note('Reconnected'); }
      app.mode = 'multi'; app.practice.stop(); resetRemotes(); effects.clear();
      lighting = data.lighting === 'overcast' ? 'overcast' : 'afternoon'; sky.apply(lighting, settings.reflections);
      const mine = data.players.find(p => p.id === data.me);
      const s = SPAWNS[mine.slot];
      menuTank.root.visible = false;
      app.placePlayer(s.x, s.z, s.yaw, mine.slot);
      player.hp = mine.hp;
      for (const p of data.players) if (p.id !== data.me) makeRemote(p);
      if (player.hp <= 0) { player.model.setWrecked(true); player.deadTime = 0; app.isDead = true; player.engine.stop(); }
      rig.set('third'); ui.close(); ui.showHud(true); ui.showPractice(false);
      ui.note('Battle started. Click to capture the mouse.', 4);
    },
    state: (id, m) => {
      const r = remotes.get(id); if (!r || m.seq <= r.seq) return;
      r.seq = m.seq; r.buf.push(m); if (r.buf.length > 30) r.buf.shift();
    },
    fire: (id, m) => {
      const r = remotes.get(id), info = net.players.find(p => p.id === id);
      if (!r || !info || info.hp <= 0) return;
      const origin = new THREE.Vector3().fromArray(m.o), dir = new THREE.Vector3().fromArray(m.d);
      if (net.isHost) { // validate rate of fire and muzzle position
        if (performance.now() - (r.lastShot || 0) < RELOAD * 1000 * 0.75 || origin.distanceTo(r.pose.p) > 14) return;
        r.lastShot = performance.now();
        net.sendFire(m, id);
      }
      r.recoil = 1;
      weapons.fire(origin, dir, { owner: id, id: m.sid, viewTime: net.isHost ? Math.max(net.hostNow() - 500, Math.min(net.hostNow(), m.vt)) : null });
    },
    event: m => {
      if (app.mode !== 'multi') return;
      if (m.t === 'hit' && Array.isArray(m.point)) applyHit(m);
      if (m.t === 'spawn') applySpawn(m);
      if (m.t === 'respawnRequest' && net.isHost) doRespawn(m.id);
    },
    left: id => { if (remotes.has(id)) ui.note('A player left the match'); dropRemote(id); },
    closed: reason => { toMenu(); ui.multiplayer(reason); },
  });
  app.net = net;
  app.host = name => net.host(name);
  app.join = (code, name) => net.join(code, name);
  app.toggleReady = () => net.ready();
  app.startMatch = () => net.start(settings.lighting);

  // ---------------- modes ----------------
  app.practice = createPractice(scene, T, app);
  app.startPractice = () => {
    app.mode = 'practice'; lighting = settings.lighting; sky.apply(lighting, settings.reflections);
    menuTank.root.visible = false;
    rig.set('third'); ui.close(); ui.showHud(true); ui.showPractice(true);
    effects.clear(); app.practice.start();
    ui.note('Click to capture the mouse. V changes view.', 4);
  };
  function toMenu() {
    app.mode = 'menu'; app.isDead = false;
    destroyPlayer(); resetRemotes(); app.practice.stop(); weapons.clear(); effects.clear();
    cockpit.group.visible = false; menuTank.root.visible = true; ui.showHud(false); ui.dead(null);
    lighting = settings.lighting; sky.apply(lighting, settings.reflections);
    rig.mode = 'third'; rig.blend = 1;
    document.exitPointerLock?.();
  }
  app.leave = () => { net.leave(); toMenu(); ui.menu(); };
  app.resume = () => ui.close();
  addEventListener('beforeunload', () => net.leave());

  // ---------------- simulation ----------------
  let lastInput = { throttle: 0, steer: 0 };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), q = new THREE.Quaternion(), qa = new THREE.Quaternion();

  function fixedStep(input) {
    const p = player;
    if (p) {
      p.prevPos.copy(p.curPos); p.prevQuat.copy(p.curQuat);
      const alive = p.hp > 0;
      const d = physics.drive(p.body, alive ? input : { throttle: 0, steer: 0, brake: true }, surfaceAt(p.curPos.x, p.curPos.z));
      p.speed = d.speed; p.left = d.left; p.right = d.right;
    }
    physics.step();
    if (p) {
      const t = p.body.translation(), r = p.body.rotation();
      p.curPos.set(t.x, t.y, t.z); p.curQuat.set(r.x, r.y, r.z, r.w);
      // recover from a rollover or falling out of the world
      const upY = tmp.set(0, 1, 0).applyQuaternion(p.curQuat).y;
      p.flipped = upY < 0.3 ? p.flipped + STEP : 0;
      if (p.flipped > 3 || t.y < -20) {
        const yaw = new THREE.Euler().setFromQuaternion(p.curQuat, 'YXZ').y;
        p.body.setTranslation({ x: t.x, y: heightAt(t.x, t.z) + 1, z: t.z }, true);
        p.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
        p.body.setLinvel({ x: 0, y: 0, z: 0 }, true); p.body.setAngvel({ x: 0, y: 0, z: 0 }, true); p.flipped = 0;
      }
    }
    weapons.update(STEP, shellTargets, onShellHit);
  }

  function aimPoint() {
    // where the player is looking, in third person and driver views
    const dir = rig.aimDir(tmp2);
    const from = rig.mode === 'third' ? camera.position : player.gunPos;
    const skip = rig.mode === 'third' ? camera.position.distanceTo(player.pos) * 0.9 : 6;
    const start = tmp.copy(from).addScaledVector(dir, skip);
    const hit = physics.castWorld(start, dir, 600);
    return start.clone().addScaledVector(dir, hit ? hit.dist : 600);
  }
  let range = 0, rangeTimer = 0;

  function updatePlayer(dt, alpha) {
    const p = player;
    p.pos.lerpVectors(p.prevPos, p.curPos, alpha); p.quat.slerpQuaternions(p.prevQuat, p.curQuat, alpha);
    p.model.root.position.copy(p.pos); p.model.root.quaternion.copy(p.quat);
    const alive = p.hp > 0;
    if (alive) {
      // turret and gun slew toward the aim point with limited rate and inertia
      let wantYaw, wantElev;
      const inv = qa.copy(p.quat).invert();
      if (rig.mode === 'gunner') rig.aimDir(tmp2);
      else tmp2.copy(aimPoint()).sub(p.gunPos).normalize();
      tmp2.applyQuaternion(inv);
      wantYaw = Math.atan2(tmp2.x, tmp2.z); wantElev = Math.asin(THREE.MathUtils.clamp(tmp2.y, -1, 1));
      const err = wrap(wantYaw - p.turretYaw);
      const wantVel = THREE.MathUtils.clamp(err * 4, -TANK.turretRate, TANK.turretRate);
      p.turretVel += THREE.MathUtils.clamp(wantVel - p.turretVel, -2.2 * dt, 2.2 * dt);
      p.turretYaw = wrap(p.turretYaw + p.turretVel * dt);
      p.elev += THREE.MathUtils.clamp(THREE.MathUtils.clamp(wantElev, TANK.elevMin, TANK.elevMax) - p.elev, -TANK.gunRate * dt, TANK.gunRate * dt);
      // reload
      const manual = !settings.autoReload || (app.mode === 'practice' && app.practice.manualReload);
      if (p.reload < 1 && !p.loading && !manual && p.reload === 0 && p.recoil < 0.3) app.reload();
      if (p.loading) { p.reload = Math.min(1, p.reload + dt / RELOAD); if (p.reload >= 1) { p.loading = false; app.audio.play('clunk', null); } }
      // resupply at own spawn point, or anywhere in practice
      const s = SPAWNS[p.skin];
      if (p.ammo < MAX_AMMO && (app.mode === 'practice' || (Math.hypot(p.pos.x - s.x, p.pos.z - s.z) < 14 && Math.abs(p.speed) < 1))) { p.supply = (p.supply || 0) + dt; if (p.supply > 0.5) { p.ammo++; p.supply = 0; } }
    } else {
      p.deadTime += dt; p.turretVel = 0;
      effects.burning(tmp.copy(p.pos).setY(p.pos.y + 2), dt);
      ui.dead({ text: p.killer, wait: 5 - p.deadTime });
    }
    const m = p.model;
    m.turret.rotation.y = p.turretYaw; m.gun.rotation.x = -p.elev;
    p.recoil = Math.max(0, p.recoil - dt * 2.5); m.recoil.position.z = -0.45 * p.recoil * p.recoil;
    m.animateTracks(p.left, p.right, dt);
    m.root.updateMatrixWorld(true);
    m.gun.getWorldPosition(p.gunPos); m.gun.getWorldQuaternion(p.gunQuat);
    p.gunDir.set(0, 0, 1).applyQuaternion(p.gunQuat);
  }

  function tankFx(dt, pos, quat, left, right, throttle, speed) {
    if (camera.position.distanceToSquared(pos) > 200 * 200) return;
    const mud = surfaceAt(pos.x, pos.z) < 0.6, v = Math.max(Math.abs(left), Math.abs(right));
    for (const s of [1, -1]) effects.dust(tmp.set(s * 1.5, 0, speed >= 0 ? -3.2 : 3.2).applyQuaternion(quat).add(pos), v, dt, mud);
    effects.exhaust(tmp.set(0.75, 1.35, -3.9).applyQuaternion(quat).add(pos), Math.abs(throttle), dt);
  }

  function updateRemotes(dt) {
    const renderTime = net.hostNow() - INTERP;
    for (const r of remotes.values()) {
      const b = r.buf;
      if (b.length && r.hp > 0) {
        let i = b.length - 1; while (i > 0 && b[i].ts > renderTime) i--;
        const a = b[i], c = b[Math.min(i + 1, b.length - 1)];
        const k = c.ts > a.ts ? THREE.MathUtils.clamp((renderTime - a.ts) / (c.ts - a.ts), 0, 1) : 1;
        r.pose.p.fromArray(a.p).lerp(tmp.fromArray(c.p), k);
        r.pose.q.fromArray(a.q).slerp(q.fromArray(c.q), k);
        r.pose.ty = a.ty + wrap(c.ty - a.ty) * k; r.ge = a.ge + (c.ge - a.ge) * k; r.tr = c.tr; r.sp = c.sp;
        // short extrapolation when packets are late
        const late = renderTime - c.ts;
        if (late > 0 && late < 250) r.pose.p.addScaledVector(tmp.set(0, 0, 1).applyQuaternion(r.pose.q), c.sp * late / 1000);
        else if (late >= 250) { r.tr = [0, 0]; r.sp = 0; }
      }
      const m = r.model;
      m.root.position.copy(r.pose.p); m.root.quaternion.copy(r.pose.q);
      const turretRate = wrap(r.pose.ty - m.turret.rotation.y) / Math.max(dt, 1e-3);
      m.turret.rotation.y = r.pose.ty; m.gun.rotation.x = -r.ge;
      r.recoil = Math.max(0, (r.recoil || 0) - dt * 2.5); m.recoil.position.z = -0.45 * r.recoil ** 2;
      r.body.setNextKinematicTranslation(r.pose.p); r.body.setNextKinematicRotation(r.pose.q);
      const d = camera.position.distanceTo(r.pose.p);
      m.setDetail(d < 90);
      if (d < 140) m.animateTracks(r.tr[0], r.tr[1], dt);
      if (r.hp > 0) { tankFx(dt, r.pose.p, r.pose.q, r.tr[0], r.tr[1], Math.min(1, Math.abs(r.sp) / 10), r.sp); r.engine.set(r.pose.p, r.sp, Math.min(1, Math.abs(r.sp) / 12), r.tr[1] - r.tr[0], turretRate); }
      else effects.burning(tmp.copy(r.pose.p).setY(r.pose.p.y + 2), dt);
      if (net.isHost) { r.history.push({ t: net.hostNow(), p: r.pose.p.clone(), q: r.pose.q.clone(), ty: r.pose.ty }); while (r.history.length && net.hostNow() - r.history[0].t > 800) r.history.shift(); }
    }
    if (net.isHost && player) { hostHistory.push({ t: net.hostNow(), p: player.pos.clone(), q: player.quat.clone(), ty: player.turretYaw }); while (hostHistory.length && net.hostNow() - hostHistory[0].t > 800) hostHistory.shift(); }
  }

  let netTimer = 0;
  function sendState(dt) {
    if ((netTimer += dt) < 0.05 || !player) return;
    netTimer = 0;
    const p = player, r3 = v => Math.round(v * 1000) / 1000;
    net.sendState({ seq: ++p.seq, ts: Math.round(net.hostNow()), p: p.pos.toArray().map(r3), q: p.quat.toArray().map(r3), ty: r3(p.turretYaw), ge: r3(p.elev), tr: [r3(p.left), r3(p.right)], sp: r3(p.speed) });
  }

  // ---------------- main loop ----------------
  let last = performance.now(), acc = 0, fps = 60, lastRender = 0, time = 0;
  function simulate(dt) {
    time += dt;
    const input = ui.input(dt);
    lastInput = input;
    // practice pauses with the menu; multiplayer keeps running
    const paused = app.mode === 'practice' && ui.screen !== 'none';
    if (!paused) {
      acc = Math.min(acc + dt, 0.25);
      while (acc >= STEP) { fixedStep(input); acc -= STEP; }
    }
    if (player && !paused) {
      updatePlayer(dt, acc / STEP);
      if (player.hp > 0) {
        tankFx(dt, player.pos, player.quat, player.left, player.right, input.throttle, player.speed);
        player.engine.set(player.pos, player.speed, Math.max(Math.abs(input.throttle), Math.abs(input.steer) * 0.7), input.steer, player.turretVel);
        player.temp += ((62 + Math.abs(input.throttle) * 26 + (input.boost && input.throttle ? 24 : 0)) - player.temp) * dt * 0.06;
      }
      if (app.mode === 'practice') app.practice.update(dt, player);
    }
    if (app.mode === 'multi') { updateRemotes(dt); sendState(dt); }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (settings.fpsLimit && now - lastRender < 1000 / settings.fpsLimit - 1.5) return;
    lastRender = now;
    const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000)); last = now;
    fps += (1 / dt - fps) * 0.05;
    simulate(dt);
    if (app.mode === 'menu') {
      const a = -0.97 + Math.sin(time * 0.07) * 0.55, c = menuTank.root.position;
      camera.position.set(c.x + Math.sin(a) * 12.5, c.y + 3.6, c.z + Math.cos(a) * 12.5);
      const side = camera.aspect > 1 ? -3.2 : 0;
      camera.lookAt(c.x + Math.cos(a) * side, c.y + 1.7, c.z - Math.sin(a) * side);
      if (camera.fov !== 50) { camera.fov = 50; camera.near = 0.3; camera.updateProjectionMatrix(); }
    } else if (player) {
      rig.update(dt, { pos: player.pos, quat: player.quat, speed: player.speed, gunWorldPos: player.gunPos, gunWorldQuat: player.gunQuat, model: player.model }, time);
    }
    camera.updateMatrixWorld();
    const focus = player ? player.pos : menuTank.root.position;
    sky.update(time, focus); world.update(time, camera.position);
    world.smokeSources.forEach(s => effects.column(s, dt));
    effects.ambient(focus, dt); effects.update(dt);
    app.audio.listener(camera.position, tmp.set(0, 0, -1).applyQuaternion(camera.quaternion), tmp2.set(0, 1, 0).applyQuaternion(camera.quaternion));
    app.audio.update(dt);
    if (player && app.mode !== 'menu') {
      if ((rangeTimer -= dt) <= 0) {
        rangeTimer = 0.15;
        const hit = physics.castWorld(tmp.copy(player.gunPos).addScaledVector(player.gunDir, 5.5), player.gunDir, 600);
        let d = hit ? hit.dist + 5.5 : 0;
        // the rangefinder also reads tanks and practice targets
        const probe = tmp2.copy(player.gunDir);
        for (const r of remotes.values()) { const h = hitTank(player.gunPos, probe, d || 600, r.pose); if (h) d = h.dist; }
        if (app.mode === 'practice') for (const t of app.practice.targets()) { const to = tmp.copy(t.sphere).sub(player.gunPos), along = to.dot(probe); if (along > 0 && (!d || along < d) && to.addScaledVector(probe, -along).length() < t.radius) d = along; }
        range = Math.round(d);
      }
      const heading = ((-Math.atan2(camera.matrixWorld.elements[8], -camera.matrixWorld.elements[10]) * 180 / Math.PI) + 360) % 360;
      // predicted fall of shot projected on screen
      const d = range || 200, flight = d / MUZZLE_SPEED;
      const mark = tmp.copy(player.gunPos).addScaledVector(player.gunDir, d); mark.y -= 0.5 * SHELL_GRAVITY * flight * flight;
      mark.project(camera);
      const gunScreen = mark.z < 1 && player.hp > 0 ? { x: mark.x * innerWidth / 2, y: -mark.y * innerHeight / 2 } : null;
      const turretDeg = player.turretYaw * -180 / Math.PI;
      const state = { name: settings.name, skin: player.skin, hp: player.hp, speed: player.speed, temp: player.temp, engine: player.hp > 0 ? (Math.abs(lastInput.throttle) > 0 ? 'load' : 'idle') : 'dead', ammo: player.ammo, reload: player.reload, loading: player.loading,
        turretDeg, elevDeg: player.elev * 180 / Math.PI, range, mode: rig.mode, zoom: rig.zoom, heading, gunScreen, fps,
        net: app.mode === 'multi' ? (net.isHost ? `Hosting ${net.room}` : `Ping ${Math.round(net.rtt)} ms`) : '',
        squad: app.mode === 'multi' ? net.players : null };
      ui.update(dt, state);
      if (rig.mode === 'driver') cockpit.update({ speed: player.speed, temp: player.temp, turret: -player.turretYaw, heading, hp: player.hp, ammo: player.ammo, loaded: player.reload >= 1 });
    }
    if (composer) composer.render(dt); else renderer.render(scene, camera);
    app.stats = { calls: renderer.info.render.calls, tris: renderer.info.render.triangles };
  }

  // Browsers stop animation frames in background tabs; a worker keeps the match ticking.
  const worker = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),33)'], { type: 'text/javascript' })));
  worker.onmessage = () => {
    const now = performance.now();
    if (app.mode !== 'multi' || now - last < 100) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    simulate(dt); effects.update(dt);
  };

  app.debug = { advance(n, input) { for (let i = 0; i < n; i++) fixedStep(input); player.pos.copy(player.curPos); player.quat.copy(player.curQuat); }, get player() { return player; }, remotes, rig, scene, camera, renderer, physics, get composer() { return composer; } };
  await stage(0.96, 'Compiling shaders');
  camera.position.set(8, 6, -48); camera.lookAt(-4, 2, -60);
  await renderer.compileAsync(scene, camera);
  ui.loading(1, 'Ready');
  ui.loaded(); ui.menu();
  app.ready = true;
  app.audio.startAmbient();
  requestAnimationFrame(frame);
}

main().catch(e => { console.error(e); ui.fatal('Failed to start: ' + e.message); });
