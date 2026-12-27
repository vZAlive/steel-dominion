// Offline practice: ten activities with stationary and moving targets, courses and statistics.
import * as THREE from 'three';
import { material, Builder } from './assets.js';
import { heightAt } from './environment.js';

export function createPractice(scene, T, app) {
  const group = new THREE.Group(); scene.add(group); group.visible = false;
  const face = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    ['#d8d2bc', '#2b2b28', '#d8d2bc', '#2b2b28', '#a8372a'].forEach((col, i) => { x.fillStyle = col; x.beginPath(); x.arc(128, 128, 128 - i * 26, 0, 7); x.fill(); });
    for (let i = 0; i < 500; i++) { x.fillStyle = `rgba(90,66,40,${Math.random() * 0.4})`; x.fillRect(Math.random() * 256, Math.random() * 256, Math.random() * 7, Math.random() * 4); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const faceMat = new THREE.MeshStandardMaterial({ map: face, roughness: 0.75, metalness: 0.15 });
  const steel = material(T.steel), wood = material(T.wood);
  const stripe = new THREE.MeshStandardMaterial({ color: 0xd07a18, roughness: 0.6 });
  const cone = new THREE.LatheGeometry([[0, 1.1], [0.07, 1.08], [0.24, 0.12], [0.42, 0.1], [0.42, 0], [0, 0]].map(p => new THREE.Vector2(...p)), 16).toNonIndexed();

  function target(x, z, faceYaw, move) {
    const g = new THREE.Group(), b = new Builder();
    for (const s of [-1, 1]) b.add(wood, new THREE.BoxGeometry(0.18, 2.4, 0.18, 1, 4, 1), [s * 1.1, 1.2, -0.12]);
    b.add(steel, new THREE.TorusGeometry(1.55, 0.07, 8, 40), [0, 2.9, 0]);
    b.add(steel, new THREE.CylinderGeometry(0.07, 0.07, 2.6, 8), [0, 1.0, -0.12], [0, 0, Math.PI / 2]);
    b.build(g);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.55, 40), faceMat); disc.position.y = 2.9; disc.castShadow = true; g.add(disc);
    const back = new THREE.Mesh(new THREE.CircleGeometry(1.55, 40), steel); back.position.set(0, 2.9, -0.04); back.rotation.y = Math.PI; g.add(back);
    g.position.set(x, heightAt(x, z), z); g.rotation.y = faceYaw; group.add(g);
    return { g, disc, x, z, move, down: 0, sphere: new THREE.Vector3(), normal: new THREE.Vector3(Math.sin(faceYaw), 0, Math.cos(faceYaw)), radius: 1.55 };
  }
  const gates = [];
  function gate(x, z, yaw, width = 7) {
    const g = new THREE.Group();
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(cone, stripe.clone()); const px = x + Math.cos(yaw) * s * width / 2, pz = z - Math.sin(yaw) * s * width / 2;
      m.position.set(px, heightAt(px, pz), pz); m.castShadow = true; g.add(m);
    }
    group.add(g); return { g, x, z, width };
  }

  // Driving range along the west side of the arena; targets face the firing line.
  let targets = [], stats, activity = 0, time = 0, progress = 0, done = false;
  const ACT = [
    { name: '1. Free driving', start: [-4, -185, 0], text: 'Explore the arena. Distance driven is tracked.', metric: () => `Distance ${Math.round(stats.distance)} m` },
    { name: '2. Turret aiming', start: [0, -175, 0], text: 'Keep the gun on each target for 1 second, without firing.', targets: [[-30, -130], [24, -140], [-48, -165], [42, -172], [0, -110]], goal: 5, hold: true },
    { name: '3. Target shooting', start: [0, -180, 0], text: 'Destroy six stationary targets.', targets: [[-22, -135], [0, -120], [22, -135], [-40, -105], [40, -105], [0, -80]], goal: 6 },
    { name: '4. Moving targets', start: [0, -180, 0], text: 'Lead the movers. Score 6 hits.', targets: [[0, -125, 22, 0.35], [0, -100, 30, -0.5], [0, -88, 30, 0.7]], goal: 6 },
    { name: '5. Accuracy challenge', start: [0, -185, 0], text: '10 rounds. Centre hits score up to 100 each.', targets: [[-18, -105], [-10, -82], [20, -45]], shots: 10 },
    { name: '6. Obstacle course', start: [-4, -185, 0], text: 'Drive through the gates in order.', gates: [[-12, -160, 0.4], [-32, -138, 0.9], [-55, -128, 1.57], [-80, -112, 0.7], [-92, -88, 0.2], [-78, -68, -0.9]] },
    { name: '7. Reverse driving', start: [-4, -120, 0], text: 'Back through the gates. Only reversing counts.', reverse: true, gates: [[-4, -134, 0], [-1, -148, 0], [-6, -162, 0], [-3, -176, 0]] },
    { name: '8. Slopes', start: [-85, 15, 0], text: 'Climb the western hill and stop on the summit.', gates: [[-85, 38, 0], [-85, 55, 0], [-85, 70, 0]] },
    { name: '9. Reload drill', start: [0, -180, 0], text: 'Manual reload: press R / LOAD after each shot. 5 hits, fast.', targets: [[-10, -140], [10, -140], [0, -125]], goal: 5, manual: true },
    { name: '10. General handling', start: [-4, -185, 0], text: 'Gates first, then both targets. Best time wins.', gates: [[-4, -165, 0], [-18, -143, 0.8], [-6, -120, -0.5]], targets: [[-25, -90], [25, -95]], goal: 2 },
  ];
  const sel = document.getElementById('activity');
  sel.innerHTML = ACT.map((a, i) => `<option value="${i}">${a.name}</option>`).join('');

  function clear() { group.traverse(o => { if (o.isMesh && o.geometry !== cone) o.geometry.dispose(); }); group.clear(); targets = []; gates.length = 0; }
  function info() {
    const a = ACT[activity];
    const acc = stats.shots ? Math.round(stats.hits / stats.shots * 100) : 0;
    let goal = '';
    if (a.gates) goal = `Gates ${progress}/${a.gates.length}`;
    if (a.goal) goal += `${goal ? ' · ' : ''}Targets ${stats.score}/${a.goal}`;
    if (a.shots) goal = `Rounds ${stats.shots}/${a.shots} · Score ${stats.points}`;
    if (a.metric) goal = a.metric();
    document.getElementById('pinfo').innerHTML = `<p>${a.text}</p><p><b>${goal}</b></p><p class="lbl">Time ${time.toFixed(1)} s · Shots ${stats.shots} · Hits ${stats.hits} · Accuracy ${acc}%</p>${done ? '<p style="color:#9fc06a">COMPLETE</p>' : ''}`;
  }

  const api = {
    get manualReload() { return ACT[activity].manual; },
    get activity() { return activity; },
    list: ACT,
    select(i) {
      clear(); activity = i; sel.value = i; time = 0; progress = 0; done = false;
      stats = { shots: 0, hits: 0, score: 0, points: 0, distance: 0, hold: 0 };
      const a = ACT[i], [x, z, yaw] = a.start;
      for (const [tx, tz, range, speed] of a.targets || []) targets.push(target(tx, tz, Math.atan2(x - tx, z - tz), range ? { range, speed } : null));
      for (const gt of a.gates || []) gates.push(gate(...gt));
      app.placePlayer(x, z, yaw);
      info();
    },
    reset() { api.select(activity); },
    start() { group.visible = true; api.select(0); },
    stop() { group.visible = false; clear(); },
    // flat targets for the shell solver
    targets: () => targets.filter(t => !t.down).map(t => ({ ref: t, sphere: t.sphere, normal: t.normal, radius: t.radius })),
    shot() { if (!done) stats.shots++; },
    hit(t, offset) {
      const a = ACT[activity];
      const pts = Math.max(10, Math.round((1 - offset / t.radius) * 100));
      app.ui.hit(a.hold ? 'HIT' : `HIT · ${pts} pts · ${offset.toFixed(2)} m off centre`);
      if (done) return;
      stats.hits++; stats.points += pts;
      if (!a.hold && (!a.gates || progress === a.gates.length)) stats.score++;
      if (!a.shots) t.down = 3;
    },
    update(dt, player) {
      if (!group.visible) return;
      const a = ACT[activity];
      if (!done) { time += dt; stats.distance += Math.abs(player.speed) * dt; }
      for (const t of targets) {
        if (t.move) t.g.position.x = t.x + Math.sin(time * t.move.speed) * t.move.range;
        t.g.position.y = heightAt(t.g.position.x, t.z);
        t.down = Math.max(0, t.down - dt);
        t.g.rotation.order = 'YXZ'; t.g.rotation.x += ((t.down ? -1.45 : 0) - t.g.rotation.x) * Math.min(1, dt * 9);
        t.sphere.set(t.g.position.x, t.g.position.y + 2.9, t.z);
      }
      if (a.hold && !done) { // aim drill: gun within 1.3 degrees of a target
        const on = targets.find(t => !t.down && player.gunDir.angleTo(t.sphere.clone().sub(player.gunPos)) < 0.023);
        stats.hold = on ? stats.hold + dt : 0;
        if (on && stats.hold >= 1) { on.down = 999; stats.score++; stats.hold = 0; app.ui.hit('TARGET ACQUIRED'); app.audio.ui(); }
      }
      const g = gates[progress];
      if (g && Math.hypot(player.pos.x - g.x, player.pos.z - g.z) < g.width / 2 && (!a.reverse || player.speed < -0.5) && (activity !== 7 || progress < 2 || Math.abs(player.speed) < 0.6)) {
        g.g.children.forEach(c => c.material.color.set(0x4f8a3a)); progress++; app.audio.ui();
      }
      if (!done) {
        const gatesDone = !a.gates || progress === a.gates.length;
        if ((a.goal && stats.score >= a.goal && gatesDone) || (a.gates && !a.goal && gatesDone) || (a.shots && stats.shots >= a.shots && time > 0 && !app.shellsInFlight())) {
          done = true; app.ui.note(`${a.name.slice(3)} complete — ${time.toFixed(1)} s`, 5);
        }
      }
      info();
    },
  };
  return api;
}
