import * as THREE from 'three';
import { clone as skClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Character, HandSpec, PoseIn, aimQ, dirQ, makeHand } from './rig';
import { buildWeapon, Assets } from './assets';
import { ATTACKS, LIGHT_CHAIN, READY, PoseSnap, newSnap, sampleAttack, Attack } from './combat';
import { clamp, lerp, sstep, SHOTGUN_SCALE, SWORD_SCALE } from './config';
import { collideCircle, rayWorld, ray_sphere } from './world';
import { sfx } from './audio';
import { FX } from './fx';
import { Input } from './input';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;

export interface Ctx {
  fx: FX; input: Input; camYaw: number; aimPoint: THREE.Vector3; enemies: Enemy[]; player: Player; time: number;
  hitStop: (t: number) => void; shake: (a: number) => void; camKick: (pitch: number) => void; msg: (s: string) => void;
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

// Sword mounted cleanly diagonally across the upper back (outside backplate, clear of cape!)
const swordHolster = { o: new V3(0.14, 0.20, -0.145), q: aimQ(148, -56, 12) };
const gunHolster = { o: new V3(-0.26, -0.28, -0.05), q: aimQ(-172, -64, 0) };

export class Player {
  ch: Character; sword: THREE.Group; shotgun: THREE.Group;
  pos = new V3(0, 0, -9); yaw = 0; vel = new V3(); vy = 0; grounded = true;
  hp = 100; stam = 100; ammo = 8; reserve = 40; dead = false; deadT = 0;
  time = 0; heldT = 0; exhausted = false; stamDelay = 0;
  swordHold = 0; gunHold = 1; swordTgt = 0; gunTgt = 1; // Espada começa nas costas; escopeta nas mãos!
  atk: Attack | null = null; atkT = 0; chainIdx = -1; lastEnd = -9; buffer: { kind: 'light' | 'heavy'; t: number } | null = null;
  hitSet = new Set<Enemy>(); snap: PoseSnap = newSnap(); cur: PoseSnap = newSnap(); faceYaw = 0; swung = false; impacted = false; floorHit = false;
  prevPts: THREE.Vector3[] = []; stanceV = 0; atkTurn = 0;
  aiming = false; raise = 0; fireT = 9; cooldown = 0; recoil = 0; fireQueued = false; reloadT = 0; events: { t: number; fn: () => void }[] = [];
  dodgeT = 0; dodgeDir = new V3(); iframes = 0; stagger = 0; landT = 0; lastVL = new V3(); accel = new V3(); turnRate = 0;
  sprinting = false; running = false; moveInput = new THREE.Vector2(); stepEvents = 0; lastStepPower = 0; hurtFlash = 0;
  pose: PoseIn; left: HandSpec = makeHand(); right: HandSpec = makeHand(); gunDirC = new V3(0, 0, 1);
  debugAttack: { id: string; t: number } | null = null; chainStep = 0;
  muzzleLocal: THREE.Vector3; forendLocal: THREE.Vector3; tipZ: number;

  constructor(a: Assets, public ctxRef: () => Ctx) {
    this.ch = new Character(a.soldier.scene, a.smeta, 1, true, a.locomotion);
    this.sword = buildWeapon(a, 'Sword'); this.shotgun = buildWeapon(a, 'Shotgun');
    this.ch.model.add(this.sword, this.shotgun); this.ch.weaponL = this.sword; this.ch.weaponR = this.shotgun;
    setupGrips(this.ch, a.wmeta);
    const mz = a.wmeta.Shotgun.muzzle || [0, 0.08, a.wmeta.Shotgun.zmax];
    const fn = a.wmeta.Shotgun.forend || [0, 0.035, a.wmeta.Shotgun.zmax * 0.72];
    this.muzzleLocal = new V3(mz[0], mz[1] + 0.012, mz[2]).multiplyScalar(SHOTGUN_SCALE);
    this.forendLocal = new V3(fn[0], fn[1], fn[2]).multiplyScalar(SHOTGUN_SCALE);
    this.tipZ = a.wmeta.Sword.zmax * SWORD_SCALE;
    this.left.hOff.copy(swordHolster.o); this.left.hQ.copy(swordHolster.q); this.right.hOff.copy(gunHolster.o); this.right.hQ.copy(gunHolster.q);
    this.cur.o.set(READY.o[0], READY.o[1], READY.o[2]); this.cur.q.copy(aimQ(READY.az, READY.el, READY.roll));
    this.pose = {
      dt: 0, time: 0, vel: new V3(), accel: new V3(), speed: 0, grounded: true, vy: 0, landT: 0, crouch: 0, dodge: 0,
      turnRate: 0, lean: 0, chestYaw: 0, chestPitch: 0, hipsYaw: 0, stance: 0,
      left: this.left, right: this.right, swingArms: 1, twoHandGun: 1, forendLocal: this.forendLocal,
    };
    this.ch.onStep = (_f, pw) => {
      sfx.footstep(pw, this.sprinting ? 1 : this.running ? 0.65 : 0);
      if (Math.random() < 0.45) sfx.rattle(pw * 0.7);
      this.stepEvents++; this.lastStepPower = pw;
      const c = this.ctxRef();
      if (pw > 0.75) c.fx.dust(this.pos.clone(), 2, 0.5, 0.35);
    };
    this.ch.holder.position.copy(this.pos);
  }

  sched(t: number, fn: () => void) { this.events.push({ t: this.time + t, fn }); }
  get gunWorldPos() { return this.shotgun.getWorldPosition(new V3()); }
  muzzleWorld() { return this.shotgun.localToWorld(this.muzzleLocal.clone()); }
  barrelDir() { return new V3(0, 0, 1).transformDirection(this.shotgun.matrixWorld); }
  tipWorld(z = 1) { return this.sword.localToWorld(new V3(0, 0, this.tipZ * z)); }

  hurt(dmg: number, from: THREE.Vector3): boolean {
    if (this.iframes > 0 || this.dead) return false;
    const c = this.ctxRef();
    this.hp -= dmg; this.hurtFlash = 1; sfx.hurt(); c.shake(1.6); c.hitStop(0.07);
    const d = this.pos.clone().sub(from).setY(0).normalize(); this.vel.addScaledVector(d, 5);
    this.stagger = 0.4; this.atk = null; this.iframes = 0.5; c.fx.sparks(this.pos.clone().setY(1.5), d, 12, 0.8);
    if (this.hp <= 0) { this.hp = 0; this.dead = true; this.deadT = 0; }
    return true;
  }

  startAttack(kind: 'light' | 'heavy', f: number, s: number, dir: THREE.Vector3, ctx: Ctx) {
    const chainActive = this.atk ? true : this.time - this.lastEnd < 0.8 && this.chainIdx >= 0;
    let id = 'light1'; let idx = 0;
    if (kind === 'light') {
      if (chainActive) { idx = (this.chainIdx + 1) % 4; id = LIGHT_CHAIN[idx]; }
      else if (this.sprinting) { id = 'running'; idx = 0; }
      else if (f > 0) { id = 'vertical'; idx = 0; } else if (f < 0) { id = 'upward'; idx = 0; }
      else if (s > 0) { id = 'diagL'; idx = 0; } else if (s < 0) { id = 'diagR'; idx = 0; }
    } else {
      if (chainActive) { idx = clamp(this.chainIdx + 1, 2, 3); id = LIGHT_CHAIN[idx]; } else { id = 'heavyH'; idx = 1; }
    }
    const a = ATTACKS[id];
    if (this.stam < a.stam * 0.4) { ctx.msg('Sem fôlego'); sfx.empty(); this.buffer = null; return; }
    this.stam = Math.max(0, this.stam - a.stam); this.stamDelay = 1.0;
    this.snap.o.copy(this.cur.o); this.snap.q.copy(this.cur.q); this.snap.yaw = this.cur.yaw; this.snap.pitch = this.cur.pitch; this.snap.hyaw = this.cur.hyaw;
    this.atk = a; this.atkT = 0; this.hitSet.clear(); this.swung = false; this.impacted = false; this.floorHit = false; this.prevPts = [];
    this.chainIdx = idx === 3 ? -1 : idx; this.chainStep = idx; this.buffer = null;
    this.faceYaw = dir.lengthSq() > 0.1 ? Math.atan2(dir.x, dir.z) : ctx.camYaw;
    this.raise = Math.min(this.raise, 0.3); this.fireQueued = false;
  }

  fire(ctx: Ctx) {
    this.ammo--; this.cooldown = 0.9; this.fireT = 0; this.recoil = 1;
    const m = this.muzzleWorld(), d = this.barrelDir();
    ctx.fx.muzzleFlash(m, d); sfx.shotgun(); ctx.shake(2.15); ctx.camKick(0.088);
    this.sched(0.55, () => { const p = this.shotgun.localToWorld(new V3(-0.025, 0.075, 0.14).multiplyScalar(SHOTGUN_SCALE)); const r = new V3(-1, 0.12, 0.08).transformDirection(this.shotgun.matrixWorld); ctx.fx.ejectShell(p, r, new V3(0, 1, 0)); sfx.equip(); });
    const up = new V3(0, 1, 0), right = new V3().crossVectors(d, up).normalize(), u2 = new V3().crossVectors(right, d).normalize();
    for (let i = 0; i < 9; i++) {
      const ang = Math.random() * Math.PI * 2, rad = Math.sqrt(Math.random()) * 0.055;
      const dir = d.clone().addScaledVector(right, Math.cos(ang) * rad).addScaledVector(u2, Math.sin(ang) * rad).normalize();
      let bestT = 60, enemy: Enemy | null = null, hp = new V3();
      const wh = rayWorld(m, dir, 60); if (wh) bestT = wh.dist;
      for (const e of ctx.enemies) { if (e.dead) continue; for (const [c, r] of e.spheres()) { const t = ray_sphere(m, dir, c, r); if (t > 0 && t < bestT) { bestT = t; enemy = e; } } }
      hp.copy(m).addScaledVector(dir, bestT);
      ctx.fx.glow.spawn(m.clone().addScaledVector(dir, 1.5), dir.clone().multiplyScalar(120), 0.03, 0.09, 0xffd9a0, 1.5, 0, 0, 0);
      if (enemy) { const fall = 1 - clamp((bestT - 8) / 24, 0, 0.7); enemy.hurt(11 * fall, dir, 1.2, false, ctx); ctx.fx.ichor(hp, dir.clone().negate().add(new V3(0, 0.3, 0)), 7, 0.7); }
      else if (wh) { ctx.fx.sparks(hp, wh.normal, 4, 0.6); ctx.fx.decal(hp, wh.normal, 0.2); if (i % 3 === 0) ctx.fx.dust(hp, 1, 0.3, 0.3); }
    }
  }

  update(dt: number, ctx: Ctx) {
    const inp = ctx.input; this.time += dt; this.cooldown -= dt; this.fireT += dt; this.stagger -= dt; this.iframes -= dt; this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.5);
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i].t <= this.time) { this.events[i].fn(); this.events.splice(i, 1); }
    if (this.dead) { this.deadT += dt; if (this.deadT > 3.5) this.respawn(ctx); }
    const cy = ctx.camYaw; const fwdC = new V3(Math.sin(cy), 0, Math.cos(cy)), leftC = new V3(Math.cos(cy), 0, -Math.sin(cy));
    const f = this.dead ? 0 : (inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0), s = this.dead ? 0 : (inp.down('KeyA') ? 1 : 0) - (inp.down('KeyD') ? 1 : 0);
    const dir = new V3().addScaledVector(fwdC, f).addScaledVector(leftC, s); const moving = dir.lengthSq() > 0.01; if (moving) dir.normalize();
    this.moveInput.set(s, f);

    // ----- equip / holster -----
    if (inp.pressed('Digit1')) this.swordTgt = this.swordTgt ? 0 : 1;
    if (inp.pressed('Digit2')) this.gunTgt = this.gunTgt ? 0 : 1;
    if (inp.pressed('KeyX')) { if (this.swordTgt || this.gunTgt) { this.swordTgt = 0; this.gunTgt = 0; } else { this.gunTgt = 1; } }
    const sh0 = this.swordHold, gh0 = this.gunHold;
    this.swordHold += clamp(this.swordTgt - this.swordHold, -dt * 2.1, dt * 2.1); this.gunHold += clamp(this.gunTgt - this.gunHold, -dt * 2.1, dt * 2.1);
    if ((sh0 === 1) !== (this.swordHold === 1) && sh0 + this.swordHold > 0 && Math.abs(this.swordHold - sh0) > 0 && (this.swordHold === 0.0 || sh0 === 0 || this.swordHold === 1 || sh0 === 1)) sfx.equip();
    if ((gh0 === 1) !== (this.gunHold === 1) && (this.gunHold === 0 || gh0 === 0 || this.gunHold === 1 || gh0 === 1)) sfx.equip();

    // ----- stamina & mode -----
    const shiftHeld = inp.down('ShiftLeft') || inp.down('ShiftRight'); this.heldT = shiftHeld ? this.heldT + dt : 0;
    if (this.stam <= 0.5) this.exhausted = true; if (this.stam > 18) this.exhausted = false;
    const busy = !!this.atk || this.dodgeT > 0 || this.stagger > 0 || this.dead;
    this.aiming = !this.dead && inp.mouse[2] && this.reloadT <= 0 && !this.atk;
    if (this.aiming && this.gunHold < 0.9) this.gunTgt = 1;
    this.running = shiftHeld && moving && !this.exhausted && !this.aiming && !busy && this.grounded;
    this.sprinting = this.running && this.heldT > 0.9 && f > 0;
    if (this.sprinting) { this.stam -= 9 * dt; this.stamDelay = 0.7; } else if (this.running) { this.stam -= 3 * dt; this.stamDelay = 0.7; }
    this.stamDelay -= dt; if (this.stamDelay <= 0) this.stam = Math.min(100, this.stam + (busy ? 10 : 22) * dt);

    // ----- dodge -----
    if (inp.shiftTap && !this.dead && this.grounded && this.dodgeT <= 0 && this.stagger <= 0 && (!this.atk || this.atkT >= this.atk.cancel * 0.8) && this.stam >= 18) {
      this.stam -= 18; this.stamDelay = 0.9; this.dodgeT = 0.58; this.atk = null; this.iframes = Math.max(this.iframes, 0.38);
      this.dodgeDir.copy(moving ? dir : new V3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))); sfx.dodge(); ctx.fx.dust(this.pos.clone(), 7, 1.5, 0.7); this.buffer = null;
    }
    // ----- attack requests (input buffering) -----
    if (!this.dead) { if (inp.pressed('KeyQ')) this.buffer = { kind: 'light', t: this.time }; if (inp.pressed('KeyE')) this.buffer = { kind: 'heavy', t: this.time }; }
    if (this.buffer && this.time - this.buffer.t > 0.7) this.buffer = null;
    if (this.buffer) {
      if (this.swordHold < 0.8) this.swordTgt = 1;
      const can = this.swordHold > 0.8 && this.dodgeT <= 0 && this.stagger <= 0 && this.landT < 0.6 && (!this.atk || this.atkT >= this.atk.cancel);
      if (can) this.startAttack(this.buffer.kind, f, s, dir, ctx);
    }
    // ----- shotgun requests (only fire on clean click, never when dragging 360 camera!) -----
    if (inp.shootClick && !this.dead) { this.fireQueued = true; if (this.gunHold < 0.8) this.gunTgt = 1; this.fireQ = this.time; }
    if (this.fireQueued && this.time - (this.fireQ || 0) > 1.7) this.fireQueued = false;
    if (inp.pressed('KeyR') && this.reloadT <= 0 && this.ammo < 8 && this.reserve > 0 && !this.dead) { this.reloadT = 2.3; sfx.reload(); }
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { const n = Math.min(8 - this.ammo, this.reserve); this.ammo += n; this.reserve -= n; } }
    const raiseT = (this.aiming || this.fireT < 1.05 || this.fireQueued) && this.reloadT <= 0 && this.gunHold > 0.7 ? 1 : 0;
    // Smooth weighty raise (feels the heavy steel shotgun lifting cleanly into shooting stance & settling back down)
    this.raise += clamp(raiseT - this.raise, -dt * 1.9, dt * 4.6);
    if (this.fireQueued && this.raise > 0.8 && this.cooldown <= 0 && this.reloadT <= 0 && this.gunHold > 0.9 && (!this.atk || this.atkT > this.atk.hit[1])) {
      this.fireQueued = false;
      if (this.ammo > 0) this.fire(ctx); else { sfx.empty(); if (this.reserve > 0) { this.reloadT = 2.3; sfx.reload(); } else ctx.msg('Sem munição'); }
    }
    this.recoil = Math.max(0, this.recoil - dt * 3.1);

    // ----- jump -----
    if (inp.pressed('Space') && this.grounded && !busy && this.landT < 0.5 && this.stam >= 8) { this.vy = 6.9; this.grounded = false; this.stam -= 8; this.stamDelay = 0.8; sfx.jump(); }
    // ----- target speed (heavy armored weight) -----
    let top = 1.45; if (this.sprinting) top = 4.4; else if (this.running) top = 2.9; if (this.aiming) top = 1.25;
    if (this.landT > 0.5) top *= 0.4; if (this.stagger > 0 || this.dead) top = 0;
    const want = moving ? dir.clone().multiplyScalar(top) : new V3();
    if (this.atk) want.multiplyScalar(0.15);
    if (this.dodgeT > 0) {
      this.dodgeT -= dt; const u = 1 - this.dodgeT / 0.58; const sp = lerp(9.5, 1.5, sstep(0, 1, u));
      this.vel.copy(this.dodgeDir).multiplyScalar(sp);
    } else {
      const delta = want.clone().sub(this.vel).setY(0); const len = delta.length(); const rate = this.grounded ? (want.length() > this.vel.length() ? (this.sprinting ? 5.5 : 8) : 12) : 2.2;
      if (len > 1e-5) this.vel.addScaledVector(delta, Math.min(1, (rate * dt) / len));
    }
    // ----- attack update -----
    let chestYawA = 0, chestPitchA = 0, hipsYawA = 0; const A = this.atk;
    if (A) {
      this.atkT += dt;
      if (this.atkT < A.hit[0]) { const tg = this.faceYaw; this.yaw += clamp(angDiff(this.yaw, tg), -dt * 9, dt * 9); }
      if (!this.swung && this.atkT >= A.swingAt) { this.swung = true; sfx.swing(A.heavy); if (A.heavy) sfx.rattle(2.5); }
      if (this.atkT >= A.lungeT[0] && this.atkT <= A.lungeT[1]) { const sp = A.lunge / (A.lungeT[1] - A.lungeT[0]); this.vel.set(Math.sin(this.yaw) * sp, 0, Math.cos(this.yaw) * sp); }
      if (this.atkT >= A.hit[0] && this.atkT <= A.hit[1]) this.swordHits(A, ctx);
      if (this.atkT >= A.dur) { this.atk = null; this.lastEnd = this.time; }
    }
    if (this.debugAttack) { const d = ATTACKS[this.debugAttack.id]; sampleAttack(d, this.debugAttack.t, this.snap, this.cur); chestYawA = this.cur.yaw; chestPitchA = this.cur.pitch; hipsYawA = this.cur.hyaw; this.stanceV = 1; }
    else if (this.atk) { sampleAttack(this.atk, this.atkT, this.snap, this.cur); chestYawA = this.cur.yaw; chestPitchA = this.cur.pitch; hipsYawA = this.cur.hyaw; }
    else {
      // ready / carry pose, smoothly recovering
      const sp = Math.hypot(this.vel.x, this.vel.z); const tuck = this.sprinting ? 1 : 0;
      const ro = new V3(READY.o[0] + tuck * 0.03, READY.o[1] - tuck * 0.02 + Math.sin(this.time * 1.4) * 0.004, READY.o[2] - tuck * 0.1 + Math.min(sp, 3) * -0.004);
      const rq = aimQ(READY.az + tuck * 20, READY.el - tuck * 16, 0); const k = 1 - Math.exp(-6.5 * dt);
      this.cur.o.lerp(ro, k); this.cur.q.slerp(rq, k); this.cur.yaw *= 1 - k; this.cur.pitch *= 1 - k; this.cur.hyaw *= 1 - k;
      chestYawA = this.cur.yaw; chestPitchA = this.cur.pitch; hipsYawA = this.cur.hyaw;
    }
    this.stanceV += ((this.atk || this.debugAttack ? (this.atk?.stance ?? 1) : 0) - this.stanceV) * (1 - Math.exp(-8 * dt));

    // ----- facing (ZERO-JITTER smooth exponential damping — rock steady when aiming/shooting & walking!) -----
    if (!this.atk && !this.dead && this.dodgeT <= 0) {
      const fireFace = this.fireT < 1.05 || this.fireQueued;
      let tg = this.yaw, lam = 0;
      if (this.aiming || fireFace) { tg = cy; lam = 10.5; }
      else if (moving) { tg = Math.atan2(dir.x, dir.z); lam = this.sprinting ? 6.5 : this.running ? 8.0 : 9.5; }
      if (lam > 0) {
        const dy = angDiff(this.yaw, tg);
        const step = dy * (1 - Math.exp(-lam * dt));
        this.yaw += step;
        const instRate = clamp(step / Math.max(dt, 1e-3), -5, 5);
        this.turnRate += (instRate - this.turnRate) * (1 - Math.exp(-8 * dt));
      } else {
        this.turnRate *= Math.exp(-10 * dt);
      }
    } else this.turnRate *= Math.exp(-10 * dt);

    // ----- integrate / collide -----
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    if (!this.grounded) { this.vy -= 24 * dt; this.pos.y += this.vy * dt; if (this.pos.y <= 0) { this.pos.y = 0; const imp = -this.vy; this.vy = 0; this.grounded = true; this.landT = clamp(imp / 9, 0.4, 1); sfx.land(this.landT); ctx.shake(1.1 * this.landT); ctx.fx.dust(this.pos.clone(), 12, 2.2, 0.9); ctx.camKick(-0.03 * this.landT); ctx.fx.decal(this.pos.clone(), new V3(0, 1, 0), 0.8); this.stepEvents += 2; } }
    this.landT = Math.max(0, this.landT - dt * 1.9);
    collideCircle(this.pos, 0.75);
    for (const e of ctx.enemies) { if (e.dead) continue; const d = this.pos.clone().sub(e.pos).setY(0); const l = d.length(), r = 0.75 + 0.8 * e.size; if (l < r && l > 1e-4) this.pos.addScaledVector(d, (r - l) / l * 0.8); }

    // ----- pose build -----
    const p = this.pose; p.dt = dt; p.time = this.time; const cs = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    const vl = new V3(this.vel.x * cs - this.vel.z * sn, 0, this.vel.x * sn + this.vel.z * cs); // left = (cos,0,-sin); fwd=(sin,0,cos)
    p.vel.copy(vl); p.speed = Math.hypot(this.vel.x, this.vel.z);
    const acc = vl.clone().sub(this.lastVL).divideScalar(Math.max(dt, 1e-3)); this.lastVL.copy(vl); this.accel.lerp(acc, 1 - Math.exp(-10 * dt)); p.accel.copy(this.accel);
    p.grounded = this.grounded; p.vy = this.vy; p.landT = this.landT; p.crouch = this.stagger > 0 ? 0.05 : 0; p.dodge = this.dodgeT > 0 ? Math.sin(Math.min(1, (1 - this.dodgeT / 0.58) * 1.0) * Math.PI) : 0;
    p.turnRate = this.turnRate; p.stance = this.stanceV;

    // Smooth eased aim/shoot pose weight (0 = relaxed heavy low carry, 1 = heroic extended-arm side-lean firing stance!)
    const ap = sstep(0, 1, this.raise);
    const rg = this.ch; const gp = this.gunWorldPos;
    const toAim = ctx.aimPoint.clone().sub(gp).normalize();
    const dirM = toAim.applyQuaternion(rg.holder.quaternion.clone().invert()); const dirC = dirM.applyQuaternion(rg.chestQ.clone().invert());
    this.gunDirC.lerp(dirC, 1 - Math.exp(-14 * dt));
    const aimElev = Math.asin(clamp(this.gunDirC.y, -0.7, 0.7));

    p.aiming = this.aiming || ap > 0.25;
    p.lean = -ap * 0.035;
    const stag = this.stagger > 0 ? Math.sin(clamp(this.stagger / 0.4, 0, 1) * Math.PI) : 0;
    // Heroic firing silhouette: bladed hips, right shoulder pushed forward, slight side lean, head locked onto aim/shot direction!
    p.hipsYaw = hipsYawA + ap * 0.19;
    p.chestYaw = chestYawA + ap * 0.28;
    p.chestRoll = ap * 0.095;
    p.chestPitch = chestPitchA - stag * 0.45 - ap * 0.035 - this.recoil * 0.12 + (this.reloadT > 0 ? 0.08 : 0);
    p.headYaw = -ap * 0.42;
    p.headPitch = clamp(-aimElev * 0.65, -0.45, 0.45) * ap;
    p.swingArms = 1;
    const deadK = this.dead ? 1 : 0; p.crouch += deadK * 0.25;

    // sword hand (stays on his back when swordHold = 0)
    this.left.off.copy(this.cur.o); this.left.q.copy(this.cur.q); this.left.hold = this.swordHold;

    // ----- shotgun hand: ONE-HANDED relaxed heavy low carry -> extended-arm firing stance! -----
    // When NOT shooting/aiming: arm hangs naturally DOWN at his right side, gently heaving the heavy steel shotgun
    const heave = Math.sin(this.time * 1.45) * 0.012 + Math.sin(this.time * 2.9) * 0.003;
    const walkSway = Math.sin(this.ch.phase * Math.PI * 2) * 0.018 * clamp(p.speed / 2.2, 0, 1);
    const carryO = new V3(
      -0.075 + (this.sprinting ? 0.02 : 0),
      -0.385 + heave + (this.sprinting ? 0.03 : 0),
      0.085 + walkSway + (this.sprinting ? 0.04 : 0),
    );
    // Extended straight-arm shooting pose at shoulder level, pointing straight down the tactical sight!
    const aimO = new V3(-0.01, -0.025, 0.34);
    const o = carryO.lerp(aimO, ap);
    const carryQ = aimQ(this.sprinting ? 4 : -5, (this.sprinting ? -34 : -42) + heave * 210, 2);
    const rq = carryQ.slerp(dirQ(this.gunDirC, 0), ap);
    o.z -= this.recoil * 0.085; o.y += this.recoil * 0.022;
    rq.premultiply(new Q4().setFromAxisAngle(new V3(1, 0, 0), -this.recoil * 0.26)); // heavy shotgun muzzle climb
    if (this.reloadT > 0) { const u = 1 - this.reloadT / 2.3; o.set(-0.04, -0.22 + Math.sin(u * 26) * 0.008, 0.16); rq.copy(aimQ(14, 14 + Math.sin(u * 20) * 4, 0)); }
    this.right.off.copy(o); this.right.q.copy(rq); this.right.hold = this.gunHold;
    // One-handed only: left arm hangs naturally at his side (Mixamo locomotion!)
    p.twoHandGun = 0;
    p.forendLocal = this.forendLocal;
    this.ch.holder.position.copy(this.pos); this.ch.holder.rotation.y = this.yaw;
    if (this.dead) { /* collapse */ const u = clamp(this.deadT / 1.2, 0, 1); this.ch.holder.rotateX(-u * 1.35); this.ch.holder.position.y += u * 0.5; }
    this.ch.update(p);
    const camPos = ctx.fx ? null : null; void camPos;
    // gun-mounted effects: lingering smoke from barrel
    if (this.fireT < 3.2 && Math.random() < 0.35) ctx.fx.smokeLinger(this.muzzleWorld(), this.barrelDir());
    if (this.dodgeT > 0 && Math.random() < 0.5) ctx.fx.dust(this.pos.clone(), 1, 0.6, 0.45);
  }
  fireQ = 0;

  swordHits(A: Attack, ctx: Ctx) {
    if (!this.impacted) { this.impacted = true; ctx.shake(A.shake * 0.6); }
    const pts: THREE.Vector3[] = []; for (const z of [0.25, 0.45, 0.65, 0.85, 1.0]) pts.push(this.tipWorld(z / 0.98 * 0.98));
    const test = (pt: THREE.Vector3) => {
      for (const e of ctx.enemies) {
        if (e.dead || this.hitSet.has(e)) continue;
        for (const [c, r] of e.spheres()) if (pt.distanceTo(c) < r + 0.18) {
          this.hitSet.add(e); const dir = e.pos.clone().sub(this.pos).setY(0).normalize();
          e.hurt(A.dmg * (0.92 + Math.random() * 0.16), dir, A.knock, A.heavy, ctx);
          ctx.fx.ichor(pt, dir.clone().add(new V3(0, 0.2, 0)), A.heavy ? 46 : 28, A.heavy ? 1.5 : 1.0); ctx.fx.sparks(pt, dir.clone().negate(), A.heavy ? 18 : 10, A.heavy ? 1.3 : 0.8);
          sfx.fleshHit(A.heavy ? 1.25 : 0.9); ctx.hitStop(A.heavy ? 0.13 : 0.08); ctx.shake(A.shake * 1.8); return;
        }
      }
    };
    pts.forEach((p, i) => { test(p); if (this.prevPts[i]) test(p.clone().lerp(this.prevPts[i], 0.5)); });
    this.prevPts = pts;
    const tip = pts[pts.length - 1];
    if (A.floor && !this.floorHit && tip.y < 0.3) { this.floorHit = true; const n = new V3(0, 1, 0); ctx.fx.sparks(tip.clone().setY(0.03), n, 30, 1.6); ctx.fx.dust(tip.clone().setY(0.05), 10, 2.0, 0.8); ctx.fx.decal(tip.clone().setY(0), n, 0.7); sfx.swordHit(1.3); sfx.land(0.5); ctx.shake(1.5); ctx.hitStop(0.05); }
  }
  respawn(ctx: Ctx) { this.dead = false; this.hp = 100; this.stam = 100; this.ammo = 8; this.reserve = 40; this.pos.set(0, 0, -9); this.vel.set(0, 0, 0); this.ch.holder.rotation.x = 0; ctx.msg('Renascido'); this.iframes = 1.5; }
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
