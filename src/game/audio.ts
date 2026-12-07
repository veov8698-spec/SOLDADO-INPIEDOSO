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
  shotgunBlast: 'audio/shotgun_blast.mp3',
  cDeep: 'audio/creature_deep.mp3',
  cStomach: 'audio/creature_stomach.mp3',
  cDistorted: 'audio/creature_distorted.mp3',
  cJaws: 'audio/creature_jaws.mp3',
  cOverlap: 'audio/creature_overlap.mp3',
  cRoar: 'audio/creature_roar.mp3',
  cTentacles: 'audio/creature_tentacles.mp3',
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
  private creatureLoops: Partial<Record<'cDeep' | 'cStomach' | 'cTentacles', LoopTrack>> = {};
  private creatureBus: GainNode | null = null;
  private creatureFilter: BiquadFilterNode | null = null;
  private creaturePanner: StereoPannerNode | null = null;
  private creatureDry: GainNode | null = null;
  private creatureWet: GainNode | null = null;
  private cVocalCool = 2.8;
  private cWetCool = 1.9;
  private cRoarCool = 8.5;
  private stepIdx = 0;
  private creakCool = 3.5;
  private turnCool = 0.4;
  private envCool = 7.0;
  private ambGain: GainNode | null = null;
  private bassBoost: BiquadFilterNode | null = null;
  private satCurve!: Float32Array<ArrayBuffer>;
  private cavern: ConvolverNode | null = null;
  private cavernIn: GainNode | null = null;

  init() {
    if (this.ready) return;
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.vol;
    // Warm sub-bass shelf so heavy boots, steel armor & 12-gauge shotgun have real floor-shaking weight
    this.bassBoost = c.createBiquadFilter();
    this.bassBoost.type = 'lowshelf'; this.bassBoost.frequency.value = 115; this.bassBoost.gain.value = 6.0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -11; comp.ratio.value = 4.2; comp.attack.value = 0.004; comp.release.value = 0.16;
    this.master.connect(this.bassBoost); this.bassBoost.connect(comp); comp.connect(c.destination);
    this.dry = c.createGain(); this.dry.connect(this.master);
    this.wet = c.createGain(); this.wet.gain.value = 0.42;
    const conv = c.createConvolver();
    const len = c.sampleRate * 2.6;
    const ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    }
    conv.buffer = ir;
    this.wet.connect(conv); conv.connect(this.master);
    this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    // Soft-clipping analog saturation curve for realistic 12-gauge shotgun punch
    this.satCurve = new Float32Array(new ArrayBuffer(512 * 4));
    for (let i = 0; i < 512; i++) { const x = (i * 2) / 511 - 1; this.satCurve[i] = Math.tanh(x * 3.2); }
    // Spatialized sinister creature audio bus (distance-attenuated lowpass + stereo panner + eerie hall reverb!)
    this.creatureBus = c.createGain();
    this.creatureFilter = c.createBiquadFilter();
    this.creatureFilter.type = 'lowpass'; this.creatureFilter.frequency.value = 650; this.creatureFilter.Q.value = 0.85;
    this.creaturePanner = typeof c.createStereoPanner === 'function' ? c.createStereoPanner() : null;
    this.creatureDry = c.createGain(); this.creatureDry.gain.value = 0.0001;
    this.creatureWet = c.createGain(); this.creatureWet.gain.value = 0.0001;
    this.creatureBus.connect(this.creatureFilter);
    if (this.creaturePanner) {
      this.creatureFilter.connect(this.creaturePanner);
      this.creaturePanner.connect(this.creatureDry);
      this.creaturePanner.connect(this.creatureWet);
    } else {
      this.creatureFilter.connect(this.creatureDry);
      this.creatureFilter.connect(this.creatureWet);
    }
    this.creatureDry.connect(this.dry);
    this.creatureWet.connect(this.wet);

    this.buildCavern();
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
          if (key === 'cDeep' || key === 'cStomach' || key === 'cTentacles') {
            this.startCreatureLoop(key, buf);
          }
        })
        .catch(() => { /* graceful fallback to procedural */ });
    }
  }

  private startCreatureLoop(key: 'cDeep' | 'cStomach' | 'cTentacles', buf: AudioBuffer) {
    if (!this.ready || !this.creatureBus || this.creatureLoops[key]) return;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = Math.min(0.35, buf.duration * 0.08);
    src.loopEnd = Math.max(src.loopStart + 0.8, buf.duration - 0.35);
    src.playbackRate.value = key === 'cDeep' ? 0.86 : key === 'cStomach' ? 0.90 : 0.92;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = key === 'cDeep' ? 520 : key === 'cStomach' ? 900 : 3400;
    const gain = c.createGain();
    gain.gain.value = 0.0001;
    src.connect(filter); filter.connect(gain); gain.connect(this.creatureBus);
    src.start(0, src.loopStart + Math.random() * Math.max(0.1, src.loopEnd - src.loopStart - 0.2));
    this.creatureLoops[key] = { src, gain, filter };
  }

  private playCreatureOneShot(key: string, gainAmt: number, rate = 0.92) {
    if (!this.ready || !this.creatureBus) return;
    const buf = this.buffers[key];
    if (!buf) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    const dur = buf.duration / rate;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainAmt, t + 0.06);
    g.gain.setValueAtTime(gainAmt, Math.max(t + 0.07, t + dur - 0.22));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(g); g.connect(this.creatureBus);
    src.start(t);
  }

  /** Spatial proximity-driven sinister horror soundscape for the aberration (swells & gets wetter/louder as you approach!) */
  updateCreature(dt: number, dist: number, pan: number) {
    if (!this.ready || !this.creatureDry || !this.creatureWet || !this.creatureFilter) return;
    const now = this.ctx.currentTime;
    // Always faintly ominous in the arena hall even far away (0.09), swelling dramatically up to 1.0 within 3.5m!
    const rawProx = clamp(1 - (dist - 3.2) / 21.0, 0, 1);
    const prox = 0.09 + 0.91 * Math.pow(rawProx, 1.45);

    if (this.creaturePanner) this.creaturePanner.pan.setTargetAtTime(clamp(pan, -0.88, 0.88), now, 0.08);
    // Lowpass opens from eerie muffled dark sub-rumble (320Hz far) to visceral wet detail (7800Hz close!)
    this.creatureFilter.frequency.setTargetAtTime(320 + Math.pow(rawProx, 1.3) * 7480, now, 0.14);
    // Far = heavy reverberant dread; Close = direct claustrophobic punch + cavernous tail
    this.creatureDry.gain.setTargetAtTime(0.04 + prox * 1.05, now, 0.12);
    this.creatureWet.gain.setTargetAtTime(0.24 + prox * 0.72, now, 0.12);

    // Continuous overlapping beds: deep presence, stomach rumble, wet slithering tentacles
    if (this.creatureLoops.cDeep) {
      this.creatureLoops.cDeep.gain.gain.setTargetAtTime(0.24 + prox * 0.42, now, 0.18);
    }
    if (this.creatureLoops.cStomach) {
      this.creatureLoops.cStomach.gain.gain.setTargetAtTime(0.14 + prox * 0.52, now, 0.18);
    }
    if (this.creatureLoops.cTentacles) {
      this.creatureLoops.cTentacles.gain.gain.setTargetAtTime(0.04 + Math.pow(rawProx, 1.2) * 0.50, now, 0.16);
    }

    // Periodic sinister distorted groans & overlapping horror voices (faster & louder when close)
    this.cVocalCool -= dt * (0.75 + rawProx * 0.85);
    if (this.cVocalCool <= 0) {
      this.cVocalCool = 4.2 + Math.random() * 4.5;
      const pick = Math.random() < 0.55 ? 'cDistorted' : 'cOverlap';
      this.playCreatureOneShot(pick, 0.32 + rawProx * 0.45, 0.82 + Math.random() * 0.18);
    }
    // Periodic wet jaws snapping/slobbering (especially creepy as you approach!)
    this.cWetCool -= dt * (0.65 + rawProx * 1.1);
    if (this.cWetCool <= 0) {
      this.cWetCool = 3.2 + Math.random() * 3.8;
      this.playCreatureOneShot('cJaws', 0.25 + rawProx * 0.62, 0.86 + Math.random() * 0.22);
    }
    // Intense sudden aggressive guttural snarl when getting dangerously close (< 9.5m)
    this.cRoarCool -= dt;
    if (rawProx > 0.55 && this.cRoarCool <= 0) {
      this.cRoarCool = 9.5 + Math.random() * 7.5;
      this.playCreatureOneShot('cRoar', 0.42 + rawProx * 0.48, 0.84 + Math.random() * 0.14);
    }
  }

  creatureHit(pellets = 4) {
    const p = clamp(0.65 + pellets * 0.08, 0.7, 1.35);
    // Heavy sub-bass meat thud + wet tearing flesh squelch + secondary gore splatters
    this.tone(128, 30, 0.24, 0.92 * p, 'sine', 0, 0.45);
    this.tone(74, 24, 0.34, 0.68 * p, 'triangle', 0.01, 0.5);
    this.nz(0.16, 'bandpass', 1550, 320, 2.2, 0.72 * p, 0.008, 0.42, 0.004);
    this.nz(0.22, 'lowpass', 950, 140, 1.0, 0.62 * p, 0.012, 0.48, 0.006);
    // Delayed wet mucus & dripping splatter specks
    this.nz(0.08, 'bandpass', 2200, 620, 3.6, 0.26 * p, 0.065, 0.35, 0.003);
    this.nz(0.09, 'bandpass', 1750, 480, 3.2, 0.22 * p, 0.135, 0.38, 0.003);
    // Creature guttural pain roar + wet jaws reaction
    this.playCreatureOneShot('cRoar', 0.92 * Math.min(1.15, p), 0.84 + Math.random() * 0.14);
    this.playCreatureOneShot('cJaws', 0.64, 0.92 + Math.random() * 0.14);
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
    this.ambGain = c.createGain();
    this.ambGain.gain.value = 1.0;
    this.ambGain.connect(this.master);
    // Deep industrial chamber sub-hum
    for (const [f, gn] of [[38, 0.022], [41.5, 0.018], [76, 0.012]] as const) {
      const o = c.createOscillator(); o.frequency.value = f;
      const g = c.createGain(); g.gain.value = gn;
      o.connect(g); g.connect(this.ambGain); o.start();
    }
    // Dynamic breathing hall air draft (LFO-swept lowpass noise)
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 145; f.Q.value = 1.4;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.09;
    const lfoG = c.createGain(); lfoG.gain.value = 55;
    lfo.connect(lfoG); lfoG.connect(f.frequency); lfo.start();
    const g = c.createGain(); g.gain.value = 0.055;
    s.connect(f); f.connect(g); g.connect(this.ambGain); s.start();
    // Subtle metallic ventilation resonance (slowly pulsing bandpass)
    const s2 = c.createBufferSource(); s2.buffer = this.noiseBuf; s2.loop = true;
    const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 280; f2.Q.value = 3.5;
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.055;
    const lfoG2 = c.createGain(); lfoG2.gain.value = 90;
    lfo2.connect(lfoG2); lfoG2.connect(f2.frequency); lfo2.start();
    const g2 = c.createGain(); g2.gain.value = 0.018;
    s2.connect(f2); f2.connect(g2); g2.connect(this.ambGain); s2.start();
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
      this.playSlice(pick, 0.9, 0.14, 0.78 + Math.random() * 0.16, 0.45);
    }
    // Dynamic distant industrial hall metal echo (gives living depth to the arena)
    this.envCool -= dt;
    if (this.envCool <= 0) {
      this.envCool = 8.5 + Math.random() * 9.0;
      const pick = Math.random() < 0.5 ? 'thickGroan' : 'rustyCreak';
      this.playSlice(pick, 1.35, 0.085, 0.62 + Math.random() * 0.14, 0.92);
    }
  }

  footstep(power = 1, run = 0) {
    // Deep heavy steel boots planting into concrete floor
    const r = 0.73 + Math.random() * 0.14;
    const p = clamp(power, 0.5, 1.45);
    // Layer 1: Deep pitched heavy boot stomp
    const playedBoot = this.playSlice('stepBoots', 0.58, 0.82 * p, r * (0.94 + run * 0.08), 0.44);
    // Layer 2: Heavy deep steel plate impact
    const armorKeys = run > 0.5 ? ['march', 'walkHeavy', 'walkNormal'] : ['walkHeavy', 'march', 'walkNormal'];
    const key = armorKeys[this.stepIdx++ % armorKeys.length];
    const playedArmor = this.playSlice(key, 0.52, (0.58 + run * 0.2) * p, r * (0.9 + run * 0.08), 0.36, 0.014);
    // Layer 3: Concrete floor-shaking sub-bass thump + dark steel resonance
    this.tone(56 * r, 21, 0.28, (playedBoot ? 0.65 : 0.9) * p, 'sine', 0, 0.42);
    this.nz(0.18, 'lowpass', 240 * r, 75, 0.9, 0.42 * p, 0, 0.38);
    this.tone(185 * r, 118 * r, 0.16, 0.16 * p, 'triangle', 0.01, 0.32);
    if (!playedBoot && !playedArmor) {
      this.nz(0.14, 'bandpass', 1200 * r, 380, 3.2, 0.28 * p, 0, 0.35);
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
  /** Large stone-cavern impulse response: discrete early reflections (walls/ceiling/gate) + dense dark exponential tail (RT60 ~4s). */
  private buildCavern() {
    const c = this.ctx; const sr = c.sampleRate; const len = Math.floor(sr * 4.4);
    const ir = c.createBuffer(2, len, sr);
    const room = [0.019, 0.031, 0.047, 0.068, 0.093, 0.127, 0.171, 0.226, 0.289]; // reflection times (s) ~ 6..100 m paths
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0, lp2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr; const env = Math.exp(-t * 1.55) * (1 - Math.exp(-t * 90));
        // frequency-dependent decay: highs die fast, lows ring long (stone absorbs treble)
        const n = Math.random() * 2 - 1; const k = Math.exp(-t * 0.9) * 0.55 + 0.04;
        lp += (n - lp) * k; lp2 += (lp - lp2) * (k * 0.7 + 0.02);
        d[i] = lp2 * env * 2.4;
      }
      room.forEach((tt, j) => { const idx = Math.floor((tt + (ch ? 0.0037 : 0) + (ch ? -1 : 1) * j * 0.0006) * sr); if (idx < len) { const a = (0.8 - j * 0.07) * (j % 2 ? -1 : 1); for (let q = 0; q < 14; q++) if (idx + q < len) d[idx + q] += a * Math.exp(-q * 0.35); } });
    }
    this.cavern = c.createConvolver(); this.cavern.buffer = ir;
    this.cavernIn = c.createGain(); this.cavernIn.gain.value = 1;
    const pre = c.createDelay(0.2); pre.delayTime.value = 0.034;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38;
    const rg = c.createGain(); rg.gain.value = 0.95;
    this.cavernIn.connect(pre); pre.connect(this.cavern); this.cavern.connect(hp); hp.connect(rg); rg.connect(this.master);
  }

  shotgun() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    // Duck ambient briefly under the massive 12-gauge blast
    if (this.ambGain) {
      this.ambGain.gain.cancelScheduledValues(t);
      this.ambGain.gain.setValueAtTime(0.25, t);
      this.ambGain.gain.linearRampToValueAtTime(1.0, t + 2.2);
    }
    // ---- shot bus: muffled body -> saturation -> [dry] + [cavern send] + [distant slap echoes] ----
    const bus = c.createGain(); bus.gain.value = 1;
    const body = c.createBiquadFilter(); body.type = 'lowpass'; body.frequency.setValueAtTime(5200, t); body.frequency.exponentialRampToValueAtTime(1500, t + 0.35); body.Q.value = 0.55; // dull the sharp crack
    const thump = c.createBiquadFilter(); thump.type = 'peaking'; thump.frequency.value = 95; thump.gain.value = 7; thump.Q.value = 0.9;
    const sat = c.createWaveShaper(); sat.curve = this.satCurve; const satG = c.createGain(); satG.gain.value = 0.62;
    bus.connect(body); body.connect(thump); thump.connect(sat); sat.connect(satG);
    const dry = c.createGain(); dry.gain.value = 0.66; satG.connect(dry); dry.connect(this.master);
    // generic room send as well (existing studio reverb tail)
    const rs = c.createGain(); rs.gain.value = 0.35; satG.connect(rs); rs.connect(this.wet);
    // large cavern reverb (dominant tail = size of the space)
    const cs = c.createGain(); cs.gain.value = 1.15; satG.connect(cs); if (this.cavernIn) cs.connect(this.cavernIn);
    // distant reflections: stone walls & ceiling slap-back, progressively darker, ping-ponged L/R
    [[0.17, -0.7, 0.34, 2400], [0.31, 0.75, 0.26, 1500], [0.52, -0.5, 0.18, 950], [0.83, 0.55, 0.12, 620]].forEach(([dt, pan, g, f]) => {
      const d = c.createDelay(1.2); d.delayTime.value = dt;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f; lp.Q.value = 0.5;
      const eg = c.createGain(); eg.gain.value = g;
      satG.connect(d); d.connect(lp); lp.connect(eg);
      if (typeof c.createStereoPanner === 'function') { const pn = c.createStereoPanner(); pn.pan.value = pan; eg.connect(pn); pn.connect(this.master); if (this.cavernIn) pn.connect(this.cavernIn); }
      else eg.connect(this.master);
    });
    const buf = this.buffers.shotgunBlast;
    if (buf) {
      // real recorded blast, slowed slightly (bigger bore) -> weighty
      const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = 0.86 + Math.random() * 0.05;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1.15, t + 0.006);
      src.connect(g); g.connect(bus); src.start(t, 0, Math.min(buf.duration, 2.6));
    } else {
      this.nz(0.5, 'lowpass', 3000, 160, 0.8, 0.8, 0, 0.7, 0.002);
    }
    // --- synthesized layers to give the shot chest-thumping body ---
    const tone = (f0: number, f1: number, dur: number, amp: number, type: OscillatorType = 'sine', delay = 0) => {
      const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t + delay); o.frequency.exponentialRampToValueAtTime(Math.max(12, f1), t + delay + dur);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t + delay); g.gain.exponentialRampToValueAtTime(amp, t + delay + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      o.connect(g); g.connect(bus); o.start(t + delay); o.stop(t + delay + dur + 0.05);
    };
    tone(96, 24, 0.7, 1.0); tone(52, 18, 1.1, 0.85); tone(150, 55, 0.22, 0.55, 'triangle');
    const noise = (dur: number, f0: number, f1: number, amp: number, delay = 0, att = 0.004, type: BiquadFilterType = 'lowpass') => {
      const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.Q.value = 0.7; f.frequency.setValueAtTime(f0, t + delay); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + delay + dur);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t + delay); g.gain.exponentialRampToValueAtTime(amp, t + delay + att); g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
      s.connect(f); f.connect(g); g.connect(bus); s.start(t + delay, Math.random()); s.stop(t + delay + dur + 0.05);
    };
    noise(0.16, 2600, 260, 0.7);                 // muffled crack (heavily low-passed)
    noise(0.55, 900, 90, 0.9, 0.005);            // blast body
    noise(2.4, 420, 55, 0.5, 0.06, 0.05);        // rolling low rumble that feeds the cavern
    // distant debris / stone ticking after the boom
    for (let i = 0; i < 5; i++) noise(0.05, 1800 + Math.random() * 1500, 600, 0.05 + Math.random() * 0.05, 0.35 + Math.random() * 1.1, 0.002, 'bandpass');
    this.playSlice('jumpClank', 0.22, 0.12, 0.7, 0.4, 0.015);
    this.pump(0.62);
  }
  pump(delay = 0.5) {
    this.nz(0.09, 'bandpass', 1400, 620, 4, 0.36, delay, 0.3);
    this.tone(1800, 1100, 0.04, 0.14, 'square', delay + 0.01);
    this.nz(0.11, 'bandpass', 950, 450, 5, 0.42, delay + 0.2, 0.3);
    this.tone(150, 72, 0.09, 0.34, 'triangle', delay + 0.2);
  }
  shell() { this.tone(3300, 3200, 0.18, 0.13, 'sine', 0, 0.5); this.tone(2400, 2300, 0.2, 0.09, 'sine', 0.07, 0.5); this.tone(3100, 3000, 0.15, 0.05, 'sine', 0.15, 0.5); }
  equip() {
    this.playSlice('shiftPlates', 0.42, 0.28, 0.95, 0.3);
    this.nz(0.3, 'bandpass', 900, 3200, 3, 0.3, 0, 0.4, 0.1);
    this.tone(1900, 1400, 0.04, 0.18, 'square', 0.28);
    this.nz(0.08, 'bandpass', 1500, 800, 5, 0.3, 0.3);
  }
  /** Synced to the 2.4s cinematic one-handed toss-catch-dump-rack reload choreography */
  reload() {
    // 0.45s: smooth upward toss whoosh
    this.nz(0.24, 'bandpass', 420, 1100, 1.2, 0.24, 0.42, 0.35, 0.06);
    // 0.72s: heavy hand catch on receiver body
    this.playSlice('jumpClank', 0.32, 0.42, 0.88, 0.32, 0.72);
    this.tone(135, 62, 0.12, 0.32, 'triangle', 0.74, 0.25);
    // 1.02s: sharp downward pump pull & breech open (shells dumping!)
    this.nz(0.14, 'bandpass', 1200, 520, 4.2, 0.48, 0.98, 0.35);
    this.playSlice('shiftPlates', 0.45, 0.36, 0.85, 0.3, 1.02);
    // 1.56s: crisp upward chamber rack CHCK-CHCK
    this.pump(1.48);
    // 2.02s: micro-toss catch back on pistol grip
    this.nz(0.18, 'bandpass', 520, 1300, 1.4, 0.2, 1.88, 0.3, 0.05);
    this.playSlice('jumpClank', 0.26, 0.34, 1.02, 0.28, 2.04);
    this.tone(180, 95, 0.09, 0.26, 'triangle', 2.05, 0.25);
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
