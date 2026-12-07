import * as THREE from 'three';
import { Assets, buildWeapon, loadAssets } from './assets';
import { Enemy, Player, Ctx } from './actors';
import { Creature } from './creature';
import { applyQualityDefaults, clamp, CREATURE_ALTAR, damp, groundHeightAt, lerp, QUALITY_PRESETS, QualityPreset, SETTINGS } from './config';
import { Studio } from './env';
import { FX } from './fx';
import { Input } from './input';
import { Post } from './post';
import { rayWorld, ray_sphere } from './world';
import { sfx } from './audio';

const V3 = THREE.Vector3;
const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function detectInitialQuality(renderer: THREE.WebGLRenderer): { preset: QualityPreset; gpu: string } {
  const qs = typeof location !== 'undefined' ? location.search : '';
  const gl = renderer.getContext();
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
  } catch { /* ignore */ }
  if (qs.includes('ultra')) return { preset: 'ultra', gpu };
  if (qs.includes('low') || qs.includes('lowtex')) return { preset: 'low', gpu };
  const lower = gpu.toLowerCase();
  const isSoftware = /swiftshader|llvmpipe|software|basic render|mesa offscreen|subzero/.test(lower);
  const mem = (navigator as any).deviceMemory || 8;
  const maxTex = renderer.capabilities.maxTextureSize || 4096;
  if (isSoftware || maxTex <= 2048 || mem <= 2) return { preset: 'low', gpu };
  if (/intel.*(uhd|hd graphics)|mali|adreno 5/.test(lower) || mem <= 4) return { preset: 'medium', gpu };
  return { preset: 'high', gpu };
}

export const hud = {
  hp: 100, hpMax: 100, stam: 100, ammo: 8, reserve: 40, aiming: false, sprinting: false, running: false, onTarget: false, locked: false, soft: false,
  yaw: 0, enemies: [] as { x: number; z: number; alive: boolean }[], kills: 0, msg: '', msgT: 0, hurt: 0, dead: false, swordOut: true, gunOut: true,
  attack: '', fps: 0, tris: 0, lod: 0, reloading: false, reloadPct: 0, recoil: 0, aimK: 0, drawCalls: 0,
  qualityLabel: 'Alta', renderPct: 100, contextLost: false,
};

export class Game {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera;
  studio!: Studio; fx!: FX; post!: Post; input: Input; player!: Player; enemies: Enemy[] = []; creature: Creature | null = null; assets!: Assets; ctx!: Ctx;
  camYaw = 0; camPitch = 0.13; camDist = 2.0; pivot = new V3(0, 1.84, -9); camPos = new V3(); aimK = 0; diagK = 0; sprintK = 0; dodgeK = 0; fovCur = 54; shotFov = 0;
  hitStopT = 0; shakeAmt = 0; walkShake = 0; kickV = 0; kick = 0; bump = 0; bumpV = 0; lastSteps = 0; lastYaw = 0; lastPitch = 0; hasLastCam = false; landK = 0;
  blast = 0; blastT = 0; blastWorld = new V3();
  dodgeWave = 0; dodgeWaveT = 0; dodgeWorld = new V3(); runK = 0;
  active = false; last = 0; time = 0; running = false; fpsAcc = 0; fpsN = 0;
  dbgCam: null | { yaw: number; pitch: number; dist: number; offX: number; h: number; target?: THREE.Vector3 } = null; lodForce = -1;
  aimPoint = new V3(0, 1.5, 30);
  disposed = false;
  private rafId = 0;
  private ac = new AbortController();
  private dynScale = 1.0;
  private dynLodMul = 1.0;
  private lowFpsStreak = 0;
  private highFpsStreak = 0;
  private contextLost = false;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 0.78;
    this.camera = new THREE.PerspectiveCamera(54, 1, 0.08, 140);
    this.input = new Input(canvas);
    this.scene.add(this.camera); (window as any).__S = SETTINGS;

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true; hud.contextLost = true;
    }, { signal: this.ac.signal });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false; hud.contextLost = false;
      this.applyQuality(SETTINGS.quality, false);
    }, { signal: this.ac.signal });
  }

  private effectivePixelRatio(): number {
    const spec = QUALITY_PRESETS[SETTINGS.quality];
    return clamp(Math.min(window.devicePixelRatio || 1, spec.dprMax) * spec.renderScale * this.dynScale, 0.55, 1.5);
  }

  async init(progress: (p: number, label: string) => void) {
    const { preset } = detectInitialQuality(this.renderer);
    applyQualityDefaults(preset);
    const spec = QUALITY_PRESETS[SETTINGS.quality];
    hud.qualityLabel = spec.label;
    this.renderer.setPixelRatio(this.effectivePixelRatio());

    progress(0.02, 'Carregando modelos 3D');
    this.assets = await loadAssets(
      (p, label) => progress(0.02 + p * 0.56, label),
      { maxTex: spec.maxTex, maxAniso: this.renderer.capabilities.getMaxAnisotropy(), signal: this.ac.signal },
    );
    if (this.disposed) return;

    progress(0.62, 'Preparando arena e iluminação');
    await yieldFrame();
    if (this.disposed) return;

    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.studio = new Studio(this.scene, this.renderer, spec.shadowSize, SETTINGS.quality === 'low' ? 4 : SETTINGS.quality === 'medium' ? 6 : 8, SETTINGS.quality !== 'low');

    progress(0.72, 'Montando efeitos e projéteis');
    await yieldFrame();
    if (this.disposed) return;

    const shellProto = buildWeapon(this.assets, 'Shell'); shellProto.userData.body.scale.setScalar(1);
    this.fx = new FX(this.scene, shellProto);
    this.fx.onShellBounce = () => sfx.shell();
    this.ctx = {
      fx: this.fx, input: this.input, camYaw: 0, aimPoint: this.aimPoint, camPos: this.camPos, camRight: new V3(1, 0, 0), camUp: new V3(0, 1, 0), enemies: this.enemies, creature: null, player: null as any, time: 0,
      hitStop: (t) => { this.hitStopT = Math.max(this.hitStopT, t); },
      shake: (a) => { this.shakeAmt = Math.min(2.8, this.shakeAmt + a * 0.65); },
      camKick: (p) => { this.kickV += p * 11; this.shotFov = Math.min(4.8, this.shotFov + Math.max(0, p) * 44); },
      blastFx: (m) => { this.blast = 1.0; this.blastT = 0; this.blastWorld.copy(m); },
      dodgeFx: (p) => { this.dodgeWave = 1.0; this.dodgeWaveT = 0; this.dodgeWorld.copy(p).add(new V3(0, 1.15, 0)); },
      msg: (s) => { hud.msg = s; hud.msgT = 2.4; },
    };

    progress(0.80, 'Montando Soldado e Criatura');
    await yieldFrame();
    if (this.disposed) return;

    this.player = new Player(this.assets, () => this.ctx); this.ctx.player = this.player;
    this.scene.add(this.player.ch.holder);
    this.enemies.length = 0;
    if (this.assets.creature) {
      this.creature = new Creature(this.assets, new V3(CREATURE_ALTAR.x, CREATURE_ALTAR.h, CREATURE_ALTAR.z), Math.PI);
      this.ctx.creature = this.creature;
      this.scene.add(this.creature.holder);
    }

    progress(0.88, 'Configurando pós-processamento');
    await yieldFrame();
    if (this.disposed) return;

    this.post = new Post(this.renderer, this.scene, this.camera, w, h, [this.studio.fxGroup, this.fx.group], {
      samples: spec.samples, aoScale: spec.aoScale, aoSamples: spec.aoSamples,
    });
    this.post.gtao.enabled = SETTINGS.ao;
    this.post.bloom.enabled = SETTINGS.bloom;
    this.studio.key.castShadow = SETTINGS.shadows; this.studio.redKey.castShadow = SETTINGS.shadows && SETTINGS.quality !== 'low';

    window.addEventListener('resize', () => this.resize(), { signal: this.ac.signal });
    this.resize();

    progress(0.94, 'Compilando shaders na GPU');
    await yieldFrame();
    if (this.disposed) return;

    try {
      if (typeof this.renderer.compileAsync === 'function') {
        await this.renderer.compileAsync(this.scene, this.camera);
      } else {
        this.renderer.compile(this.scene, this.camera);
      }
    } catch {
      this.renderer.compile(this.scene, this.camera);
    }
    if (this.disposed) return;

    progress(1, 'Pronto');
    this.running = true; this.last = performance.now();
    this.rafId = requestAnimationFrame((t) => this.frame(t));
  }

  applyQuality(preset: QualityPreset, resetToggles = true) {
    if (resetToggles) applyQualityDefaults(preset);
    else SETTINGS.quality = preset;
    this.dynScale = 1.0; this.dynLodMul = 1.0; this.lowFpsStreak = 0; this.highFpsStreak = 0;
    const spec = QUALITY_PRESETS[SETTINGS.quality];
    hud.qualityLabel = spec.label;
    const pr = this.effectivePixelRatio();
    hud.renderPct = Math.round(spec.renderScale * this.dynScale * 100);
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.studio?.setShadowMapSize(spec.shadowSize);
    this.post?.applyQuality({ samples: spec.samples, aoScale: spec.aoScale, aoSamples: spec.aoSamples }, w, h, pr);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = this.effectivePixelRatio();
    const spec = QUALITY_PRESETS[SETTINGS.quality];
    hud.renderPct = Math.round(spec.renderScale * this.dynScale * 100);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.post?.resize(w, h, pr);
  }

  start() { this.active = true; sfx.resume(); this.input.lock(); }
  pause() { this.active = false; this.input.unlock(); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.ac.abort();
    this.input.dispose();
    this.post?.dispose();
    this.studio?.dispose();
    this.scene.traverse((o: any) => {
      if (o.geometry) o.geometry.dispose?.();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of ['map', 'normalMap', 'metalnessMap', 'roughnessMap', 'bumpMap']) m[k]?.dispose?.();
          m.dispose?.();
        }
      }
    });
    this.renderer.dispose();
  }

  private noise(t: number, s: number) { return Math.sin(t * 17.3 + s) * 0.5 + Math.sin(t * 31.7 + s * 2.1) * 0.3 + Math.sin(t * 7.9 + s * 3.3) * 0.2; }

  private stepAutoOptimize(fps: number) {
    if (!SETTINGS.autoOptimize || !this.active) {
      this.lowFpsStreak = 0; this.highFpsStreak = 0; return;
    }
    if (fps > 0 && fps < 28) {
      this.lowFpsStreak++; this.highFpsStreak = 0;
      if (this.lowFpsStreak >= 4) {
        this.lowFpsStreak = 0;
        const nextScale = Math.max(0.72, Number((this.dynScale - 0.08).toFixed(2)));
        const nextLod = Math.max(0.6, Number((this.dynLodMul - 0.12).toFixed(2)));
        if (nextScale !== this.dynScale || nextLod !== this.dynLodMul) {
          this.dynScale = nextScale; this.dynLodMul = nextLod;
          this.resize();
        }
      }
    } else if (fps >= 52 && (this.dynScale < 1.0 || this.dynLodMul < 1.0)) {
      this.highFpsStreak++; this.lowFpsStreak = 0;
      if (this.highFpsStreak >= 6) {
        this.highFpsStreak = 0;
        this.dynScale = Math.min(1.0, Number((this.dynScale + 0.05).toFixed(2)));
        this.dynLodMul = Math.min(1.0, Number((this.dynLodMul + 0.08).toFixed(2)));
        this.resize();
      }
    } else {
      this.lowFpsStreak = Math.max(0, this.lowFpsStreak - 1);
    }
  }

  frame(now: number) {
    if (!this.running || this.disposed) return;
    this.rafId = requestAnimationFrame((t) => this.frame(t));
    if (this.contextLost) return;
    let dt = Math.min((now - this.last) / 1000, 0.05); this.last = now; if (dt <= 0) return;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsAcc > 0.5) {
      hud.fps = Math.round(this.fpsN / this.fpsAcc);
      this.fpsAcc = 0; this.fpsN = 0;
      this.stepAutoOptimize(hud.fps);
    }
    let dts = dt; if (this.hitStopT > 0) { this.hitStopT -= dt; dts = dt * 0.05; }
    this.time += dts; const inp = this.input; const P = this.player;
    if (!this.active && !this.dbgCam) inp.keys.clear();
    // settings
    const spec = QUALITY_PRESETS[SETTINGS.quality];
    sfx.setVolume(SETTINGS.volume); this.post.gtao.enabled = SETTINGS.ao; this.post.bloom.enabled = SETTINGS.bloom; this.studio.key.castShadow = SETTINGS.shadows;
    // look (free unbounded 360° horizontal orbit + vertical pitch + edge-turn + scroll zoom)
    const sens = 0.0024 * SETTINGS.sensitivity * (P.aiming ? 0.62 : 1);
    const ak = (inp.down('ArrowRight') ? 1 : 0) - (inp.down('ArrowLeft') ? 1 : 0), akp = (inp.down('ArrowDown') ? 1 : 0) - (inp.down('ArrowUp') ? 1 : 0);
    if (!this.dbgCam && this.active) {
      this.camYaw -= inp.dx * sens + (ak + inp.edgeTurn * 1.05) * dt * 2.1 * SETTINGS.sensitivity;
      this.camPitch = clamp(this.camPitch + (inp.dy * sens * (SETTINGS.invertY ? -1 : 1)) + akp * dt * 1.25, -0.82, 1.25);
      if (inp.wheel) this.camDist = clamp(this.camDist + inp.wheel * 0.22, 1.2, 4.2);
    }
    this.ctx.camYaw = this.dbgCam ? this.dbgCam.yaw : this.camYaw; this.ctx.time = this.time;
    this.camera.updateMatrixWorld();
    const mE = this.camera.matrixWorld.elements;
    this.ctx.camPos = this.camera.position;
    this.ctx.camRight?.set(mE[0], mE[1], mE[2]).normalize();
    this.ctx.camUp?.set(mE[4], mE[5], mE[6]).normalize();
    // simulation
    P.update(dts, this.ctx);
    sfx.updateLocomotion(dts, Math.hypot(P.vel.x, P.vel.z), P.grounded, P.turnRate);
    if (this.creature) {
      this.creature.update(dts, this.time, P.pos, this.camera.position, this.fx, spec.lodBias * this.dynLodMul);
      const toC = this.creature.pos.clone().sub(P.pos);
      const cDist = Math.hypot(toC.x, toC.z);
      const camRight = new V3(-Math.cos(this.camYaw), 0, Math.sin(this.camYaw));
      const pan = cDist > 0.1 ? clamp(toC.setY(0).normalize().dot(camRight), -1, 1) : 0;
      sfx.updateCreature(dts, cDist, pan);
    }
    if (this.lodForce >= 0) { P.ch.setLOD(this.lodForce); }
    else P.ch.setLodByDistance(this.camera.position.distanceTo(P.pos.clone().setY(1.5)), spec.lodBias * this.dynLodMul);
    this.fx.update(dts); this.studio.update(dts, this.time, P.pos);
    const pFlY = groundHeightAt(P.pos.x, P.pos.z);
    this.studio.setBlob(0, new V3(P.pos.x, pFlY, P.pos.z), 0.95, P.grounded ? 0.7 : 0.35);
    if (this.creature) this.studio.setBlob(1, this.creature.pos.clone().addScaledVector(new V3(Math.sin(this.creature.yaw), 0, Math.cos(this.creature.yaw)), 0.25 * this.creature.scale), 3.9 * this.creature.scale, 0.72);
    this.updateCamera(dt, dts);
    this.post.cine.uniforms.uTime.value = this.time % 100;
    this.post.cine.uniforms.uVhs.value = SETTINGS.vhs ? 1 : 0;
    this.renderer.info.reset(); this.post.render(dt);
    // hud
    hud.hp = P.hp; hud.stam = P.stam; hud.ammo = P.ammo; hud.reserve = P.reserve; hud.aiming = P.aiming; hud.sprinting = P.sprinting; hud.running = P.running;
    hud.yaw = this.camYaw; hud.locked = inp.locked; hud.soft = inp.softLook; hud.dead = P.dead; hud.hurt = P.hurtFlash; hud.kills = (P as any).kills || 0;
    hud.swordOut = false; hud.gunOut = P.gunTgt > 0; hud.attack = ''; hud.reloading = P.reloadT > 0; hud.reloadPct = P.reloadT > 0 ? clamp(1 - P.reloadT / 2.4, 0, 1) : 0; hud.recoil = P.recoil; hud.aimK = this.aimK; hud.lod = P.ch.lodIndex;
    const markers = this.enemies.map((e) => ({ x: e.pos.x - P.pos.x, z: e.pos.z - P.pos.z, alive: !e.dead }));
    if (this.creature) markers.push({ x: this.creature.pos.x - P.pos.x, z: this.creature.pos.z - P.pos.z, alive: true });
    hud.enemies = markers;
    hud.msgT -= dt; if (hud.msgT <= 0) hud.msg = '';
    if (this.fpsN === 0) { hud.tris = this.renderer.info.render.triangles; hud.drawCalls = this.renderer.info.render.calls; }
    inp.endFrame();
  }

  updateCamera(dt: number, dts: number) {
    const P = this.player, cam = this.camera, d = this.dbgCam;
    const isAimOrFire = P.aiming || (P.raise > 0.4 && P.fireT < 1.15);
    this.aimK = damp(this.aimK, isAimOrFire ? 1 : 0, isAimOrFire ? 7.5 : 5.2, dt);
    const diagTarget = P.aiming ? 1 : P.combatFocusT > 0 ? clamp(P.combatFocusT / 0.85, 0.45, 0.94) : P.raise > 0.22 ? 0.82 : P.reloadT > 0 ? 0.65 : 0;
    this.diagK = damp(this.diagK, diagTarget, diagTarget > this.diagK ? 7.2 : 4.2, dt);
    const spN = Math.hypot(P.vel.x, P.vel.z);
    this.runK = damp(this.runK, P.sprinting ? 1 : P.running ? 0.65 : 0, 4.5, dt);
    this.sprintK = damp(this.sprintK, P.sprinting ? 1 : P.running ? 0.28 : 0, 3.2, dt);
    this.dodgeK = damp(this.dodgeK, P.dodgeT > 0 ? 1 : 0, 10, dt);
    this.landK = Math.max(this.landK - dt * 2.2, P.landT);
    this.shotFov = damp(this.shotFov, 0, 14, dt);
    // Heavy armored footstep impact -> subtle ground-weight bump & micro screen shake on every step
    if (P.stepEvents !== this.lastSteps) {
      const steps = Math.min(3, P.stepEvents - this.lastSteps);
      const pw = Math.max(0.45, P.lastStepPower);
      this.bumpV -= 0.92 * pw * (P.sprinting ? 1.35 : 1) * steps;
      this.walkShake = Math.min(0.45, this.walkShake + 0.24 * pw);
      this.lastSteps = P.stepEvents;
    }
    this.bumpV += (-this.bump * 110 - this.bumpV * 12) * dt; this.bump += this.bumpV * dt;
    this.kickV += (-this.kick * 85 - this.kickV * 10) * dt; this.kick += this.kickV * dt;
    this.shakeAmt *= Math.exp(-6.0 * dt);
    this.walkShake *= Math.exp(-9.0 * dt);

    const yaw = d ? d.yaw : this.camYaw;
    const basePitch = d ? d.pitch : this.camPitch;
    const pitch = basePitch + this.kick * 0.55;
    // Keep the hero clearly visible on the left-third in a cinematic diagonal 3/4 view (head, torso, tabard & gun-arm in frame, clear of reticle!)
    const wpnK = Math.max(this.aimK, this.diagK);
    const baseDist = d ? d.dist : lerp(this.camDist, Math.max(1.62, Math.min(this.camDist, 1.68)), wpnK);
    const dist = baseDist - this.sprintK * 0.12 + P.landT * 0.12 - this.aimK * 0.04;
    const sideBase = clamp(this.camDist * 0.36 + 0.08, 0.72, 1.04);
    const offX = d ? d.offX : lerp(sideBase, 0.90, this.diagK) + this.aimK * 0.04;
    const camYOff = lerp(0.14, 0.08, this.diagK);

    // Pivot tracks shoulder height so diagonal framing keeps torso, helmet & extended weapon arm cleanly in view
    const target = d?.target ? d.target.clone() : P.pos.clone().add(new V3(0, (d ? d.h : 1.72) - this.diagK * 0.05 - this.landK * 0.35 - P.dodgeT * 0.3, 0));
    const lam = d ? 40 : lerp(9.5, 5.2, clamp(spN / 5 + this.dodgeK, 0, 1)) + wpnK * 4;
    this.pivot.lerp(target, 1 - Math.exp(-lam * dt));

    const sy = Math.sin(yaw), cyw = Math.cos(yaw);
    const sp0 = Math.sin(basePitch), cp0 = Math.cos(basePitch);
    const f3Base = new V3(sy * cp0, -sp0, cyw * cp0);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const f3 = new V3(sy * cp, -sp, cyw * cp);
    const right = new V3(-cyw, 0, sy);

    // Stabilized shake-free camera position & convergent diagonal look ray for reticle accuracy!
    const camPosStable = this.pivot.clone().addScaledVector(f3Base, -dist).addScaledVector(right, offX).add(new V3(0, camYOff, 0));
    const camPos = this.pivot.clone().addScaledVector(f3, -dist).addScaledVector(right, offX).add(new V3(0, camYOff, 0));
    // walking / running camera motion (dynamic armored footstep bob + realistic shoulder-rig breathing & cadence sway!)
    const gw = P.ch.gaitW, ph = P.ch.phase, run = this.sprintK, runFull = this.runK;
    const t = this.time;
    const breathCamY = Math.sin(t * 1.45) * 0.0085 + Math.sin(t * 2.9) * 0.0025;
    const breathCamX = Math.cos(t * 0.92) * 0.0065;
    const bobY = Math.sin(ph * Math.PI * 4) * (0.018 + 0.036 * runFull + 0.018 * run) * gw;
    const bobX = Math.sin(ph * Math.PI * 2) * (0.012 + 0.030 * runFull + 0.014 * run) * gw;
    camPos.addScaledVector(right, (bobX + breathCamX) * (1 - wpnK * 0.45));
    camPos.y += (bobY + breathCamY) * (1 - wpnK * 0.35) + this.bump * 0.068;
    camPos.addScaledVector(right, P.accel.x * 0.006).addScaledVector(f3, P.accel.z * 0.005);
    // Heavy shotgun blast camera shake + subtle heavy-armor walking tremor + sprint rumble
    const sh = (this.shakeAmt + this.walkShake * 0.48 + run * 0.42 + this.dodgeK * 0.25) * SETTINGS.shake;
    camPos.x += this.noise(t * 1.4, 1) * 0.032 * sh;
    camPos.y += this.noise(t * 1.4, 7) * 0.032 * sh;
    camPos.z += this.noise(t * 1.4, 13) * 0.018 * sh;
    // Studio wall/obstacle collision
    const dv = camPos.clone().sub(this.pivot); const len = dv.length(); dv.divideScalar(len);
    const hit = rayWorld(this.pivot, dv, len + 0.3, false);
    if (hit && hit.dist < len + 0.3) camPos.copy(this.pivot).addScaledVector(dv, Math.max(0.5, hit.dist - 0.32));
    camPos.y = Math.max(0.35, camPos.y);
    cam.position.copy(camPos); this.camPos.copy(camPos);

    // Converge camera sight diagonally past the right shoulder onto forward target (~15m) so character & gun arm stay framed in 3/4 diagonal!
    const focusStable = this.pivot.clone().addScaledVector(f3Base, 15.0);
    const focusLive = this.pivot.clone().addScaledVector(f3, 15.0);
    const look = d ? camPos.clone().addScaledVector(f3, 24) : focusLive;
    cam.lookAt(look);
    const runRoll = Math.sin(ph * Math.PI * 2) * (0.020 * runFull + 0.010 * run) * gw;
    const roll = clamp(-P.turnRate * 0.013 - P.accel.x * 0.0022, -0.055, 0.055) - this.diagK * 0.016 + runRoll + this.noise(t * 1.5, 21) * 0.011 * sh + Math.sin(t * 0.72) * 0.003;
    cam.rotateZ(roll * Math.max(0.5, SETTINGS.shake));
    cam.rotateX(this.noise(t * 1.5, 5) * 0.008 * sh);

    // Cinematic dark horror FOV (54° -> 46.5° diagonal weapon immersion + dynamic high-speed sprint FOV widen!)
    const fovT = lerp(54, 46.5, Math.max(this.aimK, this.diagK * 0.85)) + this.shotFov + 11.5 * this.sprintK * SETTINGS.fovEffect + 3.5 * this.runK * SETTINGS.fovEffect + this.dodgeK * 5.5 * SETTINGS.fovEffect - this.landK * 3;
    this.fovCur = damp(this.fovCur, fovT, 9, dt); cam.fov = this.fovCur; cam.updateProjectionMatrix();

    // Post-FX: ghost-free centered radial speed motion blur + foreground DOF on aim/weapon + shotgun blast shockwave distortion!
    if (!this.hasLastCam) { this.lastYaw = yaw; this.lastPitch = pitch; this.hasLastCam = true; }
    const dyaw = yaw - this.lastYaw, dpitch = pitch - this.lastPitch; this.lastYaw = yaw; this.lastPitch = pitch;
    const u = this.post.cine.uniforms; const mb = SETTINGS.motionBlur;
    u.uBlur.value = damp(u.uBlur.value, clamp(this.runK * 0.48 + this.sprintK * 0.88 + this.dodgeK * 0.95 + this.landK * 0.24 + this.shakeAmt * 0.20, 0, 1.45) * mb, 11, dt);
    u.uDistort.value = (this.runK * 0.08 + this.sprintK * 0.09 + this.dodgeK * 0.16 + P.recoil * 0.075) * SETTINGS.fovEffect * Math.min(1, mb + 0.35);
    u.uChroma.value = 0.0006 + this.runK * 0.0008 + this.sprintK * 0.0009 + this.dodgeK * 0.0018 + this.shakeAmt * 0.0014;
    u.uDir.value.set(clamp(dyaw * 0.12 * mb, -0.0028, 0.0028), clamp(-dpitch * 0.12 * mb, -0.0028, 0.0028));
    u.uHurt.value = P.hurtFlash * 0.8;
    u.uFlash.value = this.fx.flashLight.intensity / 480;
    u.uAimBlur.value = damp(u.uAimBlur.value, Math.max(this.aimK * 0.92, this.diagK * 0.52), 8, dt);
    // Heat haze follows the (hot) muzzle
    if (this.fx.heat > 0.015) {
      const hp = P.muzzleWorld().clone().project(cam);
      u.uHeatOrigin.value.set(clamp(hp.x * 0.5 + 0.5, 0, 1), clamp(hp.y * 0.5 + 0.5, 0, 1));
      u.uHeat.value = this.fx.heat * (hp.z < 1 ? 1 : 0);
    } else u.uHeat.value = 0;

    // Shotgun muzzle blast expanding refraction distortion ring
    if (this.blast > 0.004) {
      this.blastT = Math.min(1, this.blastT + dt * 4.4);
      this.blast *= Math.exp(-6.2 * dt);
      cam.updateMatrixWorld();
      const proj = this.blastWorld.clone().project(cam);
      u.uBlastOrigin.value.set(clamp(proj.x * 0.5 + 0.5, 0.08, 0.92), clamp(proj.y * 0.5 + 0.5, 0.08, 0.92));
      u.uBlast.value = this.blast;
      u.uBlastT.value = this.blastT;
    } else {
      this.blast = 0;
      u.uBlast.value = 0;
    }

    // Dodge air-displacement refraction wave behind/around player
    if (this.dodgeWave > 0.005) {
      this.dodgeWaveT = Math.min(1, this.dodgeWaveT + dt * 2.5);
      this.dodgeWave *= Math.exp(-4.2 * dt);
      cam.updateMatrixWorld();
      const dProj = this.dodgeWorld.clone().project(cam);
      u.uDodgeOrigin.value.set(clamp(dProj.x * 0.5 + 0.5, 0.1, 0.9), clamp(dProj.y * 0.5 + 0.5, 0.1, 0.9));
      u.uDodge.value = this.dodgeWave;
      u.uDodgeT.value = this.dodgeWaveT;
    } else {
      this.dodgeWave = 0;
      u.uDodge.value = 0;
    }

    // Stabilized aim point from convergent diagonal sight ray!
    const rd = d ? f3Base.clone() : focusStable.sub(camPosStable).normalize(); let best = 70; const w = rayWorld(camPosStable, rd, 70); if (w) best = w.dist;
    let onT = false;
    for (const e of this.enemies) { if (e.dead) continue; for (const [c, r] of e.spheres()) { const tt = ray_sphere(camPosStable, rd, c, r); if (tt > 0 && tt < best) { best = tt; onT = true; } } }
    if (this.creature) { for (const [c, r] of this.creature.spheres()) { const tt = ray_sphere(camPosStable, rd, c, r); if (tt > 0 && tt < best) { best = tt; onT = true; } } }
    this.aimPoint.copy(camPosStable).addScaledVector(rd, best); hud.onTarget = onT; void dts;
  }
}
