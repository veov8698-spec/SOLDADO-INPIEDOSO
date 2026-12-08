import * as THREE from 'three';
import { clone as skClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Character, HandSpec, PoseIn, aimQ, dirQ, makeHand } from './rig';
import { buildWeapon, Assets } from './assets';
import { ATTACKS, READY, newSnap, sampleAttack } from './combat';
import { clamp, groundHeightAt, inBloodAltarArea, inBloodStream, inOrganicPatch, lerp, sstep, SHOTGUN_SCALE, SWORD_SCALE } from './config';
import { collideCircle, rayWorld, ray_sphere } from './world';
import { sfx } from './audio';
import { FX } from './fx';
import { Input } from './input';
import { Creature } from './creature';
import { HOLSTER, buildHolster } from './armorparts';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const RELOAD_DUR = 2.4;

export interface Ctx {
  fx: FX; input: Input; camYaw: number; aimPoint: THREE.Vector3; camPos?: THREE.Vector3; camRight?: THREE.Vector3; camUp?: THREE.Vector3; enemies: Enemy[]; creature: Creature | null; player: Player; time: number;
  hitStop: (t: number) => void; shake: (a: number) => void; camKick: (pitch: number) => void; blastFx: (muzzlePos: THREE.Vector3) => void; dodgeFx?: (pos: THREE.Vector3) => void; msg: (s: string) => void;
}
const angDiff = (a: number, b: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

/** Tunable grip config (hand-bone local fit of weapons to the real skeleton) */
export const GRIP = {
  sword: { along: 0.055, extra: new V3(0, 0, 0), euler: new THREE.Euler(0, 0, 0) },
  // Exact palm-cavity + trigger-aligned pistol grip verified via 3D orthographic overlay (grip_overlay_side.png)
  gun: { wristInGun: new V3(-0.012, 0.0234, -0.0062), pitchDeg: -26, euler: new THREE.Euler(0, 0, 0) },
};

function setupGrips(ch: Character, wmeta: any) {
  void wmeta;
  // Sword: blade along +Z at rest, hilt axis = world Z through the fist
  const w0s = new Q4();
  ch.setupAttach('L', w0s, GRIP.sword.along, GRIP.sword.extra, new Q4().setFromEuler(GRIP.sword.euler));

  // Shotgun canonical frame: +Z = barrel forward, +Y = sights up, +X = gun left, (0,0,0) = pistol grip
  // Exact zero-twist orthonormal Hand.R basis: [axisR (palm=+X), axisU (thumb=+Y), axisF (fingers=+Z)]
  const axisF = ch.restWP.HandR.clone().sub(ch.restWP.ForeArmR).normalize();
  const axisR = new V3().crossVectors(new V3(0, 1, 0), axisF).normalize();
  const axisU = new V3().crossVectors(axisF, axisR).normalize();
  const mHand = new THREE.Matrix4().makeBasis(axisR, axisU, axisF);
  const w0g = new Q4().setFromRotationMatrix(mHand)
    .multiply(new Q4().setFromAxisAngle(new V3(1, 0, 0), GRIP.gun.pitchDeg * Math.PI / 180));
  // Place gun origin at (-wristInGun) in gun frame -> exact palm & trigger-finger fit!
  const holdWorldOff = GRIP.gun.wristInGun.clone().negate().applyQuaternion(w0g);
  ch.setupAttach('R', w0g, 0, holdWorldOff, new Q4().setFromEuler(GRIP.gun.euler));
}

// Sword mounted cleanly diagonally across the upper back (used by Enemy)
const swordHolster = { o: new V3(0.14, 0.20, -0.145), q: aimQ(148, -56, 12) };
// Shotgun stowed SIDEWAYS along lower-back waistline, tucked cleanly INSIDE the cape when running/holstered!
// (Enemy keeps a legacy chest-frame stow; the Player's shotgun is welded to the HIPS frame via HOLSTER — see armorparts.ts)
const gunHolster = { o: new V3(-0.15, -0.27, -0.118), q: aimQ(88, -6, 92) };
const hipHolsterQ = () => new Q4().setFromAxisAngle(new V3(1, 0, 0), HOLSTER.tiltDeg * Math.PI / 180).multiply(aimQ(HOLSTER.az, HOLSTER.el, 0));

export class Player {
  ch: Character; shotgun: THREE.Group; axe: THREE.Group | null = null;
  pos = new V3(0, 0, -12); yaw = 0; vel = new V3(); vy = 0; grounded = true;
  hp = 100; stam = 100; ammo = 8; reserve = 40; dead = false; deadT = 0;
  time = 0; heldT = 0; exhausted = false; stamDelay = 0;
  gunHold = 1; gunTgt = 1; axeHold = 0; axeTgt = 0; manualHolster = false; combatFocusT = 0;
  aiming = false; raise = 0; fireT = 9; cooldown = 0; recoil = 0; fireQueued = false; reloadT = 0; events: { t: number; fn: () => void }[] = [];
  dodgeT = 0; dodgeDir = new V3(); iframes = 0; stagger = 0; landT = 0; lastVL = new V3(); accel = new V3(); turnRate = 0; lastTurnSign = 1;
  sprinting = false; running = false; moveInput = new THREE.Vector2(); stepEvents = 0; lastStepPower = 0; hurtFlash = 0;
  pose: PoseIn; left: HandSpec = makeHand(); right: HandSpec = makeHand(); gunDirC = new V3(0, 0, 1);
  muzzleLocal: THREE.Vector3; forendLocal: THREE.Vector3;
  prevMuzzle = new V3(); hasPrevMuzzle = false;
  private bloodySteps = 0;

  constructor(a: Assets, public ctxRef: () => Ctx) {
    this.ch = new Character(a.soldier.scene, a.smeta, 1, true, a.locomotion);
    this.shotgun = buildWeapon(a, 'Shotgun');
    this.axe = a.axe ? buildWeapon(a, 'Axe') : null;
    this.ch.model.add(this.shotgun);
    if (this.axe) this.ch.model.add(this.axe);
    this.ch.weaponL = this.axe; this.ch.weaponR = this.shotgun;
    setupGrips(this.ch, a.wmeta);
    // Higher up on the shotgun receiver/forend body with palm firmly turned for clean distortion-free reload grip!
    this.ch.setBodyGrip(new V3(0, 0.032, 0.245).multiplyScalar(SHOTGUN_SCALE), 28, -14);
    const mz = a.wmeta.Shotgun.muzzle || [0, 0.08, a.wmeta.Shotgun.zmax];
    const fn = a.wmeta.Shotgun.forend || [0, 0.035, a.wmeta.Shotgun.zmax * 0.72];
    this.muzzleLocal = new V3(mz[0], mz[1] + 0.012, mz[2]).multiplyScalar(SHOTGUN_SCALE);
    this.forendLocal = new V3(fn[0], fn[1], fn[2]).multiplyScalar(SHOTGUN_SCALE);
    this.left.hold = 0; this.left.hBone = 'Chest'; this.left.hOff.copy(swordHolster.o); this.left.hQ.copy(swordHolster.q);
    this.right.hBone = 'Hips'; this.right.hOff.copy(HOLSTER.o); this.right.hQ.copy(hipHolsterQ());
    buildHolster(this.ch);
    this.pose = {
      dt: 0, time: 0, vel: new V3(), accel: new V3(), speed: 0, grounded: true, vy: 0, landT: 0, crouch: 0, dodge: 0,
      turnRate: 0, lean: 0, chestYaw: 0, chestPitch: 0, hipsYaw: 0, stance: 0,
      left: this.left, right: this.right, swingArms: 1, twoHandGun: 0, forendLocal: this.forendLocal,
    };
    this.ch.onStep = (_f, pw) => {
      sfx.footstep(pw, this.sprinting ? 1 : this.running ? 0.65 : 0);
      if (Math.random() < 0.5) sfx.rattle(pw * 0.75);
      this.stepEvents++; this.lastStepPower = pw;
      const c = this.ctxRef();
      // foot world position (update() runs with holder at identity -> rotate/translate manually)
      const fb = this.ch.bones[_f === 'L' ? 'FootL' : 'FootR'], tb = this.ch.bones[_f === 'L' ? 'ToeL' : 'ToeR'];
      const fp = (tb || fb).getWorldPosition(new V3()).applyAxisAngle(new V3(0, 1, 0), this.yaw).add(this.pos);
      const baseFloor = groundHeightAt(fp.x, fp.z);
      fp.y = baseFloor + 0.015;
      const spd = Math.hypot(this.vel.x, this.vel.z);

      const inStream = inBloodStream(fp.x, fp.z);
      const inAltarPool = inBloodAltarArea(fp.x, fp.z);
      const inOrganic = inOrganicPatch(fp.x, fp.z);

      if (inStream || inAltarPool) {
        // Boot splashes into the shallow crimson river / altar blood!
        c.fx.bloodSplash(fp.clone().setY(baseFloor), pw * (0.9 + Math.min(0.6, spd * 0.12)), this.vel, true);
        this.bloodySteps = 10;
      } else if (inOrganic) {
        // Heavy boot squelches into wet fleshy biomass mound, staining soles crimson!
        c.fx.bloodSplash(fp.clone().setY(baseFloor + 0.03), pw * 0.72, this.vel, false);
        this.bloodySteps = Math.max(this.bloodySteps, 7);
      } else {
        c.fx.footDust(fp.clone().setY(baseFloor + 0.03), pw, spd, this.vel);
        if (this.bloodySteps > 0) {
          c.fx.footprintDecal(fp.clone().setY(baseFloor), this.yaw, _f === 'L' ? -1 : 1, this.bloodySteps / 10);
          this.bloodySteps--;
        }
        // occasional metallic spark where steel boot plate / armor edge scrapes the dry stone
        if (Math.random() < (this.sprinting ? 0.34 : this.running ? 0.2 : 0.09)) {
          c.fx.metalSparks(fp.clone().setY(baseFloor + 0.05), this.vel.clone().normalize(), 2 + Math.floor(Math.random() * 3), 0.55 + 0.4 * pw);
        }
      }
    };
    this.ch.holder.position.copy(this.pos);
  }

  sched(t: number, fn: () => void) { this.events.push({ t: this.time + t, fn }); }
  get gunWorldPos() { return this.shotgun.getWorldPosition(new V3()); }
  muzzleWorld() { return this.shotgun.localToWorld(this.muzzleLocal.clone()); }
  barrelDir() { return new V3(0, 0, 1).transformDirection(this.shotgun.matrixWorld); }

  hurt(dmg: number, from: THREE.Vector3): boolean {
    if (this.iframes > 0 || this.dead) return false;
    const c = this.ctxRef();
    this.hp -= dmg; this.hurtFlash = 1; sfx.hurt(); c.shake(1.6); c.hitStop(0.07);
    const d = this.pos.clone().sub(from).setY(0).normalize(); this.vel.addScaledVector(d, 5);
    this.stagger = 0.4; this.iframes = 0.5; c.fx.sparks(this.pos.clone().setY(1.5), d, 12, 0.8);
    if (this.hp <= 0) { this.hp = 0; this.dead = true; this.deadT = 0; }
    return true;
  }

  startReload(ctx: Ctx) {
    this.reloadT = RELOAD_DUR;
    this.gunTgt = 1;
    this.fireQueued = false;
    sfx.reload();
    const spent = clamp(8 - this.ammo, 2, 4);
    for (let i = 0; i < spent; i++) {
      this.sched(0.98 + i * 0.095, () => {
        if (this.dead || this.reloadT <= 0) return;
        const p = this.shotgun.localToWorld(new V3(-0.025, 0.075, 0.14).multiplyScalar(SHOTGUN_SCALE));
        const r = new V3(-0.85 - Math.random() * 0.4, -0.3 - Math.random() * 0.3, 0.12 + (Math.random() - 0.5) * 0.25).transformDirection(this.shotgun.matrixWorld);
        ctx.fx.ejectShell(p, r, new V3(0, 1, 0));
      });
    }
    this.sched(1.00, () => { if (!this.dead && this.reloadT > 0) ctx.shake(0.32); });
    this.sched(1.52, () => { if (!this.dead && this.reloadT > 0) ctx.shake(0.24); });
    this.sched(2.05, () => { if (!this.dead && this.reloadT > 0) ctx.shake(0.16); });
  }

  fire(ctx: Ctx) {
    this.ammo--; this.cooldown = 0.9; this.fireT = 0; this.recoil = 1; this.combatFocusT = 1.65;
    const m = this.muzzleWorld();
    // Shoot strictly straight toward the camera's crosshair ray target (zero gait/carry deflection even while walking or running!)
    const aimDelta = ctx.aimPoint.clone().sub(m);
    const d = aimDelta.lengthSq() > 0.04 ? aimDelta.normalize() : this.barrelDir();
    ctx.fx.muzzleFlash(m, d); ctx.blastFx(m); sfx.shotgun(); ctx.shake(2.25); ctx.camKick(0.092);
    this.sched(0.42, () => {
      const p = this.shotgun.localToWorld(new V3(-0.025, 0.075, 0.14).multiplyScalar(SHOTGUN_SCALE));
      const r = new V3(-1, 0.15, 0.10).transformDirection(this.shotgun.matrixWorld);
      ctx.fx.ejectShell(p, r, new V3(0, 1, 0), ctx.camPos, ctx.camRight, ctx.camUp);
      sfx.equip();
    });
    const up = new V3(0, 1, 0), right = new V3().crossVectors(d, up).normalize(), u2 = new V3().crossVectors(right, d).normalize();
    let hitCreature = false, cHitCount = 0;
    const avgHit = new V3();
    for (let i = 0; i < 9; i++) {
      // Pellet 0 flies dead-straight through the center crosshair; surrounding pellets form a crisp tight pattern
      const ang = (i / 8) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const rad = i === 0 ? 0 : (0.012 + Math.sqrt(Math.random()) * 0.036);
      const dir = d.clone().addScaledVector(right, Math.cos(ang) * rad).addScaledVector(u2, Math.sin(ang) * rad).normalize();
      let bestT = 60, enemy: Enemy | null = null, hitC = false;
      const hp = new V3(), hitN = dir.clone().negate();
      const wh = rayWorld(m, dir, 60); if (wh) bestT = wh.dist;
      for (const e of ctx.enemies) { if (e.dead) continue; for (const [c, r] of e.spheres()) { const t = ray_sphere(m, dir, c, r); if (t > 0 && t < bestT) { bestT = t; enemy = e; } } }
      if (ctx.creature) {
        for (const [c, r] of ctx.creature.spheres()) {
          const t = ray_sphere(m, dir, c, r);
          if (t > 0 && t < bestT) { bestT = t; enemy = null; hitC = true; hitN.copy(m).addScaledVector(dir, t).sub(c).normalize(); }
        }
      }
      hp.copy(m).addScaledVector(dir, bestT);
      ctx.fx.shotTracer(m, hp, i);
      if (hitC) {
        hitCreature = true; cHitCount++; avgHit.add(hp);
        ctx.fx.creatureImpact(hp, dir, hitN, i % 2 === 0 ? 1.05 : 0.72);
      }
      else if (enemy) { const fall = 1 - clamp((bestT - 8) / 24, 0, 0.7); enemy.hurt(11 * fall, dir, 1.2, false, ctx); ctx.fx.ichor(hp, dir.clone().negate().add(new V3(0, 0.3, 0)), 7, 0.7); }
      else if (wh) { ctx.fx.sparks(hp, wh.normal, 4, 0.6); ctx.fx.decal(hp, wh.normal, 0.2); if (i % 3 === 0) ctx.fx.dust(hp, 1, 0.3, 0.3); }
    }
    if (hitCreature && ctx.creature) {
      avgHit.divideScalar(Math.max(1, cHitCount));
      ctx.creature.onHit(avgHit, d);
      sfx.creatureHit(cHitCount);
      ctx.shake(2.65);
      ctx.hitStop(0.026);
    }
  }

  update(dt: number, ctx: Ctx) {
    const inp = ctx.input; this.time += dt; this.cooldown -= dt; this.fireT += dt; this.combatFocusT = Math.max(0, this.combatFocusT - dt); this.stagger -= dt; this.iframes -= dt; this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].t <= this.time) { this.events[i].fn(); this.events.splice(i, 1); }
    if (this.dead) { this.deadT += dt; if (this.deadT > 3.5) this.respawn(ctx); }
    const cy = ctx.camYaw; const fwdC = new V3(Math.sin(cy), 0, Math.cos(cy)), leftC = new V3(Math.cos(cy), 0, -Math.sin(cy));
    const f = this.dead ? 0 : (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0), s = this.dead ? 0 : (inp.down('KeyA') ? 1 : 0) - (inp.down('KeyD') ? 1 : 0);
    const dir = new V3().addScaledVector(fwdC, f).addScaledVector(leftC, s); const moving = dir.lengthSq() > 0.01; if (moving) dir.normalize();
    this.moveInput.set(s, f);

    // ----- stamina & mode -----
    const shiftHeld = inp.down('ShiftLeft') || inp.down('ShiftRight'); this.heldT = shiftHeld ? this.heldT + dt : 0;
    if (this.stam <= 0.5) this.exhausted = true; if (this.stam > 18) this.exhausted = false;
    const busy = this.dodgeT > 0 || this.stagger > 0 || this.dead;
    this.aiming = !this.dead && inp.mouse[2] && this.reloadT <= 0;
    this.running = shiftHeld && moving && !this.exhausted && !this.aiming && !busy && this.grounded;
    this.sprinting = this.running && this.heldT > 0.9 && f > 0;
    if (this.sprinting) { this.stam -= 9 * dt; this.stamDelay = 0.7; } else if (this.running) { this.stam -= 3 * dt; this.stamDelay = 0.7; }
    this.stamDelay -= dt; if (this.stamDelay <= 0) this.stam = Math.min(100, this.stam + (busy ? 10 : 22) * dt);

    // ----- equip / holster shotgun (2 / X) & Machado do Caos (1 / Q) -----
    if (inp.pressed('Digit1') || inp.pressed('KeyQ')) {
      this.axeTgt = this.axeTgt > 0.5 ? 0 : 1;
      sfx.equip();
    }
    this.axeHold += clamp(this.axeTgt - this.axeHold, -dt * 3.4, dt * 4.2);
    if (inp.pressed('Digit2') || inp.pressed('KeyX')) this.manualHolster = !this.manualHolster;
    if (this.aiming || inp.shootClick || inp.pressed('KeyR')) this.manualHolster = false;
    const autoStow = (this.running || this.sprinting) && !this.aiming && this.fireT > 0.7 && !this.fireQueued && this.reloadT <= 0;
    this.gunTgt = (this.manualHolster || autoStow) ? 0 : 1;
    const gh0 = this.gunHold;
    this.gunHold += clamp(this.gunTgt - this.gunHold, -dt * 3.4, dt * 4.8);
    if ((gh0 === 1) !== (this.gunHold === 1) && (this.gunHold === 0 || gh0 === 0 || this.gunHold === 1 || gh0 === 1)) sfx.equip();

    // ----- dodge -----
    if (inp.shiftTap && !this.dead && this.grounded && this.dodgeT <= 0 && this.stagger <= 0 && this.stam >= 18) {
      this.stam -= 18; this.stamDelay = 0.9; this.dodgeT = 0.58; this.iframes = Math.max(this.iframes, 0.38);
      this.dodgeDir.copy(moving ? dir : new V3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)));
      sfx.dodge(); ctx.fx.dodgeDust(this.pos, this.dodgeDir, 1.35); ctx.dodgeFx?.(this.pos);
    }

    // ----- shotgun requests (only fire on clean click, never when dragging 360 camera!) -----
    if (inp.shootClick && !this.dead) { this.fireQueued = true; if (this.gunHold < 0.8) this.gunTgt = 1; this.fireQ = this.time; }
    if (this.fireQueued && this.time - (this.fireQ || 0) > 1.7) this.fireQueued = false;
    if (inp.pressed('KeyR') && this.reloadT <= 0 && this.ammo < 8 && this.reserve > 0 && !this.dead) { this.startReload(ctx); }
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { const n = Math.min(8 - this.ammo, this.reserve); this.ammo += n; this.reserve -= n; } }
    const raiseT = (this.aiming || this.fireT < 1.05 || this.fireQueued) && this.reloadT <= 0 && this.gunHold > 0.7 ? 1 : 0;
    // Fast crisp aim raise when firing or aiming so arm & shotgun align straight onto target without sluggish lag
    this.raise += clamp(raiseT - this.raise, -dt * 2.2, dt * 8.5);
    if (this.fireQueued && this.raise > 0.94 && this.cooldown <= 0 && this.reloadT <= 0 && this.gunHold > 0.92) {
      this.fireQueued = false;
      if (this.ammo > 0) this.fire(ctx); else { sfx.empty(); if (this.reserve > 0) { this.startReload(ctx); } else ctx.msg('Sem munição'); }
    }
    this.recoil = Math.max(0, this.recoil - dt * 3.1);

    // ----- jump -----
    if (inp.pressed('Space') && this.grounded && !busy && this.landT < 0.5 && this.stam >= 8) { this.vy = 6.9; this.grounded = false; this.stam -= 8; this.stamDelay = 0.8; sfx.jump(); }
    // ----- facing & movement (ZERO jitter, ZERO 180° flicker, ZERO sideways sliding in free-roam!) -----
    const fireFace = this.fireT < 0.65 || this.fireQueued;
    const strafeLock = this.aiming || fireFace;
    let turnBrake = 1;
    if (!this.dead && this.dodgeT <= 0) {
      let tg = this.yaw, lam = 0;
      if (strafeLock) {
        tg = cy; lam = 11.0;
      } else if (moving) {
        tg = Math.atan2(dir.x, dir.z);
        lam = this.sprinting ? 7.5 : this.running ? 9.5 : 11.5;
      }
      if (lam > 0) {
        let dy = angDiff(this.yaw, tg);
        // Consistent tie-breaker right around 180° (W -> S) so character NEVER oscillates left/right!
        if (Math.abs(dy) > 2.95) dy = Math.abs(dy) * this.lastTurnSign;
        else if (Math.abs(dy) > 0.12) this.lastTurnSign = Math.sign(dy);
        if (!strafeLock && moving) turnBrake = lerp(1, 0.42, clamp((Math.abs(dy) - 0.55) / 2.2, 0, 1));
        const step = dy * (1 - Math.exp(-lam * dt));
        this.yaw += step;
        const instRate = clamp(step / Math.max(dt, 1e-3), -5, 5);
        this.turnRate += (instRate - this.turnRate) * (1 - Math.exp(-8 * dt));
      } else {
        this.turnRate *= Math.exp(-10 * dt);
      }
    } else this.turnRate *= Math.exp(-10 * dt);

    // ----- velocity steering (explosive athletic sprint + grounded boot sink in blood & flesh) -----
    let top = 1.55; if (this.sprinting) top = 5.95; else if (this.running) top = 3.75; if (this.aiming) top = 1.55;
    if (this.landT > 0.5) top *= 0.4; if (this.stagger > 0 || this.dead) top = 0;
    if (this.dodgeT > 0) {
      this.dodgeT -= dt; const u = 1 - this.dodgeT / 0.58; const sp = lerp(9.5, 1.5, sstep(0, 1, u));
      this.vel.copy(this.dodgeDir).multiplyScalar(sp);
      if (this.dodgeT > 0.14) ctx.fx.dodgeDust(this.pos, this.dodgeDir, clamp(0.62 * dt * 60, 0.22, 0.85));
    } else if (!strafeLock && this.grounded) {
      // Free-roam: always steer velocity strictly along character's facing boots -> ZERO sideways skating!
      const curSp = Math.hypot(this.vel.x, this.vel.z);
      const wantSp = moving ? top * turnBrake : 0;
      const rate = wantSp > curSp ? (this.sprinting ? 8.8 : 10.5) : 14.5;
      const nextSp = curSp + clamp(wantSp - curSp, -rate * dt, rate * dt);
      this.vel.set(Math.sin(this.yaw) * nextSp, 0, Math.cos(this.yaw) * nextSp);
    } else {
      const want = moving ? dir.clone().multiplyScalar(top) : new V3();
      const delta = want.clone().sub(this.vel).setY(0); const len = delta.length(); const rate = this.grounded ? (want.length() > this.vel.length() ? 10 : 13) : 2.2;
      if (len > 1e-5) this.vel.addScaledVector(delta, Math.min(1, (rate * dt) / len));
    }

    // ----- integrate / collide -----
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    const sinkStream = inBloodStream(this.pos.x, this.pos.z) ? 0.088 : inBloodAltarArea(this.pos.x, this.pos.z) ? 0.042 : 0;
    const sinkOrg = inOrganicPatch(this.pos.x, this.pos.z) ? 0.056 : 0;
    const flY = groundHeightAt(this.pos.x, this.pos.z) - Math.max(sinkStream, sinkOrg);
    if (!this.grounded) { this.vy -= 24 * dt; this.pos.y += this.vy * dt; if (this.pos.y <= flY) { this.pos.y = flY; const imp = -this.vy; this.vy = 0; this.grounded = true; this.landT = clamp(imp / 9, 0.4, 1); sfx.land(this.landT); ctx.shake(1.1 * this.landT); ctx.fx.dust(this.pos.clone(), 9, 1.9, 0.75); ctx.camKick(-0.03 * this.landT); ctx.fx.decal(this.pos.clone(), new V3(0, 1, 0), 0.7); this.stepEvents += 2; } }
    else { this.pos.y = lerp(this.pos.y, flY, 1 - Math.exp(-18 * dt)); }
    this.landT = Math.max(0, this.landT - dt * 1.9);
    collideCircle(this.pos, 0.75);
    for (const e of ctx.enemies) { if (e.dead) continue; const d = this.pos.clone().sub(e.pos).setY(0); const l = d.length(), r = 0.75 + 0.8 * e.size; if (l < r && l > 1e-4) this.pos.addScaledVector(d, (r - l) / l * 0.8); }
    if (ctx.creature) {
      for (const [c, rad] of ctx.creature.spheres()) {
        const d = this.pos.clone().sub(c).setY(0); const l = d.length(), r = 0.78 + rad;
        if (l < r && l > 1e-4) this.pos.addScaledVector(d, (r - l) / l * 0.85);
      }
    }

    // Sync holder yaw immediately so gunDirC uses current frame's orientation (no 1-frame aim lag!)
    this.ch.holder.position.copy(this.pos);
    this.ch.holder.rotation.set(0, this.yaw, 0);
    this.ch.holder.updateMatrix();

    // ----- pose build -----
    const p = this.pose; p.dt = dt; p.time = this.time; const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    const vl = new V3(this.vel.x * cs - this.vel.z * sn, 0, this.vel.x * sn + this.vel.z * cs);
    p.vel.copy(vl); p.speed = Math.hypot(this.vel.x, this.vel.z);
    const acc = vl.clone().sub(this.lastVL).divideScalar(Math.max(dt, 1e-3)); this.lastVL.copy(vl); this.accel.lerp(acc, 1 - Math.exp(-10 * dt)); p.accel.copy(this.accel);
    p.grounded = this.grounded; p.vy = this.vy; p.landT = this.landT; p.crouch = this.stagger > 0 ? 0.05 : 0; p.dodge = this.dodgeT > 0 ? Math.sin(Math.min(1, (1 - this.dodgeT / 0.58) * 1.0) * Math.PI) : 0;
    p.turnRate = this.turnRate; p.stance = 0;

    // Smooth eased aim/shoot pose weight (reaches 1.00 cleanly by raise=0.90 so ZERO carry twist remains when shooting!)
    const ap = sstep(0, 0.90, this.raise);
    const rg = this.ch; const gp = this.gunWorldPos;
    const toAim = ctx.aimPoint.clone().sub(gp).normalize();
    const dirM = toAim.applyQuaternion(rg.holder.quaternion.clone().invert()); const dirC = dirM.applyQuaternion(rg.chestQ.clone().invert());
    this.gunDirC.lerp(dirC, 1 - Math.exp(-(strafeLock ? 40 : 18) * dt));
    const aimElev = Math.asin(clamp(this.gunDirC.y, -0.7, 0.7));

    p.aiming = strafeLock;
    p.lean = -ap * 0.035;
    const stag = this.stagger > 0 ? Math.sin(clamp(this.stagger / 0.4, 0, 1) * Math.PI) : 0;
    // Heroic firing silhouette: bladed hips, right shoulder pushed forward, slight side lean, head locked onto aim/shot direction!
    p.hipsYaw = ap * 0.19;
    p.chestYaw = ap * 0.28;
    p.chestRoll = ap * 0.095;
    p.chestPitch = -stag * 0.45 - ap * 0.035 - this.recoil * 0.12;
    p.headYaw = -ap * 0.42;
    p.headPitch = clamp(-aimElev * 0.65, -0.45, 0.45) * ap;
    p.swingArms = 1;
    const deadK = this.dead ? 1 : 0; p.crouch += deadK * 0.25;

    // Left arm: Machado do Caos (1 / Q) quando sacado, ou livre/guardado nas costas
    this.left.hold = this.axe ? this.axeHold : 0;
    this.left.off.set(0.18, -0.14, 0.26);
    this.left.q.copy(aimQ(-12, 18, -22));

    // ----- shotgun hand: ONE-HANDED relaxed heavy low carry -> straight camera-locked extended-arm firing stance! -----
    const heave = Math.sin(this.time * 1.45) * 0.012 + Math.sin(this.time * 2.9) * 0.003;
    const walkSway = Math.sin(this.ch.phase * Math.PI * 2) * 0.018 * clamp(p.speed / 2.2, 0, 1) * (1 - ap);
    const carryO = new V3(
      -0.075 + (this.sprinting ? 0.02 : 0),
      -0.385 + heave + (this.sprinting ? 0.03 : 0),
      0.085 + walkSway + (this.sprinting ? 0.04 : 0),
    );
    const aimO = new V3(-0.01, -0.025, 0.34);
    const o = carryO.lerp(aimO, ap);
    const carryQ = aimQ(this.sprinting ? 4 : -5, (this.sprinting ? -34 : -42) + heave * 210, 2);
    const rq = carryQ.slerp(dirQ(this.gunDirC, 0), ap);
    o.z -= this.recoil * 0.085; o.y += this.recoil * 0.022;
    rq.premultiply(new Q4().setFromAxisAngle(new V3(1, 0, 0), -this.recoil * 0.26));

    // ----- CINEMATIC ONE-HANDED RELOAD (2.4s, anatomical right-shoulder alignment -> ZERO arm distortion, higher firm body grip!) -----
    this.right.gripAlt = 0;
    this.right.free = 0;
    if (this.reloadT > 0) {
      const u = clamp(1 - this.reloadT / RELOAD_DUR, 0, 1);
      const baseO = o.clone(), baseQ = rq.clone();
      // Kept cleanly along the right shoulder line (x = -0.09..-0.13) with moderate anatomical roll (-8..-24 deg) so arm NEVER twists!
      const shO = new V3(-0.10, -0.08, 0.23), shQ = aimQ(10, 22, -10);
      const catchBodyO = new V3(-0.10, -0.06, 0.25), catchBodyQ = aimQ(8, 30, -14);
      const pullDownO = new V3(-0.12, -0.25, 0.22), pullDownQ = aimQ(6, -14, -24);
      const rackUpO = new V3(-0.10, -0.07, 0.25), rackUpQ = aimQ(8, 26, -12);
      const gripCatchO = new V3(-0.09, -0.12, 0.23), gripCatchQ = aimQ(4, 4, -2);

      if (u < 0.18) {
        // Phase 1: Bring shotgun smoothly up near right shoulder
        const t = sstep(0, 0.18, u);
        o.copy(baseO).lerp(shO, t);
        rq.copy(baseQ).slerp(shQ, t);
      } else if (u < 0.33) {
        // Phase 2: Gentle one-handed upward toss & palm turns firmly higher up onto receiver/body
        const t = (u - 0.18) / 0.15;
        const arc = Math.sin(t * Math.PI);
        o.copy(shO).lerp(catchBodyO, sstep(0, 1, t));
        o.y += arc * 0.085; o.z += arc * 0.02;
        rq.copy(shQ).slerp(catchBodyQ, sstep(0, 1, t));
        this.right.free = arc * 0.85;
        this.right.gripAlt = sstep(0.22, 0.31, u);
      } else if (u < 0.58) {
        // Phase 3: Heavy downward pull holding firmly higher on the shotgun, dumping spent shells
        const t = sstep(0.33, 0.47, u);
        o.copy(catchBodyO).lerp(pullDownO, t);
        if (u > 0.46) o.y += Math.sin((u - 0.46) * 54) * 0.010 * (1 - (u - 0.46) / 0.12);
        rq.copy(catchBodyQ).slerp(pullDownQ, t);
        this.right.gripAlt = 1;
      } else if (u < 0.74) {
        // Phase 4: Crisp upward chamber rack snap
        const t = sstep(0.58, 0.71, u);
        o.copy(pullDownO).lerp(rackUpO, t);
        rq.copy(pullDownQ).slerp(rackUpQ, t);
        this.right.gripAlt = 1;
      } else if (u < 0.87) {
        // Phase 5: Smooth micro-toss releasing upper body & catching firmly back onto pistol grip
        const t = (u - 0.74) / 0.13;
        const arc = Math.sin(t * Math.PI);
        o.copy(rackUpO).lerp(gripCatchO, sstep(0, 1, t));
        o.y += arc * 0.062;
        rq.copy(rackUpQ).slerp(gripCatchQ, sstep(0, 1, t));
        this.right.free = arc * 0.68;
        this.right.gripAlt = 1 - sstep(0.77, 0.85, u);
      } else {
        // Phase 6: Cushion the grip catch and settle naturally back to carry/aim pose
        const t = sstep(0.87, 1.0, u);
        const cushion = Math.sin(clamp((u - 0.87) / 0.06, 0, 1) * Math.PI) * -0.020;
        o.copy(gripCatchO).lerp(baseO, t);
        o.y += cushion;
        rq.copy(gripCatchQ).slerp(baseQ, t);
      }

      // Natural upper-body & head follow-through watching the shotgun in his hand
      const relW = Math.sin(u * Math.PI);
      const pullPulse = u > 0.33 && u < 0.62 ? Math.sin(clamp((u - 0.33) / 0.29, 0, 1) * Math.PI) : 0;
      p.chestYaw += relW * 0.14;
      p.chestPitch += relW * 0.06 + pullPulse * 0.065;
      p.chestRoll = (p.chestRoll || 0) - relW * 0.055;
      p.headYaw = (p.headYaw || 0) - relW * 0.24;
      p.headPitch = (p.headPitch || 0) + relW * 0.14 + pullPulse * 0.06;
    }

    this.right.off.copy(o); this.right.q.copy(rq); this.right.hold = this.gunHold;
    p.twoHandGun = 0;
    p.forendLocal = this.forendLocal;
    this.ch.holder.position.copy(this.pos); this.ch.holder.rotation.y = this.yaw;
    if (this.dead) { const u = clamp(this.deadT / 1.2, 0, 1); this.ch.holder.rotateX(-u * 1.35); this.ch.holder.position.y += u * 0.5; }
    this.ch.update(p);

    // Realistic gunsmoke ribbon tracking exact 3D shotgun muzzle trajectory
    this.shotgun.updateMatrixWorld(true);
    const curM = this.muzzleWorld();
    if (!this.hasPrevMuzzle) { this.prevMuzzle.copy(curM); this.hasPrevMuzzle = true; }
    if (this.fireT < 5.5) {
      const heat = clamp(1 - this.fireT / 5.5, 0, 1);
      ctx.fx.smokeTrail(this.prevMuzzle, curM, this.barrelDir(), dt, heat);
    }
    this.prevMuzzle.copy(curM);

    // Subtle warm steam rising from glowing helmet visor grille & heated chestplate armor
    if (!this.dead && this.ch.bones.Head && this.ch.bones.Chest) {
      const headB = this.ch.bones.Head, chestB = this.ch.bones.Chest;
      const headQ = headB.getWorldQuaternion(new Q4()).multiply(this.ch.restWQ.Head.clone().invert());
      const headFwd = new V3(0, 0, 1).applyQuaternion(headQ).normalize();
      const visorPos = headB.getWorldPosition(new V3()).addScaledVector(headFwd, 0.14).add(new V3(0, 0.09, 0));
      const chestQ = chestB.getWorldQuaternion(new Q4()).multiply(this.ch.restWQ.Chest.clone().invert());
      const chestFwd = new V3(0, 0, 1).applyQuaternion(chestQ).normalize();
      const chestPos = chestB.getWorldPosition(new V3()).addScaledVector(chestFwd, 0.19).add(new V3(0, 0.08, 0));
      ctx.fx.armorSteam(visorPos, headFwd, chestPos, chestFwd, this.vel, this.time, dt);
    }

    if (this.dodgeT > 0 && Math.random() < 0.5) ctx.fx.dust(this.pos.clone(), 1, 0.6, 0.45);
  }
  fireQ = 0;

  respawn(ctx: Ctx) { this.dead = false; this.hp = 100; this.stam = 100; this.ammo = 8; this.reserve = 40; this.pos.set(0, 0, -12); this.vel.set(0, 0, 0); this.ch.holder.rotation.x = 0; ctx.msg('Renascido'); this.iframes = 1.5; }
}

export class Enemy {
  ch: Character; sword: THREE.Group; pos: THREE.Vector3; yaw = 0; vel = new V3(); hp = 180; maxHp = 180; poise = 60;
  state: 'idle' | 'chase' | 'attack' | 'stagger' | 'dead' = 'idle'; t = 0; dead = false; deadT = 0; size: number; cool = 1.5; hitDone = false;
  snap = newSnap(); cur = newSnap(); left = makeHand(); right = makeHand(); pose: PoseIn; lastVL = new V3(); accel = new V3(); turn = 0; home: THREE.Vector3; aggro = false; flash = 0; phaseT = Math.random() * 6;
  constructor(a: Assets, pos: THREE.Vector3, size = 1.12, mat: THREE.Material) {
    const scene = skClone(a.soldier.scene);
    scene.traverse((o: any) => { if (o.isMesh) o.material = mat; });
    this.size = size; this.pos = pos.clone(); this.home = pos.clone();
    this.ch = new Character(scene, a.smeta, size, false);
    this.ch.setLOD(2); // start distant enemies at LOD2 for fast startup & compile
    this.sword = buildWeapon(a, 'Sword', 1); this.ch.model.add(this.sword); this.ch.weaponL = this.sword; this.ch.weaponR = null;
    setupGrips(this.ch, a.wmeta);
    this.left.hOff.copy(swordHolster.o); this.left.hQ.copy(swordHolster.q); this.left.hold = 1; this.right.hold = 0; this.right.hOff.copy(gunHolster.o); this.right.hQ.copy(gunHolster.q);
    this.cur.o.set(READY.o[0], READY.o[1], READY.o[2]); this.cur.q.copy(aimQ(READY.az, READY.el, 0));
    this.pose = { dt: 0, time: 0, vel: new V3(), accel: new V3(), speed: 0, grounded: true, vy: 0, landT: 0, crouch: 0.02, dodge: 0, turnRate: 0, lean: 0, chestYaw: 0, chestPitch: 0, hipsYaw: 0, stance: 0, left: this.left, right: this.right, swingArms: 1 };
    this.yaw = Math.PI;
  }
  spheres(): [THREE.Vector3, number][] {
    const s = this.size; const p = this.pos;
    return [[new V3(p.x, p.y + 1.45 * s, p.z), 0.85 * s], [new V3(p.x, p.y + 0.7 * s, p.z), 0.65 * s], [new V3(p.x, p.y + 2.35 * s, p.z), 0.5 * s]];
  }
  hurt(dmg: number, dir: THREE.Vector3, knock: number, heavy: boolean, ctx: Ctx) {
    if (this.dead) return; this.hp -= dmg; this.poise -= dmg * (heavy ? 1.6 : 1); this.aggro = true; this.flash = 1;
    this.vel.addScaledVector(dir, knock * (heavy ? 1.1 : 0.35));
    if (this.state === 'idle') this.state = 'chase';
    if (this.poise <= 0 || (heavy && dmg > 30)) { this.state = 'stagger'; this.t = 0; this.poise = 60; this.hitDone = true; }
    if (this.hp <= 0) { this.dead = true; this.state = 'dead'; this.deadT = 0; sfx.growl(); ctx.msg('Aberração destruída'); (ctx.player as any).kills = ((ctx.player as any).kills || 0) + 1; }
  }
  update(dt: number, ctx: Ctx, camPos: THREE.Vector3, lodBias = 0.5) {
    const pl = ctx.player; this.t += dt; this.cool -= dt; this.flash = Math.max(0, this.flash - dt * 4);
    const toP = pl.pos.clone().sub(this.pos).setY(0); const dist = toP.length(); const dirP = dist > 1e-3 ? toP.clone().divideScalar(dist) : new V3(0, 0, 1);
    let top = 0; let chestYaw = 0, chestPitch = 0, hipsYaw = 0, stance = 0;
    if (this.state === 'dead') {
      this.deadT += dt; if (this.deadT > 7) this.respawn(ctx);
    } else {
      if (this.state === 'idle' && (dist < 16 || this.aggro) && !pl.dead) this.state = 'chase';
      if (pl.dead && this.state === 'chase') this.state = 'idle';
      if (this.state === 'chase') {
        top = 2.0; const want = Math.atan2(dirP.x, dirP.z); this.yaw += clamp(angDiff(this.yaw, want), -dt * 2.2, dt * 2.2);
        if (dist < 3.1 && this.cool <= 0) { this.state = 'attack'; this.t = 0; this.hitDone = false; this.snap.o.copy(this.cur.o); this.snap.q.copy(this.cur.q); this.snap.yaw = this.snap.pitch = this.snap.hyaw = 0; sfx.growl(); }
      } else if (this.state === 'attack') {
        const A = ATTACKS.overhead, TS = 1.4; const tt = this.t;
        if (tt < A.hit[0] * TS) this.yaw += clamp(angDiff(this.yaw, Math.atan2(dirP.x, dirP.z)), -dt * 2.5, dt * 2.5);
        sampleAttack(A, tt, this.snap, this.cur, TS); chestYaw = this.cur.yaw; chestPitch = this.cur.pitch; hipsYaw = this.cur.hyaw; stance = 1;
        const lt = A.lungeT; if (tt / TS >= lt[0] && tt / TS <= lt[1]) top = 3.0;
        if (!this.hitDone && tt / TS >= A.hit[0] && tt / TS <= A.hit[1]) {
          const tip = this.sword.localToWorld(new V3(0, 0, 0.6)); const tp = this.sword.localToWorld(new V3(0, 0, 0.3));
          for (const q of [tip, tp]) if (q.distanceTo(pl.pos.clone().setY(1.2)) < 1.6) { this.hitDone = true; if (pl.hurt(24, this.pos)) { ctx.fx.sparks(q, new V3(0, 0.5, 0), 14, 1); sfx.swordHit(1.1); } break; }
          if (tt / TS > A.hit[0] + 0.02 && !this.hitDone && tip.y < 0.35) { this.hitDone = true; ctx.fx.sparks(tip.clone().setY(0.03), new V3(0, 1, 0), 22, 1.3); ctx.fx.dust(tip, 8, 1.8, 0.8); sfx.land(0.5); ctx.shake(0.5); }
        }
        if (tt >= A.dur * TS) { this.state = 'chase'; this.cool = 1.2 + Math.random() * 1.2; }
      } else if (this.state === 'stagger') {
        chestPitch = -0.4 * Math.sin(clamp(this.t / 0.6, 0, 1) * Math.PI); top = 0; if (this.t > 0.6) { this.state = 'chase'; this.cool = 0.8; }
      }
      if (this.state !== 'attack') { const k = 1 - Math.exp(-6 * dt); this.cur.o.lerp(new V3(READY.o[0], READY.o[1], READY.o[2]), k); this.cur.q.slerp(aimQ(READY.az, READY.el, 0), k); this.cur.yaw *= 1 - k; this.cur.pitch *= 1 - k; }
    }
    const fwd = new V3(Math.sin(this.yaw), 0, Math.cos(this.yaw)), want = this.state === 'attack' || this.state === 'chase' ? fwd.multiplyScalar(top) : new V3();
    const d = want.clone().sub(this.vel); const l = d.length(); if (l > 1e-5) this.vel.addScaledVector(d, Math.min(1, (6 * dt) / l));
    this.pos.addScaledVector(this.vel, dt); collideCircle(this.pos, 0.8 * this.size);
    for (const e of ctx.enemies) if (e !== this && !e.dead) { const dd = this.pos.clone().sub(e.pos).setY(0); const ll = dd.length(), r = 1.6 * this.size; if (ll < r && ll > 1e-4) this.pos.addScaledVector(dd, (r - ll) / ll * 0.5); }
    if (!pl.dead) { const dd = this.pos.clone().sub(pl.pos).setY(0); const ll = dd.length(), r = 0.75 + 0.8 * this.size; if (ll < r && ll > 1e-4) this.pos.addScaledVector(dd, (r - ll) / ll); }
    const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw); const vl = new V3(this.vel.x * cs - this.vel.z * sn, 0, this.vel.x * sn + this.vel.z * cs);
    const acc = vl.clone().sub(this.lastVL).divideScalar(Math.max(dt, 1e-3)); this.lastVL.copy(vl); this.accel.lerp(acc, 1 - Math.exp(-8 * dt));
    const p = this.pose; p.dt = dt; p.time += dt; p.vel.copy(vl); p.speed = Math.hypot(this.vel.x, this.vel.z); p.accel.copy(this.accel);
    p.chestYaw = chestYaw; p.chestPitch = chestPitch; p.hipsYaw = hipsYaw; p.stance = stance; p.crouch = 0.03 + (this.state === 'stagger' ? 0.05 : 0);
    this.left.off.copy(this.cur.o); this.left.q.copy(this.cur.q);
    this.ch.holder.position.copy(this.pos); this.ch.holder.rotation.set(0, this.yaw, 0);
    if (this.state === 'dead') { const u = clamp(this.deadT / 1.3, 0, 1); const e = u * u * (3 - 2 * u); this.ch.holder.rotateX(-e * 1.5); this.ch.holder.position.y += e * 0.55 * this.size; this.ch.holder.position.z += Math.cos(this.yaw) * 0 ; }
    this.ch.setLodByDistance(camPos.distanceTo(this.pos), lodBias);
    if (this.state !== 'dead' || this.deadT < 1.5) this.ch.update(p);
  }
  respawn(ctx: Ctx) {
    this.dead = false; this.state = 'idle'; this.hp = this.maxHp; this.poise = 60; this.aggro = false;
    const a = Math.random() * Math.PI * 2, r = 14 + Math.random() * 10; this.pos.set(Math.sin(a) * r, 0, Math.cos(a) * r + 5); this.ch.holder.rotation.x = 0; this.cool = 2; void ctx;
  }
}
export { SWORD_SCALE };
