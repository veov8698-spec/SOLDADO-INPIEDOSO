import * as THREE from 'three';
import { Assets, buildWeapon, loadAssets } from './assets';
import { Enemy, Player, Ctx } from './actors';
import { applyQualityDefaults, clamp, damp, lerp, QUALITY_PRESETS, QualityPreset, SETTINGS } from './config';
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
  attack: '', fps: 0, tris: 0, lod: 0, reloading: false, drawCalls: 0,
  qualityLabel: 'Alta', renderPct: 100, contextLost: false,
};

export class Game {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera: THREE.PerspectiveCamera;
  studio!: Studio; fx!: FX; post!: Post; input: Input; player!: Player; enemies: Enemy[] = []; assets!: Assets; ctx!: Ctx;
  camYaw = 0; camPitch = 0.12; camDist = 3.6; pivot = new V3(0, 1.9, -9); camPos = new V3(); aimK = 0; sprintK = 0; dodgeK = 0; fovCur = 62;
  hitStopT = 0; shakeAmt = 0; kickV = 0; kick = 0; bump = 0; bumpV = 0; lastSteps = 0; lastYaw = 0; lastPitch = 0; landK = 0;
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 0.9;
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.08, 140);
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
    this.studio = new Studio(this.scene, this.renderer, spec.shadowSize);

    progress(0.72, 'Montando efeitos e projéteis');
    await yieldFrame();
    if (this.disposed) return;

    const shellProto = buildWeapon(this.assets, 'Shell'); shellProto.userData.body.scale.setScalar(1);
    this.fx = new FX(this.scene, shellProto);
    this.fx.onShellBounce = () => sfx.shell();
    this.ctx = {
      fx: this.fx, input: this.input, camYaw: 0, aimPoint: this.aimPoint, enemies: this.enemies, player: null as any, time: 0,
      hitStop: (t) => { this.hitStopT = Math.max(this.hitStopT, t); },
      shake: (a) => { this.shakeAmt = Math.min(2.2, this.shakeAmt + a * 0.5); },
      camKick: (p) => { this.kickV += p * 9; },
      msg: (s) => { hud.msg = s; hud.msgT = 2.4; },
    };

    progress(0.80, 'Montando Soldado e Armamentos');
    await yieldFrame();
    if (this.disposed) return;

    this.player = new Player(this.assets, () => this.ctx); this.ctx.player = this.player;
    this.scene.add(this.player.ch.holder);
    // NPCs removidos conforme solicitado (modo solo de testes e inspeção 360°)
    this.enemies.length = 0;

    progress(0.88, 'Configurando pós-processamento');
    await yieldFrame();
    if (this.disposed) return;

    this.post = new Post(this.renderer, this.scene, this.camera, w, h, [this.studio.fxGroup, this.fx.group], {
      samples: spec.samples, aoScale: spec.aoScale, aoSamples: spec.aoSamples,
    });
    this.post.gtao.enabled = SETTINGS.ao;
    this.post.bloom.enabled = SETTINGS.bloom;
    this.studio.key.castShadow = SETTINGS.shadows;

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
      if (inp.wheel) this.camDist = clamp(this.camDist + inp.wheel * 0.35, 1.55, 6.2);
    }
    this.ctx.camYaw = this.dbgCam ? this.dbgCam.yaw : this.camYaw; this.ctx.time = this.time;
    // simulation
    P.update(dts, this.ctx);
    sfx.updateLocomotion(dts, Math.hypot(P.vel.x, P.vel.z), P.grounded, P.turnRate);
    if (this.lodForce >= 0) { P.ch.setLOD(this.lodForce); }
    else P.ch.setLodByDistance(this.camera.position.distanceTo(P.pos.clone().setY(1.5)), spec.lodBias * this.dynLodMul);
    this.fx.update(dts); this.studio.update(dts, this.time, P.pos);
    this.updateCamera(dt, dts);
    this.post.cine.uniforms.uTime.value = this.time % 100;
    this.renderer.info.reset(); this.post.render(dt);
    // hud
    hud.hp = P.hp; hud.stam = P.stam; hud.ammo = P.ammo; hud.reserve = P.reserve; hud.aiming = P.aiming; hud.sprinting = P.sprinting; hud.running = P.running;
    hud.yaw = this.camYaw; hud.locked = inp.locked; hud.soft = inp.softLook; hud.dead = P.dead; hud.hurt = P.hurtFlash; hud.kills = (P as any).kills || 0;
    hud.swordOut = P.swordTgt > 0; hud.gunOut = P.gunTgt > 0; hud.attack = P.atk ? P.atk.name : ''; hud.reloading = P.reloadT > 0; hud.lod = P.ch.lodIndex;
    hud.enemies = this.enemies.map((e) => ({ x: e.pos.x - P.pos.x, z: e.pos.z - P.pos.z, alive: !e.dead }));
    hud.msgT -= dt; if (hud.msgT <= 0) hud.msg = '';
    if (this.fpsN === 0) { hud.tris = this.renderer.info.render.triangles; hud.drawCalls = this.renderer.info.render.calls; }
    inp.endFrame();
  }

  updateCamera(dt: number, dts: number) {
    const P = this.player, cam = this.camera, d = this.dbgCam;
    this.aimK = damp(this.aimK, P.aiming || P.raise > 0.9 && P.fireT < 0.6 ? 1 : 0, 9, dt);
    const spN = Math.hypot(P.vel.x, P.vel.z);
    this.sprintK = damp(this.sprintK, P.sprinting ? 1 : P.running ? 0.28 : 0, 3.2, dt);
    this.dodgeK = damp(this.dodgeK, P.dodgeT > 0 ? 1 : 0, 10, dt);
    this.landK = Math.max(this.landK - dt * 2.2, P.landT);
    // step bumps -> camera spring
    if (P.stepEvents !== this.lastSteps) { this.bumpV -= 0.55 * P.lastStepPower * (P.sprinting ? 1.4 : 1) * Math.min(3, P.stepEvents - this.lastSteps); this.lastSteps = P.stepEvents; }
    this.bumpV += (-this.bump * 110 - this.bumpV * 12) * dt; this.bump += this.bumpV * dt;
    this.kickV += (-this.kick * 90 - this.kickV * 11) * dt; this.kick += this.kickV * dt;
    this.shakeAmt *= Math.exp(-5.5 * dt);
    const yaw = d ? d.yaw : this.camYaw, pitch = (d ? d.pitch : this.camPitch) + this.kick * 0.5;
    const baseDist = d ? d.dist : lerp(this.camDist, Math.min(this.camDist, 2.45), this.aimK);
    const dist = baseDist - this.sprintK * 0.12 + P.landT * 0.14;
    const zoomNorm = clamp((this.camDist - 1.75) / 2.2, 0, 1);
    const offX = d ? d.offX : lerp(0.18 + 0.45 * zoomNorm, 0.92, this.aimK);
    // pivot follows with lag (more during direction changes / sprint)
    const target = d?.target ? d.target.clone() : P.pos.clone().add(new V3(0, (d ? d.h : 1.95) - this.landK * 0.35 - P.dodgeT * 0.3, 0));
    const lam = d ? 40 : lerp(13, 6.5, clamp(spN / 5 + this.dodgeK, 0, 1)) + this.aimK * 6;
    this.pivot.lerp(target, 1 - Math.exp(-lam * dt));
    const sy = Math.sin(yaw), cyw = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const f3 = new V3(sy * cp, -sp, cyw * cp); const right = new V3(-cyw, 0, sy);
    const camPos = this.pivot.clone().addScaledVector(f3, -dist).addScaledVector(right, offX).add(new V3(0, 0.18, 0));
    // walking / running camera motion (weight of each footstep)
    const gw = P.ch.gaitW, ph = P.ch.phase, run = this.sprintK;
    const bobY = Math.sin(ph * Math.PI * 4) * (0.016 + 0.02 * run) * gw, bobX = Math.sin(ph * Math.PI * 2) * (0.012 + 0.014 * run) * gw;
    camPos.addScaledVector(right, bobX); camPos.y += bobY + this.bump * 0.045;
    // camera lag on direction change: trail opposite to acceleration
    camPos.addScaledVector(right, P.accel.x * 0.006).addScaledVector(f3, P.accel.z * 0.004);
    // shake: sprint rumble + impacts
    const sh = (this.shakeAmt + run * 0.35 + this.dodgeK * 0.2) * SETTINGS.shake, t = this.time;
    camPos.x += this.noise(t, 1) * 0.02 * sh; camPos.y += this.noise(t, 7) * 0.02 * sh; camPos.z += this.noise(t, 13) * 0.012 * sh;
    // collision with the studio / blocks (controlled)
    const dv = camPos.clone().sub(this.pivot); const len = dv.length(); dv.divideScalar(len);
    const hit = rayWorld(this.pivot, dv, len + 0.3, false);
    if (hit && hit.dist < len + 0.3) camPos.copy(this.pivot).addScaledVector(dv, Math.max(0.5, hit.dist - 0.32));
    camPos.y = Math.max(0.35, camPos.y);
    cam.position.copy(camPos); this.camPos.copy(camPos);
    const orbitLook = this.pivot.clone().addScaledVector(right, offX * 0.35).add(new V3(0, -0.08, 0));
    const aimLook = camPos.clone().addScaledVector(f3, 12);
    cam.lookAt(orbitLook.lerp(aimLook, this.aimK));
    const roll = clamp(-P.turnRate * 0.012 - P.accel.x * 0.0018, -0.045, 0.045) + this.noise(t, 21) * 0.006 * sh;
    cam.rotateZ(roll * SETTINGS.shake + (d ? 0 : 0));
    cam.rotateX(this.noise(t, 5) * 0.004 * sh);
    // cinematic FOV
    const fovT = lerp(62, 50, this.aimK) + 10 * this.sprintK * SETTINGS.fovEffect + this.dodgeK * 6 * SETTINGS.fovEffect - this.landK * 3;
    this.fovCur = damp(this.fovCur, fovT, 8, dt); cam.fov = this.fovCur; cam.updateProjectionMatrix();
    // post-fx: controlled motion blur, distortion, chroma
    const dyaw = yaw - this.lastYaw, dpitch = pitch - this.lastPitch; this.lastYaw = yaw; this.lastPitch = pitch;
    const u = this.post.cine.uniforms; const mb = SETTINGS.motionBlur;
    u.uBlur.value = damp(u.uBlur.value, clamp(this.sprintK * 0.85 + this.dodgeK * 0.8 + this.landK * 0.25 + this.shakeAmt * 0.12, 0, 1.2) * mb, 10, dt);
    u.uDistort.value = this.sprintK * 0.11 * SETTINGS.fovEffect * Math.min(1, mb + 0.3);
    u.uChroma.value = 0.0006 + this.sprintK * 0.0012 + this.shakeAmt * 0.0006;
    u.uDir.value.set(clamp(dyaw * 0.35 * mb, -0.012, 0.012), clamp(-dpitch * 0.35 * mb, -0.012, 0.012));
    u.uHurt.value = P.hurtFlash * 0.8; u.uFlash.value = this.fx.flashLight.intensity / 600;
    // aim point (center reticle ray)
    const rd = f3.clone(); let best = 70; const w = rayWorld(cam.position, rd, 70); if (w) best = w.dist;
    let onT = false;
    for (const e of this.enemies) { if (e.dead) continue; for (const [c, r] of e.spheres()) { const tt = ray_sphere(cam.position, rd, c, r); if (tt > 0 && tt < best) { best = tt; onT = true; } } }
    this.aimPoint.copy(cam.position).addScaledVector(rd, best); hud.onTarget = onT; void dts;
  }
}
