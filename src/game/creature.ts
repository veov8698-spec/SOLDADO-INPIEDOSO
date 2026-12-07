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
  flinch = 0;
  private mouthLocal: THREE.Vector3;
  private tmpQ = new Q4();
  private tmpE = new E3(0, 0, 0, 'YXZ');

  constructor(a: Assets, pos: THREE.Vector3, yaw = Math.PI) {
    this.pos = pos.clone();
    this.pos.y = 0; // strictly grounded on arena floor y = 0!
    this.yaw = yaw;
    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
    const ml = a.cmeta?.mouthLocal || [0, 1.92, 2.95];
    this.mouthLocal = new V3(ml[0], ml[1], ml[2]);

    const sc = a.creature.scene;
    const meshes: THREE.SkinnedMesh[] = [];
    sc.traverse((o: any) => {
      if (o.isBone) {
        this.bones[o.name] = o;
        this.restQ[o.name] = o.quaternion.clone();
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

  /** Giant ground-to-torso 3D collision spheres covering all paws, legs, fused-human hands, maw & haunches */
  spheres(): [THREE.Vector3, number][] {
    const f = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const l = new V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const p = this.pos;
    return [
      [p.clone().addScaledVector(f, 0.35).add(new V3(0, 1.55, 0)), 1.65],                             // massive central thorax
      [p.clone().addScaledVector(f, 2.45).add(new V3(0, 1.45, 0)), 1.05],                             // upper skull & lower fused human torso
      [p.clone().addScaledVector(f, 2.75).add(new V3(0, 0.55, 0)), 0.72],                             // front grounded human arms/hands
      [p.clone().addScaledVector(f, 0.55).addScaledVector(l, 1.65).add(new V3(0, 0.95, 0)), 0.95],    // left massive mid-leg/paw
      [p.clone().addScaledVector(f, 0.55).addScaledVector(l, -1.65).add(new V3(0, 0.95, 0)), 0.95],   // right massive mid-leg/paw
      [p.clone().addScaledVector(f, -1.75).add(new V3(0, 1.30, 0)), 1.35],                            // rear haunches & hind legs
    ];
  }

  onHit() {
    this.flinch = Math.min(1, this.flinch + 0.85);
  }

  private rot(name: string, rx: number, ry: number, rz: number) {
    const b = this.bones[name];
    if (!b) return;
    this.tmpQ.setFromEuler(this.tmpE.set(rx, ry, rz, 'YXZ'));
    b.quaternion.copy(this.restQ[name]).multiply(this.tmpQ);
  }

  update(dt: number, time: number, playerPos: THREE.Vector3, camPos: THREE.Vector3, fx: FX, lodBias = 1) {
    this.flinch = Math.max(0, this.flinch - dt * 2.6);
    const toP = playerPos.clone().sub(this.pos);
    const dist = Math.hypot(toP.x, toP.z);
    const prox = clamp(1 - (dist - 4.5) / 24.0, 0, 1);

    creatureUniforms.uTime.value = time;
    creatureUniforms.uProx.value = prox;

    // Deep slow monstrous breathing cycle (~4.6s) + subtle creepy nerve twitches
    const brT = time * 1.36;
    const breath = Math.sin(brT) + 0.22 * Math.sin(brT * 2.0 - 0.5);
    const twitch = Math.pow(Math.max(0, Math.sin(time * 3.4) * Math.sin(time * 1.07 + 0.6)), 3);
    const fl = this.flinch * Math.sin(this.flinch * Math.PI * 3);

    // Subtle upper-head yaw tracking toward player (tiny & clean so mouth hinge never stretches!)
    const fwd = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const left = new V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatToP = new V3(toP.x, 0, toP.z);
    const trackW = clamp(1 - (dist - 5.0) / 16.0, 0, 1);
    let trackYaw = 0;
    if (flatToP.lengthSq() > 0.01) {
      flatToP.normalize();
      trackYaw = clamp(Math.atan2(flatToP.dot(left), flatToP.dot(fwd)), -0.35, 0.35) * trackW;
    }

    // 1) Subtle heavy upper ribcage breathing (feet, legs & lower jaw/fused human stay 100% locked flat on y=0 via Root!)
    this.rot('Spine', breath * 0.028 + fl * 0.04, Math.sin(time * 0.55) * 0.015, Math.sin(time * 0.72) * 0.014);
    this.rot('Chest', breath * 0.032 - fl * 0.05, Math.sin(time * 0.55 + 0.4) * 0.016, Math.sin(time * 0.68 + 1.0) * 0.015);

    // 2) UpperJaw hinges cleanly OPEN & CLOSED over the fixed lower jaw!
    //    Positive X rotation tips upper fangs DOWN (mouth closes cleanly!); Negative X lifts upper skull UP (gaping open!)
    const cycle = Math.sin(time * 1.08) * 0.72 + Math.sin(time * 2.16 - 0.7) * 0.28; // -1 (wide open) .. +1 (closed)
    const jawPitch = clamp(cycle * 0.145 - 0.015 - prox * 0.045 - twitch * 0.055 - this.flinch * 0.14, -0.24, 0.135);
    this.rot('UpperJaw', jawPitch, trackYaw * 0.14 + Math.sin(time * 0.85) * 0.02, Math.sin(time * 0.62) * 0.022);

    // 3) Clawed arms sprouting from upper temples/forehead (free in air -> creepy asymmetric motion!)
    const swL = Math.sin(time * 1.18 + 0.4), swR = Math.sin(time * 1.08 + 2.5);
    this.rot('HornArmL', swL * 0.14 + breath * 0.06, Math.sin(time * 0.88) * 0.12, 0.05 + Math.cos(time * 1.35) * 0.13 + twitch * 0.12);
    this.rot('HornArmR', swR * 0.14 + breath * 0.06, Math.sin(time * 0.82 + 1.8) * 0.12, -0.05 + Math.cos(time * 1.28 + 1.4) * 0.13 - twitch * 0.12);

    // 4) Writhing dorsal tentacles (serpentine multi-frequency waves with tip lag!)
    this.rot('TentBaseL', Math.sin(time * 1.55) * 0.16 + breath * 0.05, Math.sin(time * 1.18 + 0.5) * 0.14, Math.cos(time * 1.38) * 0.14);
    this.rot('TentTipL', Math.sin(time * 2.05 - 1.1) * 0.25, Math.sin(time * 1.65 - 0.8) * 0.22, Math.cos(time * 1.85 - 0.7) * 0.22);
    this.rot('TentBaseR', Math.sin(time * 1.48 + 2.1) * 0.16 + breath * 0.05, Math.sin(time * 1.25 + 2.6) * 0.14, Math.cos(time * 1.45 + 1.8) * 0.14);
    this.rot('TentTipR', Math.sin(time * 1.98 + 1.0) * 0.25, Math.sin(time * 1.72 + 1.3) * 0.22, Math.cos(time * 1.78 + 1.1) * 0.22);
    this.rot('TentMid', Math.sin(time * 1.35 + 1.0) * 0.18 + breath * 0.06, Math.sin(time * 0.92) * 0.12, Math.sin(time * 1.12 + 0.7) * 0.14);
    this.rot('TentMidTip', Math.sin(time * 1.85 - 0.3) * 0.27, Math.sin(time * 1.38 - 0.5) * 0.20, Math.cos(time * 1.58 + 0.4) * 0.24);

    this.pos.y = 0; // enforce floor contact
    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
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
