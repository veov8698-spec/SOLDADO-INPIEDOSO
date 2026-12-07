import * as THREE from 'three';
import { K, clamp, lerp, sstep, damp } from './config';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const T = {
  v1: new V3(), v2: new V3(), v3: new V3(), v4: new V3(), v5: new V3(),
  q1: new Q4(), q2: new Q4(), q3: new Q4(), q4: new Q4(),
  e: new THREE.Euler(0, 0, 0, 'YXZ'),
};
const san = (n: string) => n.replace(/[.\s]/g, '');
const D2R = Math.PI / 180;

/** weapon orientation from forward azimuth (0 = +Z, + toward +X/left), elevation, roll (deg). */
export function aimQ(az: number, el: number, roll = 0, out = new Q4()) {
  const a = az * D2R, e = el * D2R;
  const z = new V3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).normalize();
  const up = Math.abs(z.y) > 0.97 ? new V3(0, 0, 1) : new V3(0, 1, 0);
  const x = new V3().crossVectors(up, z).normalize(); const y = new V3().crossVectors(z, x);
  out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  if (roll) out.multiply(T.q4.setFromAxisAngle(new V3(0, 0, 1), roll * D2R));
  return out;
}
export function dirQ(dir: THREE.Vector3, roll = 0, out = new Q4()) {
  const z = dir.clone().normalize(); const up = Math.abs(z.y) > 0.97 ? new V3(0, 0, 1) : new V3(0, 1, 0);
  const x = new V3().crossVectors(up, z).normalize(); const y = new V3().crossVectors(z, x);
  out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  if (roll) out.multiply(T.q4.setFromAxisAngle(new V3(0, 0, 1), roll * D2R));
  return out;
}

export interface HandSpec {
  off: THREE.Vector3; q: THREE.Quaternion; hold: number; // weapon grip target relative to shoulder joint (chest frame) + equip weight 0..1
  hOff: THREE.Vector3; hQ: THREE.Quaternion;              // holster frame relative to chest joint (chest frame)
  gripAlt?: number; free?: number;                         // reload: 0..1 palm on receiver / 0..1 weapon airborne (tossed)
  hBone?: 'Hips' | 'Chest';                                // skeleton frame the holster is welded to (Hips = belt/waist mount)
}
export const makeHand = (): HandSpec => ({ off: new V3(), q: new Q4(), hold: 1, hOff: new V3(), hQ: new Q4() });

export interface PoseIn {
  dt: number; time: number;
  vel: THREE.Vector3; accel: THREE.Vector3; speed: number; // model frame: x = left, z = forward (m/s)
  grounded: boolean; vy: number; landT: number; crouch: number; dodge: number;
  turnRate: number; lean: number; chestYaw: number; chestPitch: number; chestRoll?: number; hipsYaw: number; stance: number;
  headYaw?: number; headPitch?: number; aiming?: boolean;
  left: HandSpec; right: HandSpec; swingArms: number;
  twoHandGun?: number;
  forendLocal?: THREE.Vector3;
}

interface LocoClip {
  dur: number;
  loop: boolean;
  times: number[];
  hipsOff: number[];
  stepsL: number[];
  stepsR: number[];
  rot: Record<string, number[]>;
}

const LOCO_NAMES = ['idle', 'walk', 'run', 'strafeLWalk', 'strafeRWalk', 'strafeL', 'strafeR', 'turnL', 'turnR', 'jump'] as const;
type LocoName = (typeof LOCO_NAMES)[number];

/** Closest point on segment AB to P, then push P outside capsule of radius r and bleed Verlet velocity in Pp */
function collideCapsule(p: THREE.Vector3, pp: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number, backDir: THREE.Vector3) {
  const ab = T.v4.copy(b).sub(a);
  const lenSq = ab.lengthSq();
  let t = 0;
  if (lenSq > 1e-6) t = clamp(T.v5.copy(p).sub(a).dot(ab) / lenSq, 0, 1);
  const closest = T.v4.multiplyScalar(t).add(a);
  const diff = T.v5.copy(p).sub(closest);
  const dist = diff.length();
  if (dist < r) {
    if (dist > 1e-4) diff.divideScalar(dist);
    else diff.copy(backDir);
    if (diff.dot(backDir) < 0.25) diff.addScaledVector(backDir, 0.75).normalize();
    const ox = p.x, oy = p.y, oz = p.z;
    p.copy(closest).addScaledVector(diff, r);
    // Bleed 75% of collision displacement into previous position so collisions NEVER launch the cape!
    pp.x += (p.x - ox) * 0.75;
    pp.y += (p.y - oy) * 0.75;
    pp.z += (p.z - oz) * 0.75;
  }
}

class Cloth {
  cols: number; rows: number;
  prefix: string; parentName: string; front: boolean;
  bones: THREE.Bone[][] = []; restM: THREE.Vector3[][] = []; restOff: THREE.Vector3[][] = []; restDir: THREE.Vector3[][] = [];
  restLen: number[][] = []; latLen: number[][] = [];
  P: THREE.Vector3[][] = []; Pp: THREE.Vector3[][] = []; init = false; t = 0;
  private capPts = {
    hips: new V3(), spine: new V3(),
    tl: new V3(), sl: new V3(), fl: new V3(),
    tr: new V3(), sr: new V3(), fr: new V3(),
    back: new V3(), frontDir: new V3(),
    groinA: new V3(), groinB: new V3(),
  };

  constructor(meta: any, public ch: Character) {
    this.cols = meta.cols; this.rows = meta.rows;
    this.prefix = meta.name || 'Cape';
    this.parentName = meta.parent || 'Chest';
    this.front = Boolean(meta.front);
    const anchorRest = ch.restWP[this.parentName] || ch.restWP.Chest;
    for (let c = 0; c < this.cols; c++) {
      this.bones.push([]); this.restM.push([]); this.restOff.push([]); this.restDir.push([]); this.P.push([]); this.Pp.push([]); this.restLen.push([]); this.latLen.push([]);
      for (let r = 0; r < this.rows; r++) {
        this.bones[c].push(ch.bones[`${this.prefix}_c${c}_r${r}`]);
        const p = new V3().fromArray(meta.particles[c][r]); this.restM[c].push(p); this.restOff[c].push(p.clone().sub(anchorRest));
        this.P[c].push(new V3()); this.Pp[c].push(new V3());
      }
      for (let r = 0; r < this.rows; r++) {
        const nn = this.restM[c][Math.min(r + 1, this.rows - 1)];
        this.restDir[c].push((r < this.rows - 1 ? nn.clone().sub(this.restM[c][r]) : this.restM[c][r].clone().sub(this.restM[c][r - 1])).normalize());
        this.restLen[c].push(r < this.rows - 1 ? this.restM[c][r + 1].distanceTo(this.restM[c][r]) * ch.k : 0);
      }
    }
    for (let c = 0; c < this.cols - 1; c++) for (let r = 0; r < this.rows; r++) this.latLen[c].push(this.restM[c][r].distanceTo(this.restM[c + 1][r]) * ch.k);
  }

  /** Rest drape position in world space, shifted slightly outward so cloth never clips/sticks into armor meshes */
  followWorld(c: number, r: number, anchorPos: THREE.Vector3, anchorQ: THREE.Quaternion, hm: THREE.Matrix4, out: THREE.Vector3) {
    const rf = r / (this.rows - 1);
    // Match anchor scale when attaching world cloth particles (e.g. expanded Chest)
    out.copy(this.restOff[c][r]);
    if (this.front) out.z += 0.015 + 0.034 * rf;
    else out.z -= 0.026 + 0.042 * rf;
    if (!this.front) out.multiply(this.ch.bones.Chest.scale);
    return out.applyQuaternion(anchorQ).add(anchorPos).multiplyScalar(this.ch.k).applyMatrix4(hm);
  }

  step(dt: number, speed: number, turnRate: number, anchorPos: THREE.Vector3, anchorQ: THREE.Quaternion, anchorWQ: THREE.Quaternion, hm: THREE.Matrix4) {
    const hInv = hm.clone().invert(); const k = this.ch.k;
    const f = new V3();
    if (!this.init) {
      for (let c = 0; c < this.cols; c++) for (let r = 0; r < this.rows; r++) { this.followWorld(c, r, anchorPos, anchorQ, hm, this.P[c][r]); this.Pp[c][r].copy(this.P[c][r]); }
      this.init = true;
    }

    // Sample world-space body & leg capsule joints once for real cloth-vs-armor/leg collision!
    const B = this.ch.bones;
    const cp = this.capPts;
    B.Hips.getWorldPosition(cp.hips);
    B.Spine.getWorldPosition(cp.spine);
    B.ThighL.getWorldPosition(cp.tl); B.ShinL.getWorldPosition(cp.sl); B.FootL.getWorldPosition(cp.fl);
    B.ThighR.getWorldPosition(cp.tr); B.ShinR.getWorldPosition(cp.sr); B.FootR.getWorldPosition(cp.fr);
    cp.back.set(0, 0, -1).transformDirection(hm).normalize();
    cp.frontDir.copy(cp.back).negate();
    const outDir = this.front ? cp.frontDir : cp.back;

    // Front groin/pelvis armor guard capsule so front tabard glides smoothly forward & never sinks into pelvis/thigh armor
    cp.groinA.copy(cp.hips).addScaledVector(cp.frontDir, 0.032 * k);
    cp.groinB.copy(cp.hips).add(new V3(0, -0.14 * k, 0)).addScaledVector(cp.frontDir, 0.025 * k);

    const sub = 4, h = Math.min(dt, 1 / 30) / sub; this.t += dt;
    const flare = clamp(speed / 4.4, 0, 1);
    const invAnchorQ = anchorQ.clone().invert();
    const rPelvis = 0.16 * k, rGroin = 0.118 * k;
    const rThigh = (this.front ? 0.136 : 0.12) * k, rShin = (this.front ? 0.106 : 0.10) * k;
    // Waist holster accessory capsule + holstered shotgun capsule (used by back cape)
    const hc = this.ch.holCap; const holOn = !this.front && hc.on; const rHol = hc.r * k;
    const holA = new V3().copy(hc.a).applyQuaternion(this.ch.hipsFrameQ).add(this.ch.hipsFrameP).multiplyScalar(k).applyMatrix4(hm);
    const holB = new V3().copy(hc.b).applyQuaternion(this.ch.hipsFrameQ).add(this.ch.hipsFrameP).multiplyScalar(k).applyMatrix4(hm);
    const gc = this.ch.gunCap; const gunOn = !this.front && gc.on && this.ch.gunHolstered; const rGun = gc.r * k;
    const gunA = T.v4.copy(gc.a).applyQuaternion(this.ch.hipsFrameQ).add(this.ch.hipsFrameP).multiplyScalar(k).applyMatrix4(hm).clone();
    const gunB = T.v5.copy(gc.b).applyQuaternion(this.ch.hipsFrameQ).add(this.ch.hipsFrameP).multiplyScalar(k).applyMatrix4(hm).clone();
    const maxStep = (this.front ? 0.038 : 0.048) * k;
    // Organic world-space atmospheric breeze with shifting gusts
    const windAng = Math.sin(this.t * 0.27) * 0.72 + 0.55;
    const gust = 0.72 + 0.34 * Math.sin(this.t * 0.85) + 0.24 * Math.sin(this.t * 2.15 + 1.1);
    const windWx = Math.sin(windAng), windWz = Math.cos(windAng);
    const rightW = T.v1.set(1, 0, 0).transformDirection(hm);
    const windOut = Math.max(this.front ? 0.18 : 0.32, windWx * outDir.x + windWz * outDir.z);
    const windSide = windWx * rightW.x + windWz * rightW.z;
    const strideSway = this.front && speed > 0.2 ? Math.sin(this.ch.phase * Math.PI * 2) * flare : 0;

    for (let s = 0; s < sub; s++) {
      // Row 0 pinned cleanly at attachment clasp
      for (let c = 0; c < this.cols; c++) {
        this.followWorld(c, 0, anchorPos, anchorQ, hm, this.P[c][0]);
        this.Pp[c][0].copy(this.P[c][0]);
      }

      for (let c = 0; c < this.cols; c++) for (let r = 1; r < this.rows; r++) {
        const p = this.P[c][r], pp = this.Pp[c][r];
        let vx = p.x - pp.x, vy = p.y - pp.y, vz = p.z - pp.z;
        const vLen = Math.hypot(vx, vy, vz);
        if (vLen > maxStep) { const sc = maxStep / vLen; vx *= sc; vy *= sc; vz *= sc; }
        pp.copy(p);
        const rf = r / (this.rows - 1);
        const sideN = (c / (this.cols - 1) - 0.5) * 2;
        const wave = Math.sin(this.t * (this.front ? 3.25 : 2.85) - r * 1.45 + c * 1.15) * 0.62
          + Math.sin(this.t * 1.45 - r * 0.85 - c * 1.25) * 0.38;
        const flutter = Math.sin(this.t * (this.front ? 5.6 : 5.0) - r * 2.0 + c * 1.65) * 0.42 * rf;
        this.followWorld(c, r, anchorPos, anchorQ, hm, f);
        if (this.front) {
          // Supple front tabard physics: gentle breeze + leg-kick outward billow + gravity drape (never sticks!)
          const damping = 0.956;
          const windAmp = (1.35 + 2.35 * flare) * (0.24 + 0.76 * rf) * gust;
          const gy = -11.4 * (1 - 0.18 * flare * rf);
          const sk = 1.6 * Math.pow(1 - rf, 1.8);
          const turnSway = -clamp(turnRate, -2.8, 2.8) * 1.05 * rf;
          const outPush = (0.35 + 1.95 * flare * rf) * rf + (windOut * 0.68 + Math.max(-0.18, wave * 0.55 + flutter * 0.55)) * windAmp + Math.abs(strideSway) * 1.85 * rf;
          const sidePush = turnSway + strideSway * 1.35 * rf + (windSide * 0.92 + wave * 0.58 * sideN + flutter * 0.52) * windAmp;
          const liftUp = (0.22 * gust + 0.95 * flare + Math.max(0, wave) * 0.32) * rf;
          const ax = (f.x - p.x) * sk + outDir.x * outPush + rightW.x * sidePush;
          const ay = gy + liftUp + (f.y - p.y) * sk * 0.16;
          const az = (f.z - p.z) * sk + outDir.z * outPush + rightW.z * sidePush;
          p.x += vx * damping + ax * h * h;
          p.y += vy * damping + ay * h * h;
          p.z += vz * damping + az * h * h;
        } else {
          const windAmp = (2.15 + 3.6 * flare) * (0.28 + 0.72 * rf) * gust;
          const damping = 0.968;
          const gy = -9.8 * (1 - 0.34 * flare * rf);
          const sk = 0.95 * Math.pow(1 - rf, 2.2);
          const trail = (0.65 + 4.8 * flare * flare) * rf;
          const turnSway = clamp(turnRate, -2.8, 2.8) * 1.15 * rf;
          const backPush = trail + (windOut * 0.88 + (wave + flutter) * 0.85) * windAmp;
          const sidePush = turnSway + (windSide * 0.85 + wave * 0.58 * sideN + flutter * 0.55) * windAmp;
          const liftUp = (0.42 * gust + 0.55 * flare + wave * 0.48) * rf * 1.55;
          const ax = (f.x - p.x) * sk + cp.back.x * backPush + rightW.x * sidePush;
          const ay = gy + liftUp + (f.y - p.y) * sk * 0.12;
          const az = (f.z - p.z) * sk + cp.back.z * backPush + rightW.z * sidePush;
          p.x += vx * damping + ax * h * h;
          p.y += vy * damping + ay * h * h;
          p.z += vz * damping + az * h * h;
        }
      }

      // Distance + collision constraints
      for (let it = 0; it < 4; it++) {
        for (let c = 0; c < this.cols; c++) for (let r = 1; r < this.rows; r++) {
          const a = this.P[c][r - 1], b = this.P[c][r];
          const d = T.v1.copy(b).sub(a); const l = d.length() || 1e-5;
          const diff = (l - this.restLen[c][r - 1]) / l;
          if (r - 1 === 0) b.addScaledVector(d, -diff);
          else { a.addScaledVector(d, diff * 0.42); b.addScaledVector(d, -diff * 0.58); }
        }
        for (let c = 0; c < this.cols - 1; c++) for (let r = 1; r < this.rows; r++) {
          const a = this.P[c][r], b = this.P[c + 1][r];
          const d = T.v1.copy(b).sub(a); const l = d.length() || 1e-5;
          const rest = this.latLen[c][r];
          const diff = (l - rest) / l;
          if (l > rest * 1.14 || l < rest * 0.78) { a.addScaledVector(d, diff * 0.14); b.addScaledVector(d, -diff * 0.14); }
        }
        // Armor-plane constraint + Pelvis/Thigh/Shin capsule colliders (with Verlet impulse bleed!)
        for (let c = 0; c < this.cols; c++) for (let r = 1; r < this.rows; r++) {
          const p = this.P[c][r], pp = this.Pp[c][r];
          const rf = r / (this.rows - 1);
          const pm = T.v2.copy(p).applyMatrix4(hInv).divideScalar(k);
          const loc = T.v3.copy(pm).sub(anchorPos).applyQuaternion(invAnchorQ);
          if (this.front) {
            const lim = this.restOff[c][r].z + 0.008 + 0.018 * rf;
            if (loc.z < lim) {
              const ox = p.x, oy = p.y, oz = p.z;
              loc.z = lim;
              pm.copy(loc).applyQuaternion(anchorQ).add(anchorPos);
              p.copy(pm).multiplyScalar(k).applyMatrix4(hm);
              pp.x += (p.x - ox) * 0.75; pp.y += (p.y - oy) * 0.75; pp.z += (p.z - oz) * 0.75;
            }
            collideCapsule(p, pp, cp.groinA, cp.groinB, rGroin, outDir);
            collideCapsule(p, pp, cp.tl, cp.sl, rThigh, outDir);
            collideCapsule(p, pp, cp.tr, cp.sr, rThigh, outDir);
            collideCapsule(p, pp, cp.sl, cp.fl, rShin, outDir);
            collideCapsule(p, pp, cp.sr, cp.fr, rShin, outDir);
          } else {
            const lim = this.restOff[c][r].z - 0.012 - 0.016 * rf;
            if (loc.z > lim) {
              const ox = p.x, oy = p.y, oz = p.z;
              loc.z = lim;
              pm.copy(loc).applyQuaternion(anchorQ).add(anchorPos);
              p.copy(pm).multiplyScalar(k).applyMatrix4(hm);
              pp.x += (p.x - ox) * 0.75; pp.y += (p.y - oy) * 0.75; pp.z += (p.z - oz) * 0.75;
            }
            collideCapsule(p, pp, cp.hips, cp.spine, rPelvis, outDir);
            if (holOn) collideCapsule(p, pp, holA, holB, rHol, outDir);
            if (gunOn) collideCapsule(p, pp, gunA, gunB, rGun, outDir);
            collideCapsule(p, pp, cp.tl, cp.sl, rThigh, outDir);
            collideCapsule(p, pp, cp.tr, cp.sr, rThigh, outDir);
            collideCapsule(p, pp, cp.sl, cp.fl, rShin, outDir);
            collideCapsule(p, pp, cp.sr, cp.fr, rShin, outDir);
          }
          if (p.y < 0.04) { p.y = 0.04; if (pp.y < 0.04) pp.y = 0.04; }
        }
        // Mid-segment capsule checks so cloth spans between rows drape cleanly over thighs/pelvis/holster without chord clipping!
        if (this.front || holOn || gunOn) {
          for (let c = 0; c < this.cols; c++) for (let r = 1; r < this.rows; r++) {
            const aP = this.P[c][r - 1], bP = this.P[c][r];
            const apP = this.Pp[c][r - 1], bpP = this.Pp[c][r];
            for (const frac of [0.36, 0.64]) {
              const mP = T.v1.copy(aP).lerp(bP, frac);
              const pushSpan = (capA: THREE.Vector3, capB: THREE.Vector3, capR: number) => {
                const ab = T.v4.copy(capB).sub(capA);
                const l2 = ab.lengthSq();
                const tC = l2 > 1e-6 ? clamp(T.v5.copy(mP).sub(capA).dot(ab) / l2, 0, 1) : 0;
                const cl = T.v4.multiplyScalar(tC).add(capA);
                const df = T.v5.copy(mP).sub(cl);
                const dist = df.length();
                if (dist < capR) {
                  if (dist > 1e-4) df.divideScalar(dist); else df.copy(outDir);
                  if (df.dot(outDir) < 0.3) df.addScaledVector(outDir, 0.75).normalize();
                  const push = capR - dist;
                  const wA0 = r - 1 === 0 ? 0 : 1 - frac;
                  const wSum = wA0 + frac || 1;
                  const wA = wA0 / wSum, wB = frac / wSum;
                  aP.addScaledVector(df, push * wA); bP.addScaledVector(df, push * wB);
                  apP.addScaledVector(df, push * wA * 0.75); bpP.addScaledVector(df, push * wB * 0.75);
                  mP.copy(aP).lerp(bP, frac);
                }
              };
              if (this.front) {
                pushSpan(cp.groinA, cp.groinB, rGroin);
                pushSpan(cp.tl, cp.sl, rThigh);
                pushSpan(cp.tr, cp.sr, rThigh);
              } else {
                if (holOn) pushSpan(holA, holB, rHol);
                if (gunOn) pushSpan(gunA, gunB, rGun);
              }
            }
          }
        }
      }
    }

    // Write bone rotations (model frame)
    const prevQ = T.q1, q = T.q2, pq = T.q3;
    for (let c = 0; c < this.cols; c++) {
      pq.copy(anchorWQ);
      for (let r = 0; r < this.rows; r++) {
        const a = T.v1.copy(this.P[c][Math.min(r, this.rows - 2)]).applyMatrix4(hInv);
        const b = T.v2.copy(this.P[c][Math.min(r + 1, this.rows - 1)]).applyMatrix4(hInv);
        const dir = b.sub(a).normalize();
        q.setFromUnitVectors(this.restDir[c][r], dir).multiply(this.ch.restWQ[`${this.prefix}_c${c}_r${r}`]);
        const bone = this.bones[c][r]; bone.quaternion.copy(prevQ.copy(pq).invert().multiply(q));
        pq.copy(q);
      }
    }
  }
}

/** Retargeted Mixamo Locomotion clip sampler + smooth multi-clip blender (heavy armored timing!) */
class LocoMixer {
  clips: Record<string, LocoClip>;
  weights: Record<LocoName, number>;
  times: Record<LocoName, number>;
  boneNames: string[];
  strafeCounterYaw = 0;
  private prevU = 0;
  private stepCool = 0;
  private stepDwellT = 0;
  private wasGrounded = true;

  constructor(data: { clips: Record<string, LocoClip> }) {
    this.clips = data.clips;
    this.weights = {} as any;
    this.times = {} as any;
    for (const k of LOCO_NAMES) { this.weights[k] = k === 'idle' ? 1 : 0; this.times[k] = 0; }
    const first = this.clips.idle || Object.values(this.clips)[0];
    this.boneNames = first ? Object.keys(first.rot) : [];
  }

  private sampleClip(c: LocoClip, t: number, bone: string, outQ: THREE.Quaternion) {
    const times = c.times, rot = c.rot[bone];
    const n = times.length;
    if (!rot || n === 0) { outQ.identity(); return; }
    let tt = t;
    if (c.loop && c.dur > 0) tt = ((t % c.dur) + c.dur) % c.dur;
    else tt = clamp(t, 0, c.dur);
    let lo = 0, hi = n - 1;
    if (tt <= times[0]) { outQ.set(rot[0], rot[1], rot[2], rot[3]); return; }
    if (tt >= times[hi]) { outQ.set(rot[hi*4], rot[hi*4+1], rot[hi*4+2], rot[hi*4+3]); return; }
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= tt) lo = m; else hi = m; }
    const a = (tt - times[lo]) / Math.max(1e-6, times[hi] - times[lo]);
    outQ.set(rot[lo*4], rot[lo*4+1], rot[lo*4+2], rot[lo*4+3]);
    T.q4.set(rot[hi*4], rot[hi*4+1], rot[hi*4+2], rot[hi*4+3]);
    outQ.slerp(T.q4, a);
  }

  private sampleHips(c: LocoClip, t: number, outV: THREE.Vector3) {
    const times = c.times, h = c.hipsOff;
    const n = times.length;
    if (!h || n === 0) { outV.set(0, 0, 0); return; }
    let tt = t;
    if (c.loop && c.dur > 0) tt = ((t % c.dur) + c.dur) % c.dur;
    else tt = clamp(t, 0, c.dur);
    let lo = 0, hi = n - 1;
    if (tt <= times[0]) { outV.set(h[0], h[1], h[2]); return; }
    if (tt >= times[hi]) { outV.set(h[hi*3], h[hi*3+1], h[hi*3+2]); return; }
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= tt) lo = m; else hi = m; }
    const a = (tt - times[lo]) / Math.max(1e-6, times[hi] - times[lo]);
    outV.set(
      lerp(h[lo*3], h[hi*3], a),
      lerp(h[lo*3+1], h[hi*3+1], a),
      lerp(h[lo*3+2], h[hi*3+2], a),
    );
  }

  step(p: PoseIn, bones: Record<string, THREE.Bone>, hipsOut: THREE.Vector3, onStep: ((foot: 'L' | 'R', power: number) => void) | null) {
    const dt = p.dt;
    this.stepCool = Math.max(0, this.stepCool - dt);

    // Jump trigger
    if (!p.grounded && this.wasGrounded) this.times.jump = 0.08;
    this.wasGrounded = p.grounded;

    // Determine target weights:
    // FREE-ROAM (!p.aiming): character faces direction of travel -> ALWAYS pure forward walk/run (ZERO sideways strafe/flip jitter!)
    // AIM/STRAFE (p.aiming): omnidirectional tactical footwork with hysteresis & upper-body counter-yaw!
    const sp = p.speed;
    const moving = p.grounded && sp > 0.16;
    const runK = sstep(2.0, 3.6, sp);
    const sprK = sstep(4.0, 5.6, sp);
    const strafeMode = !!p.aiming;
    const moveDirLen = Math.hypot(p.vel.x, p.vel.z);
    const fwdAmt = moveDirLen > 0.1 ? Math.abs(p.vel.z) / moveDirLen : 1;
    const latAmt = moveDirLen > 0.1 ? p.vel.x / moveDirLen : 0; // + = left, - = right
    const backward = strafeMode && p.vel.z < -0.32 && Math.abs(p.vel.z) >= Math.abs(p.vel.x) * 0.9;

    const tgt: Record<LocoName, number> = {
      idle: 0, walk: 0, run: 0, strafeLWalk: 0, strafeRWalk: 0, strafeL: 0, strafeR: 0, turnL: 0, turnR: 0, jump: 0,
    };

    if (!p.grounded) {
      tgt.jump = 1;
    } else if (moving) {
      const mW = sstep(0.16, 0.68, sp);
      tgt.idle = 1 - mW;
      if (!strafeMode) {
        // Pure forward locomotion: completely eliminates ±70° Mixamo strafe hip snaps & sideways sliding on turns!
        tgt.walk = mW * (1 - runK);
        tgt.run = mW * runK;
      } else {
        const fW = mW * fwdAmt * fwdAmt;
        const sW = mW * (1 - fwdAmt * fwdAmt);
        if (backward) {
          tgt.walk = fW;
        } else {
          tgt.walk = fW * (1 - runK);
          tgt.run = fW * runK;
        }
        if (latAmt > 0.18) {
          tgt.strafeLWalk = sW * (1 - runK);
          tgt.strafeL = sW * runK;
        } else if (latAmt < -0.18) {
          tgt.strafeRWalk = sW * (1 - runK);
          tgt.strafeR = sW * runK;
        } else {
          tgt.walk += sW * (1 - runK);
          tgt.run += sW * runK;
        }
      }
    } else {
      tgt.idle = 1;
    }

    // Smooth blend weights (rapidly clear inactive strafe clips so +70° and -70° strafe clips NEVER fight each other!)
    let wSum = 0;
    for (const k of LOCO_NAMES) {
      const isStrafe = k === 'strafeLWalk' || k === 'strafeRWalk' || k === 'strafeL' || k === 'strafeR';
      const lam = k === 'jump' ? 12 : (isStrafe && tgt[k] === 0 ? 15 : (p.aiming ? 7.0 : 8.5));
      this.weights[k] = damp(this.weights[k], tgt[k], lam, dt);
      if (this.weights[k] < 0.002) this.weights[k] = 0;
      wSum += this.weights[k];
    }
    if (wSum < 1e-4) { this.weights.idle = 1; wSum = 1; }
    for (const k of LOCO_NAMES) this.weights[k] /= wSum;
    // Counter-yaw for upper body while strafing in aim mode so chest/gun stay aimed straight forward
    this.strafeCounterYaw = -(this.weights.strafeLWalk * 0.65 + this.weights.strafeL * 0.72)
      + (this.weights.strafeRWalk * 0.65 + this.weights.strafeR * 0.72);

    this.stepDwellT = Math.max(0, this.stepDwellT - dt);
    const cadenceMul = this.stepDwellT > 0 ? lerp(lerp(0.14, 0.85, 1 - Math.min(1, this.stepDwellT / 0.14)), 1.0, runK * 0.6) : 1.0;

    // Advance clip clocks with HEAVY ARMORED CADENCE + faster athletic sprint tempo when sprinting!
    this.times.idle += dt * 0.85;
    const walkRate = (backward ? -clamp(0.58 + sp * 0.16, 0.58, 0.80) : clamp(0.66 + sp * 0.16, 0.68, 0.92)) * cadenceMul;
    this.times.walk += dt * walkRate;
    const runRate = lerp(1.06, 1.38, sprK) * (this.stepDwellT > 0 ? 0.72 : 1.0); // explosive athletic run -> powerful extended sprint
    this.times.run += dt * runRate;
    const stWalkRate = clamp(0.64 + sp * 0.12, 0.65, 0.82) * cadenceMul;
    this.times.strafeLWalk += dt * stWalkRate;
    this.times.strafeRWalk += dt * stWalkRate;
    this.times.strafeL += dt * 0.80;
    this.times.strafeR += dt * 0.80;
    this.times.turnL += dt * 0.82;
    this.times.turnR += dt * 0.82;
    if (!p.grounded) this.times.jump = Math.min(this.clips.jump?.dur ?? 1.5, this.times.jump + dt * 0.84);

    // Sync real footsteps directly to the dominant active locomotion clip's Mixamo foot-plant timestamps!
    let dom: LocoName = 'idle', domW = 0;
    for (const k of ['walk', 'run', 'strafeLWalk', 'strafeRWalk', 'strafeL', 'strafeR'] as const) {
      if (this.weights[k] > domW) { domW = this.weights[k]; dom = k; }
    }
    if (domW > 0.35 && p.grounded && sp > 0.45 && onStep && this.clips[dom]) {
      const c = this.clips[dom];
      const u = ((this.times[dom] % c.dur) + c.dur) % c.dur / c.dur;
      const crossed = (mark: number) => {
        if (backward) return (this.prevU >= mark && u < mark) || (this.prevU < u && (this.prevU >= mark || u < mark));
        return (this.prevU < mark && u >= mark) || (u < this.prevU && (this.prevU < mark || u >= mark));
      };
      const pw = 0.68 + 0.28 * runK + 0.34 * sprK;
      if (this.stepCool <= 0) {
        if (c.stepsL.some(crossed)) { onStep('L', pw); this.stepCool = 0.26; this.stepDwellT = dom === 'walk' || dom === 'strafeLWalk' || dom === 'strafeRWalk' ? 0.135 : 0.055; }
        else if (c.stepsR.some(crossed)) { onStep('R', pw); this.stepCool = 0.26; this.stepDwellT = dom === 'walk' || dom === 'strafeLWalk' || dom === 'strafeRWalk' ? 0.135 : 0.055; }
      }
      this.prevU = u;
    }

    // Blend Hips offset and all 21 bone rotations (normalized linear quaternion blend on same hemisphere)
    hipsOut.set(0, 0, 0);
    const active: [LocoName, number][] = [];
    for (const k of LOCO_NAMES) if (this.weights[k] > 0.002 && this.clips[k]) active.push([k, this.weights[k]]);

    for (const [k, wt] of active) {
      this.sampleHips(this.clips[k], this.times[k], T.v1);
      hipsOut.addScaledVector(T.v1, wt);
    }

    for (const bn of this.boneNames) {
      const bone = bones[san(bn)];
      if (!bone) continue;
      let ax = 0, ay = 0, az = 0, aw = 0;
      let refX = 0, refY = 0, refZ = 0, refW = 1, hasRef = false;
      for (const [k, wt] of active) {
        this.sampleClip(this.clips[k], this.times[k], bn, T.q1);
        if (!hasRef) { refX = T.q1.x; refY = T.q1.y; refZ = T.q1.z; refW = T.q1.w; hasRef = true; }
        const dot = T.q1.x * refX + T.q1.y * refY + T.q1.z * refZ + T.q1.w * refW;
        const s = dot < 0 ? -wt : wt;
        ax += T.q1.x * s; ay += T.q1.y * s; az += T.q1.z * s; aw += T.q1.w * s;
      }
      const len = Math.hypot(ax, ay, az, aw) || 1;
      bone.quaternion.set(ax / len, ay / len, az / len, aw / len);
      // Dynamically lengthen leg stride swing during fast run / sprint along the true Mixamo stride axis
      const cleanName = san(bn);
      if (runK > 0.05 && this.clips.idle && (cleanName === 'ThighL' || cleanName === 'ThighR' || cleanName === 'ShinL' || cleanName === 'ShinR')) {
        const gain = (cleanName.startsWith('Thigh') ? 0.34 : 0.22) * (0.45 * runK + 0.55 * sprK);
        if (gain > 0.005) {
          this.sampleClip(this.clips.idle, this.times.idle, bn, T.q2);
          T.q3.copy(T.q2).invert().multiply(bone.quaternion);
          if (T.q3.w < 0) T.q3.set(-T.q3.x, -T.q3.y, -T.q3.z, -T.q3.w);
          const halfA = Math.acos(clamp(T.q3.w, -1, 1));
          const sinH = Math.sin(halfA);
          if (sinH > 1e-4 && halfA < 1.35) {
            const newHalf = Math.min(1.48, halfA * (1 + gain));
            const sc = Math.sin(newHalf) / sinH;
            T.q3.set(T.q3.x * sc, T.q3.y * sc, T.q3.z * sc, Math.cos(newHalf));
            bone.quaternion.copy(T.q2).multiply(T.q3).normalize();
          }
        }
      }
    }
  }
}

export class Character {
  holder = new THREE.Group();
  model = new THREE.Group();
  k: number;
  bones: Record<string, THREE.Bone> = {};
  restQ: Record<string, THREE.Quaternion> = {}; restP: Record<string, THREE.Vector3> = {};
  restWQ: Record<string, THREE.Quaternion> = {}; restWP: Record<string, THREE.Vector3> = {};
  parentName: Record<string, string | null> = {};
  hipsParentQ = new Q4();
  lods: THREE.SkinnedMesh[] = []; lodIndex = -1;
  cloth: Cloth | null = null;
  tabard: Cloth | null = null;
  loco: LocoMixer | null = null;
  delta: Record<string, THREE.Quaternion> = {};
  phase = 0; gaitW = 0; time = 0;
  spr = { pitch: 0, pitchV: 0, roll: 0, rollV: 0, hy: 0, hyV: 0, hp: 0, hpV: 0, stomp: 0, stompV: 0 };
  private groundFix = 0;
  private bodyGripP = new V3();
  private bodyGripQ = new Q4();
  weaponL: THREE.Object3D | null = null; weaponR: THREE.Object3D | null = null;
  attach: Record<'L' | 'R', { q: THREE.Quaternion; p: THREE.Vector3 }> = { L: { q: new Q4(), p: new V3() }, R: { q: new Q4(), p: new V3() } };
  woff = { L: new V3(), R: new V3(), Lv: new V3(), Rv: new V3() };
  onStep: ((foot: 'L' | 'R', power: number) => void) | null = null;
  chestPos = new V3(); chestQ = new Q4(); chestWQ = new Q4();
  hipsFrameP = new V3(); hipsFrameQ = new Q4();
  /** hips-local capsules of waist holster accessory + holstered shotgun for cape collision */
  holCap = { a: new V3(), b: new V3(), r: 0.088, on: false };
  gunCap = { a: new V3(), b: new V3(), r: 0.095, on: false };
  gunHolstered = false;
  holsterVis: THREE.Group | null = null;
  stepGlow = 0;
  mech = { roll: 0, yaw: 0, pitch: 0, sway: 0, pulse: 0 };
  footW = { L: 0, R: 0 };
  idleT = 0; twitch = { v: 0, y: 0, nextAt: 2 };
  len: Record<string, number> = {};
  private leftForendQ = new Q4();

  constructor(scene: THREE.Object3D, meta: any, sizeMul = 1, useCloth = true, locoData?: any) {
    this.k = K * sizeMul;
    this.model.add(scene); this.model.scale.setScalar(this.k); this.holder.add(this.model);
    this.holder.updateMatrixWorld(true);
    const lodMeshes: THREE.SkinnedMesh[] = [];
    scene.traverse((o: any) => {
      if (o.isBone) this.bones[san(o.name)] = o;
      if (o.isSkinnedMesh) { lodMeshes.push(o); o.frustumCulled = false; o.castShadow = true; o.receiveShadow = true; }
    });
    this.lods = lodMeshes.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of Object.keys(this.bones)) {
      const b = this.bones[n];
      this.restQ[n] = b.quaternion.clone(); this.restP[n] = b.position.clone();
      this.restWQ[n] = b.getWorldQuaternion(new Q4()); this.restWP[n] = b.getWorldPosition(new V3()).divideScalar(this.k);
      this.parentName[n] = b.parent && (b.parent as any).isBone ? san(b.parent.name) : null;
    }
    this.hipsParentQ = this.bones.Hips.parent!.getWorldQuaternion(new Q4());
    const L = (a: string, b: string) => this.restWP[a].distanceTo(this.restWP[b]);
    this.len = { thigh: L('ThighL', 'ShinL'), shin: L('ShinL', 'FootL'), upper: L('UpperArmL', 'ForeArmL'), fore: L('ForeArmL', 'HandL') };

    // Expand Spine & Chest armor volume subtly (~9-12% broader/deeper chestplate) while counter-scaling Neck & Shoulders back to 1.0 so arms/head/weapon grip stay exact!
    if (this.bones.Spine && this.bones.Chest) {
      this.bones.Spine.scale.set(1.045, 1.055, 1.055);
      this.bones.Chest.scale.set(1.055, 1.040, 1.075);
      const sx = 1 / (1.045 * 1.055), sy = 1 / (1.055 * 1.040), sz = 1 / (1.055 * 1.075);
      if (this.bones.Neck) this.bones.Neck.scale.set(sx, sy, sz);
      if (this.bones.ShoulderL) this.bones.ShoulderL.scale.set(sx, sy, sz);
      if (this.bones.ShoulderR) this.bones.ShoulderR.scale.set(sx, sy, sz);
    }

    // Precompute Left Hand cradling orientation for two-handed shotgun forend support
    const dL = this.restWP.HandL.clone().sub(this.restWP.ForeArmL).normalize();
    const wantL = new V3(-0.42, 0.36, 0.83).normalize(); // fingers wrap up & right around ribbed pump forend
    this.leftForendQ.setFromUnitVectors(dL, wantL).multiply(this.restWQ.HandL);

    if (useCloth && meta?.cape && this.bones.Cape_c0_r0) this.cloth = new Cloth(meta.cape, this);
    if (useCloth && meta?.tabard && this.bones.Tabard_c0_r0) this.tabard = new Cloth(meta.tabard, this);
    if (locoData?.clips) this.loco = new LocoMixer(locoData);
    this.setLOD(0);
  }

  /** attach weapon grip frames. w0 = weapon orientation when hand is in rest pose */
  setupAttach(side: 'L' | 'R', w0: THREE.Quaternion, along: number, extra: THREE.Vector3, extraQ?: THREE.Quaternion) {
    const hand = side === 'L' ? 'HandL' : 'HandR', fore = side === 'L' ? 'ForeArmL' : 'ForeArmR';
    const H0 = this.restWQ[hand]; const inv = H0.clone().invert();
    const q = inv.multiply(w0.clone()); if (extraQ) q.multiply(extraQ);
    const dir = this.restWP[hand].clone().sub(this.restWP[fore]).normalize();
    const hold = dir.multiplyScalar(along).add(extra);
    this.attach[side].q.copy(q); this.attach[side].p.copy(hold).applyQuaternion(H0.clone().invert());
  }

  /** Firm palm position + natural turned wrist grip higher up on the shotgun receiver/body used during reload */
  setBodyGrip(bodyLocal: THREE.Vector3, pitchDeg = 6, rollDeg = -18) {
    const at = this.attach.R;
    // Rotate gun slightly relative to Hand.R so wrist sits straight & palm wraps firmly around upper receiver/forend
    const relQ = new Q4()
      .setFromAxisAngle(new V3(1, 0, 0), pitchDeg * D2R)
      .multiply(new Q4().setFromAxisAngle(new V3(0, 0, 1), rollDeg * D2R));
    this.bodyGripQ.copy(at.q).multiply(relQ);
    this.bodyGripP.copy(at.p).sub(bodyLocal.clone().applyQuaternion(this.bodyGripQ));
  }

  setLOD(i: number) {
    if (i === this.lodIndex) return; this.lodIndex = i;
    this.lods.forEach((m, j) => (m.visible = j === i));
  }
  setLodByDistance(d: number, bias = 1) {
    const x = d / bias; const i = x < 10 ? 0 : x < 22 ? 1 : x < 42 ? 2 : 3;
    this.setLOD(Math.min(i, this.lods.length - 1));
  }

  private d(name: string, x: number, y = 0, z = 0) {
    T.q1.setFromEuler(T.e.set(x, y, z, 'YXZ'));
    if (this.delta[name]) this.delta[name].premultiply(T.q1); else this.delta[name] = T.q1.clone();
  }
  private wpos(b: THREE.Object3D, out: THREE.Vector3) { return b.getWorldPosition(out).divideScalar(this.k); }
  private aimBone(bone: THREE.Bone, child: THREE.Object3D, target: THREE.Vector3) {
    const bp = this.wpos(bone, T.v1).clone(); const cp = this.wpos(child, T.v2);
    const cur = cp.sub(bp).normalize(); const dst = T.v3.copy(target).sub(bp).normalize();
    const qs = T.q1.setFromUnitVectors(cur, dst); const bq = bone.getWorldQuaternion(T.q2); const nq = qs.multiply(bq);
    const pq = bone.parent!.getWorldQuaternion(T.q3); bone.quaternion.copy(pq.invert().multiply(nq)); bone.updateWorldMatrix(false, true);
  }
  private setWorldQuat(bone: THREE.Bone, q: THREE.Quaternion) {
    const pq = bone.parent!.getWorldQuaternion(T.q3); bone.quaternion.copy(pq.invert().multiply(q)); bone.updateWorldMatrix(false, true);
  }
  private ik2(a: THREE.Bone, b: THREE.Bone, c: THREE.Bone, target: THREE.Vector3, pole: THREE.Vector3) {
    const A = this.wpos(a, new V3()), B = this.wpos(b, new V3()), C = this.wpos(c, new V3());
    const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
    const to = target.clone().sub(A); const d = to.length(); const u = to.divideScalar(d || 1);
    const dd = clamp(d, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.995);
    const x = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd); const h = Math.sqrt(Math.max(l1 * l1 - x * x, 0));
    const perp = pole.clone().addScaledVector(u, -pole.dot(u)); if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1); perp.normalize();
    const mid = A.clone().addScaledVector(u, x).addScaledVector(perp, h);
    this.aimBone(a, b, mid);
    this.aimBone(b, c, A.clone().addScaledVector(u, dd));
  }

  /** Apply additive world-space deltas ON TOP of the current (Mixamo or rest) bone rotations */
  private applyAdditiveDeltas() {
    for (const n in this.delta) {
      const bone = this.bones[n];
      if (!bone) continue;
      bone.updateWorldMatrix(true, false);
      const curWQ = bone.getWorldQuaternion(T.q2);
      const tgtWQ = T.q3.copy(this.delta[n]).multiply(curWQ);
      const parWQ = bone.parent!.getWorldQuaternion(T.q4);
      bone.quaternion.copy(parWQ.invert().multiply(tgtWQ));
      bone.updateWorldMatrix(false, true);
    }
    this.delta = {};
  }

  private placeHand(side: 'L' | 'R', spec: HandSpec, weapon: THREE.Object3D | null) {
    const up = this.bones['UpperArm' + side], fa = this.bones['ForeArm' + side], hd = this.bones['Hand' + side];
    const e = sstep(0, 1, spec.hold);
    if (side === 'R') this.gunHolstered = e < 0.72;
    // Holster frame: welded to the HIPS skeleton frame (belt mount) so the shotgun follows pelvis/waist motion 1:1
    const useHips = spec.hBone === 'Hips';
    const hfP = useHips ? this.hipsFrameP : this.chestPos, hfQ = useHips ? this.hipsFrameQ : this.chestQ;
    const holPos = spec.hOff.clone().applyQuaternion(hfQ).add(hfP);
    const holQ = hfQ.clone().multiply(spec.hQ);

    if (e < 0.005) {
      // Weapon holstered (e.g. sword on the back!): keep 100% Mixamo arm animation untouched!
      if (weapon) { weapon.position.copy(holPos); weapon.quaternion.copy(holQ); }
      return;
    }

    // Capture current Mixamo animated arm pose so partial equip transitions blend smoothly from Mixamo -> IK
    const mixUpQ = up.quaternion.clone(), mixFaQ = fa.quaternion.clone(), mixHdQ = hd.quaternion.clone();
    const sh = this.wpos(up, new V3());
    const at0 = this.attach[side];
    // Reload choreography: gripAlt blends palm position AND orientation cleanly onto upper receiver/forend body
    const gAlt = side === 'R' ? clamp(spec.gripAlt ?? 0, 0, 1) : 0;
    const free = side === 'R' ? clamp(spec.free ?? 0, 0, 1) : 0;
    const at = gAlt > 0.001
      ? { p: at0.p.clone().lerp(this.bodyGripP, gAlt), q: at0.q.clone().slerp(this.bodyGripQ, gAlt) }
      : at0;
    const holdPos = spec.off.clone().applyQuaternion(this.chestQ).add(sh).add(this.woff[side]);
    const holdQ = this.chestQ.clone().multiply(spec.q);
    const wantPos = holPos.clone().lerp(holdPos, e);
    const wantQ = holQ.clone().slerp(holdQ, e);
    const wantPos0 = wantPos.clone(), wantQ0 = wantQ.clone();
    const handQ = wantQ.clone().multiply(at.q.clone().invert());
    const hTarget = wantPos.clone().sub(at.p.clone().applyQuaternion(handQ));
    if (free > 0.001) hTarget.y -= 0.075 * free; // hand trails just under the tossed weapon
    const reach = (this.len.upper + this.len.fore) * 0.985;
    const rel = hTarget.clone().sub(sh); if (rel.length() > reach) hTarget.copy(sh).addScaledVector(rel.setLength(reach), 1);

    const pole = side === 'R'
      ? new V3(-0.74, -0.62, -0.28).normalize() // natural right elbow kept cleanly outward (prevents shoulder/elbow pinch!)
      : new V3(0.7, -0.55, -0.7).normalize();
    this.ik2(up, fa, hd, hTarget, pole);

    // Surgical wrist-twist distribution (Swing-Twist decomposition around ForeArm->Hand axis):
    // Clamp axial twist angle to ±60° and roll ForeArm 65% so forearm/wrist armor NEVER pinches or distorts!
    const faPos = this.wpos(fa, T.v1).clone();
    const hdPos = this.wpos(hd, T.v2).clone();
    const faAxis = hdPos.sub(faPos).normalize();
    const curHdQ = hd.getWorldQuaternion(T.q1);
    const dq = T.q2.copy(handQ).multiply(curHdQ.clone().invert());
    if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
    const proj = dq.x * faAxis.x + dq.y * faAxis.y + dq.z * faAxis.z;
    const rawAng = 2 * Math.atan2(proj, dq.w);
    const clampedAng = clamp(rawAng, -1.05, 1.05);
    const foreRoll = T.q4.setFromAxisAngle(faAxis, clampedAng * 0.65);
    const faWQ = fa.getWorldQuaternion(new Q4());
    this.setWorldQuat(fa, foreRoll.clone().multiply(faWQ));
    // Re-orient hand cleanly while preserving natural twist ceiling
    if (Math.abs(rawAng) > 1.05) {
      const fixQ = T.q3.setFromAxisAngle(faAxis, clampedAng - rawAng);
      this.setWorldQuat(hd, fixQ.multiply(handQ.clone()));
    } else {
      this.setWorldQuat(hd, handQ);
    }

    if (e < 0.995) {
      up.quaternion.copy(mixUpQ).slerp(up.quaternion, e);
      fa.quaternion.copy(mixFaQ).slerp(fa.quaternion, e);
      hd.quaternion.copy(mixHdQ).slerp(hd.quaternion, e);
      up.updateWorldMatrix(false, true);
    }

    if (weapon) {
      const hq = hd.getWorldQuaternion(new Q4());
      const hp = this.wpos(hd, new V3()).add(at.p.clone().applyQuaternion(hq));
      const wq = hq.clone().multiply(at.q);
      const t = sstep(0.75, 1, e);
      weapon.position.copy(wantPos.lerp(hp, t));
      weapon.quaternion.copy(wantQ.slerp(wq, t));
      if (free > 0.001) { weapon.position.lerp(wantPos0, free); weapon.quaternion.slerp(wantQ0, free); }
    }
  }

  /** Lock Left Hand cleanly underneath the shotgun's ribbed forend ("apoio da arma") for two-handed grip! */
  private placeLeftForend(weight: number, forendLocal: THREE.Vector3) {
    if (!this.weaponR || weight < 0.01) return;
    const up = this.bones.UpperArmL, fa = this.bones.ForeArmL, hd = this.bones.HandL;
    const mixUpQ = up.quaternion.clone(), mixFaQ = fa.quaternion.clone(), mixHdQ = hd.quaternion.clone();

    const sh = this.wpos(up, new V3());
    // Exact forend support target in model space from the live positioned shotgun!
    const forendPos = forendLocal.clone().applyQuaternion(this.weaponR.quaternion).add(this.weaponR.position);
    // Offset slightly back along palm so the wrist sits behind the palm cradling the forend
    const targetHandQ = this.weaponR.quaternion.clone().multiply(this.leftForendQ);
    const palmOff = new V3(0, -0.024, -0.022).applyQuaternion(this.weaponR.quaternion);
    const hTarget = forendPos.add(palmOff);
    const reach = (this.len.upper + this.len.fore) * 0.985;
    const rel = hTarget.clone().sub(sh); if (rel.length() > reach) hTarget.copy(sh).addScaledVector(rel.setLength(reach), 1);

    // Natural support-arm elbow hanging down and slightly outward
    const pole = new V3(0.45, -0.82, -0.25).normalize();
    this.ik2(up, fa, hd, hTarget, pole);
    this.setWorldQuat(hd, targetHandQ);

    if (weight < 0.995) {
      up.quaternion.copy(mixUpQ).slerp(up.quaternion, weight);
      fa.quaternion.copy(mixFaQ).slerp(fa.quaternion, weight);
      hd.quaternion.copy(mixHdQ).slerp(hd.quaternion, weight);
      up.updateWorldMatrix(false, true);
    }
  }

  update(p: PoseIn) {
    const dt = p.dt; this.time += dt;
    const hp = this.holder.position.clone(), hq = this.holder.quaternion.clone();
    this.holder.position.set(0, 0, 0); this.holder.quaternion.identity();
    for (const n in this.bones) { if (n.startsWith('Cape') || n.startsWith('Tabard')) continue; this.bones[n].quaternion.copy(this.restQ[n]); this.bones[n].position.copy(this.restP[n]); }
    const sp = p.speed;
    const gTarget = p.grounded ? sstep(0.15, 0.9, sp) : 0;
    this.gaitW = damp(this.gaitW, gTarget, 9, dt);
    const run = sstep(2.0, 3.6, sp), spr = sstep(4.0, 5.6, sp);

    // Secondary heavy armor inertia springs
    const S = this.spr; const ax = p.accel;
    const tgtPitch = clamp(ax.z * 0.022, -0.16, 0.16) * -1, tgtRoll = clamp(ax.x * 0.016, -0.12, 0.12) * -1;
    const kk = 42, cc = 8.8;
    S.pitchV += ((tgtPitch - S.pitch) * kk - S.pitchV * cc) * dt; S.pitch += S.pitchV * dt;
    S.rollV += ((tgtRoll - S.roll) * kk - S.rollV * cc) * dt; S.roll += S.rollV * dt;
    this.idleT += dt;
    if (this.idleT > this.twitch.nextAt) { this.twitch.v = (Math.random() - 0.5) * 3.5; this.twitch.nextAt = this.idleT + 3 + Math.random() * 5; }
    S.hyV += ((0 - S.hy) * 110 - S.hyV * 11) * dt + this.twitch.v * dt * 16; this.twitch.v *= 0.8; S.hy += S.hyV * dt;

    if (this.loco) {
      // ---------- REAL MIXAMO LOCOMOTION PACK + GROUNDED HEAVY FOOT-PLANTING ----------
      if (sp > 0.15 && p.grounded) this.phase = (this.phase + dt * clamp(0.75 + sp * 0.22, 0.75, 1.85)) % 1;
      const hipsOff = new V3();
      const stepWrap = (foot: 'L' | 'R', pw: number) => {
        // Heavy boot-stomp weight settle into the concrete floor on every foot plant!
        S.stompV -= 0.42 * pw;
        this.mech.pulse = Math.min(1, this.mech.pulse + 0.55 + 0.4 * pw);
        this.onStep?.(foot, pw);
      };
      this.loco.step(p, this.bones, hipsOff, stepWrap);
      // Heavy foot-plant compression spring
      S.stompV += ((-S.stomp) * 95 - S.stompV * 13) * dt;
      S.stomp = clamp(S.stomp + S.stompV * dt, -0.026, 0.01);

      // ---- IMPOSING ROBOTIC ARMOR GAIT: deliberate servo hold & heavy hydraulic settle on each boot plant! ----
      const gw = this.gaitW * (p.grounded ? 1 : 0);
      const ph2 = this.phase * Math.PI * 2;
      // sharper servo plateau holds at step extremes (mechanical pause before lifting next heavy iron boot)
      const sq = (x: number) => Math.tanh(2.55 * Math.sin(x)) / Math.tanh(2.55);
      const sq2 = (x: number) => Math.tanh(2.4 * Math.sin(x + 1.1)) / Math.tanh(2.4);
      const walkAmt = gw * (1 - run * 0.32);
      this.mech.roll = damp(this.mech.roll, sq(ph2) * 0.068 * walkAmt, 20, dt);
      this.mech.yaw = damp(this.mech.yaw, sq(ph2) * 0.076 * walkAmt, 20, dt);
      this.mech.pitch = damp(this.mech.pitch, (0.042 + 0.024 * Math.abs(sq2(ph2 * 2))) * gw + run * 0.032 * gw, 16, dt);
      this.mech.sway = damp(this.mech.sway, sq(ph2) * 0.014 * gw, 18, dt);
      hipsOff.x += this.mech.sway;
      // pronounced hydraulic servo settle when each steel boot slams onto the floor
      this.mech.pulse = Math.max(this.mech.pulse - dt * 4.8, 0);
      hipsOff.y -= this.mech.pulse * 0.0155;

      const drop = p.crouch + p.landT * 0.10 + p.dodge * 0.10 - S.stomp;
      hipsOff.y -= drop;
      const hips = this.bones.Hips;
      const hipsInvQ = this.hipsParentQ.clone().invert();
      hips.position.copy(this.restP.Hips).add(hipsOff.clone().applyQuaternion(hipsInvQ).multiplyScalar(0.01));
      this.holder.updateMatrixWorld(true);

      // Ground-plant correction: anchor lowest stance foot firmly onto y=0 so boots NEVER float!
      if (p.grounded) {
        const dL = this.wpos(this.bones.FootL, T.v1).y - this.restWP.FootL.y;
        const dR = this.wpos(this.bones.FootR, T.v2).y - this.restWP.FootR.y;
        const minFootLift = Math.min(dL, dR);
        const wantFix = clamp(minFootLift, -0.025, 0.085);
        this.groundFix = damp(this.groundFix, wantFix, 18, dt);
      } else {
        this.groundFix = damp(this.groundFix, 0, 12, dt);
      }
      if (Math.abs(this.groundFix) > 1e-4) {
        hipsOff.y -= this.groundFix;
        hips.position.copy(this.restP.Hips).add(hipsOff.applyQuaternion(hipsInvQ).multiplyScalar(0.01));
        this.holder.updateMatrixWorld(true);
      }

      // Heroic side-lean, bladed shoulder aim twist, head target tracking, strafe counter-yaw & LIVING heavy-armored IDLE!
      const extraLean = p.lean + p.dodge * 0.35 + p.landT * 0.16;
      const cRoll = p.chestRoll ?? 0;
      const aimStrafeCY = p.aiming ? this.loco.strafeCounterYaw : 0;

      // Living heavy-armored idle (deep breathing, weight shift, vigilant head scan & active natural left arm!)
      const idleW = clamp((1 - this.gaitW) * (p.grounded ? 1 : 0) * (1 - clamp(p.dodge * 2, 0, 1)), 0, 1);
      const brPhase = this.time * 1.75; // ~3.6s heavy breath cycle (synced with visor breath vapor!)
      const breath = Math.sin(brPhase) + 0.18 * Math.sin(brPhase * 2 - 0.6);
      const shift = Math.sin(this.time * 0.52);
      const scan = (Math.sin(this.time * 0.38) * 0.65 + Math.sin(this.time * 0.91 + 1.2) * 0.35) * (p.aiming ? 0 : 1);

      const hIdleYaw = shift * 0.028 * idleW;
      const hIdleRoll = shift * 0.018 * idleW;
      const cIdlePitch = -breath * 0.026 * idleW;
      const cIdleYaw = shift * 0.025 * idleW;

      // Clean Mixamo grounded gait + broad upright heroic chest posture (no hunched/shrunk chest!)
      const mc = this.mech;
      const chestOpen = -0.055; // gently lifts ribcage & expands chest armor outward instead of hunching forward
      if (Math.abs(extraLean) > 1e-4 || Math.abs(p.hipsYaw + hIdleYaw + mc.yaw * 0.3) > 1e-4 || Math.abs(hIdleRoll) > 1e-4) {
        this.d('Hips', extraLean * 0.35 + mc.pitch * 0.20, p.hipsYaw + hIdleYaw + mc.yaw * 0.30, S.roll * 0.3 + hIdleRoll + mc.roll * 0.5);
      }
      this.d('Spine', extraLean * 0.28 + (p.chestPitch + cIdlePitch) * 0.38 + S.pitch * 0.32 + mc.pitch * 0.25 + chestOpen * 0.35, (p.chestYaw + cIdleYaw + aimStrafeCY) * 0.44 - mc.yaw * 0.22, S.roll * 0.3 + cRoll * 0.45 - mc.roll * 0.35);
      this.d('Chest', extraLean * 0.32 + (p.chestPitch + cIdlePitch) * 0.62 + S.pitch * 0.48 + mc.pitch * 0.28 + chestOpen * 0.65, (p.chestYaw + cIdleYaw + aimStrafeCY) * 0.56 - mc.yaw * 0.20, S.roll * 0.4 + cRoll * 0.55 - mc.roll * 0.22);
      // Pull shoulders cleanly back (-Z) & slightly outward/up (+Y) so chest reactor stays proud & framed
      this.d('ShoulderL', 0, 0.055, 0.032);
      this.d('ShoulderR', 0, -0.055, -0.032);
      const tot = extraLean + p.chestPitch + cIdlePitch + S.pitch + chestOpen * 0.4;
      const hYaw = (p.headYaw ?? 0) + scan * 0.14 * idleW + S.hy * (p.aiming ? 0.06 : 0.35);
      const hPitch = (p.headPitch ?? 0) - tot * 0.35 + breath * 0.022 * idleW;
      this.d('Neck', hPitch * 0.4, hYaw * 0.42, -cRoll * 0.35);
      this.d('Head', hPitch * 0.6, hYaw * 0.58, -cRoll * 0.45);

      // Living Left Arm while idle (breaks static mannequin pose! Closed fist baked in soldier.glb v5)
      const armIdleW = idleW * (p.left.hold < 0.05 ? 1 : 0) * (p.aiming ? 0.4 : 1);
      if (armIdleW > 0.005) {
        const armSway = Math.sin(this.time * 0.88 + 0.5);
        const gauntletFlex = Math.pow(Math.max(0, Math.sin(this.time * 0.55 - 0.8)), 2);
        this.d('ShoulderL', breath * 0.02 * armIdleW, shift * 0.02 * armIdleW, (0.022 + breath * 0.032) * armIdleW);
        this.d('UpperArmL', (-0.075 + armSway * 0.045 - breath * 0.024) * armIdleW, (0.06 + shift * 0.035) * armIdleW, (0.088 + breath * 0.026 + shift * 0.022) * armIdleW);
        this.d('ForeArmL', (-0.26 - breath * 0.048 - gauntletFlex * 0.13 + armSway * 0.03) * armIdleW, (-0.11 - gauntletFlex * 0.06) * armIdleW, (-0.045 + Math.sin(this.time * 0.72) * 0.024) * armIdleW);
        this.d('HandL', (0.06 + Math.sin(this.time * 1.15) * 0.055 + gauntletFlex * 0.09) * armIdleW, (0.05 + armSway * 0.04) * armIdleW, (-0.06 + breath * 0.035) * armIdleW);
      }

      // Living Right Arm while UNARMED idle (shotgun stowed at waist -> both clenched fists ready & breathing!)
      const armRIdleW = idleW * (p.right.hold < 0.05 ? 1 : 0);
      if (armRIdleW > 0.005) {
        const armSwayR = Math.sin(this.time * 0.82 + 2.4);
        const flexR = Math.pow(Math.max(0, Math.sin(this.time * 0.52 + 1.1)), 2);
        this.d('ShoulderR', breath * 0.02 * armRIdleW, -shift * 0.02 * armRIdleW, -(0.022 + breath * 0.032) * armRIdleW);
        // Mirror Z sign (-Z = outward right away from right hip), same -X (forward elbow bend!)
        this.d('UpperArmR', (-0.085 + armSwayR * 0.042 - breath * 0.024) * armRIdleW, (-0.06 + shift * 0.032) * armRIdleW, -(0.092 + breath * 0.026 - shift * 0.022) * armRIdleW);
        this.d('ForeArmR', (-0.28 - breath * 0.048 - flexR * 0.12 + armSwayR * 0.028) * armRIdleW, (0.11 + flexR * 0.055) * armRIdleW, (0.048 + Math.sin(this.time * 0.68 + 1.2) * 0.024) * armRIdleW);
        this.d('HandR', (0.06 + Math.sin(this.time * 1.08 + 1.5) * 0.05 + flexR * 0.08) * armRIdleW, (-0.06 + armSwayR * 0.04) * armRIdleW, (0.065 - breath * 0.035) * armRIdleW);
      }

      this.applyAdditiveDeltas();
      this.holder.updateMatrixWorld(true);
    } else {
      // Fallback procedural gait if locomotion.json is unavailable
      const span = clamp(0.2 + 0.05 * sp, 0.2, 0.46), stanceF = lerp(0.62, 0.45, clamp((sp - 1.6) / 3.4, 0, 1));
      const prevPh = this.phase;
      if (sp > 0.12 && p.grounded) this.phase = (this.phase + (sp * stanceF) / (span * this.k) * dt) % 1;
      if (sp > 0.5 && p.grounded && this.onStep) {
        const pw = 0.6 + 0.3 * run + 0.35 * spr;
        if (this.phase < prevPh) this.onStep('L', pw);
        else if (prevPh < 0.5 && this.phase >= 0.5) this.onStep('R', pw);
      }
      this.holder.updateMatrixWorld(true);
    }

    // ---------- torso frame / arms / weapons ----------
    this.wpos(this.bones.Chest, this.chestPos);
    this.bones.Chest.getWorldQuaternion(this.chestWQ);
    this.chestQ.copy(this.chestWQ).multiply(this.restWQ.Chest.clone().invert());

    // Hips (belt) frame: used by the waist holster so the shotgun is rigidly welded to the pelvis
    this.wpos(this.bones.Hips, this.hipsFrameP);
    this.hipsFrameQ.copy(this.bones.Hips.getWorldQuaternion(T.q1)).multiply(T.q2.copy(this.restWQ.Hips).invert());
    if (this.holsterVis) { this.holsterVis.position.copy(this.hipsFrameP); this.holsterVis.quaternion.copy(this.hipsFrameQ); }

    // Weapon inertia springs (chest-frame; lock tightly to zero while aiming/firing so shots go 100% straight even on the move!)
    const aimStabilize = p.aiming ? 0.06 : clamp(1 - (p.twoHandGun || 0) * 0.85, 0.08, 1);
    for (const side of ['L', 'R'] as const) {
      const o = this.woff[side], v = this.woff[side === 'L' ? 'Lv' : 'Rv'];
      const tgt = T.v1.set(
        (-ax.x * 0.003 - p.turnRate * 0.008 * (side === 'L' ? 1 : -1)) * aimStabilize,
        (-ax.y * 0.002) * aimStabilize,
        (-ax.z * 0.004) * aimStabilize,
      );
      v.x += ((tgt.x - o.x) * 85 - v.x * 11) * dt; v.y += ((tgt.y - o.y) * 85 - v.y * 11) * dt; v.z += ((tgt.z - o.z) * 85 - v.z * 11) * dt;
      o.addScaledVector(v, dt);
    }

    // Place Right Hand + Shotgun first so Left Hand can lock onto the Shotgun's forend ("apoio")!
    this.placeHand('R', p.right, this.weaponR);
    this.placeHand('L', p.left, this.weaponL);
    if (p.twoHandGun && p.twoHandGun > 0.01 && p.forendLocal && p.left.hold < 0.05) {
      this.placeLeftForend(p.twoHandGun, p.forendLocal);
    }

    // Restore holder world transform, run fixed non-sticking cape & front tabard physics + capsule collisions!
    this.holder.position.copy(hp); this.holder.quaternion.copy(hq); this.holder.updateMatrix();
    this.holder.updateMatrixWorld(true);
    if (this.cloth) this.cloth.step(dt, sp, p.turnRate, this.chestPos, this.chestQ, this.chestWQ, this.holder.matrix);
    if (this.tabard) this.tabard.step(dt, sp, p.turnRate, this.hipsFrameP, this.hipsFrameQ, this.bones.Hips.getWorldQuaternion(T.q1), this.holder.matrix);
    this.holder.updateMatrixWorld(true);
  }
}
