// Third-person, driver and gunner-optics cameras.
import * as THREE from 'three';
import { settings } from './settings.js';
import { heightAt } from './environment.js';

export const MODES = ['third', 'driver', 'gunner'];
export const ZOOMS = [3, 6, 10];

export function createCameraRig(camera, physics, scene) {
  // aimYaw/aimPitch: the world direction the player wants the gun to point.
  const rig = { mode: 'third', aimYaw: 0, aimPitch: -0.05, zoom: 0, shake: 0, blend: 1, lookYaw: 0, lookPitch: 0, cockpit: null };
  const fromPos = new THREE.Vector3(), fromQ = new THREE.Quaternion(), dir = new THREE.Vector3(), target = new THREE.Vector3(), pos = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  let dist = settings.camDistance;

  rig.aimDir = out => out.set(Math.sin(rig.aimYaw) * Math.cos(rig.aimPitch), Math.sin(rig.aimPitch), Math.cos(rig.aimYaw) * Math.cos(rig.aimPitch));
  rig.set = mode => {
    if (mode === rig.mode) return;
    fromPos.copy(camera.position); fromQ.copy(camera.quaternion); rig.blend = 0; rig.mode = mode;
    rig.lookYaw = rig.lookPitch = 0;
  };
  rig.cycle = () => rig.set(MODES[(MODES.indexOf(rig.mode) + 1) % 3]);
  rig.look = (dx, dy) => {
    const sens = 0.0024 * settings.mouseSens * (rig.mode === 'gunner' ? settings.aimSens / ZOOMS[rig.zoom] * 2 : settings.cameraSens);
    rig.aimYaw -= dx * sens;
    rig.aimPitch = THREE.MathUtils.clamp(rig.aimPitch - dy * sens * (settings.invertY ? -1 : 1), -0.6, 0.5);
  };
  rig.addShake = a => rig.shake = Math.min(1.4, rig.shake + a * settings.camShake);

  // view: {pos, quat, speed, gunWorldPos, gunWorldQuat, model}
  rig.update = (dt, view, time) => {
    const m = view.model;
    const first = rig.mode !== 'third';
    if (rig.cockpit) rig.cockpit.group.visible = rig.mode === 'driver';
    m.hull.visible = rig.mode !== 'driver';
    m.turret.visible = !first;
    let fov = 60;
    if (rig.mode === 'third') {
      target.copy(view.pos); target.y += settings.camHeight;
      rig.aimDir(dir);
      const want = settings.camDistance;
      const hit = physics.castWorld(target, pos.copy(dir).negate(), want + 0.5);
      const free = hit ? Math.max(2.5, hit.dist - 0.5) : want;
      dist += (free - dist) * Math.min(1, dt * (free < dist ? 25 : 4));
      pos.copy(target).addScaledVector(dir, -dist);
      pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 0.6);
      e.set(rig.aimPitch, rig.aimYaw + Math.PI, 0, 'YXZ'); q.setFromEuler(e);
    } else if (rig.mode === 'driver') {
      pos.set(0, 1.62, 1.55).applyQuaternion(view.quat).add(view.pos);
      // head follows the aim direction within limits
      e.setFromQuaternion(view.quat, 'YXZ');
      const rel = Math.atan2(Math.sin(rig.aimYaw - e.y), Math.cos(rig.aimYaw - e.y));
      rig.lookYaw = THREE.MathUtils.clamp(rel, -0.75, 0.75);
      q.copy(view.quat).multiply(flip).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.clamp(rig.aimPitch, -0.45, 0.25), rig.lookYaw, 0, 'YXZ')));
      rig.cockpit.group.position.copy(pos); rig.cockpit.group.quaternion.copy(view.quat);
      const bob = Math.min(1, Math.abs(view.speed) / 10) * 0.006 + 0.0012;
      pos.y += Math.sin(time * 37) * bob; pos.x += Math.sin(time * 29) * bob * 0.6;
      fov = 72;
    } else {
      // optics sit on the gun: they show exactly where the barrel points
      pos.set(0, 0.34, 1.0).applyQuaternion(view.gunWorldQuat).add(view.gunWorldPos);
      q.copy(view.gunWorldQuat).multiply(flip);
      fov = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(30)) / ZOOMS[rig.zoom]));
    }
    if (rig.blend < 1) {
      rig.blend = Math.min(1, rig.blend + dt * 4);
      const k = rig.blend * rig.blend * (3 - 2 * rig.blend);
      pos.lerpVectors(fromPos, pos, k); q.slerpQuaternions(fromQ, q, k);
    }
    camera.position.copy(pos); camera.quaternion.copy(q);
    if (rig.shake > 0.001) {
      const s = rig.shake * (rig.mode === 'gunner' ? 0.008 : 0.03);
      camera.rotateX((Math.random() - 0.5) * s); camera.rotateY((Math.random() - 0.5) * s); camera.rotateZ((Math.random() - 0.5) * s);
      rig.shake *= Math.exp(-dt * 6);
    }
    const nextFov = rig.blend < 1 ? camera.fov + (fov - camera.fov) * Math.min(1, dt * 14) : fov;
    // keep a usable horizontal view on portrait screens
    const adj = camera.aspect < 1 && rig.mode !== 'gunner' ? Math.min(95, nextFov * 1.3) : nextFov;
    if (Math.abs(camera.fov - adj) > 0.01 || camera.near !== (rig.mode === 'driver' ? 0.05 : 0.3)) {
      camera.fov = adj; camera.near = rig.mode === 'driver' ? 0.05 : 0.3; camera.updateProjectionMatrix();
    }
  };
  return rig;
}
