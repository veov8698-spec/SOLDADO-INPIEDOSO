import * as THREE from 'three';
import { Assets, creatureUniforms } from './assets';
import { clamp } from './config';
import { FX } from './fx';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion, E3 = THREE.Euler;

/**
 * Giant rigged aberration (6.2x boss scale, ~3.9m tall x ~6.5m long):
 * - ALL paws, legs, lower jaw, lower fangs & fused upside-down human hands stay 100% locked flat on y=0 (zero chin distortion!).
 * - UpperJaw hinges cleanly at mouth cleft to open & close the gaping fang-lined maw while exhaling warm vapor.
 * - Temple clawed arms (HornArmL/R), 6 dorsal tentacles & upper ribcage move organically in idle.
 */
export class Creature {
  holder = new THREE.Group();
  lods: THREE.SkinnedMesh[] = [];
  lodIndex = -1;
  bones: Record<string, THREE.Bone> = {};
  restQ: Record<string, THREE.Quaternion> = {};
  pos: THREE.Vector3;
  yaw: number;
  readonly scale = 1.22; // ~4.75m tall x ~8.0m long — towering monolith aberration!
  readonly baseY: number;
  flinch = 0;
  private hitShake = 0;
  private hitSide = 1;
  private hitPitch = 0;
  private uHit = 0;
  // ---- slow head-only gaze tracking (body stays planted!) ----
  headYaw = 0; headV = 0; headPitch = 0; headPV = 0;
  alert = 0; alertV = 0;
  armS = [0, 0].map(() => ({ reach: 0, rv: 0, twA: 0, twV: 0, twB: 0, twBV: 0, next: 1.5 + Math.random() * 3.5, ph: Math.random() * 6.28 }));
  restP: Record<string, THREE.Vector3> = {};
  dbg: Record<string, [number, number, number]> | null = null;
  private armPos = [new V3(0.82, 2.38, 2.10), new V3(-0.82, 2.38, 2.10)];
  private armRest = [new V3(0.27, 0.38, -0.15).normalize(), new V3(-0.27, 0.38, -0.15).normalize()];
  private mouthLocal: THREE.Vector3;
  private tmpQ = new Q4();
  private tmpE = new E3(0, 0, 0, 'YXZ');

  constructor(a: Assets, pos: THREE.Vector3, yaw = Math.PI) {
    this.pos = pos.clone();
    this.baseY = this.pos.y; // planted cleanly on arena floor or stone altar!
    this.yaw = yaw;
    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
    this.holder.scale.setScalar(this.scale);
    const ml = a.cmeta?.mouthLocal || [0, 1.92, 2.95];
    this.mouthLocal = new V3(ml[0], ml[1], ml[2]);

    const sc = a.creature.scene;
    const meshes: THREE.SkinnedMesh[] = [];
    sc.traverse((o: any) => {
      if (o.isBone) {
        this.bones[o.name] = o;
        this.restQ[o.name] = o.quaternion.clone(); this.restP[o.name] = o.position.clone();
      }
      if (o.isSkinnedMesh) {
        meshes.push(o);
        o.frustumCulled = false;
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    this.lods = meshes.sort((x, y) => x.name.localeCompare(y.name));
    this.holder.add(sc);
    this.setLOD(0);
    this.holder.updateMatrixWorld(true);
  }

  setLOD(i: number) {
    if (i === this.lodIndex) return;
    this.lodIndex = i;
    this.lods.forEach((m, j) => (m.visible = j === i));
  }

  setLodByDistance(d: number, bias = 1) {
    const x = d / bias;
    const i = x < 18 ? 0 : x < 34 ? 1 : 2;
    this.setLOD(Math.min(i, this.lods.length - 1));
  }

  /** Giant ground-to-torso 3D collision spheres scaled by this.scale covering all paws, legs, fused-human hands, maw & haunches */
  spheres(): [THREE.Vector3, number][] {
    const sc = this.scale;
    const f = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const l = new V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const p = this.pos;
    return [
      [p.clone().addScaledVector(f, 0.35 * sc).add(new V3(0, 1.55 * sc, 0)), 1.65 * sc],                             // massive central thorax
      [p.clone().addScaledVector(f, 2.45 * sc).add(new V3(0, 1.45 * sc, 0)), 1.05 * sc],                             // upper skull & lower fused human torso
      [p.clone().addScaledVector(f, 2.75 * sc).add(new V3(0, 0.55 * sc, 0)), 0.72 * sc],                             // front grounded human arms/hands
      [p.clone().addScaledVector(f, 0.55 * sc).addScaledVector(l, 1.65 * sc).add(new V3(0, 0.95 * sc, 0)), 0.95 * sc],  // left massive mid-leg/paw
      [p.clone().addScaledVector(f, 0.55 * sc).addScaledVector(l, -1.65 * sc).add(new V3(0, 0.95 * sc, 0)), 0.95 * sc], // right massive mid-leg/paw
      [p.clone().addScaledVector(f, -1.75 * sc).add(new V3(0, 1.30 * sc, 0)), 1.35 * sc],                            // rear haunches & hind legs
    ];
  }

  onHit(hitPoint?: THREE.Vector3, shotDir?: THREE.Vector3) {
    this.flinch = Math.min(1.45, this.flinch + 0.95);
    this.hitShake = 1.0;
    this.uHit = 1.0;
    if (hitPoint) {
      creatureUniforms.uHitPos.value.copy(hitPoint);
      this.hitSide = (hitPoint.x - this.pos.x) >= 0 ? 1 : -1;
      this.hitPitch = clamp((hitPoint.y - 2.0) * 0.45, -0.5, 0.8);
    } else {
      this.hitSide = Math.random() < 0.5 ? 1 : -1;
      this.hitPitch = 0.25;
    }
    void shotDir;
  }

  private rot(name: string, rx: number, ry: number, rz: number) {
    const b = this.bones[name];
    if (!b) return;
    this.tmpQ.setFromEuler(this.tmpE.set(rx, ry, rz, 'YXZ'));
    b.quaternion.copy(this.restQ[name]).multiply(this.tmpQ);
  }

  update(dt: number, time: number, playerPos: THREE.Vector3, camPos: THREE.Vector3, fx: FX, lodBias = 1) {
    this.flinch = Math.max(0, this.flinch - dt * 2.1);
    this.hitShake = Math.max(0, this.hitShake - dt * 3.2);
    this.uHit = Math.max(0, this.uHit - dt * 1.75);
    const toP = playerPos.clone().sub(this.pos);
    const dist = Math.hypot(toP.x, toP.z);
    const prox = clamp(1 - (dist - 4.5) / 26.0, 0, 1);

    creatureUniforms.uTime.value = time;
    creatureUniforms.uProx.value = prox;
    creatureUniforms.uHit.value = this.uHit;

    // Deep slow monstrous breathing cycle (~4.6s) + subtle creepy nerve twitches + heavy visceral gunshot recoil
    const brT = time * 1.36;
    const breath = Math.sin(brT) + 0.22 * Math.sin(brT * 2.0 - 0.5);
    const twitch = Math.pow(Math.max(0, Math.sin(time * 3.4) * Math.sin(time * 1.07 + 0.6)), 3);
    const fl = this.flinch;
    const tremor = Math.sin(time * 34) * 0.048 * this.hitShake;

    // ================== SLOW HEAD-ONLY GAZE TRACKING (body stays rock-steady on the arena floor!) ==================
    const fwd = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const angDiff = (x: number, y: number) => { let d = (y - x) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
    const spring = (x: number, v: number, tgt: number, w: number, maxV: number) => {
      v += (w * w * (tgt - x) - 2 * w * v) * dt; v = clamp(v, -maxV, maxV); return [x + v * dt, v] as const;
    };
    const want = Math.atan2(toP.x, toP.z);
    const relFull = dist > 0.8 ? angDiff(this.yaw, want) : 0;
    const gazeOn = clamp(1 - (dist - 6.0) / 32.0, 0, 1);
    const HEAD_LIM = 0.28;
    const headTgt = clamp(relFull * 0.45, -HEAD_LIM, HEAD_LIM) * gazeOn;
    [this.headYaw, this.headV] = spring(this.headYaw, this.headV, headTgt, 1.15, 0.24);
    const dy = playerPos.y + 1.6 - 1.9 * this.scale;
    const pitchTgt = clamp(Math.atan2(-dy, Math.max(dist, 1.5)) * 0.55, -0.06, 0.08) * gazeOn;
    [this.headPitch, this.headPV] = spring(this.headPitch, this.headPV, pitchTgt, 1.1, 0.14);

    // 1) Heavy idle breathing ONLY on upper ribcage (rock-steady torso unless rocked by heavy shotgun pellets!)
    this.rot('Spine', breath * 0.028 - fl * (0.14 + this.hitPitch * 0.04) + tremor, Math.sin(time * 0.55) * 0.010 + fl * 0.09 * this.hitSide, Math.sin(time * 0.72) * 0.012 + fl * 0.08 * this.hitSide);
    this.rot('Chest', breath * 0.032 - fl * 0.19 - tremor * 0.8, Math.sin(time * 0.55 + 0.4) * 0.010 + fl * 0.12 * this.hitSide, Math.sin(time * 0.68 + 1.0) * 0.012 - fl * 0.07 * this.hitSide);

    // 2) Head / UpperJaw + articulated LowerJaw (strong physical opening/chewing!) + HumanHead tracking player + trembling HumanArmL/R
    const cycle = Math.sin(time * 1.15) * 0.72 + Math.sin(time * 2.30 - 0.7) * 0.28; // -1 (wide open) .. +1 (closed)
    const jawPitch = clamp(cycle * 0.145 - 0.02 - prox * 0.055 - twitch * 0.06 - fl * 0.24 - Math.abs(tremor) * 0.7, -0.32, 0.13);
    const openAmt = clamp(0.08 - jawPitch, 0, 0.40);
    const lowerPitch = clamp(0.045 + openAmt * 0.92 + twitch * 0.08 + fl * 0.22 + Math.sin(time * 3.4) * 0.028 + Math.max(0, breath) * 0.035, -0.02, 0.44);
    this.rot('UpperJaw', jawPitch + this.headPitch * 0.75, this.headYaw + fl * 0.18 * this.hitSide + tremor * 0.6, Math.sin(time * 0.62) * 0.018 - fl * 0.11 * this.hitSide);
    this.rot('LowerJaw', lowerPitch + this.headPitch * 0.25, this.headYaw * 0.65 + fl * 0.12 * this.hitSide - tremor * 0.5, Math.sin(time * 0.85) * 0.022 + tremor * 0.35);

    // Inverted HumanHead hanging under LowerJaw: actively tracks & stares toward the player with eerie neck roll + tremor
    const bodyYawErr = clamp(relFull * 0.78, -0.58, 0.58) * gazeOn;
    const hHeadYaw = clamp(bodyYawErr - this.headYaw * 0.45, -0.46, 0.46) + Math.sin(time * 1.9 + 0.5) * 0.035 + tremor * 0.9;
    const hHeadPitch = clamp(-lowerPitch * 0.38 + this.headPitch * 1.15 + Math.sin(time * 2.6) * 0.035 - fl * 0.18, -0.34, 0.26);
    const hHeadRoll = clamp(bodyYawErr * 0.22 + Math.sin(time * 1.35 + 1.1) * 0.065 + fl * 0.14 * this.hitSide, -0.24, 0.24);
    this.rot('HumanHead', hHeadPitch, hHeadYaw, hHeadRoll);

    // Thin fused upside-down human arms: continuous nervous shudder & spasmodic muscle trembling (palms locked on ground)
    const nrvBase = 0.35 + 0.65 * prox + fl * 1.35;
    const tremL1 = Math.sin(time * 27.5) * 0.022 + Math.sin(time * 43.0 + 1.2) * 0.015;
    const tremL2 = Math.cos(time * 31.0 + 0.4) * 0.020 + Math.sin(time * 19.5 + 2.3) * 0.014;
    const tremR1 = Math.sin(time * 29.0 + 1.9) * 0.024 + Math.cos(time * 46.5 + 0.7) * 0.016;
    const tremR2 = Math.cos(time * 33.5 + 2.8) * 0.022 + Math.sin(time * 21.0 + 0.9) * 0.015;
    const spasm = Math.pow(Math.max(0, Math.sin(time * 4.2 + Math.sin(time * 1.7))), 6) * 0.045;
    this.rot('HumanArmL',
      (tremL1 + spasm * 0.6 + Math.sin(time * 1.8) * 0.025) * nrvBase + breath * 0.018,
      (tremL2 * 0.85) * nrvBase,
      (Math.sin(time * 36.0) * 0.018 + spasm) * nrvBase);
    this.rot('HumanArmR',
      (tremR1 - spasm * 0.5 + Math.cos(time * 1.65) * 0.025) * nrvBase + breath * 0.018,
      (tremR2 * 0.85) * nrvBase,
      (Math.cos(time * 38.0 + 1.1) * 0.018 - spasm) * nrvBase);

    // 3) Clawed upper arms: calm eerie idle breathing & subtle reaching impulse (anatomically bounded)
    const alertTgt = clamp(1 - (dist - 7.5) / 10.0, 0, 1);
    [this.alert, this.alertV] = spring(this.alert, this.alertV, alertTgt, 0.95, 0.4);
    this.holder.rotation.y = this.yaw; this.holder.updateMatrixWorld(true);
    const jawB = this.bones.UpperJaw;
    const parQ = jawB ? jawB.getWorldQuaternion(new Q4()) : new Q4();
    const parInv = parQ.clone().invert();
    const tgtW = new V3(playerPos.x, playerPos.y + 1.5, playerPos.z);
    for (let i = 0; i < 2; i++) {
      const nm = i === 0 ? 'HornArmL' : 'HornArmR', sgn = i === 0 ? 1 : -1, st = this.armS[i], b = this.bones[nm];
      if (!b) continue;
      st.next -= dt; if (st.next <= 0) { st.twV += (Math.random() - 0.5) * 2.4; st.twBV += (Math.random() - 0.5) * 1.8; st.next = 2.0 + Math.random() * 4.5; }
      st.twV += ((0 - st.twA) * 55 - st.twV * 8.0) * dt; st.twA += st.twV * dt;
      st.twBV += ((0 - st.twB) * 40 - st.twBV * 7.0) * dt; st.twB += st.twBV * dt;
      const drift = Math.sin(time * 0.31 + st.ph) * 0.5 + Math.sin(time * 0.77 + st.ph * 2.1) * 0.5;
      const idleRx = Math.sin(time * 1.05 + st.ph) * 0.065 + drift * 0.07 + breath * 0.035 + st.twA * 0.09;
      const idleRy = Math.sin(time * 0.82 + st.ph * 1.3) * 0.065 + st.twB * 0.08;
      const idleRz = sgn * (0.04 + Math.cos(time * 1.15 + st.ph) * 0.06) + st.twA * 0.07 + twitch * 0.05 * sgn;
      const pulse = 0.72 + 0.28 * Math.sin(time * 1.6 + st.ph * 1.7);
      const reachT = this.alert * this.alert * (0.28 + 0.52 * pulse);
      [st.reach, st.rv] = spring(st.reach, st.rv, reachT, 1.8, 0.9);
      const armW = this.holder.localToWorld(this.armPos[i].clone().addScaledVector(this.armRest[i], 0.4));
      const dW = tgtW.clone().sub(armW).normalize();
      const dLoc = dW.clone().applyQuaternion(parInv);
      const rest = this.armRest[i];
      const full = new Q4().setFromUnitVectors(rest, dLoc);
      const ang = 2 * Math.acos(clamp(full.w, -1, 1));
      const maxAng = 0.46;
      const w = Math.min(1, maxAng / Math.max(ang, 1e-4)) * st.reach;
      const aim = new Q4().slerp(full, w);
      this.tmpQ.setFromEuler(this.tmpE.set(idleRx, idleRy, idleRz, 'YXZ'));
      b.quaternion.copy(this.restQ[nm]).premultiply(aim).multiply(this.tmpQ);
      const ext = 0.22 * st.reach * (0.55 + 0.45 * Math.sin(time * 2.0 + st.ph));
      const dirN = rest.clone().applyQuaternion(aim);
      b.position.copy(this.restP[nm]).addScaledVector(dirN, Math.max(0, ext) + st.twA * 0.015);
    }

    // 4) Writhing dorsal tentacles (serpentine multi-frequency waves with whip-like hit spasm!)
    const tWh = fl * 0.34;
    this.rot('TentBaseL', Math.sin(time * 1.55) * 0.16 + breath * 0.05 - tWh, Math.sin(time * 1.18 + 0.5) * 0.14 + tWh * 0.5 * this.hitSide, Math.cos(time * 1.38) * 0.14 + tWh * 0.4);
    this.rot('TentTipL', Math.sin(time * 2.05 - 1.1) * 0.25 - tWh * 1.3, Math.sin(time * 1.65 - 0.8) * 0.22, Math.cos(time * 1.85 - 0.7) * 0.22 + tremor * 1.4);
    this.rot('TentBaseR', Math.sin(time * 1.48 + 2.1) * 0.16 + breath * 0.05 - tWh, Math.sin(time * 1.25 + 2.6) * 0.14 + tWh * 0.5 * this.hitSide, Math.cos(time * 1.45 + 1.8) * 0.14 - tWh * 0.4);
    this.rot('TentTipR', Math.sin(time * 1.98 + 1.0) * 0.25 - tWh * 1.3, Math.sin(time * 1.72 + 1.3) * 0.22, Math.cos(time * 1.78 + 1.1) * 0.22 - tremor * 1.4);
    this.rot('TentMid', Math.sin(time * 1.35 + 1.0) * 0.18 + breath * 0.06 - tWh * 1.1, Math.sin(time * 0.92) * 0.12 + tWh * 0.6 * this.hitSide, Math.sin(time * 1.12 + 0.7) * 0.14);
    this.rot('TentMidTip', Math.sin(time * 1.85 - 0.3) * 0.27 - tWh * 1.5, Math.sin(time * 1.38 - 0.5) * 0.20, Math.cos(time * 1.58 + 0.4) * 0.24 + tremor * 1.8);

    this.pos.y = this.baseY; // enforce altar/floor contact
    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
    if (this.dbg) for (const k in this.dbg) this.rot(k, ...this.dbg[k]);
    this.setLodByDistance(camPos.distanceTo(this.pos), lodBias);
    this.holder.updateMatrixWorld(true);

    // Emit warm sinister breath vapor ONLY when the mouth opens between the upper & lower fangs!
    const mouthOpen = clamp((0.06 - jawPitch) / 0.24, 0, 1);
    if (mouthOpen > 0.08) {
      const mouthW = this.holder.localToWorld(this.mouthLocal.clone());
      fx.creatureBreath(mouthW, fwd.clone().add(new V3(0, -0.08, 0)).normalize(), time, dt, prox * 0.5 + mouthOpen * 0.85);
    }
  }
}
