// 450 x 450 m industrial battlefield: terrain, structures, props, sky and lighting.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { Builder, material, noise, rng, boxUV } from './assets.js';

export const HALF = 225;
export const SPAWNS = [[-170, -170], [170, 170], [170, -170], [-170, 170]].map(([x, z]) => ({ x, z, yaw: Math.atan2(-x, -z) }));

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const HILLS = [[-85, 70, 38, 8], [90, -75, 40, 8.5], [105, 95, 30, 4.5], [-110, -95, 32, 5], [0, -150, 34, 4]];
const CRATERS = [[20, 34, 7], [-38, -16, 5], [55, -28, 6], [-12, 92, 8], [-96, -30, 6], [70, 60, 5], [30, -105, 9], [-150, 40, 7], [140, 20, 6], [-45, 140, 5]];
const TRENCHES = [[-70, -62, -20, -70], [40, 72, 66, 108]];
// Flat pads under structures: [x, z, radius]
const PADS = [[0, 0, 34], [-105, 15, 26], [105, -5, 26], [0, 140, 22], [-60, -140, 20], ...SPAWNS.map(s => [s.x, s.z, 20])];

function segDist(x, z, [ax, az, bx, bz]) {
  const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}
function rawHeight(x, z) {
  let h = (noise(x / 47 + 20, z / 47 + 20) - 0.5) * 5 + (noise(x / 17 + 60, z / 17 + 60) - 0.5) * 1.6 + (noise(x / 5 + 9, z / 5 + 9) - 0.5) * 0.28;
  for (const [hx, hz, r, a] of HILLS) h += a * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (r * r * 0.5));
  return h;
}
const roadDist = (x, z) => Math.min(Math.abs(x - Math.sin(z / 60) * 9), Math.abs(z - Math.sin(x / 70) * 8));
function shape(x, z) {
  let h = rawHeight(x, z);
  h *= 0.3 + 0.7 * smooth(4, 16, roadDist(x, z));
  for (const [px, pz, r] of PADS) h *= smooth(r * 0.7, r * 1.5, Math.hypot(x - px, z - pz));
  for (const [cx, cz, r] of CRATERS) { const d = Math.hypot(x - cx, z - cz) / r; if (d < 1.8) h += d < 1 ? -r * 0.22 * (1 - d * d) + 0.3 * d ** 4 : 0.3 * (1 - smooth(1, 1.8, d)); }
  for (const t of TRENCHES) h -= 1.3 * (1 - smooth(2, 4.5, segDist(x, z, t)));
  h += 14 * smooth(HALF - 16, HALF, Math.max(Math.abs(x), Math.abs(z))); // boundary berm
  return h;
}

const N = 225, CELL = HALF * 2 / N;
const grid = new Float32Array((N + 1) * (N + 1));
for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) grid[j * (N + 1) + i] = shape(-HALF + i * CELL, -HALF + j * CELL);
export function heightAt(x, z) {
  const fx = Math.max(0, Math.min(N - 1e-4, (x + HALF) / CELL)), fz = Math.max(0, Math.min(N - 1e-4, (z + HALF) / CELL));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * (N + 1) + i;
  const a = grid[k], b = grid[k + 1], c = grid[k + N + 1], d = grid[k + N + 2];
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
export function surfaceAt(x, z) {
  if (roadDist(x, z) < 4.5) return 1.0;
  if (noise(x / 23 + 5, z / 23 + 5) > 0.66) return 0.55; // mud
  if (noise(x / 31 + 40, z / 31 + 40) > 0.5) return 0.8; // grass
  return 0.9;
}

function terrain(T, physics) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(grid.length * 3), uv = new Float32Array(grid.length * 2), splat = new Float32Array(grid.length * 4), idx = [];
  for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
    const x = -HALF + i * CELL, z = -HALF + j * CELL, y = grid[k];
    pos.set([x, y, z], k * 3); uv.set([x / 6, z / 6], k * 2);
    const slope = Math.hypot(heightAt(x + 2, z) - heightAt(x - 2, z), heightAt(x, z + 2) - heightAt(x, z - 2)) / 4;
    let grass = smooth(0.45, 0.62, noise(x / 31 + 40, z / 31 + 40)) * smooth(5, 9, roadDist(x, z));
    let mud = smooth(0.58, 0.72, noise(x / 23 + 5, z / 23 + 5));
    for (const [cx, cz, r] of CRATERS) mud = Math.max(mud, 1 - smooth(r * 0.6, r * 1.2, Math.hypot(x - cx, z - cz)));
    for (const t of TRENCHES) mud = Math.max(mud, 1 - smooth(2, 4, segDist(x, z, t)));
    const rock = smooth(0.22, 0.42, slope);
    let conc = 0;
    for (const [px, pz, r] of PADS) conc = Math.max(conc, 1 - smooth(r * 0.65, r * 0.72, Math.max(Math.abs(x - px), Math.abs(z - pz))));
    splat.set([grass, mud, rock, conc], k * 4);
    if (i < N && j < N) { const a = k, b = k + 1, c = k + N + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
  geo.setIndex(idx); geo.computeVertexNormals();
  physics.addTrimesh(pos, new Uint32Array(idx));

  const mat = new THREE.MeshStandardMaterial({ map: T.dirt.map, normalMap: T.dirt.normalMap, roughness: 1, metalness: 0 });
  mat.onBeforeCompile = sh => {
    const layers = ['grass', 'mud', 'rock', 'concrete'];
    layers.forEach((n, i) => { sh.uniforms['map' + i] = { value: T[n].map }; sh.uniforms['nrm' + i] = { value: T[n].normalMap }; });
    sh.vertexShader = 'attribute vec4 splat; varying vec4 vSplat; varying vec2 vWorld;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat; vWorld = position.xz;');
    sh.fragmentShader = 'varying vec4 vSplat; varying vec2 vWorld;\n' + layers.map((_, i) => `uniform sampler2D map${i}; uniform sampler2D nrm${i};`).join('\n') + '\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vec4 w = vSplat;
        float breakup = texture2D(map0, vWorld * 0.011).g * 2.2;
        w.xy = clamp((w.xy - 0.5) * 1.8 + 0.5 + (breakup - 0.45) * 0.4, 0.0, 1.0) * step(0.02, w.xy);
        vec3 col = mix(texture2D(map, vMapUv).rgb, texture2D(map, vMapUv * 0.23).rgb, 0.4);
        col = mix(col, mix(texture2D(map0, vMapUv).rgb, texture2D(map0, vMapUv * 0.19).rgb, 0.45), w.x);
        col = mix(col, texture2D(map1, vMapUv * 0.8).rgb, w.y);
        col = mix(col, texture2D(map2, vMapUv * 0.5).rgb, w.z);
        col = mix(col, texture2D(map3, vMapUv * 0.7).rgb * 0.9, w.w);
        col *= 0.78 + 0.5 * texture2D(map2, vWorld * 0.0063).r + 0.1;
        diffuseColor.rgb *= col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(0.95, 0.42, vSplat.y), 0.82, vSplat.w);')
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz;
        mapN = mix(mapN, texture2D(nrm0, vNormalMapUv).xyz, vSplat.x);
        mapN = mix(mapN, texture2D(nrm1, vNormalMapUv * 0.8).xyz, vSplat.y);
        mapN = mix(mapN, texture2D(nrm2, vNormalMapUv * 0.5).xyz, vSplat.z);
        mapN = mix(mapN, texture2D(nrm3, vNormalMapUv * 0.7).xyz, vSplat.w);
        normal = normalize(tbn * (mapN * 2.0 - 1.0));`);
  };
  const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true;
  return mesh;
}

function roads(T) {
  const mat = material(T.asphalt, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const group = new THREE.Group();
  for (const along of [0, 1]) {
    const pos = [], uv = [], idx = [];
    const steps = 300, W = 8;
    for (let i = 0; i <= steps; i++) {
      const s = -HALF + 12 + i * (HALF - 12) * 2 / steps;
      for (let e = 0; e <= 4; e++) {
        const off = (e / 4 - 0.5) * W;
        const x = along ? s : Math.sin(s / 60) * 9 + off, z = along ? Math.sin(s / 70) * 8 + off : s;
        pos.push(x, heightAt(x, z) + 0.06 + along * 0.012, z); uv.push(e / 4, s / W);
        if (e < 4 && i < steps) { const a = i * 5 + e, b = a + 1, c = a + 5, d = c + 1; along ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m);
  }
  return group;
}

export function buildWorld(T, physics) {
  const group = new THREE.Group();
  const M = {
    concrete: material(T.concrete), brick: material(T.brick), wood: material(T.wood), cloth: material(T.cloth),
    rust: material(T.corrugated, { side: THREE.DoubleSide }), steel: material(T.steel), rock: material(T.rock), rubber: material(T.rubber),
    green: material(T.corrugated, { color: 0x8da072 }), red: material(T.corrugated, { color: 0xc47a60 }), blue: material(T.corrugated, { color: 0x7d93a8 }),
    wreck: material(T.armour2, { color: 0x4a3a30 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x56676a, roughness: 0.25, metalness: 0.7, transparent: true, opacity: 0.55 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xddd5bb, emissive: 0x665533, roughness: 0.3 }),
  };
  const b = new Builder(), R = rng(99);
  const rbox = (w, h, d, r = 0.06) => new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 3, h / 3, d / 3));
  const cyl = (r1, r2, h, s = 12) => new THREE.CylinderGeometry(r1, r2, h, s);

  // Local-to-world placement helper for a structure at (x,z) rotated by yaw.
  function site(x, z, yaw) {
    const y = heightAt(x, z), c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    return {
      add: (mat, geo, p, rot = [0, 0, 0], scale, uvs = 0.35) => {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)));
        const e = new THREE.Euler().setFromQuaternion(q);
        b.add(mat, geo, at(...p), [e.x, e.y, e.z], scale, uvs);
      },
      solid: (p, size) => physics.addBox(at(...p), size.map(v => v / 2), yaw),
    };
  }
  // A wall with window openings and a ragged broken top.
  function wall(S, mat, x, z, len, h, alongX, broken = 0.35, windows = true) {
    const n = Math.round(len / 2), w = len / n;
    for (let i = 0; i < n; i++) {
      const off = -len / 2 + w * (i + 0.5), hh = h * (1 - (R() < broken ? R() * 0.6 : 0));
      const P = (y, dx = 0) => alongX ? [x + off + dx, y, z] : [x, y, z + off + dx];
      const size = (ww, hy, t = 0.45) => alongX ? [ww, hy, t] : [t, hy, ww];
      if (windows && i % 2 === 1 && hh > 3) {
        S.add(mat, rbox(...size(w, 1.3, 0.45), 0.03), P(0.65));
        S.add(mat, rbox(...size(w, hh - 2.8, 0.45), 0.03), P(2.8 + (hh - 2.8) / 2));
        for (const dx of [-w / 2 + 0.12, 0, w / 2 - 0.12]) S.add(M.steel, rbox(...size(0.07, 1.5, 0.1), 0.01), P(2.05, dx));
        if (R() < 0.5) S.add(M.glass, rbox(...size(w * 0.45, 1.45, 0.03), 0.005), P(2.05, -w * 0.23));
      } else S.add(mat, rbox(...size(w, hh, 0.45), 0.03), P(hh / 2));
      if (hh < h) for (let k = 0; k < 3; k++) S.add(M.steel, cyl(0.02, 0.02, 0.5 + R() * 0.5, 5), P(hh + 0.2, (R() - 0.5) * w), [(R() - .5) * 0.8, 0, (R() - .5) * 0.8]);
      S.add(M.concrete, rbox(...size(w, 0.35, 0.62), 0.05), P(0.17));
    }
    S.solid(alongX ? [x, h * 0.4, z] : [x, h * 0.4, z], alongX ? [len, h * 0.8, 0.5] : [0.5, h * 0.8, len]);
  }
  function rubble(x, z, spread, count) {
    for (let i = 0; i < count; i++) {
      const px = x + (R() - 0.5) * spread, pz = z + (R() - 0.5) * spread, s = 0.12 + R() * R() * 0.75;
      b.add(R() < 0.55 ? M.concrete : M.brick, rbox(s * 1.6, s * 0.7, s, 0.04), [px, heightAt(px, pz) + s * 0.2, pz], [R() * 0.9, R() * 6.3, R() * 0.9]);
    }
  }
  function warehouse(x, z, yaw) {
    const S = site(x, z, yaw);
    wall(S, M.brick, 0, -8, 24, 6.5, true, 0.25);
    wall(S, M.brick, -12, 0, 16, 6.5, false, 0.4);
    wall(S, M.rust, 12, -3, 10, 6, false, 0.2, false);
    wall(S, M.brick, -8, 8, 8, 5.5, true, 0.6);
    wall(S, M.brick, 9, 8, 6, 4.5, true, 0.7);
    for (let i = 0; i <= 4; i++) { // roof trusses and surviving sheets
      const tx = -11.6 + i * 5.8;
      for (const s of [-1, 1]) S.add(M.steel, rbox(0.18, 0.22, 8.7, 0.02), [tx, 7.3, s * 4], [s * 0.21, 0, 0]);
      S.add(M.steel, rbox(0.14, 0.14, 16, 0.02), [tx, 6.45, 0]);
      for (let k = -3; k <= 3; k++) S.add(M.steel, cyl(0.04, 0.04, 1.8 - Math.abs(k) * 0.4, 6), [tx, 7.2 - Math.abs(k) * 0.18, k * 2], [0.5 * (k % 2 || 1), 0, 0]);
      if (i < 4) for (const s of [-1, 1]) if (R() < 0.6) S.add(M.rust, rbox(5.7, 0.05, 8.6, 0.01), [tx + 2.9, 7.43, s * 4], [s * 0.21, 0, 0]);
    }
    rubble(x, z, 18, 90);
  }
  function bunker(x, z, yaw) {
    const S = site(x, z, yaw);
    const hull = new ConvexGeometry([[-4, 0, -3], [4, 0, -3], [-4, 0, 3], [4, 0, 3], [-3.1, 2.4, -2.3], [3.1, 2.4, -2.3], [-3.1, 2.4, 2.3], [3.1, 2.4, 2.3]].map(p => new THREE.Vector3(...p)));
    S.add(M.concrete, hull, [0, 0, 0]);
    S.add(M.concrete, rbox(7.2, 0.45, 5.4, 0.18), [0, 2.6, 0]);
    S.add(M.rubber, rbox(3.2, 0.4, 0.3), [0, 1.6, 2.68], [-0.26, 0, 0]);
    S.add(M.concrete, rbox(3.8, 0.18, 0.7), [0, 1.98, 2.7]);
    for (let i = 0; i < 3; i++) S.add(M.steel, cyl(0.04, 0.04, 1.4, 6), [-2 + i * 2, 3.4, -1.5]);
    S.solid([0, 1.4, 0], [7.2, 2.8, 5.4]);
  }
  function container(x, z, yaw, mat, stack = 0) {
    const S = site(x, z, yaw), y = stack * 2.65;
    S.add(mat, rbox(6.05, 2.55, 2.4, 0.03), [0, 1.3 + y, 0]);
    for (const dx of [-3.03, 3.03]) for (const dz of [-1.19, 1.19]) S.add(M.steel, rbox(0.16, 2.62, 0.16), [dx, 1.31 + y, dz]);
    for (const dy of [0.06, 2.58]) for (const dz of [-1.21, 1.21]) S.add(M.steel, rbox(6.1, 0.14, 0.09), [0, dy + y, dz]);
    for (const dz of [-0.75, -0.3, 0.3, 0.75]) S.add(M.steel, cyl(0.025, 0.025, 2.3, 6), [3.07, 1.3 + y, dz]);
    S.solid([0, 1.3 + y, 0], [6.1, 2.6, 2.45]);
  }
  function watchtower(x, z) {
    const S = site(x, z, R() * 6);
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      S.add(M.wood, rbox(0.24, 7.2, 0.24), [dx * 1.65, 3.5, dz * 1.65], [dz * -0.055, 0, dx * 0.055]);
      S.solid([dx * 1.7, 1.5, dz * 1.7], [0.35, 3, 0.35]);
    }
    for (const y of [2, 4.6]) for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; S.add(M.wood, rbox(4.4, 0.12, 0.08), [Math.sin(a) * 1.62, y, Math.cos(a) * 1.62], [0, a, 0.62 * (y > 3 ? 1 : -1)]); }
    S.add(M.wood, rbox(4, 0.22, 4), [0, 7.1, 0]);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; S.add(M.wood, rbox(4, 0.9, 0.12), [Math.sin(a) * 1.94, 7.7, Math.cos(a) * 1.94], [0, a, 0]); }
    for (const dx of [-1.8, 1.8]) for (const dz of [-1.8, 1.8]) S.add(M.wood, rbox(0.12, 2.4, 0.12), [dx, 8.4, dz]);
    S.add(M.rust, new THREE.ConeGeometry(3.3, 1.1, 4), [0, 10.1, 0], [0, Math.PI / 4, 0]);
    for (let i = 0; i < 18; i++) S.add(M.wood, rbox(0.6, 0.07, 0.1), [0, 0.5 + i * 0.37, 2.3 - i * 0.02]);
  }
  const bag = new THREE.CapsuleGeometry(0.22, 0.55, 4, 10);
  function sandbags(x, z, yaw, len = 8) {
    const n = Math.round(len / 0.9);
    for (let row = 0; row < 3; row++) for (let i = 0; i < n - (row & 1); i++) {
      const off = -len / 2 + 0.9 * i + (row & 1) * 0.45, px = x + Math.cos(yaw) * off, pz = z - Math.sin(yaw) * off;
      b.add(M.cloth, bag, [px, heightAt(px, pz) + 0.17 + row * 0.3, pz], [R() * 0.1, yaw + (R() - .5) * .15, Math.PI / 2 + (R() - .5) * 0.1], [0.75, 1, 1.25], 1);
    }
    physics.addBox([x, heightAt(x, z) + 0.45, z], [len / 2, 0.55, 0.3], yaw);
  }
  const jersey = (() => {
    const s = new THREE.Shape([[-0.42, 0], [0.42, 0], [0.4, 0.18], [0.18, 0.36], [0.12, 1.05], [-0.12, 1.05], [-0.18, 0.36], [-0.4, 0.18]].map(p => new THREE.Vector2(...p)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 2.4, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1 }); g.translate(0, 0, -1.2); return g;
  })();
  function barrier(x, z, yaw) {
    b.add(M.concrete, jersey, [x, heightAt(x, z), z], [0, yaw, 0], [1, 1, 1], 0.7);
    physics.addBox([x, heightAt(x, z) + 0.55, z], [0.4, 0.55, 1.23], yaw);
  }
  function wreck(x, z, yaw) {
    const S = site(x, z, yaw);
    const body = new ConvexGeometry([[-1.1, .6, -2.8], [1.1, .6, -2.8], [-1.1, .6, 2.4], [1.1, .6, 2.4], [-1.3, 1.3, -3], [1.3, 1.3, -3], [-1.3, 1.1, 3], [1.3, 1.1, 3], [-1, 1.75, -2.4], [1, 1.75, -2.4], [-1, 1.7, 1.2], [1, 1.7, 1.2]].map(p => new THREE.Vector3(...p)));
    S.add(M.wreck, body, [0, -0.15, 0], [0.02, 0, 0.07]);
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) if (s > 0 || i !== 2) S.add(M.wreck, cyl(0.45, 0.45, 0.35, 18), [s * 1.45, 0.4, -2.2 + i * 1.1], [0, 0, Math.PI / 2 + (R() - .5) * 0.2]);
    S.add(M.wreck, new THREE.SphereGeometry(1.15, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), [0.35, 1.45, -0.3], [0.1, 0.6, -0.18], [1, 0.75, 1.2]);
    S.add(M.wreck, cyl(0.12, 0.14, 3.6, 12), [-0.5, 1.6, 1.6], [1.68, -0.6, 0]);
    for (let i = 0; i < 9; i++) S.add(M.steel, rbox(0.55, 0.07, 0.17), [-1.6 - R() * 0.7, 0.08, 1 + i * 0.22], [R() * .2, R() * .4, R() * .2]);
    S.solid([0, 1.1, 0], [3, 1.8, 5.8]);
  }
  function pole(x, z, lamp, lean = 0) {
    const y = heightAt(x, z);
    b.add(lamp ? M.steel : M.wood, cyl(0.1, 0.17, 8, 8), [x, y + 3.9, z], [lean, 0, lean * 0.6], [1, 1, 1], 1);
    if (lamp) { b.add(M.steel, cyl(0.06, 0.06, 1.6, 6), [x + 0.7, y + 7.7, z], [0, 0, -1.3]); b.add(M.lamp, rbox(0.55, 0.2, 0.3, 0.08), [x + 1.55, y + 7.9, z]); }
    else b.add(M.wood, rbox(2.2, 0.14, 0.14), [x, y + 7.4, z]);
    physics.addBox([x, y + 1.5, z], [0.2, 1.5, 0.2], 0);
  }
  function sign(x, z, yaw, text) {
    const S = site(x, z, yaw);
    S.add(M.steel, cyl(0.06, 0.06, 2.6, 8), [0, 1.3, 0]);
    const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
    g.fillStyle = '#c9b458'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#222'; g.lineWidth = 8; g.strokeRect(8, 8, 240, 112);
    g.fillStyle = '#1c1c18'; g.font = '700 44px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 66);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(90,55,30,${R() * 0.6})`; g.fillRect(R() * 256, R() * 128, R() * 9, R() * 5); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.PlaneGeometry(1.8, 0.9), board = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.3 });
    const m = new THREE.Mesh(face, board), rear = new THREE.Mesh(face, board); rear.rotation.y = Math.PI; m.add(rear);
    m.position.set(x, heightAt(x, z) + 2.4, z); m.rotation.set(0, yaw, 0.06); m.castShadow = true; group.add(m);
  }

  // ---- layout ----
  warehouse(-105, 15, 0.15); warehouse(105, -5, Math.PI - 0.2); warehouse(0, 140, -0.1);
  bunker(-24, 26, 2.4); bunker(26, -24, -0.75); bunker(-60, -140, 0.3); bunker(92, 92, -2.3);
  // central ruin: broken compound with gaps on every side
  { const S = site(0, 0, 0.4);
    wall(S, M.concrete, -8, -13, 10, 4.5, true, 0.5); wall(S, M.concrete, 9, 13, 10, 4.5, true, 0.5);
    wall(S, M.concrete, -15, 6, 9, 4, false, 0.5); wall(S, M.concrete, 15, -6, 9, 4, false, 0.5);
    rubble(0, 0, 24, 130); }
  [[14, 42, 0.2, M.green], [21, 45, 0.2, M.red], [-44, -36, 1.4, M.blue], [-40, -43, 1.5, M.green], [62, 8, 1.57, M.red], [-68, 44, 0.8, M.blue], [44, 118, 2.4, M.green], [118, -110, 0.6, M.blue], [-130, 110, -0.6, M.red], [-4, -74, 0.05, M.green], [3, -77, 0.05, M.blue]].forEach(c => container(...c));
  container(17.5, 43.5, 0.2, M.blue, 1); container(-42, -39.5, 1.45, M.red, 1);
  watchtower(-135, -135); watchtower(135, 135); watchtower(62, -62); watchtower(-62, 62);
  [[-20, -48, 0.1], [22, 56, 0.3], [-58, 4, 1.6], [56, -4, 1.5], [-128, -110, 0.8], [128, 108, 0.8], [108, -130, -0.8], [-108, 132, -0.8], [0, -122, 0], [-10, 112, 0.1], [40, 20, 2.2], [-36, 12, 0.9], [-85, 70, 0.7], [90, -75, 0.7]].forEach(s => sandbags(...s));
  for (let i = 0; i < 6; i++) { barrier(-7 + (i % 2) * 2.5, -44 - i * 6, 0.15 * (i % 3 - 1)); barrier(8 - (i % 2) * 2.5, 62 + i * 5, 0.2); barrier(-50 - i * 3, -4 + (i % 2) * 7, 1.57); barrier(48 + i * 3, 5 - (i % 2) * 7, 1.45); }
  [[12, -62, 0.6], [-30, 58, 2.1], [74, 32, -1.1], [-78, -58, 0.2], [35, 150, 1.7], [-140, -20, -0.4], [150, -40, 2.8]].forEach(w => wreck(...w));
  for (let z = -190; z <= 190; z += 38) pole(Math.sin(z / 60) * 9 + 7, z, false, R() < 0.25 ? 0.12 : 0);
  for (let x = -180; x <= 180; x += 45) pole(x, Math.sin(x / 70) * 8 - 7, true, R() < 0.3 ? -0.2 : 0);
  for (let z = -190; z < 152; z += 38) for (const dx of [-1, 1]) { // wires
    const a = new THREE.Vector3(Math.sin(z / 60) * 9 + 7 + dx, heightAt(Math.sin(z / 60) * 9 + 7, z) + 7.45, z);
    const e = new THREE.Vector3(Math.sin((z + 38) / 60) * 9 + 7 + dx, heightAt(Math.sin((z + 38) / 60) * 9 + 7, z + 38) + 7.45, z + 38);
    const mid = a.clone().lerp(e, 0.5); mid.y -= 0.9;
    b.add(M.rubber, new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, e), 12, 0.018, 3));
  }
  sign(8, -30, 0.1, 'CHECKPOINT'); sign(-8, 32, 3.2, 'DANGER'); sign(34, 9, 1.6, 'SECTOR 7'); sign(-34, -9, -1.6, 'HALT');
  // abandoned checkpoint hut and barrier arm
  { const S = site(10, -36, 0.1); S.add(M.concrete, rbox(3, 2.8, 3), [1.5, 1.4, 0]); S.add(M.rust, rbox(3.8, 0.14, 3.8), [1.5, 2.9, 0], [0.05, 0, 0.04]); S.add(M.glass, rbox(0.05, 0.9, 1.8), [-0.02, 1.8, 0]); S.solid([1.5, 1.4, 0], [3, 2.8, 3]); S.add(M.steel, rbox(5, 0.14, 0.14), [-3.2, 1.6, 2.4], [0, 0, 0.55]); }
  rubble(-105, 26, 12, 30); rubble(105, -16, 12, 30); rubble(0, 128, 14, 30);
  b.build(group);

  // ---- instanced scatter: rocks, grass, dead trees ----
  const dummy = new THREE.Object3D();
  const chunks = [];
  function scatter(geo, mat, count, chunkSize, place, maxDist, shadows) {
    const cells = new Map();
    for (let i = 0; i < count; i++) {
      const x = (R() - 0.5) * (HALF * 2 - 20), z = (R() - 0.5) * (HALF * 2 - 20);
      if (!place(x, z)) continue;
      const key = Math.floor(x / chunkSize) + ',' + Math.floor(z / chunkSize);
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(dummy.matrix.clone());
    }
    for (const list of cells.values()) {
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((x, i) => m.setMatrixAt(i, x));
      m.computeBoundingSphere(); m.castShadow = shadows; m.receiveShadow = true;
      group.add(m); chunks.push({ mesh: m, maxDist });
    }
  }
  const clear = (x, z) => roadDist(x, z) > 6 && PADS.every(([px, pz, r]) => Math.hypot(x - px, z - pz) > r * 0.8);
  let rock = new THREE.IcosahedronGeometry(1, 3);
  { const p = rock.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.65 + noise(v.x * 1.7 + 8, v.y * 1.7 + v.z * 1.3 + 8) * 0.7; v.multiplyScalar(k); p.setXYZ(i, v.x, v.y * 0.75, v.z); }
    rock.computeVertexNormals(); rock = boxUV(rock, 0.6); }
  scatter(rock, M.rock, 420, 90, (x, z) => {
    if (!clear(x, z)) return false;
    const s = 0.2 + R() ** 3 * 2.2;
    dummy.position.set(x, heightAt(x, z) + s * 0.2, z); dummy.rotation.set(R(), R() * 6, R()); dummy.scale.setScalar(s); dummy.updateMatrix();
    if (s > 1.1) physics.addBox([x, heightAt(x, z) + s * 0.3, z], [s * 0.6, s * 0.5, s * 0.6], 0);
    return true;
  }, 600, true);
  // grass tufts: several tapered, bent blades
  const blades = [];
  for (let i = 0; i < 11; i++) {
    const a = R() * 6.3, lean = 0.15 + R() * 0.3, h = 0.3 + R() * 0.4, ox = (R() - .5) * 0.45, oz = (R() - .5) * 0.45, w = 0.022;
    const sx = Math.cos(a) * w, sz = Math.sin(a) * w, tx = -Math.sin(a) * lean, tz = Math.cos(a) * lean;
    blades.push(ox - sx, 0, oz - sz, ox + sx, 0, oz + sz, ox + tx * h, h, oz + tz * h);
  }
  const tuft = new THREE.BufferGeometry();
  tuft.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
  tuft.setAttribute('normal', new THREE.Float32BufferAttribute(blades.map((_, i) => i % 3 === 1 ? 1 : 0), 3));
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x77803f, roughness: 1, side: THREE.DoubleSide });
  const wind = { value: 0 };
  grassMat.onBeforeCompile = sh => { sh.uniforms.time = wind; sh.vertexShader = 'uniform float time;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.x += sin(time * 1.8 + instanceMatrix[3].x * 0.3 + instanceMatrix[3].z * 0.2) * position.y * position.y * 0.35;'); };
  scatter(tuft, grassMat, 16000, 45, (x, z) => {
    if (!clear(x, z) || noise(x / 31 + 40, z / 31 + 40) < 0.47) return false;
    dummy.position.set(x, heightAt(x, z) - 0.02, z); dummy.rotation.set(0, R() * 6, 0); dummy.scale.setScalar(0.7 + R()); dummy.updateMatrix(); return true;
  }, 130, false);
  // burnt, leafless trees
  const tb = new Builder();
  const branch = (from, dir, len, rad, depth) => {
    const end = from.clone().addScaledVector(dir, len);
    const g = cyl(rad * 0.6, rad, len, 7); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    tb.add(M.wood, g, from.clone().lerp(end, 0.5).toArray(), [0, 0, 0], [1, 1, 1], 1);
    if (depth > 0) for (let i = 0; i < 3; i++) branch(from.clone().lerp(end, 0.55 + i * 0.22), dir.clone().add(new THREE.Vector3(R() - .5, R() * 0.3, R() - .5).multiplyScalar(1.6)).normalize(), len * 0.62, rad * 0.45, depth - 1);
  };
  branch(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), 3.6, 0.28, 2);
  const tree = tb.build(new THREE.Group()).children[0].geometry;
  scatter(tree, M.wood, 110, 110, (x, z) => {
    if (!clear(x, z)) return false;
    dummy.position.set(x, heightAt(x, z) - 0.1, z); dummy.rotation.set(0, R() * 6, (R() - .5) * 0.15); dummy.scale.setScalar(0.7 + R() * 0.7); dummy.updateMatrix();
    physics.addBox([x, heightAt(x, z) + 1.5, z], [0.3, 1.5, 0.3], 0);
    return true;
  }, 600, true);

  group.add(terrain(T, physics), roads(T));
  for (const [x, z, yaw] of [[HALF, 0, 0], [-HALF, 0, 0], [0, HALF, Math.PI / 2], [0, -HALF, Math.PI / 2]]) physics.addBox([x, 15, z], [1, 30, HALF], yaw);

  return {
    group,
    smokeSources: [[-105, 15], [105, -5], [-78, -58], [30, -105], [280, 190], [-300, -120]].map(([x, z]) => new THREE.Vector3(x, (Math.abs(x) < HALF ? heightAt(x, z) : 10) + 1, z)),
    update(t, camPos) {
      wind.value = t;
      for (const c of chunks) {
        const s = c.mesh.boundingSphere;
        c.mesh.visible = s.center.distanceTo(camPos) - s.radius < c.maxDist;
      }
    },
  };
}

// ---------------- sky and light ----------------
const PRESET = {
  overcast: { sun: 0xdfe6ee, sunI: 1.4, dir: [0.25, 0.85, 0.35], zenith: 0x6f7d8a, horizon: 0xaab2b6, ground: 0x4a453b, cloud: 0.95, fog: 0x99a2a7, fogD: 0.0042, hemi: 0.7, exposure: 1.0 },
  afternoon: { sun: 0xffc47e, sunI: 3.6, dir: [-0.65, 0.36, 0.45], zenith: 0x3b648f, horizon: 0xd9b48b, ground: 0x54432e, cloud: 0.5, fog: 0xbfa183, fogD: 0.0028, hemi: 0.85, exposure: 1.08 },
};

export function createSky(scene, renderer) {
  const uniforms = { time: { value: 0 }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() }, zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, cover: { value: 0.5 } };
  const skyMat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform float time, cover; uniform vec3 sunDir, sunCol, zenith, horizon, ground; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+1.0),f.x), f.y); }
      float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i=0;i<6;i++){ s += a*n(p); p = p*2.03 + 17.1; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        vec3 c = mix(horizon, zenith, pow(max(d.y, 0.0), 0.55));
        float s = max(dot(d, sunDir), 0.0);
        c += sunCol * (pow(s, 800.0) * 14.0 * (1.0 - cover * 0.9) + pow(s, 8.0) * 0.22);
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.12) * 1.4 + vec2(time * 0.008, time * 0.003);
          float f = fbm(uv), cl = smoothstep(0.82 - cover * 0.55, 0.95 - cover * 0.3, f);
          vec3 cc = mix(horizon * 1.15, horizon * 0.55, smoothstep(0.5, 0.85, fbm(uv + 0.25))) + sunCol * pow(s, 4.0) * 0.25;
          c = mix(c, cc, cl * smoothstep(0.0, 0.2, d.y));
        }
        c = mix(c, ground, smoothstep(0.0, -0.15, d.y));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), skyMat);
  sky.frustumCulled = false; sky.renderOrder = -1;
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x443322, 0.5);
  sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.05;
  const sc = sun.shadow.camera; sc.left = sc.bottom = -55; sc.right = sc.top = 55; sc.near = 10; sc.far = 320;
  scene.add(sky, sun, sun.target, hemi);
  scene.fog = new THREE.FogExp2(0xffffff, 0.003);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget;
  return {
    sun,
    apply(name, reflections) {
      const p = PRESET[name] || PRESET.afternoon;
      uniforms.sunDir.value.set(...p.dir).normalize(); uniforms.sunCol.value.set(p.sun).multiplyScalar(p.sunI / 3);
      uniforms.zenith.value.set(p.zenith); uniforms.horizon.value.set(p.horizon); uniforms.ground.value.set(p.ground); uniforms.cover.value = p.cloud;
      sun.color.set(p.sun); sun.intensity = p.sunI; hemi.color.set(p.horizon); hemi.groundColor.set(p.ground); hemi.intensity = p.hemi;
      scene.fog.color.set(p.fog); scene.fog.density = p.fogD; renderer.toneMappingExposure = p.exposure;
      // image-based lighting captured from the sky itself (HDR)
      const env = new THREE.Scene(); env.add(sky.clone());
      envTarget?.dispose();
      envTarget = pmrem.fromScene(env, 0.02);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = reflections ? 1.25 : 0.5;
    },
    update(t, focus) {
      uniforms.time.value = t;
      // snap the shadow frustum to reduce shimmering
      const x = Math.round(focus.x / 2) * 2, z = Math.round(focus.z / 2) * 2;
      sun.target.position.set(x, focus.y, z);
      sun.position.copy(uniforms.sunDir.value).multiplyScalar(160).add(sun.target.position);
    },
  };
}
