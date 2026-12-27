// Pooled particles, debris, ground marks and flash lights.
import * as THREE from 'three';
import { fbm, material } from './assets.js';
import { heightAt } from './environment.js';
import { settings } from './settings.js';

function puffTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), img = x.createImageData(128, 128);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) {
    const r = Math.hypot(i - 64, j - 64) / 64, n = fbm(i / 128, j / 128, 6, 5);
    const a = Math.max(0, 1 - r * r - (n - 0.45) * 1.6 * r) * Math.max(0, 1 - r ** 6);
    img.data.set([200 + n * 55, 200 + n * 55, 200 + n * 55, a * 255], (j * 128 + i) * 4);
  }
  x.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

class Pool {
  constructor(scene, tex, max, additive) {
    this.max = max; this.next = 0;
    this.p = [...Array(max)].map(() => ({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3() }));
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index; g.setAttribute('position', quad.attributes.position); g.setAttribute('uv', quad.attributes.uv);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); // xyz,size
    this.c = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.r = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.a); g.setAttribute('iCol', this.c); g.setAttribute('iRot', this.r);
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null } }]),
      fog: !additive, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec4 iPos, iCol; attribute float iRot; varying vec2 vUv; varying vec4 vCol;
        #include <fog_pars_vertex>
        void main(){ vUv = uv; vCol = iCol; float c = cos(iRot), s = sin(iRot);
          vec4 mvPosition = modelViewMatrix * vec4(iPos.xyz, 1.0);
          mvPosition.xy += mat2(c, s, -s, c) * position.xy * iPos.w;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec4 vCol;
        #include <fog_pars_fragment>
        void main(){ vec4 t = texture2D(map, vUv); gl_FragColor = vec4(t.rgb * vCol.rgb, t.a * vCol.a);
          if (gl_FragColor.a < 0.004) discard;
          #include <fog_fragment>
        }`,
    });
    mat.uniforms.map.value = tex;
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 3 : 2;
    scene.add(this.mesh);
  }
  emit(o) {
    const p = this.p[this.next]; this.next = (this.next + 1) % this.max;
    p.pos.copy(o.pos); p.vel.copy(o.vel); p.life = p.max = o.life; p.s0 = o.size; p.s1 = o.grow ?? o.size;
    p.col = o.color; p.alpha = o.alpha ?? 1; p.drag = o.drag ?? 1; p.grav = o.gravity ?? 0; p.rot = Math.random() * 6.3; p.spin = (Math.random() - 0.5) * (o.spin ?? 0.6);
  }
  update(dt) {
    let n = 0;
    for (const p of this.p) {
      if (p.life <= 0) continue;
      p.life -= dt; if (p.life <= 0) continue;
      p.vel.multiplyScalar(Math.exp(-p.drag * dt)); p.vel.y -= p.grav * dt; p.pos.addScaledVector(p.vel, dt); p.rot += p.spin * dt;
      const t = 1 - p.life / p.max;
      this.a.setXYZW(n, p.pos.x, p.pos.y, p.pos.z, p.s0 + (p.s1 - p.s0) * (1 - (1 - t) ** 2));
      this.c.setXYZW(n, p.col[0], p.col[1], p.col[2], p.alpha * Math.min(1, t * 8 + 0.15) * (1 - t));
      this.r.setX(n, p.rot); n++;
    }
    this.geo.instanceCount = n;
    this.a.needsUpdate = this.c.needsUpdate = this.r.needsUpdate = true;
  }
  clear() { this.p.forEach(p => p.life = 0); this.update(0); }
}

export function createEffects(scene, T) {
  const tex = puffTexture();
  const smoke = new Pool(scene, tex, 1400, false), fire = new Pool(scene, tex, 700, true);
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const rand = (a = 1) => (Math.random() - 0.5) * 2 * a;
  const count = n => Math.max(1, Math.round(n * settings.particles));

  const lights = [...Array(3)].map(() => { const l = new THREE.PointLight(0xffa040, 0, 45, 1.6); scene.add(l); return l; });
  let li = 0;
  const flash = (pos, power) => { const l = lights[li++ % 3]; l.position.copy(pos); l.intensity = power; };

  const DEBRIS = 120;
  const debris = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.18, 0), material(T.steel), DEBRIS);
  debris.frustumCulled = false; debris.castShadow = true; scene.add(debris);
  const bits = [...Array(DEBRIS)].map(() => ({ life: 0, pos: new THREE.Vector3(0, -99, 0), vel: new THREE.Vector3(), rot: new THREE.Euler(), s: 0 }));
  let bi = 0;
  const dummy = new THREE.Object3D();

  const MARKS = 60;
  const markMat = new THREE.MeshBasicMaterial({ map: tex, color: 0x000000, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const marks = [...Array(MARKS)].map(() => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), markMat); m.visible = false; scene.add(m); return m; });
  let mi = 0;
  function mark(pos, normal, size) {
    const m = marks[mi++ % MARKS];
    m.visible = true; m.position.copy(pos).addScaledVector(normal, 0.04);
    m.lookAt(w.copy(m.position).add(normal)); m.rotateZ(Math.random() * 6.3); m.scale.setScalar(size);
  }

  const puff = (pool, pos, vel, o) => pool.emit({ pos, vel, ...o });
  function burst(pos, n, speed, o, pool = smoke) {
    for (let i = 0; i < count(n); i++) puff(pool, pos, v.set(rand(), rand() * 0.6 + 0.3, rand()).multiplyScalar(speed * (0.3 + Math.random())), o);
  }
  function throwDebris(pos, n, speed) {
    for (let i = 0; i < count(n); i++) {
      const b = bits[bi++ % DEBRIS];
      b.pos.copy(pos); b.vel.set(rand(), Math.random() * 1.4, rand()).multiplyScalar(speed); b.life = 3 + Math.random() * 3; b.s = 0.4 + Math.random() * 1.4;
    }
  }

  return {
    smoke, fire,
    muzzle(pos, dir, sighted = false) {
      flash(pos, 260);
      for (let i = 0; i < (sighted ? 0 : count(14)); i++) puff(fire, v.copy(pos).addScaledVector(dir, Math.random() * 1.4), w.copy(dir).multiplyScalar(8 + Math.random() * 14).add({ x: rand(3), y: rand(3), z: rand(3) }), { life: 0.09 + Math.random() * 0.08, size: 0.7, grow: 2.6, color: [3.2, 1.7, 0.6], drag: 6 });
      for (let i = 0; i < (sighted ? 4 : count(26)); i++) puff(smoke, pos, w.copy(dir).multiplyScalar(Math.random() * 16).add({ x: rand(2.5), y: rand(2), z: rand(2.5) }), { life: 1.5 + Math.random() * 1.6, size: 0.6, grow: 4, color: [0.5, 0.48, 0.45], alpha: 0.5, drag: 2.6, gravity: -0.4 });
      // ground dust kicked up below the muzzle
      v.set(pos.x, heightAt(pos.x, pos.z) + 0.3, pos.z);
      for (let i = 0; i < (sighted ? 0 : count(12)); i++) puff(smoke, v, w.set(rand(7), 0.5, rand(7)), { life: 1.8, size: 1, grow: 4.5, color: [0.55, 0.45, 0.32], alpha: 0.4, drag: 2 });
    },
    impact(pos, normal, kind) {
      const metal = kind === 'tank' || kind === 'target';
      flash(pos, metal ? 180 : 130);
      for (let i = 0; i < count(metal ? 45 : 18); i++) puff(fire, pos, v.copy(normal).multiplyScalar(9).add({ x: rand(14), y: rand(14), z: rand(14) }), { life: 0.2 + Math.random() * 0.5, size: 0.16, grow: 0.05, color: [4, 2.2, 0.7], gravity: 12, drag: 1.2 });
      burst(pos, 10, 3, { life: 0.35, size: 1, grow: 3.5, color: [2.6, 1.1, 0.3], drag: 4 }, fire);
      burst(pos, 22, 5, { life: 2.4, size: 1, grow: 4.5, color: metal ? [0.18, 0.17, 0.16] : [0.46, 0.38, 0.28], alpha: 0.65, drag: 2.2, gravity: -0.3 });
      throwDebris(pos, metal ? 8 : 16, 8);
      if (kind === 'ground') mark(pos, normal, 3.4); else if (!metal) mark(pos, normal, 1.4);
    },
    explosion(pos) {
      flash(pos, 900);
      burst(pos, 50, 9, { life: 0.9, size: 1.6, grow: 6, color: [3.4, 1.4, 0.35], drag: 2.5 }, fire);
      burst(pos, 60, 26, { life: 1.3, size: 0.25, grow: 0.08, color: [4, 2, 0.5], gravity: 14, drag: 0.8 }, fire);
      burst(pos, 55, 8, { life: 4.5, size: 2, grow: 8, color: [0.12, 0.11, 0.1], alpha: 0.8, drag: 1.4, gravity: -0.8 });
      throwDebris(pos, 40, 13);
      mark(v.set(pos.x, heightAt(pos.x, pos.z), pos.z).clone(), new THREE.Vector3(0, 1, 0), 8);
    },
    burning(pos, dt) {
      if (Math.random() < dt * 26 * settings.particles) puff(fire, v.copy(pos).add({ x: rand(1), y: 0, z: rand(1.5) }), w.set(rand(0.4), 2 + Math.random(), rand(0.4)), { life: 0.6, size: 1, grow: 0.4, color: [2.8, 1.1, 0.25] });
      if (Math.random() < dt * 14 * settings.particles) puff(smoke, v.copy(pos).add({ x: rand(0.6), y: 1, z: rand(0.6) }), w.set(1 + rand(0.4), 3, 0.4 + rand(0.4)), { life: 5, size: 1.2, grow: 6, color: [0.08, 0.075, 0.07], alpha: 0.65, drag: 0.25 });
    },
    column(pos, dt) { // distant persistent smoke
      if (Math.random() < dt * 3 * settings.particles) puff(smoke, v.copy(pos), w.set(1.4 + rand(0.3), 3.2, 0.5), { life: 14, size: 3, grow: 17, color: [0.16, 0.15, 0.14], alpha: 0.45, drag: 0.05 });
    },
    dust(pos, speed, dt, mud) {
      if (Math.random() < dt * Math.min(30, speed * 4) * settings.particles) puff(smoke, v.copy(pos).add({ x: rand(0.3), y: 0.3, z: rand(0.3) }), w.set(rand(1), 0.8 + Math.random(), rand(1)), { life: 2.2, size: 0.8, grow: 3.8, color: mud ? [0.28, 0.2, 0.13] : [0.62, 0.52, 0.38], alpha: 0.38, drag: 1 });
    },
    exhaust(pos, load, dt) {
      if (Math.random() < dt * (3 + load * 18) * settings.particles) puff(smoke, v.copy(pos), w.set(rand(0.3), 0.9, rand(0.3)), { life: 1.4, size: 0.25, grow: 1.5 + load, color: [0.14, 0.13, 0.12], alpha: 0.25 + load * 0.25, drag: 0.8 });
    },
    ambient(center, dt) {
      if (Math.random() < dt * 9 * settings.particles) puff(smoke, v.copy(center).add({ x: rand(35), y: rand(3) + 2, z: rand(35) }), w.set(1.2, rand(0.2), 0.4), { life: 6, size: 0.05, grow: 0.09, color: [0.85, 0.76, 0.6], alpha: 0.5, drag: 0 });
    },
    update(dt) {
      smoke.update(dt); fire.update(dt);
      lights.forEach(l => l.intensity *= Math.exp(-dt * 16));
      bits.forEach((b, i) => {
        if (b.life > 0) {
          b.life -= dt; b.vel.y -= 14 * dt; b.pos.addScaledVector(b.vel, dt);
          const g = heightAt(b.pos.x, b.pos.z) + 0.06;
          if (b.pos.y < g) { b.pos.y = g; b.vel.y *= -0.3; b.vel.x *= 0.6; b.vel.z *= 0.6; }
          else { b.rot.x += dt * 7; b.rot.z += dt * 5; }
        }
        dummy.position.copy(b.pos); dummy.rotation.copy(b.rot); dummy.scale.setScalar(b.life > 0 ? b.s : 0); dummy.updateMatrix();
        debris.setMatrixAt(i, dummy.matrix);
      });
      debris.instanceMatrix.needsUpdate = true;
    },
    clear() { smoke.clear(); fire.clear(); bits.forEach(b => b.life = 0); marks.forEach(m => m.visible = false); },
  };
}
