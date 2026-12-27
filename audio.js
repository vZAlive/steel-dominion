// All sound is synthesised into buffers locally, then played through Web Audio with 3D panners.
import { settings, onSettings } from './settings.js';

export function createAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return { resume() {}, play() {}, ui() {}, listener() {}, engine: () => ({ set() {}, stop() {} }), startAmbient() {}, update() {} };
  const ctx = new Ctx();
  const master = ctx.createGain(), comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  const bus = {};
  for (const n of ['engine', 'weapons', 'environment', 'ui']) { bus[n] = ctx.createGain(); bus[n].connect(master); }
  const volumes = () => { master.gain.value = settings.master; for (const n in bus) bus[n].gain.value = settings[n]; };
  volumes(); onSettings(volumes);

  const SR = ctx.sampleRate;
  // fn(t, noise, lowpassed(cutoff)) -> sample
  function make(seconds, fn, loop) {
    const buf = ctx.createBuffer(1, Math.floor(seconds * SR), SR), d = buf.getChannelData(0);
    const state = [0, 0, 0];
    let white = 0;
    const lp = (hz, k = 0) => (state[k] += (white - state[k]) * Math.min(1, 6.283 * hz / SR));
    let peak = 0;
    for (let i = 0; i < d.length; i++) { white = Math.random() * 2 - 1; d[i] = fn(i / SR, white, lp); peak = Math.max(peak, Math.abs(d[i])); }
    for (let i = 0; i < d.length; i++) d[i] *= 0.9 / (peak || 1);
    if (loop) { const n = Math.floor(SR * 0.05); for (let i = 0; i < n; i++) { const t = i / n; d[i] = d[i] * t + d[d.length - n + i] * (1 - t); } return { buf, loopEnd: (d.length - n) / SR }; }
    return { buf };
  }
  const sin = (f, t) => Math.sin(6.283185 * f * t);
  const env = (t, a, d) => Math.min(1, t / a) * Math.exp(-t / d);
  const S = {
    cannon: make(2.6, (t, w, lp) => w * env(t, 0.001, 0.035) * 1.4 + lp(700, 0) * env(t, 0.004, 0.28) * 3.5 + sin(58 - t * 14, t) * env(t, 0.005, 0.35) * 1.3 + lp(140, 1) * env(t, 0.1, 0.8) * 4),
    explosion: make(3.5, (t, w, lp) => lp(1500, 0) * env(t, 0.003, 0.2) * 2 + lp(220, 1) * env(t, 0.03, 0.9) * 5 + sin(38, t) * env(t, 0.01, 0.6) + w * (Math.random() < 0.002 ? 1 : 0) * env(t, 0.2, 1.2) * 2),
    hit: make(1.2, (t, w, lp) => (sin(212, t) + sin(367, t) * 0.7 + sin(911, t) * 0.4 + sin(1534, t) * 0.25) * env(t, 0.001, 0.18) + lp(3000) * env(t, 0.001, 0.07) * 2),
    impact: make(1.4, (t, w, lp) => lp(900, 0) * env(t, 0.002, 0.16) * 2 + lp(200, 1) * env(t, 0.02, 0.4) * 3),
    reload: make(1.1, (t, w, lp) => { let s = 0; for (const [at, f, g] of [[0.02, 320, 1], [0.38, 190, 0.8], [0.8, 520, 1.2]]) { const u = t - at; if (u > 0) s += (sin(f, u) + sin(f * 2.7, u) * 0.5 + w * 0.8) * Math.exp(-u / 0.045) * g; } return s + lp(600) * (t > 0.1 && t < 0.75 ? 0.25 : 0); }),
    debris: make(1.6, (t, w, lp) => (Math.random() < 0.004 * Math.exp(-t) ? w * 3 : 0) + lp(1200) * Math.exp(-t * 2) * 0.6 * (0.5 + 0.5 * sin(9, t))),
    creak: make(1.4, (t, w, lp) => sin(170 + sin(2.3, t) * 45, t) * sin(31, t) * env(t, 0.3, 0.5) * 0.5 + lp(500) * env(t, 0.4, 0.4) * 0.3),
    clunk: make(0.4, (t, w, lp) => sin(92, t) * env(t, 0.002, 0.07) + lp(800) * env(t, 0.001, 0.04)),
    bird: make(0.9, t => sin(3100 + sin(13, t) * 600, t) * Math.max(0, sin(3.4, t)) ** 4 * env(t, 0.05, 0.5)),
    click: make(0.07, (t, w) => (sin(1300, t) * 0.5 + w * 0.3) * env(t, 0.001, 0.012)),
    wind: make(6, (t, w, lp) => lp(380, 0) * (0.6 + 0.4 * sin(1 / 6, t)) + lp(90, 1) * 1.5, true),
    idle: make(2, (t, w, lp) => { const pulse = 0.55 + 0.45 * Math.max(0, sin(22, t)) ** 3; return (sin(44, t) * 0.7 + sin(66, t) * 0.4 + sin(88, t) * 0.25 + sin(132, t) * 0.12 + lp(420) * 2.2) * pulse; }, true),
    tracks: make(2, (t, w, lp) => { const u = (t * 14) % 1; return (sin(640, u / 14) + w * 0.8 + sin(1270, u / 14) * 0.4) * Math.exp(-u * 9) * (0.6 + 0.4 * ((t * 14 | 0) % 3 === 0)) + lp(250) * 1.4; }, true),
    turret: make(1, (t, w, lp) => sin(340, t) * 0.35 + sin(683, t) * 0.15 + sin(52, t) * sin(340, t) * 0.2 + lp(1800) * 0.3, true),
  };

  function panner(pos) {
    const p = ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 12; p.rolloffFactor = 1.1; p.maxDistance = 900;
    move(p, pos);
    return p;
  }
  function move(p, pos) { if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z); }
  function source(name, out, { loop = false, gain = 1, rate = 1, delay = 0 } = {}) {
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = S[name].buf; s.playbackRate.value = rate; g.gain.value = gain;
    if (loop) { s.loop = true; s.loopEnd = S[name].loopEnd; }
    s.connect(g).connect(out); s.start(ctx.currentTime + delay);
    return { s, g };
  }
  const ear = { x: 0, y: 0, z: 0 };
  let nextAmbient = 4;

  const audio = {
    ctx,
    resume() { if (ctx.state === 'suspended') ctx.resume(); },
    // pos = null plays non-positionally; distant sounds arrive late and muffled
    play(name, pos, { gain = 1, rate = 1, group = 'weapons' } = {}) {
      if (ctx.state !== 'running') return;
      if (!pos) return void source(name, bus[group], { gain, rate });
      const dist = Math.hypot(pos.x - ear.x, pos.y - ear.y, pos.z - ear.z);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.max(500, 16000 / (1 + dist / 45));
      const p = panner(pos); f.connect(p).connect(bus[group]);
      const n = source(name, f, { gain, rate: rate * (0.95 + Math.random() * 0.1), delay: Math.min(1.2, dist / 343) });
      n.s.onended = () => { f.disconnect(); p.disconnect(); };
    },
    ui() { this.play('click', null, { group: 'ui' }); },
    listener(pos, fwd, up) {
      Object.assign(ear, { x: pos.x, y: pos.y, z: pos.z });
      const l = ctx.listener;
      if (l.positionX) { move(l, pos); l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z; l.upX.value = up.x; l.upY.value = up.y; l.upZ.value = up.z; }
      else { l.setPosition(pos.x, pos.y, pos.z); l.setOrientation(fwd.x, fwd.y, fwd.z, up.x, up.y, up.z); }
    },
    // one per tank; pitch gives each skin its own engine voice
    engine(skin, pos) {
      const p = panner(pos); p.connect(bus.engine);
      const pitch = [1, 1.14, 0.87, 1.06][skin];
      const idle = source('idle', p, { loop: true, gain: 0, rate: pitch }), tracks = source('tracks', p, { loop: true, gain: 0 }), turret = source('turret', p, { loop: true, gain: 0, rate: pitch });
      const t = () => ctx.currentTime;
      // start-up: starter whine rising into idle
      idle.s.playbackRate.setValueAtTime(0.35, t()); idle.s.playbackRate.linearRampToValueAtTime(pitch, t() + 1.6);
      let started = t(), alive = true;
      return {
        set(position, speed, load, turning, turretRate) {
          if (!alive) return;
          move(p, position);
          if (t() - started > 1.6) idle.s.playbackRate.setTargetAtTime(pitch * (1 + Math.min(1, Math.abs(speed) / 15) * 0.75 + load * 0.25), t(), 0.25);
          idle.g.gain.setTargetAtTime(0.35 + load * 0.45, t(), 0.15);
          tracks.g.gain.setTargetAtTime(Math.min(0.6, Math.abs(speed) / 14 + Math.abs(turning) * 0.25), t(), 0.1);
          tracks.s.playbackRate.setTargetAtTime(0.55 + Math.min(1, Math.abs(speed) / 14) * 0.8, t(), 0.1);
          turret.g.gain.setTargetAtTime(Math.min(0.22, Math.abs(turretRate) * 0.4), t(), 0.05);
        },
        stop() { // engine run-down
          if (!alive) return; alive = false;
          idle.s.playbackRate.setTargetAtTime(0.2, t(), 0.4);
          for (const n of [idle, tracks, turret]) { n.g.gain.setTargetAtTime(0, t(), 0.35); n.s.stop(t() + 1.8); }
          idle.s.onended = () => p.disconnect();
        },
      };
    },
    startAmbient() {
      if (this.windOn) return; this.windOn = true;
      source('wind', bus.environment, { loop: true, gain: 0.35 });
    },
    update(dt) {
      if ((nextAmbient -= dt) > 0 || ctx.state !== 'running') return;
      nextAmbient = 3 + Math.random() * 7;
      const at = { x: ear.x + (Math.random() - 0.5) * 300, y: ear.y + 8, z: ear.z + (Math.random() - 0.5) * 300 };
      const r = Math.random();
      if (r < 0.4) this.play('explosion', at, { group: 'environment', gain: 0.7, rate: 0.6 });
      else if (r < 0.7) this.play('bird', null, { group: 'environment', gain: 0.1 + Math.random() * 0.1, rate: 0.8 + Math.random() * 0.5 });
      else this.play('creak', null, { group: 'environment', gain: 0.18 });
    },
  };
  return audio;
}
