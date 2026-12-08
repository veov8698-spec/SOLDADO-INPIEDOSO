import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';

const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null as any },
    uBlur: { value: 0 }, uDir: { value: new THREE.Vector2() }, uChroma: { value: 0.0006 },
    uVig: { value: 0.64 }, uTime: { value: 0 }, uGrain: { value: 0.022 }, uDistort: { value: 0 },
    uHurt: { value: 0 }, uFlash: { value: 0 }, uAimBlur: { value: 0 },
    uBlast: { value: 0 }, uBlastT: { value: 0 }, uHeat: { value: 0 }, uHeatOrigin: { value: new THREE.Vector2(0.5, 0.5) }, uBlastOrigin: { value: new THREE.Vector2(0.54, 0.48) },
    uDodge: { value: 0 }, uDodgeT: { value: 0 }, uDodgeOrigin: { value: new THREE.Vector2(0.35, 0.45) },
    uVhs: { value: 1 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uBlur,uChroma,uVig,uTime,uGrain,uDistort,uHurt,uFlash,uAimBlur,uBlast,uBlastT,uHeat,uDodge,uDodgeT,uVhs;
    uniform vec2 uDir,uBlastOrigin,uHeatOrigin,uDodgeOrigin;
    varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c,c);
      vec2 uv = vUv + c * r2 * uDistort;

      // Eerie VHS analog tracking wobble & horizontal tape jitter when enabled
      float vhsLineNoise = 0.0;
      if (uVhs > 0.01) {
        float barPos = fract(-uTime * 0.14);
        float barMask = exp(-pow((uv.y - barPos) / 0.032, 2.0));
        float jit = (h(vec2(floor(uv.y * 220.0), floor(uTime * 22.0))) - 0.5);
        uv.x += (jit * 0.0028 + barMask * sin(uv.y * 90.0 + uTime * 35.0) * 0.0065) * uVhs;
        uv.x += sin(uv.y * 12.0 + uTime * 2.4) * 0.0007 * uVhs;
        vhsLineNoise = barMask * 0.10 + step(0.9965, h(vec2(floor(uv.y * 320.0), floor(uTime * 18.0)))) * 0.25;
      }

      // Armored dodge air-displacement slipstream & refraction wave
      if (uDodge > 0.005) {
        vec2 dd = uv - uDodgeOrigin;
        vec2 ddAsp = vec2(dd.x * 1.55, dd.y);
        float dDist = length(ddAsp);
        float ring = mix(0.05, 0.58, uDodgeT);
        float bandD = exp(-pow((dDist - ring) / 0.085, 2.0));
        float shear = sin((dDist - ring) * 32.0) * bandD * uDodge;
        vec2 dirD = dDist > 0.001 ? dd / dDist : vec2(0.0);
        uv += dirD * shear * 0.018 + vec2(-dirD.y, dirD.x) * bandD * uDodge * 0.007;
      }

      // Shotgun blast screen-space shockwave refraction ring expanding from muzzle
      float blastChroma = 0.0;
      if (uBlast > 0.005) {
        vec2 bd = uv - uBlastOrigin;
        vec2 bdAsp = vec2(bd.x * 1.6, bd.y);
        float dist = length(bdAsp);
        float ringR = mix(0.04, 0.72, uBlastT);
        float band = exp(-pow((dist - ringR) / 0.068, 2.0));
        float wave = sin((dist - ringR) * 44.0) * band * uBlast;
        vec2 dir = dist > 0.001 ? bd / dist : vec2(0.0);
        // Subtle inner heat warp near barrel + crisp traveling pressure ring
        float heat = exp(-dist * 7.5) * uBlast * 0.008 * sin(uTime * 55.0 + dist * 40.0);
        uv += dir * (wave * 0.022 + heat);
        blastChroma = (band * 0.0085 + exp(-dist * 5.0) * 0.004) * uBlast;
      }

      // Thermal air distortion: rising turbulent heat plume above the barrel / muzzle flame
      if (uHeat > 0.01) {
        vec2 hd = (uv - uHeatOrigin) * vec2(1.8, 1.0); hd.y -= 0.07;
        float plume = exp(-dot(hd * vec2(1.0, 0.42), hd * vec2(1.0, 0.42)) * 22.0);
        vec2 hp = uv * vec2(44.0, 24.0);
        float n1 = sin(hp.x + uTime * 9.0 + sin(hp.y * 1.7 - uTime * 6.0) * 2.0) * sin(hp.y * 1.3 - uTime * 11.0 + hp.x * 0.4);
        float n2 = sin(hp.x * 0.7 - uTime * 7.0 + hp.y * 0.9) * 0.6;
        uv += vec2(n1, n1 * 0.5 + n2) * 0.0052 * uHeat * plume;
      }

      // Centered speed-sensitive radial motion blur (sharp center aim, dynamic edge streak on sprint/dodge!)
      float amt = uBlur * 0.024;
      vec3 col = vec3(0.0);
      const int N = 7;
      for(int i=0;i<N;i++){
        float t = float(i)/float(N-1) - 0.5;
        vec2 off = c * (t * amt * (0.12 + r2 * 4.2)) + uDir * t;
        vec2 u = uv - off;
        vec2 vhsCa = vec2(uVhs * 0.0022, 0.0);
        vec2 ca = c * (uChroma * (0.5 + r2 * 4.5) + blastChroma) + vhsCa;
        col.r += texture2D(tDiffuse, u + ca).r;
        col.g += texture2D(tDiffuse, u).g;
        col.b += texture2D(tDiffuse, u - ca).b;
      }
      col /= float(N);

      // Cinematic foreground shallow-DOF character soft-focus while aiming/shooting (keeps center sight razor sharp!)
      if (uAimBlur > 0.01) {
        float centerClear = smoothstep(0.16, 0.36, length(c * vec2(1.25, 1.0)));
        float leftZone = smoothstep(0.46, 0.22, vUv.x) * smoothstep(0.92, 0.35, vUv.y);
        float dof = clamp(leftZone * 0.85 + centerClear * 0.2, 0.0, 1.0) * uAimBlur;
        if (dof > 0.01) {
          float rad = dof * 0.0042;
          vec3 bokeh = col;
          bokeh += texture2D(tDiffuse, uv + vec2( rad,  0.0)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2(-rad,  0.0)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2( 0.0,  rad * 1.4)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2( 0.0, -rad * 1.4)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2( rad * 0.72,  rad)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2(-rad * 0.72,  rad)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2( rad * 0.72, -rad)).rgb;
          bokeh += texture2D(tDiffuse, uv + vec2(-rad * 0.72, -rad)).rgb;
          col = mix(col, bokeh / 9.0, clamp(dof * 1.1, 0.0, 1.0));
        }
      }
      float lum = dot(col, vec3(0.2126,0.7152,0.0722));
      col = mix(vec3(lum), col, 0.94);
      // balanced dark horror grade: clean neutral shadows, subtle steel contrast (no oversaturated red wash!)
      col *= vec3(1.01, 0.995, 0.985);
      col = mix(col, col * vec3(0.90, 0.97, 1.10), (1.0 - smoothstep(0.0, 0.32, lum)) * 0.4);
      col = mix(col, col * vec3(1.10, 0.98, 0.90), smoothstep(0.45, 1.0, lum) * 0.25);
      col += vec3(0.004, 0.003, 0.004) * (1.0 - smoothstep(0.0, 0.5, lum));
      col = mix(col, col * col * (3.0 - 2.0 * min(col, vec3(1.0))), 0.24);
      col *= 1.0 - (uVig + uAimBlur * 0.14 + uVhs * 0.14) * smoothstep(0.18, 0.85, r2 * 2.2);
      col += (h(vUv * 1000.0 + uTime) - 0.5) * (uGrain + uVhs * 0.036) * (0.4 + 0.6 * (1.0 - lum));
      if (uVhs > 0.01) {
        // Subtle macabre VHS scanlines + analog dark lift + tape static speckles
        float scan = 0.94 + 0.06 * sin(vUv.y * 780.0 + uTime * 8.0);
        col *= mix(1.0, scan, uVhs);
        col = mix(col, col * vec3(0.95, 1.01, 0.97) + vec3(0.010, 0.012, 0.011) * (1.0 - smoothstep(0.0, 0.35, lum)), uVhs * 0.8);
        col += vec3(0.28, 0.28, 0.30) * vhsLineNoise * uVhs;
      }
      col = mix(col, col * vec3(1.6,0.25,0.2), uHurt * smoothstep(0.1, 0.6, r2 * 2.0));
      col += vec3(1.0,0.58,0.22) * (uFlash * 0.16 + uBlast * 0.05);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export interface PostQualityOpts { samples: number; aoScale: number; aoSamples: number }

export class Post {
  composer: EffectComposer; gtao: GTAOPass; bloom: UnrealBloomPass; cine: ShaderPass; pass: RenderPass;
  private aoScale = 0.5;
  private samples = 2;

  constructor(
    public renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
    hideForAO: THREE.Object3D[],
    opts: PostQualityOpts = { samples: 2, aoScale: 0.5, aoSamples: 8 },
  ) {
    this.aoScale = opts.aoScale;
    this.samples = Math.min(opts.samples, renderer.capabilities.maxSamples || 0);
    const pr = renderer.getPixelRatio();
    const pw = Math.max(1, Math.round(w * pr)), ph = Math.max(1, Math.round(h * pr));

    const rt = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, samples: this.samples });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(pr);
    this.pass = new RenderPass(scene, camera); this.composer.addPass(this.pass);

    const aow = Math.max(64, Math.round(pw * this.aoScale)), aoh = Math.max(64, Math.round(ph * this.aoScale));
    this.gtao = new GTAOPass(scene, camera, aow, aoh);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.blendIntensity = 1.0;
    const origSetSize = this.gtao.setSize.bind(this.gtao);
    this.gtao.setSize = (width: number, height: number) => {
      origSetSize(Math.max(64, Math.round(width * this.aoScale)), Math.max(64, Math.round(height * this.aoScale)));
    };
    this.tuneAO(opts.aoSamples);
    const orig = this.gtao.render.bind(this.gtao);
    (this.gtao as any).render = (...a: any[]) => { hideForAO.forEach((o) => (o.visible = false)); (orig as any)(...a); hideForAO.forEach((o) => (o.visible = true)); };
    this.composer.addPass(this.gtao);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(pw, ph), 0.19, 0.48, 1.30);
    this.composer.addPass(this.bloom);
    this.cine = new ShaderPass(CinematicShader as any); this.composer.addPass(this.cine);
    this.composer.addPass(new OutputPass());
    this.composer.setSize(w, h);
  }

  private tuneAO(aoSamples: number) {
    try {
      const pdSamples = Math.max(4, Math.min(12, aoSamples));
      this.gtao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.6, thickness: 1.6, scale: 1.75, samples: aoSamples, distanceFallOff: 1, screenSpaceRadius: false });
      this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1, rings: 2, samples: pdSamples });
    } catch { /* optional tuning */ }
  }

  applyQuality(opts: PostQualityOpts, w: number, h: number, pr: number) {
    this.aoScale = opts.aoScale;
    this.tuneAO(opts.aoSamples);
    const wantSamples = Math.min(opts.samples, this.renderer.capabilities.maxSamples || 0);
    this.composer.setPixelRatio(pr);
    if (wantSamples !== this.samples) {
      this.samples = wantSamples;
      const pw = Math.max(1, Math.round(w * pr)), ph = Math.max(1, Math.round(h * pr));
      const rt = new THREE.WebGLRenderTarget(pw, ph, { type: THREE.HalfFloatType, samples: this.samples });
      this.composer.reset(rt);
    }
    this.composer.setSize(w, h);
  }

  resize(w: number, h: number, pr?: number) {
    if (pr !== undefined) this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  render(dt: number) { this.composer.render(dt); }

  dispose() {
    try {
      this.gtao.dispose();
      this.bloom.dispose();
      this.composer.dispose();
    } catch { /* ignore */ }
  }
}
