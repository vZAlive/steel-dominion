// Procedural tank and driver-compartment models.
// Local space: +Z forward, +X left, y = 0 at the bottom of the tracks.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Builder, material, rng } from './assets.js';

export const TANK = { turretY: 1.83, gunPivot: new THREE.Vector3(0, 0.42, 1.35), barrel: 5.1, maxHp: 1000,
  elevMin: -0.14, elevMax: 0.35, turretRate: 0.65, gunRate: 0.4 };
export const SKINS = [
  { name: 'WARDEN', color: '#8d9a57' }, { name: 'SCIMITAR', color: '#c9a86a' },
  { name: 'GLACIER', color: '#8fa3ad' }, { name: 'MARAUDER', color: '#b0764c' },
];

const box = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1));
const cyl = (r1, r2, h, seg = 20) => new THREE.CylinderGeometry(r1, r2, h, seg);
const lathe = (pts, seg = 28) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg);
const tube = (pts, r, seg = 40) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), seg, r, 6, false);

// Extrude a side profile [z, y] across the tank width with bevelled edges.
function profile(pts, width, bevel = 0.05) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2); // shape x -> +z
  return g;
}

// Loft faceted cross sections (bottom ring to roof ring) into a sloped turret shell.
function loft(rings) {
  const pos = [];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i], b = rings[i + 1];
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length;
      tri(a[j], b[k], a[k]); tri(a[j], b[j], b[k]);
    }
  }
  for (const [ring, up] of [[rings[0], false], [rings.at(-1), true]])
    for (let j = 1; j < ring.length - 1; j++) up ? tri(ring[0], ring[j + 1], ring[j]) : tri(ring[0], ring[j], ring[j + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // ensure outward winding
  let vol = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); vol += a.dot(b.cross(c)); }
  if (vol < 0) for (let i = 0; i < p.count; i += 3) { b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); p.setXYZ(i + 1, c.x, c.y, c.z); p.setXYZ(i + 2, b.x, b.y, b.z); }
  g.computeVertexNormals();
  return g;
}
const ring = (y, hw, front, rear, nose) => [
  [-nose, y, front], [nose, y, front], [hw, y, front * 0.35], [hw * 0.92, y, -rear * 0.75],
  [hw * 0.6, y, -rear], [-hw * 0.6, y, -rear], [-hw * 0.92, y, -rear * 0.75], [-hw, y, front * 0.35]];

function bolts(b, mat, from, to, n, rot = [0, 0, 0]) {
  const g = cyl(0.026, 0.032, 0.035, 6);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1);
    b.add(mat, g, from.map((v, k) => v + (to[k] - v) * t), rot);
  }
}

// Vertex tint: mud low down, soot around the exhausts.
function weather(geo, offsetY) {
  const p = geo.attributes.position, col = new Float32Array(p.count * 3);
  const mud = [0.62, 0.48, 0.34];
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) + offsetY, z = p.getZ(i), x = p.getX(i);
    const m = THREE.MathUtils.clamp((1.35 - y + Math.sin(x * 9 + z * 7) * 0.12) / 0.9, 0, 1);
    const soot = offsetY === 0 && z < -2.9 ? THREE.MathUtils.clamp(1 - Math.hypot(Math.abs(x) - 0.75, y - 1.35) / 0.7, 0, 1) : 0;
    for (let k = 0; k < 3; k++) col[i * 3 + k] = (1 + (mud[k] - 1) * m) * (1 - soot * [0.55, 0.68, 0.72][k]);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

function decalTexture(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  x.font = '700 86px system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = 'rgba(232,230,214,.85)'; x.fillText(text, 128, 68);
  const r = rng(text.length * 77);
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 700; i++) x.fillRect(r() * 256, r() * 128, 2 + r() * 3, 1 + r() * 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createTank(T, skin = 0) {
  const paint = material(T['armour' + skin], { vertexColors: true });
  const dark = material(T.steel, { vertexColors: true });
  const steel = material(T.steel);
  const rubber = material(T.rubber);
  const cloth = material(T.cloth);
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2e33, roughness: 0.06, metalness: 0.9 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffdf9a, emissiveIntensity: 1.6, roughness: 0.2 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x661008, emissive: 0xff2a10, emissiveIntensity: 1.4 });

  const root = new THREE.Group();
  const hull = new THREE.Group(), turret = new THREE.Group(), gun = new THREE.Group(), recoil = new THREE.Group();
  root.add(hull, turret);
  turret.position.y = TANK.turretY;
  gun.position.copy(TANK.gunPivot);
  turret.add(gun); gun.add(recoil);

  // ---------------- hull ----------------
  const h = new Builder(), d = new Builder(); // d = small details, hidden at distance
  h.add(paint, profile([[-3.45, 0.95], [-2.85, 0.55], [2.6, 0.55], [3.55, 1.15], [3.5, 1.3], [1.75, 1.78], [-3.35, 1.78], [-3.55, 1.5]], 2.36, 0.07));
  for (const s of [-1, 1]) {
    // sponsons / fenders
    h.add(paint, profile([[-3.55, 1.34], [3.25, 1.34], [3.68, 1.2], [3.68, 1.28], [3.3, 1.5], [-3.55, 1.5]], 0.66, 0.025), [s * 1.45, 0, 0]);
    // segmented side skirts (two skins leave the running gear exposed)
    const open = skin === 1 || skin === 3;
    for (let i = 0; i < 6; i++) {
      const z = -2.75 + i * 1.08;
      h.add(paint, box(0.055, open ? 0.24 : 0.55, 1.04, 0.015), [s * 1.8, open ? 1.24 : 1.08, z], [0, 0, s * (i === 2 ? 0.05 : 0)]);
      bolts(d, steel, [s * 1.835, 1.29, z - 0.4], [s * 1.835, 1.29, z + 0.4], 4, [0, 0, Math.PI / 2]);
    }
    // stowage bins with latches
    for (const [z, len] of [[-2.6, 1.15], [-1.1, 1.4], [1.25, 1.0]]) {
      h.add(paint, box(0.52, 0.27, len, 0.05), [s * 1.43, 1.63, z]);
      for (const dz of [-len / 3, len / 3]) d.add(steel, box(0.03, 0.1, 0.06, 0.008), [s * 1.7, 1.66, z + dz]);
    }
    // exhausts with guards
    h.add(dark, cyl(0.19, 0.19, 0.5), [s * 0.75, 1.35, -3.6], [Math.PI / 2, 0, 0]);
    h.add(steel, new THREE.TorusGeometry(0.19, 0.035, 8, 20), [s * 0.75, 1.35, -3.86]);
    for (let i = -2; i <= 2; i++) d.add(steel, box(0.025, 0.36, 0.025, 0.005), [s * 0.75 + i * 0.075, 1.35, -3.86]);
    // headlights and guards, tail lights, tow hooks
    h.add(paint, lathe([[0, -0.1], [0.12, -0.08], [0.14, 0.08], [0.11, 0.1]]), [s * 1.1, 1.62, 2.55], [Math.PI / 2, 0, 0]);
    d.add(lamp, cyl(0.095, 0.095, 0.02), [s * 1.1, 1.62, 2.65], [Math.PI / 2, 0, 0]);
    d.add(steel, tube([[s * 0.93, 1.55, 2.66], [s * 0.95, 1.8, 2.7], [s * 1.25, 1.8, 2.7], [s * 1.27, 1.55, 2.66]], 0.018), [0, 0, 0]);
    d.add(tail, box(0.18, 0.08, 0.04, 0.012), [s * 1.45, 1.42, -3.57]);
    d.add(steel, new THREE.TorusGeometry(0.11, 0.035, 8, 16), [s * 0.8, 0.95, 3.35], [0, Math.PI / 2, 0]);
    d.add(steel, new THREE.TorusGeometry(0.11, 0.035, 8, 16), [s * 0.95, 0.95, -3.48], [0, Math.PI / 2, 0]);
    // weld seams and tow cable
    d.add(dark, tube([[s * 1.17, 1.31, 3.47], [s * 1.17, 1.79, 1.76], [s * 1.17, 1.79, -3.3]], 0.016), [0, 0, 0]);
    d.add(steel, tube([[s * 0.95, 1.83, -3.1], [s * 1.08, 1.82, -1.6], [s * 0.98, 1.84, -0.2], [s * 1.12, 1.82, 0.7], [s * 0.85, 1.83, 1.5]], 0.028), [0, 0, 0]);
    bolts(d, steel, [s * 1.0, 1.8, -3.0], [s * 1.0, 1.8, 1.55], 18);
  }
  // glacis: spare track links, driver hatch and periscopes
  const glacis = Math.atan2(0.48, 1.75);
  for (let i = -2; i <= 2; i++) h.add(dark, box(0.3, 0.07, 0.16, 0.02), [i * 0.33, 1.44 + 0.01, 2.62], [glacis, 0, 0]);
  h.add(paint, cyl(0.42, 0.45, 0.09, 24), [0, 1.8, 1.25]);
  for (const x of [-0.22, 0, 0.22]) { d.add(paint, box(0.18, 0.11, 0.13), [x, 1.89, 1.56]); d.add(glass, box(0.14, 0.055, 0.012, 0.003), [x, 1.9, 1.632]); }
  // engine deck grilles, fuel caps, rear plate
  for (const x of [-0.62, 0.62]) {
    h.add(dark, box(0.9, 0.04, 1.15, 0.01), [x, 1.79, -2.45]);
    for (let i = 0; i < 9; i++) d.add(steel, box(0.84, 0.035, 0.045, 0.008), [x, 1.825, -2.94 + i * 0.122], [0.5, 0, 0]);
    d.add(steel, cyl(0.11, 0.12, 0.06, 12), [x, 1.81, -1.65]);
  }
  bolts(d, steel, [-1.05, 1.62, -3.52], [1.05, 1.62, -3.52], 10, [Math.PI / 2, 0, 0]);
  bolts(d, steel, [-1.0, 1.21, 3.53], [1.0, 1.21, 3.53], 12, [Math.PI / 2, 0, 0]);

  // ---------------- running gear ----------------
  const wheelGeoB = new Builder();
  wheelGeoB.add(rubber, lathe([[0.3, -0.13], [0.385, -0.12], [0.4, -0.05], [0.4, 0.05], [0.385, 0.12], [0.3, 0.13]]), [0, 0, 0], [0, 0, Math.PI / 2]);
  wheelGeoB.add(dark, lathe([[0, -0.09], [0.09, -0.09], [0.13, -0.05], [0.26, -0.06], [0.31, -0.12], [0.31, 0.12], [0.26, 0.06], [0.13, 0.05], [0.09, 0.14], [0, 0.15]]), [0, 0, 0], [0, 0, -Math.PI / 2]);
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    for (const s of [-1, 1]) wheelGeoB.add(steel, cyl(0.022, 0.022, 0.04, 6), [s * 0.09, Math.cos(a) * 0.19, Math.sin(a) * 0.19], [0, 0, Math.PI / 2]);
  }
  const sprocketB = new Builder();
  for (const x of [-0.12, 0.12]) {
    sprocketB.add(dark, new THREE.TorusGeometry(0.33, 0.045, 8, 28), [x, 0, 0], [0, Math.PI / 2, 0]);
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; sprocketB.add(steel, box(0.05, 0.11, 0.075, 0.015), [x, Math.cos(a) * 0.4, Math.sin(a) * 0.4], [a, 0, 0]); }
    for (let i = 0; i < 3; i++) sprocketB.add(dark, box(0.04, 0.66, 0.09, 0.015), [x, 0, 0], [i * Math.PI / 3, 0, 0]);
  }
  sprocketB.add(steel, cyl(0.13, 0.13, 0.36, 16), [0, 0, 0], [0, 0, Math.PI / 2]);
  const bake = builder => { const list = [...builder.buckets].map(([m, l]) => [m, l]); builder.buckets.clear(); return list; };
  const assemble = list => {
    const g = new THREE.Group();
    for (const [mat, geos] of list) { const b = new Builder(); geos.forEach(x => b.add(mat, x)); b.build(g, { tint: mat.vertexColors ? x => weather(x, 0.45) : null }); }
    return g;
  };
  const wheelParts = bake(wheelGeoB), sprocketParts = bake(sprocketB);
  const roadProto = assemble(wheelParts), sprocketProto = assemble(sprocketParts);
  const wheels = [];
  const addWheel = (proto, x, y, z, radius) => {
    const w = proto.clone(); w.position.set(x, y, z); hull.add(w);
    wheels.push({ obj: w, side: Math.sign(x), radius });
  };
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const z = -2.25 + i * 0.9;
      addWheel(roadProto, s * 1.47, 0.49, z, 0.4);
      h.add(dark, box(0.1, 0.13, 0.55, 0.03), [s * 1.23, 0.66, z + 0.2], [0.55, 0, 0]); // swing arm
      h.add(steel, cyl(0.09, 0.09, 0.2, 10), [s * 1.23, 0.8, z + 0.42], [0, 0, Math.PI / 2]);
    }
    addWheel(sprocketProto, s * 1.47, 0.78, -3.12, 0.42);
    addWheel(roadProto, s * 1.47, 0.76, 3.12, 0.4);
    for (const z of [-1.8, 0, 1.8]) d.add(steel, cyl(0.11, 0.11, 0.3, 12), [s * 1.45, 1.1, z], [0, 0, Math.PI / 2]);
  }

  // Track loop: sampled once, links are instanced and advanced along it.
  const path = new THREE.CatmullRomCurve3([
    [3.12, 0.3], [2.7, 0.06], [1.5, 0.045], [0, 0.045], [-1.5, 0.045], [-2.45, 0.06], [-3.12, 0.3], [-3.6, 0.66], [-3.5, 1.1], [-3.1, 1.25],
    [-1.8, 1.21], [0, 1.2], [1.8, 1.21], [3.12, 1.21], [3.52, 0.98], [3.55, 0.6],
  ].map(p => new THREE.Vector3(0, p[1], p[0])), true, 'catmullrom', 0.25);
  const pathLen = path.getLength(), LINKS = 100;
  const linkB = new Builder();
  linkB.add(dark, box(0.6, 0.065, 0.165, 0.018));
  linkB.add(dark, box(0.56, 0.04, 0.045, 0.012), [0, -0.045, 0]);
  linkB.add(dark, box(0.07, 0.11, 0.08, 0.02), [0, 0.07, 0]);
  for (const x of [-0.31, 0.31]) linkB.add(dark, cyl(0.034, 0.034, 0.09, 8), [x, 0, 0.075], [0, 0, Math.PI / 2]);
  const linkGroup = linkB.build(new THREE.Group(), { tint: g => weather(g, 0.2) });
  const linkGeo = linkGroup.children[0].geometry;
  const tracks = [-1, 1].map(s => {
    const m = new THREE.InstancedMesh(linkGeo, dark, LINKS);
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false; m.userData.x = s * 1.47;
    hull.add(m); return m;
  });
  const sample = [...Array(400)].map((_, i) => ({ p: path.getPointAt(i / 400), t: path.getTangentAt(i / 400) }));
  const mtx = new THREE.Matrix4(), ex = new THREE.Vector3(1, 0, 0), up = new THREE.Vector3(), pos = new THREE.Vector3();
  const offsets = [0, 0];
  function animateTracks(leftSpeed, rightSpeed, dt) {
    const speeds = { 1: leftSpeed, [-1]: rightSpeed };
    wheels.forEach(w => { w.obj.rotation.x = (w.obj.rotation.x + speeds[w.side] * dt / w.radius) % (Math.PI * 2); });
    tracks.forEach((mesh, ti) => {
      const s = Math.sign(mesh.userData.x);
      offsets[ti] = (((offsets[ti] - speeds[s] * dt / pathLen) % 1) + 1) % 1;
      for (let i = 0; i < LINKS; i++) {
        const q = sample[Math.floor((i / LINKS + offsets[ti]) % 1 * 400)];
        up.crossVectors(q.t, ex).normalize(); // inward normal
        pos.copy(q.p).setX(mesh.userData.x);
        mtx.makeBasis(ex, up, q.t).setPosition(pos);
        mesh.setMatrixAt(i, mtx);
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  }
  animateTracks(0, 0, 0);

  // ---------------- turret ----------------
  const t = new Builder(), td = new Builder();
  const wide = [1.38, 1.3, 1.42, 1.36][skin], roof = [0.82, 0.76, 0.86, 0.8][skin];
  t.add(steel, cyl(1.12, 1.16, 0.12, 40), [0, 0.01, -0.1]);
  t.add(paint, loft([ring(0.05, wide * 0.9, 1.35, 1.65, 0.45), ring(0.34, wide, 1.55, 1.95, 0.5), ring(roof - 0.08, wide * 0.8, 0.95, 1.85, 0.38), ring(roof, wide * 0.74, 0.8, 1.75, 0.34)]));
  // cheek armour blocks
  for (const s of [-1, 1]) {
    t.add(paint, box(0.66, 0.34, 0.16, 0.04), [s * 0.82, 0.38, 1.12], [-0.3, s * 0.62, 0]);
    bolts(td, steel, [s * 0.62, 0.38, 1.34], [s * 1.02, 0.38, 1.05], 3, [Math.PI / 2, 0, 0]);
    // smoke dischargers
    for (let i = 0; i < 4; i++) td.add(dark, cyl(0.065, 0.065, 0.26, 10), [s * (wide - 0.02), 0.52, 0.25 - i * 0.18], [-0.5, 0, -s * 1.0]);
    // grab rails
    td.add(steel, tube([[s * wide * 0.86, 0.6, 0.0], [s * wide * 0.98, 0.66, -0.3], [s * wide * 0.92, 0.66, -1.1], [s * wide * 0.8, 0.6, -1.35]], 0.022), [0, 0, 0]);
    // rear bustle basket
    for (const y of [0.32, 0.62]) td.add(steel, tube([[s * 0.95, y, -1.55], [s * 0.9, y, -2.4], [0, y, -2.45]], 0.022), [0, 0, 0]);
    for (const [x, z] of [[0.95, -1.7], [0.92, -2.1], [0.9, -2.4], [0.45, -2.44]]) td.add(steel, cyl(0.018, 0.018, 0.34, 6), [s * x, 0.47, z]);
    // antennas
    td.add(dark, cyl(0.05, 0.07, 0.14, 8), [s * 0.82, roof + 0.05, -1.45]);
    td.add(steel, tube([[s * 0.82, roof + 0.1, -1.45], [s * 0.83, roof + 0.9, -1.52], [s * 0.86, roof + 1.7, -1.72]], 0.009), [0, 0, 0]);
  }
  t.add(cloth, new THREE.CapsuleGeometry(0.19, 1.25, 6, 14), [0, 0.5, -2.15], [0, 0, Math.PI / 2], [1, 1, 0.85]);
  t.add(paint, box(0.55, 0.27, 0.42, 0.05), [-0.5, 0.4, -1.98]);
  // commander cupola, hatches, sight, machine gun
  t.add(paint, lathe([[0, 0], [0.43, 0], [0.4, 0.17], [0.31, 0.2], [0.29, 0.25], [0, 0.27]]), [-0.55, roof - 0.01, -0.55]);
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; td.add(glass, box(0.14, 0.055, 0.03, 0.008), [-0.55 + Math.sin(a) * 0.405, roof + 0.1, -0.55 + Math.cos(a) * 0.405], [0, a, 0]); }
  t.add(paint, cyl(0.34, 0.36, 0.07, 24), [0.55, roof + 0.02, -0.6]);
  td.add(steel, tube([[0.4, roof + 0.07, -0.55], [0.55, roof + 0.13, -0.55], [0.7, roof + 0.07, -0.55]], 0.018, 12), [0, 0, 0]);
  t.add(paint, box(0.4, 0.24, 0.45, 0.05), [0.6, roof + 0.1, 0.3]);
  td.add(glass, box(0.3, 0.13, 0.02, 0.005), [0.6, roof + 0.11, 0.535]);
  td.add(dark, cyl(0.035, 0.05, 0.26, 10), [-0.55, roof + 0.4, -0.2]);
  td.add(dark, box(0.11, 0.16, 0.5, 0.025), [-0.55, roof + 0.58, -0.2]);
  td.add(dark, cyl(0.028, 0.028, 0.85, 10), [-0.55, roof + 0.61, 0.45], [Math.PI / 2, 0, 0]);
  td.add(paint, box(0.2, 0.2, 0.24, 0.03), [-0.73, roof + 0.55, -0.22]);
  bolts(td, steel, [-0.75, roof + 0.012, 0.55], [0.3, roof + 0.012, 0.55], 7);

  // ---------------- gun ----------------
  const g = new Builder();
  g.add(paint, profile([[-0.3, -0.34], [0.22, -0.3], [0.46, -0.16], [0.46, 0.16], [0.22, 0.3], [-0.3, 0.34]], 0.95, 0.09));
  g.add(dark, cyl(0.25, 0.3, 0.4, 24), [0, 0, 0.58], [Math.PI / 2, 0, 0]);
  const L = TANK.barrel;
  g.add(paint, lathe([[0, 0.55], [0.165, 0.55], [0.165, 1.35], [0.14, 1.4], [0.135, 2.55], [0.185, 2.65], [0.19, 3.35], [0.13, 3.45], [0.115, L - 0.55], [0.11, L - 0.4], [0.16, L - 0.38], [0.16, L], [0.085, L], [0.085, L - 0.2], [0, L - 0.2]]), [0, 0, 0], [Math.PI / 2, 0, 0]);
  for (const z of [1.42, 2.58, 3.43, L - 0.6]) g.add(steel, new THREE.TorusGeometry(0.145, 0.018, 8, 24), [0, 0, z]);
  if (skin % 2 === 0) for (const s of [-1, 1]) g.add(dark, box(0.03, 0.12, 0.17, 0.008), [s * 0.155, 0, L - 0.18]);
  g.add(dark, box(0.13, 0.13, 0.3, 0.02), [0.3, 0.16, 0.5]);

  const tintHull = geo => weather(geo, 0), tintTurret = geo => weather(geo, TANK.turretY);
  const tinted = (builder, group, tint) => {
    for (const mat of builder.buckets.keys()) if (mat.vertexColors) {
      const list = builder.buckets.get(mat); builder.buckets.delete(mat);
      const b = new Builder(); b.buckets.set(mat, list); b.build(group, { tint });
    }
    builder.build(group);
  };
  const hullDetail = new THREE.Group(), turretDetail = new THREE.Group();
  tinted(h, hull, tintHull); tinted(d, hullDetail, tintHull); hull.add(hullDetail);
  tinted(t, turret, tintTurret); tinted(td, turretDetail, tintTurret); turret.add(turretDetail);
  tinted(g, recoil, geo => weather(geo, TANK.turretY + 0.4));
  const decalMat = new THREE.MeshStandardMaterial({ map: decalTexture(['01', '17', '32', '48'][skin]), transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const dec = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.35), decalMat);
    dec.position.set(s * (wide * 0.955), 0.45, -0.85);
    dec.rotation.order = 'YXZ'; dec.rotation.y = s * (Math.PI / 2 - 0.03); dec.rotation.x = -0.4;
    turret.add(dec);
  }

  const materials = [paint, dark];
  return {
    root, hull, turret, gun, recoil, animateTracks,
    setDetail(v) { hullDetail.visible = turretDetail.visible = v; },
    setWrecked(v) {
      materials.forEach(m => m.color.setScalar(v ? 0.16 : 1));
      turret.rotation.z = v ? 0.09 : 0;
      turret.position.y = TANK.turretY + (v ? 0.08 : 0);
    },
    dispose() { root.traverse(o => { o.geometry?.dispose(); if (o.isInstancedMesh) o.dispose(); }); root.removeFromParent(); },
  };
}

// ---------------- driver compartment ----------------
export function createCockpit(T) {
  const wall = material(T.concrete, { color: 0x7d8a72, side: THREE.DoubleSide, metalness: 0 });
  const steel = material(T.steel), rubber = material(T.rubber), cloth = material(T.cloth);
  const group = new THREE.Group();
  const b = new Builder();
  // Eye is at the group origin looking +Z. Front wall leaves a vision port.
  b.add(wall, box(1.9, 0.42, 0.12), [0, 0.33, 0.78]);
  b.add(wall, box(1.9, 0.5, 0.12), [0, -0.37, 0.78]);
  for (const s of [-1, 1]) {
    b.add(wall, box(0.34, 0.26, 0.12), [s * 0.79, -0.0, 0.78]);
    b.add(wall, box(0.08, 1.3, 1.7), [s * 0.93, -0.18, 0.0]);
    b.add(steel, box(0.05, 0.3, 0.09), [s * 0.62, -0.0, 0.72]);
    for (let i = 0; i < 4; i++) b.add(steel, box(0.1, 0.035, 1.5), [s * 0.86, 0.34 - i * 0.04 - (i > 1 ? 0.55 : 0), 0]);
    // control levers
    b.add(steel, cyl(0.018, 0.022, 0.45, 10), [s * 0.24, -0.55, 0.5], [0.5, 0, 0]);
    b.add(rubber, new THREE.CapsuleGeometry(0.035, 0.09, 4, 10), [s * 0.24, -0.34, 0.62], [0.5, 0, 0]);
    b.add(steel, tube([[s * 0.86, 0.3, 0.7], [s * 0.8, 0.4, 0.3], [s * 0.84, 0.42, -0.5]], 0.025), [0, 0, 0]);
    b.add(rubber, tube([[s * 0.87, -0.1, 0.7], [s * 0.85, -0.25, 0.4], [s * 0.88, -0.2, -0.2]], 0.018), [0, 0, 0]);
  }
  b.add(wall, box(1.9, 0.08, 1.7), [0, 0.57, 0]);
  b.add(wall, box(1.9, 0.08, 1.7), [0, -0.86, 0]);
  b.add(wall, box(1.9, 1.4, 0.08), [0, -0.15, -0.75]);
  // vision port bezel
  for (const y of [0.125, -0.125]) b.add(rubber, box(1.28, 0.045, 0.1, 0.015), [0, y, 0.71]);
  for (let x = -0.58; x <= 0.59; x += 0.116) for (const y of [0.165, -0.165]) b.add(steel, cyl(0.012, 0.015, 0.02, 6), [x, y, 0.715], [Math.PI / 2, 0, 0]);
  // hatch ring, ammunition rack, seat
  b.add(steel, new THREE.TorusGeometry(0.34, 0.03, 8, 30), [0, 0.52, 0.1], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 4; i++) b.add(steel, cyl(0.055, 0.065, 0.55, 14), [-0.8, -0.5, -0.45 + i * 0.16]);
  b.add(cloth, box(0.5, 0.1, 0.45), [0, -0.68, -0.1]);
  b.add(steel, box(0.82, 0.3, 0.09), [0, -0.34, 0.66], [0.45, 0, 0]);
  b.build(group, { shadows: false });
  // live instrument panel
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 160;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.2375), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  panel.position.set(0, -0.316, 0.611); panel.rotation.order = 'YXZ'; panel.rotation.set(-0.45, Math.PI, 0);
  group.add(panel);
  const light = new THREE.PointLight(0xffd9a0, 0.45, 3, 1.5); light.position.set(0, 0.35, 0.05); group.add(light);

  const x = canvas.getContext('2d');
  function dial(cx, label, value, max, text) {
    x.strokeStyle = '#59634c'; x.lineWidth = 3; x.beginPath(); x.arc(cx, 78, 52, 0, 7); x.stroke();
    for (let i = 0; i <= 10; i++) { const a = Math.PI * (0.75 + i * 0.15); x.beginPath(); x.moveTo(cx + Math.cos(a) * 44, 78 + Math.sin(a) * 44); x.lineTo(cx + Math.cos(a) * 52, 78 + Math.sin(a) * 52); x.stroke(); }
    const a = Math.PI * (0.75 + Math.min(1, value / max) * 1.5);
    x.strokeStyle = '#e8a93c'; x.beginPath(); x.moveTo(cx, 78); x.lineTo(cx + Math.cos(a) * 42, 78 + Math.sin(a) * 42); x.stroke();
    x.fillStyle = '#cfd6bd'; x.font = '600 20px monospace'; x.fillText(text, cx, 108); x.font = '12px monospace'; x.fillText(label, cx, 148);
  }
  return {
    group,
    update(s) {
      x.fillStyle = '#10140f'; x.fillRect(0, 0, 512, 160); x.textAlign = 'center';
      dial(66, 'SPEED km/h', Math.abs(s.speed * 3.6), 70, String(Math.round(Math.abs(s.speed * 3.6))));
      dial(192, 'ENGINE TEMP C', s.temp - 40, 90, String(Math.round(s.temp)));
      // turret direction indicator
      x.save(); x.translate(320, 76); x.strokeStyle = '#59634c'; x.lineWidth = 3; x.strokeRect(-22, -38, 44, 76);
      x.rotate(-s.turret); x.strokeStyle = '#e8a93c'; x.beginPath(); x.arc(0, 0, 17, 0, 7); x.moveTo(0, -17); x.lineTo(0, -55); x.stroke(); x.restore();
      x.fillStyle = '#cfd6bd'; x.font = '12px monospace'; x.fillText('TURRET  HDG ' + String(Math.round(s.heading)).padStart(3, '0'), 320, 148);
      x.textAlign = 'left'; x.font = '600 20px monospace';
      x.fillStyle = s.hp < 300 ? '#e0533f' : '#9fc06a'; x.fillText('HP ' + Math.ceil(s.hp), 402, 42);
      x.fillStyle = '#cfd6bd'; x.fillText('AP ' + s.ammo, 402, 78);
      x.fillStyle = s.loaded ? '#9fc06a' : '#e8a93c'; x.fillText(s.loaded ? 'READY' : 'LOADING', 402, 114);
      tex.needsUpdate = true;
    },
  };
}
