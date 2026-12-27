// Shell ballistics, tank hit tests and damage.
import * as THREE from 'three';
import { rayBox } from './physics.js';
import { TANK } from './tank.js';

export const MUZZLE_SPEED = 260, SHELL_GRAVITY = 9.81, RELOAD = 4.0, MAX_AMMO = 40, BASE_DAMAGE = 250;

const HULL = { center: new THREE.Vector3(0, 1.15, 0), half: new THREE.Vector3(1.8, 0.65, 3.55) };
const TURRET = { center: new THREE.Vector3(0, 0.45, -0.2), half: new THREE.Vector3(1.35, 0.45, 1.7) };
const tq = new THREE.Quaternion(), yq = new THREE.Quaternion(), tp = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

// pose: {p: Vector3, q: Quaternion, ty: turret yaw}
export function hitTank(origin, dir, max, pose) {
  if (pose.p.distanceToSquared(origin) > (max + 8) ** 2) return null;
  tp.set(0, TANK.turretY, 0).applyQuaternion(pose.q).add(pose.p);
  tq.copy(pose.q).multiply(yq.setFromAxisAngle(Y, pose.ty));
  const a = rayBox(origin, dir, max, pose.p, pose.q, HULL.center, HULL.half);
  const b = rayBox(origin, dir, max, tp, tq, TURRET.center, TURRET.half);
  const h = a && (!b || a.dist <= b.dist) ? a : b;
  if (!h) return null;
  // armour is strongest at the front, weakest at the rear
  let zone = 'side', mult = 1;
  let { axis, sign } = h;
  const local = dir.clone().applyQuaternion(yq.copy(h === a ? pose.q : tq).invert());
  // a flat trajectory clipping the top edge is a hit on the sloped plate facing the shooter, not the roof
  if (axis === 'y' && Math.abs(local.y) < 0.35) { axis = Math.abs(local.z) > Math.abs(local.x) ? 'z' : 'x'; sign = -Math.sign(local[axis]); }
  if (axis === 'z') [zone, mult] = sign > 0 ? ['front', 0.65] : ['rear', 1.5];
  else if (axis === 'y') [zone, mult] = ['roof', 1.2];
  return { dist: h.dist, zone, damage: Math.round(BASE_DAMAGE * mult) };
}

export function createWeapons(scene, physics, effects, audio) {
  const POOL = 32;
  const geo = new THREE.CylinderGeometry(0.02, 0.09, 3.2, 8); geo.rotateX(Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.2, 1.0) });
  const shells = [...Array(POOL)].map(() => {
    const mesh = new THREE.Mesh(geo, mat); mesh.visible = false; scene.add(mesh);
    return { mesh, active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3() };
  });
  let next = 0;
  const dir = new THREE.Vector3(), point = new THREE.Vector3();

  return {
    // opts: {owner, id, age, onHit(shell, hit)}
    fire(origin, direction, opts, quiet = false) {
      const s = shells[next++ % POOL];
      Object.assign(s, { active: true, age: 0, owner: null, id: null, viewTime: null }, opts);
      s.pos.copy(origin); s.vel.copy(direction).normalize().multiplyScalar(MUZZLE_SPEED); s.mesh.visible = true;
      s.mesh.position.copy(s.pos); s.mesh.lookAt(point.copy(s.pos).add(s.vel));
      if (!quiet) { effects.muzzle(origin, direction, opts.sighted); audio.play('cannon', origin); }
      return s;
    },
    // targets: (shell) => [{ref, pose}] or [{ref, sphere:Vector3, radius}]
    update(dt, targets, onHit) {
      for (const s of shells) {
        if (!s.active) continue;
        s.age += dt;
        s.vel.y -= SHELL_GRAVITY * dt;
        const len = s.vel.length() * dt;
        dir.copy(s.vel).normalize();
        const world = physics.castWorld(s.pos, dir, len);
        let best = world ? { dist: world.dist, normal: world.normal, kind: world.normal.y > 0.75 ? 'ground' : 'wall' } : null;
        for (const t of targets(s)) {
          let h = null;
          if (t.pose) h = hitTank(s.pos, dir, len, t.pose);
          else { // flat round target
            const denom = dir.dot(t.normal);
            const d = denom ? point.copy(t.sphere).sub(s.pos).dot(t.normal) / denom : -1;
            if (d >= 0 && d <= len) { const off = point.copy(s.pos).addScaledVector(dir, d).distanceTo(t.sphere); if (off <= t.radius) h = { dist: d, offset: off }; }
          }
          if (h && (!best || h.dist < best.dist)) best = { ...h, kind: t.pose ? 'tank' : 'target', ref: t.ref, normal: dir.clone().negate() };
        }
        if (best) {
          best.point = s.pos.clone().addScaledVector(dir, best.dist);
          this.end(s, best);
          onHit(s, best);
          continue;
        }
        s.pos.addScaledVector(s.vel, dt);
        s.mesh.position.copy(s.pos); s.mesh.lookAt(point.copy(s.pos).add(s.vel));
        if (Math.random() < 0.8) effects.smoke.emit({ pos: s.pos, vel: dir.set(0, 0.3, 0), life: 0.7, size: 0.15, grow: 0.8, color: [0.7, 0.68, 0.62], alpha: 0.2 });
        if (s.age > 5 || s.pos.y < -30) this.end(s);
      }
    },
    end(s, hit) {
      s.active = false; s.mesh.visible = false;
      if (!hit) return;
      effects.impact(hit.point, hit.normal, hit.kind);
      audio.play(hit.kind === 'tank' || hit.kind === 'target' ? 'hit' : 'impact', hit.point);
      if (hit.kind !== 'tank') audio.play('debris', hit.point, { gain: 0.5, group: 'environment' });
    },
    find: (owner, id) => shells.find(s => s.active && s.owner === owner && s.id === id),
    clear() { shells.forEach(s => this.end(s)); },
  };
}
