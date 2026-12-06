import { asset, clamp } from './config';

interface LoopTrack {
  src: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
}

const AUDIO_FILES: Record<string, string> = {
  stepBoots: 'audio/step_heavy_boots.mp3',
  walkHeavy: 'audio/armor_walk_heavy.mp3',
  march: 'audio/armor_march.mp3',
  walkNormal: 'audio/armor_walk_normal.mp3',
  walkGear: 'audio/armor_walk_gear.mp3',
  runClatter: 'audio/armor_run_clatter.mp3',
  sprintHeavy: 'audio/armor_sprint_heavy.mp3',
  shiftPlates: 'audio/armor_shift_plates.mp3',
  landMassive: 'audio/land_massive_impact.mp3',
  jumpClank: 'audio/armor_jump_clank.mp3',
  rustyCreak: 'audio/armor_rusty_creak.mp3',
  thickGroan: 'audio/armor_thick_groan.mp3',
};

/** Detect strong acoustic transients (individual heavy footsteps/clanks) inside a longer recording */
function detectTransients(buf: AudioBuffer, minGap = 0.52, maxPeaks = 16): number[] {
  const ch = buf.getChannelData(0);
  const sr = buf.sampleRate;
  const win = Math.max(1, Math.floor(sr * 0.035)); // 35ms RMS window
  const n = Math.floor(ch.length / win);
  const env = new Float32Array(n);
  let maxE = 0;
  for (let i = 0; i < n; i++) {
    let s = 0; const off = i * win;
    for (let j = 0; j < win; j++) { const v = ch[off + j]; s += v * v; }
    env[i] = Math.sqrt(s / win);
    if (env[i] > maxE) maxE = env[i];
  }
  if (maxE < 1e-4) return [0];
  const thr = maxE * 0.32;
  const peaks: number[] = [];
  let lastT = -9;
  for (let i = 1; i < n - 1; i++) {
    const t = (i * win) / sr;
    if (env[i] > thr && env[i] >= env[i - 1] && env[i] >= env[i + 1] && t - lastT >= minGap && t < buf.duration - 0.35) {
      // Back up ~25ms to catch the exact initial attack transient
      peaks.push(Math.max(0, t - 0.025));
      lastT = t;
      if (peaks.length >= maxPeaks) break;
    }
  }
  return peaks.length ? peaks : [0];
}

// Layered real recorded heavy armor audio + studio reverb + procedural weapon/impact synthesis
export class Sfx {
  ctx!: AudioContext;
  master!: GainNode;
  dry!: GainNode;
  wet!: GainNode;
  noiseBuf!: AudioBuffer;
  ready = false;
  vol = 0.8;

  private buffers: Record<string, AudioBuffer> = {};
  private transients: Record<string, number[]> = {};
  private loadingStarted = false;
  private loops: Partial<Record<'walkGear' | 'runClatter' | 'sprintHeavy', LoopTrack>> = {};
  private stepIdx = 0;
  private creakCool = 3.5;
  private turnCool = 0.4;

  init() {
    if (this.ready) return;
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.vol;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 4.5;
    this.master.connect(comp); comp.connect(c.destination);
    this.dry = c.createGain(); this.dry.connect(this.master);
    this.wet = c.createGain(); this.wet.gain.value = 0.36;
    const conv = c.createConvolver();
    const len = c.sampleRate * 2.2;
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.7);
    }
    conv.buffer = ir;
    this.wet.connect(conv); conv.connect(this.master);
    this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.ready = true;
    this.ambient();
    this.loadRealSounds();
  }

  private loadRealSounds() {
    if (this.loadingStarted || !this.ctx) return;
    this.loadingStarted = true;
    for (const [key, relPath] of Object.entries(AUDIO_FILES)) {
      fetch(asset(relPath))
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((ab) => (ab ? this.ctx.decodeAudioData(ab) : null))
        .then((buf) => {
          if (!buf) return;
          this.buffers[key] = buf;
          if (key === 'stepBoots' || key === 'walkHeavy' || key === 'march' || key === 'walkNormal' || key === 'shiftPlates' || key === 'rustyCreak' || key === 'thickGroan' || key === 'jumpClank') {
            this.transients[key] = detectTransients(buf, key === 'stepBoots' ? 0.55 : 0.45);
          }
          if (key === 'walkGear' || key === 'runClatter' || key === 'sprintHeavy') {
            this.startLoopBed(key, buf);
          }
        })
        .catch(() => { /* graceful fallback to procedural */ });
    }
  }

  private startLoopBed(key: 'walkGear' | 'runClatter' | 'sprintHeavy', buf: AudioBuffer) {
    if (!this.ready || this.loops[key]) return;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    // Trim slightly inside ends for clean seamless looping
    src.loopStart = Math.min(0.4, buf.duration * 0.1);
    src.loopEnd = Math.max(src.loopStart + 1, buf.duration - 0.4);
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = key === 'walkGear' ? 4200 : 6200;
    const gain = c.createGain();
    gain.gain.value = 0.0001;
    src.connect(filter); filter.connect(gain);
    this.out(gain, 0.25);
    src.start(0, src.loopStart);
    this.loops[key] = { src, gain, filter };
  }

  private playSlice(key: string, dur: number, gainAmt: number, rate = 1, wet = 0.3, delay = 0, full = false): boolean {
    if (!this.ready) return false;
    const buf = this.buffers[key];
    if (!buf) return false;
    const c = this.ctx;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    let offset = 0;
    let playDur = buf.duration;
    if (!full) {
      const peaks = this.transients[key];
      if (peaks && peaks.length) {
        offset = peaks[Math.floor(Math.random() * peaks.length)];
      } else {
        offset = Math.random() * Math.max(0, buf.duration - dur - 0.1);
      }
      playDur = Math.min(dur, Math.max(0.15, buf.duration - offset));
    }
    const g = c.createGain();
    const fadeIn = full ? 0.008 : 0.014;
    const fadeOut = Math.min(playDur * 0.35, full ? 0.12 : 0.14);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainAmt, t + fadeIn);
    g.gain.setValueAtTime(gainAmt, Math.max(t + fadeIn, t + playDur - fadeOut));
    g.gain.exponentialRampToValueAtTime(0.0001, t + playDur);
    src.connect(g);
    this.out(g, wet);
    src.start(t, offset, playDur + 0.04);
    return true;
  }

  resume() { this.init(); if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
  setVolume(v: number) { this.vol = v; if (this.master) this.master.gain.value = v; }

  private out(g: GainNode, wet = 0.3) {
    g.connect(this.dry);
    const s = this.ctx.createGain(); s.gain.value = wet; g.connect(s); s.connect(this.wet);
  }
  tone(f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0, wet = 0.3) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); this.out(g, wet); o.start(t); o.stop(t + dur + 0.05);
  }
  nz(dur: number, ftype: BiquadFilterType, f0: number, f1: number, q: number, gain: number, delay = 0, wet = 0.3, attack = 0.003) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loopStart = Math.random(); s.loop = true;
    const f = c.createBiquadFilter(); f.type = ftype; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); this.out(g, wet); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  private ambient() {
    const c = this.ctx;
    for (const f of [47, 49.5, 94]) {
      const o = c.createOscillator(); o.frequency.value = f; const g = c.createGain(); g.gain.value = 0.014;
      o.connect(g); g.connect(this.master); o.start();
    }
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 165;
    const g = c.createGain(); g.gain.value = 0.04; s.connect(f); f.connect(g); g.connect(this.master); s.start();
  }

  /** Continuous velocity-driven armor foley beds + subtle heavy iron creaks while turning/idling */
  updateLocomotion(dt: number, speed: number, grounded: boolean, turnRate: number) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    const move = grounded ? clamp((speed - 0.25) / 1.1, 0, 1) : 0;
    const run = grounded ? clamp((speed - 1.9) / 1.4, 0, 1) : 0;
    const sprint = grounded ? clamp((speed - 3.3) / 1.3, 0, 1) : 0;

    if (this.loops.walkGear) {
      const target = move * (1 - sprint * 0.45) * 0.34;
      this.loops.walkGear.gain.gain.setTargetAtTime(Math.max(0.0001, target), now, 0.12);
      this.loops.walkGear.src.playbackRate.setTargetAtTime(clamp(0.78 + speed * 0.08, 0.72, 1.12), now, 0.15);
    }
    if (this.loops.runClatter) {
      const target = run * (1 - sprint * 0.35) * 0.30;
      this.loops.runClatter.gain.gain.setTargetAtTime(Math.max(0.0001, target), now, 0.12);
      this.loops.runClatter.src.playbackRate.setTargetAtTime(clamp(0.80 + run * 0.2, 0.78, 1.08), now, 0.15);
    }
    if (this.loops.sprintHeavy) {
      const target = sprint * 0.36;
      this.loops.sprintHeavy.gain.gain.setTargetAtTime(Math.max(0.0001, target), now, 0.1);
      this.loops.sprintHeavy.src.playbackRate.setTargetAtTime(clamp(0.86 + sprint * 0.16, 0.85, 1.1), now, 0.15);
    }

    // Subtle heavy iron armor shifts on torso turns & atmospheric idle breathing
    this.turnCool -= dt;
    if (grounded && Math.abs(turnRate) > 0.75 && this.turnCool <= 0) {
      this.turnCool = 0.55 + Math.random() * 0.45;
      if (!this.playSlice('shiftPlates', 0.48, 0.24, 0.86 + Math.random() * 0.18, 0.32)) {
        this.rattle(0.7);
      }
      if (Math.random() < 0.35) {
        this.playSlice('rustyCreak', 0.55, 0.15, 0.88 + Math.random() * 0.18, 0.35);
      }
    }
    this.creakCool -= dt;
    if (grounded && speed < 0.25 && this.creakCool <= 0) {
      this.creakCool = 5.5 + Math.random() * 5.5;
      const pick = Math.random() < 0.55 ? 'rustyCreak' : Math.random() < 0.75 ? 'thickGroan' : 'shiftPlates';
      this.playSlice(pick, 0.9, 0.14, 0.85 + Math.random() * 0.16, 0.42);
    }
  }

  footstep(power = 1, run = 0) {
    const r = 0.84 + Math.random() * 0.18; // slightly deeper/heavier pitch for thick plate armor
    const p = clamp(power, 0.45, 1.4);
    // Layer 1: Heavy boot stomp on concrete
    const playedBoot = this.playSlice('stepBoots', 0.52, 0.72 * p, r * (0.94 + run * 0.08), 0.38);
    // Layer 2: Rotating real armored metallic footstep recordings
    const armorKeys = run > 0.5 ? ['march', 'walkHeavy', 'walkNormal'] : ['walkHeavy', 'walkNormal', 'march'];
    const key = armorKeys[this.stepIdx++ % armorKeys.length];
    const playedArmor = this.playSlice(key, 0.48, (0.52 + run * 0.18) * p, r * (0.92 + run * 0.1), 0.32, 0.015);
    // Layer 3: Subtle sub-bass weight thud so every footstep feels massive
    this.tone(72 * r, 30, 0.22, (playedBoot ? 0.38 : 0.72) * p, 'sine', 0, 0.35);
    if (!playedBoot && !playedArmor) {
      this.tone(130 * r, 60, 0.1, 0.25 * p, 'triangle');
      this.nz(0.14, 'bandpass', 1600 * r, 520, 3.5, 0.28 * p, 0, 0.35);
    }
  }

  rattle(a = 1) {
    if (this.playSlice('shiftPlates', 0.52, clamp(0.32 * a, 0.12, 0.65), 0.86 + Math.random() * 0.2, 0.32)) return;
    this.nz(0.28, 'bandpass', 4200, 2800, 6, 0.05 * a, 0, 0.2, 0.01);
    this.nz(0.18, 'highpass', 5200, 3800, 1, 0.035 * a, 0.05, 0.2);
  }

  jump() {
    const ok = this.playSlice('jumpClank', 0.65, 0.55, 0.92 + Math.random() * 0.12, 0.36);
    this.playSlice('shiftPlates', 0.55, 0.36, 0.95, 0.3, 0.04);
    this.tone(110, 58, 0.28, 0.42, 'sine', 0, 0.35);
    if (!ok) this.rattle(1.8);
  }

  land(power = 1) {
    const p = clamp(power, 0.5, 1.3);
    const playedMassive = this.playSlice('landMassive', 1.8, 0.88 * p, 0.88 + Math.random() * 0.12, 0.45, 0, true);
    this.playSlice('thickGroan', 0.85, 0.28 * p, 0.88, 0.4, 0.08);
    this.tone(58, 22, 0.65, (playedMassive ? 0.55 : 0.95) * p, 'sine', 0, 0.5);
    if (!playedMassive) {
      this.nz(0.3, 'lowpass', 1500, 120, 0.8, 0.7 * p, 0, 0.5);
      this.rattle(1.8 * p);
    }
  }

  swing(heavy = false) {
    const d = heavy ? 0.62 : 0.42;
    this.nz(d, 'bandpass', 260, heavy ? 1400 : 1900, 1.1, heavy ? 0.5 : 0.34, 0, 0.45, d * 0.55);
    this.nz(d, 'lowpass', 700, 150, 0.7, heavy ? 0.5 : 0.25, 0.02, 0.4, d * 0.5);
    if (heavy) {
      this.tone(70, 40, 0.5, 0.25, 'sine', 0.1);
      this.playSlice('thickGroan', 0.6, 0.22, 0.92, 0.35);
    }
  }
  swordHit(power = 1) {
    for (const [f, g] of [[520, 0.22], [815, 0.18], [1330, 0.12], [2210, 0.07], [3300, 0.04]] as const) this.tone(f * (1 + Math.random() * 0.02), f * 0.99, 0.9, g * power, 'sine', 0, 0.55);
    this.nz(0.08, 'highpass', 1500, 900, 0.8, 0.7 * power);
    this.tone(95, 42, 0.3, 0.7 * power, 'sine');
  }
  fleshHit(power = 1) { this.tone(110, 38, 0.3, 0.8 * power, 'sine'); this.nz(0.2, 'lowpass', 1800, 200, 1, 0.5 * power); this.swordHit(0.35 * power); }
  shotgun() {
    this.nz(0.5, 'lowpass', 7000, 260, 0.7, 1.0, 0, 0.7);
    this.nz(0.07, 'highpass', 2200, 1500, 0.7, 0.9, 0, 0.5);
    this.tone(150, 32, 0.6, 1.0, 'sine', 0, 0.5);
    this.tone(60, 28, 0.9, 0.7, 'sine', 0.01, 0.4);
    this.nz(1.9, 'lowpass', 1100, 120, 0.6, 0.32, 0.05, 1.0, 0.05);
    this.pump(0.55);
  }
  pump(delay = 0.5) {
    this.nz(0.09, 'bandpass', 1800, 900, 4, 0.35, delay, 0.3);
    this.tone(2400, 1800, 0.04, 0.12, 'square', delay + 0.01);
    this.nz(0.1, 'bandpass', 1200, 600, 5, 0.4, delay + 0.2, 0.3);
    this.tone(180, 90, 0.08, 0.3, 'triangle', delay + 0.2);
  }
  shell() { this.tone(3300, 3200, 0.18, 0.13, 'sine', 0, 0.5); this.tone(2400, 2300, 0.2, 0.09, 'sine', 0.07, 0.5); this.tone(3100, 3000, 0.15, 0.05, 'sine', 0.15, 0.5); }
  equip() {
    this.playSlice('shiftPlates', 0.42, 0.28, 1.05, 0.3);
    this.nz(0.3, 'bandpass', 900, 3200, 3, 0.3, 0, 0.4, 0.1);
    this.tone(1900, 1400, 0.04, 0.18, 'square', 0.28);
    this.nz(0.08, 'bandpass', 1500, 800, 5, 0.3, 0.3);
  }
  reload() {
    this.playSlice('shiftPlates', 0.55, 0.24, 0.95, 0.28, 0.1);
    for (let i = 0; i < 4; i++) { this.nz(0.07, 'bandpass', 2200, 1500, 5, 0.3, 0.3 + i * 0.28, 0.3); this.tone(1700, 1300, 0.05, 0.15, 'square', 0.3 + i * 0.28); }
    this.pump(1.5);
  }
  hurt() { this.tone(90, 35, 0.4, 0.9, 'sawtooth', 0, 0.4); this.nz(0.3, 'lowpass', 900, 150, 1, 0.5); this.rattle(2); }
  growl() { this.tone(75, 52, 0.7, 0.35, 'sawtooth', 0, 0.6); this.nz(0.6, 'lowpass', 400, 150, 2, 0.2); }
  dodge() {
    this.nz(0.35, 'bandpass', 500, 2500, 1, 0.25, 0, 0.4, 0.12);
    this.playSlice('jumpClank', 0.6, 0.52, 0.96, 0.35);
    this.playSlice('shiftPlates', 0.55, 0.42, 1.0, 0.3, 0.05);
    this.footstep(0.85, 1);
  }
  empty() { this.tone(1500, 1100, 0.05, 0.2, 'square'); this.nz(0.05, 'highpass', 3000, 3000, 1, 0.2); }
}
export const sfx = new Sfx();
