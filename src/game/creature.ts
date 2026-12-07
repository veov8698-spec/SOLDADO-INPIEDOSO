import * as THREE from 'three';
import { Assets, creatureUniforms } from './assets';
import { clamp } from './config';
import { FX } from './fx';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion, E3 = THREE.Euler;

/** Sinister rigged Lovecraftian aberration: grounded idle breathing, swaying grasping arms, writhing dorsal tentacles, wet pulsating skin & mouth breath vapor */
export class Creature {
  holder = new THREE.Group();
  lods: THREE.SkinnedMesh[] = [];
  lodIndex = -1;
  bones: Record<string, THREE.Bone> = {};
  restQ: Record<string, THREE.Quaternion> = {};
  restP: Record<string, THREE.Vector3> = {};
  pos: THREE.Vector3;
  yaw: number;
  flinch = 0;
  private mouthLocal: THREE.Vector3;
  private tmpQ = new Q4();
  private tmpE = new E3(0, 0, 0, 'YXZ');

  constructor(a: Assets, pos: THREE.Vector3, yaw = Math.PI) {
    this.pos = pos.clone();
    this.yaw = yaw;
    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
    const ml = a.cmeta?.mouthLocal || [0, 1.12, 1.72];
    this.mouthLocal = new V3(ml[0], ml[1], ml[2]);

    const sc = a.creature.scene;
    const meshes: THREE.SkinnedMesh[] = [];
    sc.traverse((o: any) => {
      if (o.isBone) {
        this.bones[o.name] = o;
        this.restQ[o.name] = o.quaternion.clone();
        this.restP[o.name] = o.position.clone();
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
    const i = x < 14 ? 0 : x < 28 ? 1 : 2;
    this.setLOD(Math.min(i, this.lods.length - 1));
  }

  /** Bounding collision spheres for player push-out & shotgun pellet hits */
  spheres(): [THREE.Vector3, number][] {
    const f = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const p = this.pos;
    return [
      [p.clone().addScaledVector(f, 0.25).add(new V3(0, 1.10, 0)), 1.05], // central thorax
      [p.clone().addScaledVector(f, 1.35).add(new V3(0, 1.15, 0)), 0.62], // head & maw
      [p.clone().addScaledVector(f, -0.95).add(new V3(0, 0.95, 0)), 0.85], // rear haunches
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
    this.flinch = Math.max(0, this.flinch - dt * 2.8);
    const toP = playerPos.clone().sub(this.pos);
    const dist = Math.hypot(toP.x, toP.z);
    const prox = clamp(1 - (dist - 3.2) / 22.0, 0, 1);

    // Drive wet glistening slime & sub-dermal crawling skin shader uniforms
    creatureUniforms.uTime.value = time;
    creatureUniforms.uProx.value = prox;

    // Slow heavy monstrous breathing cycle (~4.3s) + subtle nervous twitching
    const brT = time * 1.45;
    const breath = Math.sin(brT) + 0.26 * Math.sin(brT * 2.0 - 0.55);
    const pulse = Math.sin(time * 0.62);
    const twitch = Math.pow(Math.max(0, Math.sin(time * 3.7) * Math.sin(time * 1.13 + 0.8)), 3);
    const fl = this.flinch * Math.sin(this.flinch * Math.PI * 3);

    // Subtle predatory tracking of Neck/Head toward the player when within 18m (clamped so pose stays ominous & grounded)
    const fwd = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const left = new V3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const flatToP = new V3(toP.x, 0, toP.z);
    const trackW = clamp(1 - (dist - 4.0) / 14.0, 0, 1);
    let trackYaw = 0;
    if (flatToP.lengthSq() > 0.01) {
      flatToP.normalize();
      trackYaw = clamp(Math.atan2(flatToP.dot(left), flatToP.dot(fwd)), -0.55, 0.55) * trackW;
    }

    // 1) Hunched torso heave (feet stay 100% planted on floor via Root!)
    if (this.bones.Spine) {
      this.bones.Spine.position.copy(this.restP.Spine);
      this.bones.Spine.position.y += breath * 0.042 + fl * 0.04;
    }
    this.rot('Spine', breath * 0.055 + fl * 0.12, pulse * 0.035, Math.sin(time * 0.85) * 0.03);
    this.rot('Chest', breath * 0.068 - fl * 0.14, pulse * 0.045 + trackYaw * 0.22, Math.sin(time * 0.72 + 1.1) * 0.035);
    this.rot('Hind', -breath * 0.038, -pulse * 0.025, Math.sin(time * 0.85 + 2.0) * 0.022);

    // 2) Menacing Neck, Head & gaping wet Jaw (opens on heavy exhales & twitches creepily!)
    const headSway = Math.sin(time * 0.92) * 0.08 + Math.sin(time * 2.1) * 0.025;
    this.rot('Neck', -breath * 0.055 - 0.03 + fl * 0.16, trackYaw * 0.42 + headSway * 0.5, Math.sin(time * 0.65) * 0.045);
    this.rot('Head', breath * 0.05 + twitch * 0.07 - fl * 0.18, trackYaw * 0.52 + headSway, Math.sin(time * 0.55 + 0.9) * 0.08 + twitch * 0.06);
    const exhaleOpen = Math.pow(Math.max(0, -Math.cos(brT)), 1.5);
    const jawAngle = 0.08 + exhaleOpen * (0.20 + prox * 0.10) + twitch * 0.12 + this.flinch * 0.28;
    this.rot('Jaw', jawAngle, Math.sin(time * 3.1) * 0.025, 0);

    // 3) Creepy dangling front grasping arms & hands right below the mouth (asymmetric slow reaching/clawing!)
    const swL = Math.sin(time * 1.15 + 0.4), swR = Math.sin(time * 1.05 + 2.7);
    const reachL = Math.sin(time * 0.68) * 0.12, reachR = Math.sin(time * 0.74 + 1.9) * 0.12;
    this.rot('ArmFrontL', -0.06 + swL * 0.14 + reachL + breath * 0.05, 0.08 + swL * 0.08, 0.07 + Math.sin(time * 0.9) * 0.09);
    this.rot('ForeFrontL', -0.14 + Math.sin(time * 1.6 + 0.9) * 0.16 + twitch * 0.14, swL * 0.12, -0.05 + Math.cos(time * 1.3) * 0.08);
    this.rot('ArmFrontR', -0.06 + swR * 0.14 + reachR + breath * 0.05, -0.08 + swR * 0.08, -0.07 + Math.sin(time * 0.85 + 1.5) * 0.09);
    this.rot('ForeFrontR', -0.14 + Math.sin(time * 1.52 + 2.4) * 0.16 + twitch * 0.12, swR * 0.12, 0.05 + Math.cos(time * 1.25 + 1.2) * 0.08);

    // 4) Mutated flank side arms/claws breathing & subtly flexing
    this.rot('ArmSideL', Math.sin(time * 1.05 + 1.2) * 0.08 + breath * 0.04, Math.sin(time * 0.8) * 0.07, 0.05 + Math.sin(time * 1.35) * 0.08);
    this.rot('ArmSideR', Math.sin(time * 0.98 + 3.1) * 0.08 + breath * 0.04, Math.sin(time * 0.76 + 2.0) * 0.07, -0.05 + Math.sin(time * 1.28 + 1.4) * 0.08);

    // 5) Writhing dorsal tentacles (serpentine multi-frequency waves with tip phase lag!)
    this.rot('TentBaseL', Math.sin(time * 1.65) * 0.18 + breath * 0.06, Math.sin(time * 1.25 + 0.5) * 0.16, Math.cos(time * 1.45) * 0.15);
    this.rot('TentTipL', Math.sin(time * 2.15 - 1.1) * 0.28, Math.sin(time * 1.75 - 0.8) * 0.24, Math.cos(time * 1.95 - 0.7) * 0.24);
    this.rot('TentBaseR', Math.sin(time * 1.58 + 2.1) * 0.18 + breath * 0.06, Math.sin(time * 1.32 + 2.6) * 0.16, Math.cos(time * 1.52 + 1.8) * 0.15);
    this.rot('TentTipR', Math.sin(time * 2.08 + 1.0) * 0.28, Math.sin(time * 1.82 + 1.3) * 0.24, Math.cos(time * 1.88 + 1.1) * 0.24);
    this.rot('TentMid', Math.sin(time * 1.42 + 1.0) * 0.20 + breath * 0.08, Math.sin(time * 0.95) * 0.14, Math.sin(time * 1.18 + 0.7) * 0.16);
    this.rot('TentMidTip', Math.sin(time * 1.95 - 0.3) * 0.30, Math.sin(time * 1.45 - 0.5) * 0.22, Math.cos(time * 1.68 + 0.4) * 0.26);

    this.holder.position.copy(this.pos);
    this.holder.rotation.y = this.yaw;
    this.setLodByDistance(camPos.distanceTo(this.pos), lodBias);
    this.holder.updateMatrixWorld(true);

    // Emit warm thick sinister breath vapor directly from its animated gaping jaws!
    const mouthW = this.bones.Head
      ? this.bones.Head.localToWorld(new V3(0, -0.18, 0.38))
      : this.holder.localToWorld(this.mouthLocal.clone());
    const mouthFwd = this.bones.Head
      ? new V3(0, -0.12, 1).transformDirection(this.bones.Head.matrixWorld).normalize()
      : fwd.clone();
    fx.creatureBreath(mouthW, mouthFwd, time, dt, prox);
  }
}
