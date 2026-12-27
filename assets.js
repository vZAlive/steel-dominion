// Procedural PBR texture library. Every map is generated locally at load time:
// albedo, normal, and a packed ORM map (R = ambient occlusion, G = roughness, B = metalness).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function rng(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Tileable value noise on a 256 lattice.
const R = rng(1337), LAT = Float32Array.from({ length: 65536 }, () => R());
export function noise(x, y, period = 256) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = LAT[y0 * 256 + x0], b = LAT[y0 * 256 + x1], c = LAT[y1 * 256 + x0], d = LAT[y1 * 256 + x1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(u, v, freq, oct = 4) {
  let s = 0, a = 0.5;
  for (let i = 0; i < oct; i++) { s += a * noise(u * freq, v * freq, freq); freq *= 2; a *= 0.5; }
  return s / (1 - a * 2);
}

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function canvasTex(canvas, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// paint(u,v) returns [r,g,b (0-255), height 0-1, roughness 0-1, metalness 0-1]
function makeSet(size, paint, { bump = 2, decorate } = {}) {
  const make = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const ca = make(), cn = make(), co = make();
  const xa = ca.getContext('2d'), xn = cn.getContext('2d'), xo = co.getContext('2d');
  const A = xa.createImageData(size, size), N = xn.createImageData(size, size), O = xo.createImageData(size, size);
  const H = new Float32Array(size * size);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const p = paint(x / size, y / size);
    A.data.set([p[0], p[1], p[2], 255], i * 4);
    H[i] = p[3];
    O.data.set([255, p[4] * 255, p[5] * 255, 255], i * 4);
  }
  const at = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
  const k = bump * size / 256, r = Math.max(2, size >> 7);
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k;
    const l = Math.hypot(dx, dy, 1);
    N.data.set([(-dx / l * 0.5 + 0.5) * 255, (dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255], i * 4);
    const avg = (at(x + r, y) + at(x - r, y) + at(x, y + r) + at(x, y - r)) / 4;
    O.data[i * 4] = clamp(1 - (avg - H[i]) * 3, 0.35) * 255;
  }
  xa.putImageData(A, 0, 0); xn.putImageData(N, 0, 0); xo.putImageData(O, 0, 0);
  if (decorate) decorate(xa, size);
  return { map: canvasTex(ca, true), normalMap: canvasTex(cn), orm: canvasTex(co) };
}

export function material(set, extra = {}) {
  return new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.orm,
    metalnessMap: set.orm, aoMap: set.orm, roughness: 1, metalness: 1, ...extra });
}

function scratches(seed, count, color) {
  return (ctx, size) => {
    const r = rng(seed);
    ctx.strokeStyle = color;
    for (let i = 0; i < count; i++) {
      const x = r() * size, y = r() * size, a = r() * Math.PI, l = (2 + r() * r() * 30) * size / 512;
      ctx.globalAlpha = 0.15 + r() * 0.45; ctx.lineWidth = r() < 0.92 ? 1 : 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
}

function armour(size, base, camo, seed) {
  return makeSet(size, (u, v) => {
    const n = fbm(u, v, 4), g = fbm(u, v, 64, 2), patch = fbm((u + seed * .13) % 1, v, 3, 4);
    let c = patch > 0.53 ? camo : base;
    c = mix(c, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.68], smooth(0.35, 0.75, fbm(u, v, 8)));
    const dust = smooth(0.52, 0.8, fbm(v, u, 6, 5));
    c = mix(c, [132, 116, 88], dust * 0.55);
    const rust = smooth(0.68, 0.78, fbm(u, v, 24, 4)) * smooth(0.45, 0.6, n);
    c = mix(c, [112, 62, 34], rust);
    const chip = smooth(0.74, 0.77, fbm(v, u, 32, 3));
    c = mix(c, [150, 148, 140], chip);
    const k = 0.9 + g * 0.2;
    return [c[0] * k, c[1] * k, c[2] * k, 0.5 + g * 0.12 + n * 0.1 - chip * 0.15 + rust * 0.08,
      clamp(0.58 + dust * 0.3 + rust * 0.25 - chip * 0.3 + (g - .5) * .2), clamp(0.25 + chip * 0.65 - dust * 0.2 - rust * 0.2)];
  }, { bump: 1.6, decorate: scratches(seed + 5, 500, '#c9c6b8') });
}

export async function loadAssets(size, progress) {
  const T = {};
  const s = Math.min(size, 512);
  const steps = [
    ['Olive armour', () => T.armour0 = armour(size, [78, 84, 52], [62, 60, 40], 1)],
    ['Desert armour', () => T.armour1 = armour(size, [158, 134, 92], [112, 88, 58], 2)],
    ['Grey armour', () => T.armour2 = armour(size, [92, 100, 104], [58, 66, 72], 3)],
    ['Woodland armour', () => T.armour3 = armour(size, [70, 82, 56], [96, 66, 44], 4)],
    ['Track steel', () => T.steel = makeSet(s, (u, v) => {
      const n = fbm(u, v, 8, 5), m = smooth(0.48, 0.7, fbm(v, u, 5, 4)), c = mix([66, 62, 58], [92, 72, 48], m), k = 0.75 + n * 0.5;
      return [c[0] * k, c[1] * k, c[2] * k, n, 0.45 + m * 0.45, 0.85 - m * 0.7];
    }, { decorate: scratches(9, 300, '#aaa59a') })],
    ['Rubber', () => T.rubber = makeSet(s >> 1, (u, v) => { const n = fbm(u, v, 32, 3), k = 24 + n * 22; return [k, k, k - 2, n * .5, 0.9, 0]; })],
    ['Concrete', () => T.concrete = makeSet(s, (u, v) => {
      const n = fbm(u, v, 5, 5), g = noise(u * 128, v * 128, 128);
      const crack = 1 - smooth(0.0, 0.012, Math.abs(fbm(u, v, 4, 5) - 0.5));
      const stain = smooth(0.55, 0.8, fbm(v, u, 3, 4));
      const k = (105 + n * 75 + g * 22) * (1 - crack * 0.55) * (1 - stain * 0.35);
      return [k, k * 0.98, k * 0.93, n * 0.5 + g * 0.1 - crack * 0.4, 0.86 - stain * .15, 0];
    })],
    ['Asphalt', () => T.asphalt = makeSet(s, (u, v) => {
      const g = noise(u * 128, v * 128, 128), n = fbm(u, v, 4, 5);
      const crack = 1 - smooth(0, 0.01, Math.abs(fbm(v, u, 5, 5) - 0.5));
      let k = (38 + g * 38 + n * 24) * (1 - crack * .6);
      let c = [k, k, k * 1.02];
      const line = Math.abs(u - 0.5) < 0.014 && (v % 0.5) < 0.3, edge = Math.abs(u - 0.07) < 0.012 || Math.abs(u - 0.93) < 0.012;
      if ((line || edge) && fbm(u, v, 48, 3) > 0.42) c = mix(c, line ? [190, 160, 70] : [170, 170, 160], 0.75);
      return [...c, g * 0.3 - crack * 0.5, 0.78 + g * .15, 0];
    })],
    ['Dirt', () => T.dirt = makeSet(s, (u, v) => {
      const n = fbm(u, v, 6, 6), p = smooth(0.66, 0.74, fbm(u, v, 40, 3));
      const c = mix(mix([84, 64, 43], [136, 112, 78], n), [150, 140, 122], p);
      return [...c, n * 0.6 + p * 0.3, 0.95 - p * .15, 0];
    }, { bump: 3 })],
    ['Grass ground', () => T.grass = makeSet(s, (u, v) => {
      const n = fbm(u, v, 5, 5), b = noise(u * 160, v * 64, 64), d = smooth(0.55, 0.72, fbm(v, u, 7, 4));
      const c = mix(mix([46, 58, 28], [96, 108, 52], n * .6 + b * .5), [120, 100, 68], d);
      return [...c, b * 0.5 + n * .3, 0.93, 0];
    })],
    ['Mud', () => T.mud = makeSet(s, (u, v) => {
      const n = fbm(u, v, 5, 5), wet = smooth(0.5, 0.35, fbm(v, u, 4, 4));
      const c = mix([70, 50, 34], [38, 28, 20], wet);
      return [c[0] + n * 24, c[1] + n * 18, c[2] + n * 12, n * (1 - wet) + 0.2, 0.85 - wet * 0.65, 0];
    }, { bump: 3 })],
    ['Rock', () => T.rock = makeSet(s, (u, v) => {
      const n = fbm(u, v, 4, 6), r = 1 - Math.abs(fbm(v, u, 6, 5) * 2 - 1), k = 58 + n * 80 + r * 30;
      return [k, k * 0.95, k * 0.86, n * 0.6 + r * 0.4, 0.9, 0];
    }, { bump: 4 })],
    ['Corrugated steel', () => T.corrugated = makeSet(s, (u, v) => {
      const rib = Math.sin(u * Math.PI * 2 * 16) * 0.5 + 0.5, n = fbm(u, v, 6, 5);
      const rust = smooth(0.48, 0.66, fbm(u, v, 5, 6) + smooth(0.8, 1, v) * 0.15);
      const streak = smooth(0.55, 0.8, noise(u * 64, v * 3, 64));
      let c = mix([128, 134, 132], [128, 70, 36], rust);
      const k = 0.7 + n * 0.45 - streak * 0.15;
      return [c[0] * k, c[1] * k, c[2] * k, rib * 0.7 + n * 0.1, 0.4 + rust * 0.5, 0.8 - rust * 0.6];
    }, { bump: 3 })],
    ['Brick', () => T.brick = makeSet(s, (u, v) => {
      const row = Math.floor(v * 16), bu = u * 6 + (row % 2) * 0.5, col = Math.floor(bu);
      const mortar = (v * 16 % 1) < 0.12 || (bu % 1) < 0.05;
      const n = fbm(u, v, 24, 4), t = noise(col % 6 * 7.3, row * 3.1), soot = smooth(0.5, 0.8, fbm(v, u, 3, 4));
      let c = mortar ? [140, 134, 122] : mix([126, 66, 46], [150, 96, 66], t);
      const k = (0.75 + n * 0.5) * (1 - soot * 0.5);
      return [c[0] * k, c[1] * k, c[2] * k, mortar ? 0.1 : 0.55 + n * 0.3, 0.9, 0];
    }, { bump: 3 })],
    ['Weathered wood', () => T.wood = makeSet(s, (u, v) => {
      const plank = Math.floor(u * 6), gap = (u * 6 % 1) < 0.04, g = fbm((u + plank * .37) % 1, v * 0.25, 32, 4), n = fbm(u, v, 6, 4);
      const k = gap ? 25 : 60 + g * 90 + n * 25 + noise(plank * 5.7, 3) * 18;
      return [k, k * 0.82, k * 0.62, gap ? 0 : 0.4 + g * 0.5, 0.88, 0];
    })],
    ['Sandbag cloth', () => T.cloth = makeSet(s >> 1, (u, v) => {
      const w = (Math.sin(u * 400) * Math.sin(v * 400)) * 0.5 + 0.5, n = fbm(u, v, 6, 5), k = 0.65 + n * 0.55 + w * 0.12;
      return [150 * k, 130 * k, 90 * k, w * 0.3 + n * 0.5, 0.97, 0];
    })],
  ];
  for (let i = 0; i < steps.length; i++) {
    progress(i / steps.length, 'Generating textures: ' + steps[i][0]);
    await new Promise(r => setTimeout(r));
    steps[i][1]();
  }
  return T;
}

// World-scale box-projected UVs: constant texel density, no stretching.
export function boxUV(geo, scale = 0.5) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) {
    let nx = 0, ny = 0, nz = 0;
    for (let j = i; j < i + 3; j++) { nx += Math.abs(n.getX(j)); ny += Math.abs(n.getY(j)); nz += Math.abs(n.getZ(j)); }
    for (let j = i; j < i + 3; j++) {
      const a = ny >= nx && ny >= nz ? [p.getX(j), p.getZ(j)] : nx >= nz ? [p.getZ(j), p.getY(j)] : [p.getX(j), p.getY(j)];
      uv[j * 2] = a[0] * scale; uv[j * 2 + 1] = a[1] * scale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// Collects transformed geometry per material and merges it into as few meshes as possible.
export class Builder {
  constructor() { this.buckets = new Map(); this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); }
  add(mat, geo, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], uvScale = 0.5) {
    this.q.setFromEuler(this.e.set(...rot));
    this.m.compose(new THREE.Vector3(...pos), this.q, new THREE.Vector3(...scale));
    const g = geo.clone().applyMatrix4(this.m);
    for (const k in g.attributes) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
    if (!this.buckets.has(mat)) this.buckets.set(mat, []);
    const out = boxUV(g, uvScale); out.clearGroups(); this.buckets.get(mat).push(out);
  }
  build(group = new THREE.Group(), { shadows = true, tint } = {}) {
    for (const [mat, list] of this.buckets) {
      const geo = mergeGeometries(list, false);
      if (tint) tint(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = mesh.receiveShadow = shadows;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}
