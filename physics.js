// Rapier world, tracked-vehicle dynamics and world ray queries.
import RAPIER from 'rapier';
import * as THREE from 'three';

export const STEP = 1 / 60;
// collision groups: membership << 16 | filter
const WORLD = (0x0001 << 16) | 0xffff, TANKS = (0x0002 << 16) | 0xffff, RAY_WORLD = (0x0004 << 16) | 0x0001;
const MASS = 40000, SUSP_TOP = 1.0, SUSP_LEN = 1.2, K = MASS * 9.81 / 12 / (SUSP_LEN - SUSP_TOP), C = 30000;
const POINTS = [];
for (const s of [1, -1]) for (let i = 0; i < 6; i++) POINTS.push({ x: s * 1.45, z: -2.5 + i * 1.0, side: s });

export async function createPhysics() {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = STEP;
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const yawQ = yaw => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });

  // First static surface along a ray (terrain and structures, never tanks).
  function castWorld(origin, dir, max) {
    ray.origin = origin; ray.dir = dir;
    const hit = world.castRayAndGetNormal(ray, max, true, undefined, RAY_WORLD);
    return hit ? { dist: hit.timeOfImpact, normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) } : null;
  }
  const addCollider = desc => world.createCollider(desc.setCollisionGroups(WORLD).setFriction(0.6));

  function createTankBody(x, y, z, yaw, remote = false) {
    const desc = remote ? RAPIER.RigidBodyDesc.kinematicPositionBased()
      : RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false).setAngularDamping(1.2).setLinearDamping(0.05)
        .setAdditionalMassProperties(MASS, { x: 0, y: 0.9, z: 0 }, { x: 190000, y: 215000, z: 70000 }, { x: 0, y: 0, z: 0, w: 1 });
    const body = world.createRigidBody(desc.setTranslation(x, y, z).setRotation(yawQ(yaw)));
    for (const [hx, hy, hz, cy] of [[1.75, 0.55, 3.15, 1.2], [1.25, 0.4, 1.6, 2.15]])
      world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, cy, 0).setDensity(0).setFriction(0.3).setCollisionGroups(TANKS), body);
    return body;
  }

  const q = new THREE.Quaternion(), up = new THREE.Vector3(), fwd = new THREE.Vector3(), p = new THREE.Vector3(), n = new THREE.Vector3(), f = new THREE.Vector3(), l = new THREE.Vector3(), force = new THREE.Vector3(), v = new THREE.Vector3();

  // input: {throttle -1..1, steer -1..1 (+ = left), brake, boost}
  function drive(body, input, surface) {
    body.resetForces(false); body.resetTorques(false);
    const t = body.translation(), r = body.rotation(), lv = body.linvel(), av = body.angvel();
    q.set(r.x, r.y, r.z, r.w);
    up.set(0, 1, 0).applyQuaternion(q); fwd.set(0, 0, 1).applyQuaternion(q);
    const boost = input.boost ? 1.35 : 1;
    const maxV = (input.throttle >= 0 ? 15 : 7) * boost * (0.55 + 0.45 * surface);
    const speed = fwd.x * lv.x + fwd.y * lv.y + fwd.z * lv.z;
    const turnRate = input.steer * 0.75 * (1 - Math.min(0.45, Math.abs(speed) / 30)) * (0.5 + 0.5 * surface);
    let grounded = 0; const travel = [0, 0];
    for (const pt of POINTS) {
      p.set(pt.x, SUSP_TOP, pt.z).applyQuaternion(q).add(t);
      ray.origin = p; ray.dir = { x: -up.x, y: -up.y, z: -up.z };
      const hit = world.castRayAndGetNormal(ray, SUSP_LEN, true, undefined, RAY_WORLD, undefined, body);
      if (!hit) continue;
      grounded++;
      const comp = SUSP_LEN - hit.timeOfImpact;
      const pv = body.velocityAtPoint(p);
      const vn = pv.x * up.x + pv.y * up.y + pv.z * up.z;
      const load = Math.max(0, K * comp - C * vn);
      force.copy(up).multiplyScalar(load);
      body.addForceAtPoint(force, p, true);
      n.set(hit.normal.x, hit.normal.y, hit.normal.z);
      f.copy(fwd).addScaledVector(n, -fwd.dot(n)).normalize();
      l.crossVectors(n, f); // left
      const grip = (0.55 + 0.45 * surface) * Math.max(0, n.y) * load;
      // per-track target speed gives differential steering
      let target = input.throttle * maxV - pt.side * turnRate * 1.45;
      let gain = MASS / 12 * (input.throttle === 0 && input.steer === 0 ? 14 : 2.2);
      if (input.brake) { target = 0; gain = MASS / 12 * 20; }
      const vlong = speed - pt.side * (av.x * up.x + av.y * up.y + av.z * up.z) * 1.45;
      let drive = (target - vlong) * gain;
      const limit = Math.min(grip * 1.1, Math.abs(input.throttle) > 0 && !input.brake ? MASS / 12 * 5.5 * boost : grip);
      drive = Math.max(-limit, Math.min(limit, drive));
      // hold against gravity on slopes
      drive += MASS / 12 * 9.81 * f.y * Math.min(1, comp * 5) * (surface > 0.4 ? 1 : 0.7);
      v.set(lv.x, lv.y, lv.z);
      const vlat = v.dot(l);
      const lat = Math.max(-grip, Math.min(grip, -vlat * MASS / 12 * 7)) + MASS / 12 * 9.81 * l.y;
      force.copy(f).multiplyScalar(drive).addScaledVector(l, lat);
      p.addScaledVector(up, -0.35); // apply near hull height to limit roll
      body.addForceAtPoint(force, p, true);
      travel[pt.side > 0 ? 0 : 1] = target;
    }
    if (grounded > 2) {
      const wy = av.x * up.x + av.y * up.y + av.z * up.z;
      const torque = (turnRate - wy) * 215000 * 6 * (grounded / 12);
      body.addTorque({ x: up.x * torque, y: up.y * torque, z: up.z * torque }, true);
    }
    const wy = av.y;
    return { speed, grounded, left: grounded ? speed - wy * 1.45 : input.throttle * maxV, right: grounded ? speed + wy * 1.45 : input.throttle * maxV };
  }

  return {
    world, drive, castWorld, createTankBody,
    step: () => world.step(),
    addTrimesh: (vertices, indices) => addCollider(RAPIER.ColliderDesc.trimesh(vertices, indices)),
    addBox: (pos, half, yaw = 0) => addCollider(RAPIER.ColliderDesc.cuboid(...half).setTranslation(...pos).setRotation(yawQ(yaw))),
    removeBody: body => world.removeRigidBody(body),
    removeCollider: c => world.removeCollider(c, false),
  };
}

// Ray against an oriented box; returns {dist, local normal axis, local point} or null.
const inv = new THREE.Quaternion(), o = new THREE.Vector3(), d = new THREE.Vector3();
export function rayBox(origin, dir, max, pos, quat, center, half) {
  inv.copy(quat).invert();
  o.copy(origin).sub(pos).applyQuaternion(inv).sub(center);
  d.copy(dir).applyQuaternion(inv);
  let tmin = 0, tmax = max, axis = 'z', sign = 1;
  for (const k of ['x', 'y', 'z']) {
    if (Math.abs(d[k]) < 1e-9) { if (Math.abs(o[k]) > half[k]) return null; continue; }
    let a = (-half[k] - o[k]) / d[k], b = (half[k] - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    if (a > tmin) { tmin = a; axis = k; sign = -Math.sign(d[k]); }
    tmax = Math.min(tmax, b);
    if (tmin > tmax) return null;
  }
  return { dist: tmin, axis, sign };
}
