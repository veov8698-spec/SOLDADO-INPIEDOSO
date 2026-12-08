import * as THREE from 'three';
import { asset, CHURCH, ORGANIC_MOUNDS, ROOM, STREAM_Z0, STREAM_Z1, streamCenterX, streamHalfWidth, TORCHES } from './config';
import { Church } from './church';
import { FLAME_FS, FLAME_VS, MIST_FS, MIST_VS, glowTex, radialBlob, waterNormal } from './envlib';
import { hash2 } from './proc';

// ---------------------------------------------------------------------------------------------
//  Studio = scene + lighting rig + atmosphere for the abandoned cathedral
//  (church.ts builds the architecture; this class owns lights, fog, blood stream, flesh clumps, fire, FX)
// ---------------------------------------------------------------------------------------------

export class Studio {
  group = new THREE.Group();
  fxGroup = new THREE.Group(); // visual-only helpers hidden from AO pass
  key!: THREE.SpotLight; rim!: THREE.SpotLight; fill!: THREE.DirectionalLight; kick!: THREE.PointLight; redKey!: THREE.SpotLight;
  hemi!: THREE.HemisphereLight;
  shafts: THREE.Mesh[] = [];
  dust!: THREE.Points;
  colliders: THREE.Mesh[] = [];
  blobs: THREE.Mesh[] = [];
  torchLights: THREE.PointLight[] = [];
  church!: Church;
  private flameMat!: THREE.ShaderMaterial;
  private mistMats: THREE.ShaderMaterial[] = [];
  private waterMat!: THREE.MeshPhysicalMaterial;
  private waterFlowUniforms = { uTime: { value: 0 } };
  private waterCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  private slimePoolMats: THREE.MeshPhysicalMaterial[] = [];
  private fleshLiveUniforms = { uTime: { value: 0 } };
  private apseRed!: THREE.SpotLight;
  private apseGlow!: THREE.PointLight;
  private cysts: { m: THREE.Mesh; baseS: THREE.Vector3; speed: number; phase: number }[] = [];
  private organicMounds: { m: THREE.Mesh; baseS: THREE.Vector3; ph: number; sp: number }[] = [];
  private bubbles: { m: THREE.Mesh; x: number; y0: number; z: number; maxR: number; age: number; dur: number; rise: number }[] = [];
  private embers!: THREE.Points;
  private emberSeed: number[] = [];
  private envRT: THREE.WebGLRenderTarget | null = null;
  private shadowSize = 2048;
  private gate!: THREE.PointLight;
  private moonPos = new THREE.Vector3(-11, 26, -8);

  constructor(public scene: THREE.Scene, renderer: THREE.WebGLRenderer, shadowSize = 2048, torchCount = 8, redShadows = true) {
    this.shadowSize = shadowSize;
    const group = this.group; const HZ = ROOM.half;
    scene.background = new THREE.Color(0x07060a);
    scene.fog = new THREE.FogExp2(0x120a0c, 0.02);

    const tl = new THREE.TextureLoader();
    const loadTex = (file: string, srgb: boolean, rx: number, ry: number) => {
      const t = tl.load(asset(`textures/${file}`)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    const mkPBR = (prefix: string, rx: number, ry: number, rough: number, nrmScale: number, tint: number, envI = 0.65) =>
      new THREE.MeshStandardMaterial({
        map: loadTex(`${prefix}_diff.jpg`, true, rx, ry), normalMap: loadTex(`${prefix}_nor.jpg`, false, rx, ry), normalScale: new THREE.Vector2(nrmScale, nrmScale),
        roughnessMap: loadTex(`${prefix}_rough.jpg`, false, rx, ry), roughness: rough, metalness: 0.06, color: tint, envMapIntensity: envI,
      });

    // ---------- cathedral architecture, pews, glass, cross, door, blood decals ----------
    this.church = new Church(this.group, this.fxGroup);

    // ---------- BLOOD STREAM relocated to the right-hand aisle (flows from the altar steps to the great door) ----------
    const NZ = 110, NX = 8;
    const sGeo = new THREE.PlaneGeometry(1, 1, NX, NZ); sGeo.rotateX(-Math.PI / 2);
    const mkStreamGeo = (widen: number) => {
      const g = sGeo.clone(); const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { const u = p.getZ(i) + 0.5, v = p.getX(i); const z = STREAM_Z0 + u * (STREAM_Z1 - STREAM_Z0); const e = Math.min(1, Math.min(u, 1 - u) * 6 + 0.12); p.setXYZ(i, streamCenterX(z) + v * 2 * streamHalfWidth(z) * widen * e, 0, z); }
      g.computeVertexNormals(); return g;
    };
    const bedMat = mkPBR('wet_mud', 4, 12, 0.48, 0.85, 0x24100e, 0.45); bedMat.transparent = true; bedMat.opacity = 0.92;
    const waterBed = new THREE.Mesh(mkStreamGeo(1.18), bedMat); waterBed.position.y = 0.012; waterBed.receiveShadow = true; group.add(waterBed);
    const wn = waterNormal(); wn.repeat.set(1.5, 9);
    this.waterMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0x1e0304), roughness: 0.2, metalness: 0.14, clearcoat: 0.9, clearcoatRoughness: 0.18, normalMap: wn, normalScale: new THREE.Vector2(0.45, 0.45), transparent: true, opacity: 0.95, depthWrite: false, envMapIntensity: 1.5 });
    this.waterMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.waterFlowUniforms.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying vec2 vStreamUv;\nvarying vec3 vStreamWPos;`).replace('#include <uv_vertex>', `#include <uv_vertex>\nvStreamUv = uv;`).replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvStreamWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec2 vStreamUv;\nvarying vec3 vStreamWPos;`).replace('#include <color_fragment>', `#include <color_fragment>
          float flow = 0.5 + 0.5 * sin(vStreamWPos.z * 0.85 - uTime * 0.85 + sin(vStreamWPos.x * 2.0 + uTime * 0.35) * 1.2);
          float vein = smoothstep(0.4, 0.95, sin(vStreamWPos.z * 1.4 - uTime * 0.55 + vStreamWPos.x * 2.1) * 0.5 + 0.5);
          diffuseColor.rgb = mix(vec3(0.036, 0.004, 0.005), vec3(0.17, 0.016, 0.014), flow * 0.65 + vein * 0.35);
          float margin = 0.5 - abs(vStreamUv.x - 0.5);
          diffuseColor.a *= smoothstep(0.02, 0.2 + sin(vStreamWPos.z * 1.15) * 0.05, margin);`);
    };
    this.waterMat.customProgramCacheKey = () => 'blood-stream-aisle-v2';
    const water = new THREE.Mesh(mkStreamGeo(1.0), this.waterMat); water.position.y = 0.026; water.receiveShadow = true; water.renderOrder = 3; this.fxGroup.add(water);
    // glistening blood pool in front of the steps where the stream is born
    const poolMat = new THREE.MeshPhysicalMaterial({ color: 0x1a0204, roughness: 0.18, clearcoat: 0.9, clearcoatRoughness: 0.15, transparent: true, opacity: 0.92, depthWrite: false, envMapIntensity: 1.5 });
    this.slimePoolMats.push(poolMat);

    // ---------- SMOOTH HIGH-RES ORGANIC FLESH MOUNDS, SILKY SLIME POOLS, TENDONS & BUBBLES ----------
    // (Indexed smooth SphereGeometry(32x24) + live shader subdermal creep — ZERO triangular low-poly facets or sparkle fireflies!)
    const fleshMat = new THREE.MeshPhysicalMaterial({
      map: loadTex('organic_crust_diff.jpg', true, 2.2, 2.2),
      normalMap: loadTex('organic_crust_nor.jpg', false, 2.2, 2.2),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: loadTex('organic_crust_rough.jpg', false, 2.2, 2.2),
      color: new THREE.Color(0x4b1a19),
      roughness: 0.36,
      metalness: 0.03,
      clearcoat: 0.58,
      clearcoatRoughness: 0.28,
      envMapIntensity: 0.72,
    });
    fleshMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.fleshLiveUniforms.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float creep = sin(position.x * 4.5 + uTime * 1.8) * cos(position.z * 4.2 - uTime * 1.4) * 0.028
            + sin(position.y * 6.0 + uTime * 2.5) * 0.014;
          transformed += normal * creep * smoothstep(0.0, 0.35, position.y);`);
    };
    fleshMat.customProgramCacheKey = () => 'organic-mound-creep';

    const goreMossMat = new THREE.MeshPhysicalMaterial({
      map: loadTex('pitted_flesh_rock_diff.jpg', true, 2.4, 2.4),
      normalMap: loadTex('pitted_flesh_rock_nor.jpg', false, 2.4, 2.4),
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: loadTex('pitted_flesh_rock_rough.jpg', false, 2.4, 2.4),
      color: new THREE.Color(0x3f241f),
      roughness: 0.44,
      metalness: 0.02,
      clearcoat: 0.42,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.65,
    });

    const mkSmoothOrganicGeo = (seed: number, flatten = 0.48, stretchX = 1.0, stretchZ = 1.0) => {
      // SphereGeometry IS indexed with shared vertices -> computeVertexNormals produces silky-smooth rounded organic silhouettes!
      const g = new THREE.SphereGeometry(1, 32, 24);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
        const fold = Math.sin(vx * 3.1 + seed) * Math.cos(vz * 2.9 - seed * 0.7) * 0.16
          + Math.sin((vx + vz) * 4.6 + vy * 3.2) * 0.08
          + Math.cos(vx * 2.1 - vz * 2.5 + seed * 1.3) * 0.09;
        const sc = 0.86 + fold;
        p.setXYZ(i, vx * sc * stretchX, Math.max(-0.08, vy * sc * flatten), vz * sc * stretchZ);
      }
      g.computeVertexNormals();
      return g;
    };
    const organicGeos = [
      mkSmoothOrganicGeo(17, 0.42, 1.15, 0.92),
      mkSmoothOrganicGeo(43, 0.54, 0.90, 1.18),
      mkSmoothOrganicGeo(79, 0.36, 1.30, 0.82),
    ];

    // Organic biomass & flesh clusters (synchronized 1:1 with ORGANIC_MOUNDS for foot sinking & bloody footprint staining!)
    const poolZones: [number, number, number][] = [];
    ORGANIC_MOUNDS.forEach(([mx, mz, ms], idx) => {
      const m = new THREE.Mesh(organicGeos[idx % organicGeos.length], idx % 3 === 0 ? goreMossMat : fleshMat);
      m.position.set(mx, -0.02, mz);
      m.rotation.y = hash2(idx, 2, 19) * Math.PI * 2;
      const baseMScale = new THREE.Vector3(ms * 1.12, ms * (0.65 + hash2(idx, 3, 19) * 0.4), ms);
      m.scale.copy(baseMScale);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
      this.organicMounds.push({ m, baseS: baseMScale, ph: hash2(idx, 4, 29) * 6.28, sp: 0.9 + hash2(idx, 5, 29) * 0.8 });
      // 1-2 smooth rounded pulsing cysts/lobes fused into each organic mass
      for (let k = 0; k < (idx % 2 === 0 ? 2 : 1); k++) {
        const ang = hash2(idx, k + 5, 23) * Math.PI * 2;
        const rad = ms * (0.36 + k * 0.24);
        const cs = ms * (0.24 + hash2(idx, k + 9, 23) * 0.16);
        const cyst = new THREE.Mesh(organicGeos[(idx + k + 1) % organicGeos.length], fleshMat);
        cyst.position.set(mx + Math.cos(ang) * rad, cs * 0.28, mz + Math.sin(ang) * rad);
        cyst.rotation.set(0.18 * Math.sin(ang), ang, 0.18 * Math.cos(ang));
        const baseS = new THREE.Vector3(cs * 1.1, cs * 0.85, cs);
        cyst.scale.copy(baseS);
        cyst.receiveShadow = true;
        group.add(cyst);
        this.cysts.push({ m: cyst, baseS, speed: 1.4 + hash2(idx, k, 31) * 1.8, phase: hash2(idx, k, 37) * 6.28 });
      }
      if (idx % 2 === 0) poolZones.push([mx, mz, ms]);
    });

    // Smooth silky slime puddles (NO harsh specular sparkles/fireflies!)
    const poolGeo = new THREE.CircleGeometry(1, 24); poolGeo.rotateX(-Math.PI / 2);
    {
      const p = poolGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const d = Math.hypot(x, z);
        if (d > 0.2) {
          const ang = Math.atan2(z, x);
          const wob = 0.78 + 0.22 * Math.sin(ang * 3 + 0.7) + 0.14 * Math.cos(ang * 5 - 1.1);
          p.setX(i, x * wob); p.setZ(i, z * wob);
        }
      }
      poolGeo.computeVertexNormals();
    }
    const slimePoolMatA = new THREE.MeshPhysicalMaterial({
      map: loadTex('slime_mud_diff.jpg', true, 1.4, 1.4),
      normalMap: loadTex('slime_mud_nor.jpg', false, 1.2, 1.2),
      normalScale: new THREE.Vector2(0.42, 0.42),
      color: new THREE.Color(0x280d0b),
      roughness: 0.26,
      metalness: 0.12,
      clearcoat: 0.78,
      clearcoatRoughness: 0.26,
      transparent: true,
      opacity: 0.88,
      envMapIntensity: 0.95,
    });
    const slimePoolMatB = slimePoolMatA.clone();
    slimePoolMatB.color = new THREE.Color(0x20180e);
    this.slimePoolMats.push(slimePoolMatA, slimePoolMatB);
    poolZones.forEach(([px, pz, ps], i) => {
      const ang = hash2(i, 4, 41) * Math.PI * 2;
      const ox = px + Math.cos(ang) * ps * 0.55;
      const oz = pz + Math.sin(ang) * ps * 0.55;
      const r = ps * (0.95 + hash2(i, 8, 41) * 0.55);
      const pool = new THREE.Mesh(poolGeo, i % 2 === 0 ? slimePoolMatA : slimePoolMatB);
      pool.position.set(ox, 0.024, oz);
      pool.rotation.y = ang;
      pool.scale.set(r * 1.15, 1, r);
      pool.receiveShadow = true; pool.renderOrder = 2;
      group.add(pool);
    });


    // Rising/popping translucent slime bubbles emerging across slime pools & the underground stream
    const bubbleGeo = new THREE.SphereGeometry(1, 12, 10);
    const bubbleMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x461915),
      emissive: new THREE.Color(0x140504),
      roughness: 0.24,
      metalness: 0.06,
      clearcoat: 0.65,
      clearcoatRoughness: 0.25,
      transparent: true,
      opacity: 0.65,
      envMapIntensity: 0.95,
    });
    for (let i = 0; i < 54; i++) {
      const bm2 = new THREE.Mesh(bubbleGeo, bubbleMat);
      let bx: number, bz: number, y0 = 0.022, rise = 0.18;
      if (i < 28 && poolZones.length) {
        const pz = poolZones[i % poolZones.length];
        const a = hash2(i, 1, 73) * Math.PI * 2;
        const rr = hash2(i, 2, 73) * pz[2] * 0.85;
        bx = pz[0] + Math.cos(a) * rr; bz = pz[1] + Math.sin(a) * rr;
        rise = 0.14 + hash2(i, 3, 73) * 0.35;
      } else {
        bz = STREAM_Z0 + hash2(i, 4, 73) * (STREAM_Z1 - STREAM_Z0);
        bx = streamCenterX(bz) + (hash2(i, 5, 73) - 0.5) * 2.0;
        y0 = 0.02;
        rise = 0.12 + hash2(i, 6, 73) * 0.25;
      }
      const dur = 1.4 + hash2(i, 7, 73) * 2.4;
      const maxR = 0.045 + hash2(i, 8, 73) * 0.11;
      bm2.position.set(bx, y0, bz);
      this.fxGroup.add(bm2);
      this.bubbles.push({ m: bm2, x: bx, y0, z: bz, maxR, age: hash2(i, 9, 73) * dur, dur, rise });
    }


    // ---------- torches / braziers (warm natural amber fire, never neon red!) ----------
    const pts = [[0.62, 0], [0.62, 0.22], [0.46, 0.34], [0.34, 0.5], [0.32, 1.25], [0.5, 1.42], [0.68, 1.85], [0.6, 1.88], [0.42, 1.62], [0.26, 1.56], [0.0, 1.55]].map(([x, y]) => new THREE.Vector2(x, y));
    const pedGeo = new THREE.LatheGeometry(pts, 14); const pedMat = mkPBR('mossy_rock', 1, 1, 0.80, 1.3, 0x7a7674, 0.52);
    this.flameMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 } }, vertexShader: FLAME_VS, fragmentShader: FLAME_FS, fog: false });
    const flameG = new THREE.PlaneGeometry(1, 1); flameG.translate(0, 0.5, 0);
    const halo = new THREE.SpriteMaterial({ map: glowTex(), color: 0xff8038, transparent: true, opacity: 0.30, depthWrite: false, blending: THREE.AdditiveBlending });
    const nE = TORCHES.length * 9; const ep = new Float32Array(nE * 3);
    TORCHES.forEach((t, i) => {
      const ped = new THREE.Mesh(pedGeo, pedMat); ped.position.set(t.x, 0, t.z); ped.castShadow = true; ped.receiveShadow = true; this.group.add(ped);
      const fl = new THREE.Mesh(flameG, this.flameMat); fl.position.set(t.x, 1.78, t.z); fl.scale.set(1.0, 1.6, 1); fl.frustumCulled = false; fl.renderOrder = 13; this.fxGroup.add(fl);
      const fl2 = new THREE.Mesh(flameG, this.flameMat); fl2.position.set(t.x + 0.12, 1.76, t.z - 0.1); fl2.scale.set(0.65, 1.05, 1); fl2.frustumCulled = false; fl2.renderOrder = 13; this.fxGroup.add(fl2);
      const hs = new THREE.Sprite(halo); hs.position.set(t.x, 2.3, t.z); hs.scale.setScalar(3.6); this.fxGroup.add(hs);
      const bl = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialBlob(), transparent: true, depthWrite: false, opacity: 0.72, color: 0x000000, fog: false })); bl.rotation.x = -Math.PI / 2; bl.position.set(t.x, 0.03, t.z); bl.scale.setScalar(2.6); this.group.add(bl);
      if (i < torchCount) { const pl = new THREE.PointLight(i % 2 === 0 ? 0xff8a3c : 0xff6e2c, 13, 20, 2); pl.position.set(t.x, 2.5, t.z); scene.add(pl); this.torchLights.push(pl); }
      for (let k = 0; k < 9; k++) { ep.set([t.x, 2 + k * 0.3, t.z], (i * 9 + k) * 3); this.emberSeed.push(Math.random() * 10); }
    });
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
    this.embers = new THREE.Points(eg, new THREE.PointsMaterial({ size: 0.06, color: 0xffa048, transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending })); this.embers.frustumCulled = false; this.fxGroup.add(this.embers);


    // ---------- lights ----------
    this.hemi = new THREE.HemisphereLight(0x4a5270, 0x2a1414, 0.7); scene.add(this.hemi);
    // cold moonlight pouring through the broken side windows
    this.key = new THREE.SpotLight(0xaebbe0, 360, 90, 0.5, 0.9, 1.4);
    this.key.castShadow = true; this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0003; this.key.shadow.normalBias = 0.04; this.key.shadow.camera.near = 10; this.key.shadow.camera.far = 70; this.key.shadow.radius = 5;
    this.key.position.copy(this.moonPos); scene.add(this.key, this.key.target);
    // deep red light bleeding through the apse windows (casts long crimson shadows from the cross, altar & creature)
    this.apseRed = new THREE.SpotLight(0xff2a18, 520, 62, 0.72, 0.85, 1.35);
    this.apseRed.position.set(0, 11.5, CHURCH.apseZ - 0.8); this.apseRed.target.position.set(0, 0.6, 6);
    this.apseRed.castShadow = redShadows;
    if (redShadows) { const hrs = Math.max(1024, Math.round(shadowSize / 2)); this.apseRed.shadow.mapSize.set(hrs, hrs); this.apseRed.shadow.bias = -0.0004; this.apseRed.shadow.normalBias = 0.05; this.apseRed.shadow.camera.near = 2; this.apseRed.shadow.camera.far = 56; this.apseRed.shadow.radius = 5; }
    scene.add(this.apseRed, this.apseRed.target);
    this.apseGlow = new THREE.PointLight(0xff2a1a, 90, 26, 1.5); this.apseGlow.position.set(-1.5, 7.5, 21.2); scene.add(this.apseGlow);
    // warm torch-ember spot following the hero
    this.redKey = new THREE.SpotLight(0xc9683c, 56, 46, 0.82, 0.94, 1.5);
    this.redKey.castShadow = redShadows; const rs = Math.max(512, Math.round(shadowSize / 2)); this.redKey.shadow.mapSize.set(rs, rs);
    this.redKey.shadow.bias = -0.0004; this.redKey.shadow.normalBias = 0.05; this.redKey.shadow.camera.near = 2; this.redKey.shadow.camera.far = 40; this.redKey.shadow.radius = 5;
    scene.add(this.redKey, this.redKey.target);
    this.rim = new THREE.SpotLight(0x7f90b8, 64, 44, 0.9, 0.9, 1.5); scene.add(this.rim, this.rim.target);
    this.fill = new THREE.DirectionalLight(0x4a4f64, 0.16); this.fill.position.set(-5, 6, 4); scene.add(this.fill);
    this.kick = new THREE.PointLight(0xe07c3e, 0.45, 9, 2); scene.add(this.kick);
    // pale moon glow from the great door
    this.gate = new THREE.PointLight(0x6f8fc4, 30, 34, 1.6); this.gate.position.set(0, 4.5, -HZ + 2.2); scene.add(this.gate);

    // ---------- environment map (IBL): cathedral = red apse glow, cold side windows, dark stone ----------
    const envScene = new THREE.Scene(); envScene.background = new THREE.Color(0x050407);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, i: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); envScene.add(m); };
    box(12, 14, 0.6, 0, 9, 24, 0xff2c18, 4.2);       // apse red windows
    box(0.6, 9, 4, -13, 8, -2, 0x7f9cd0, 1.8);        // cold window left
    box(0.6, 9, 4, 13, 8, 6, 0x7f9cd0, 1.5);          // cold window right
    box(6, 9, 0.6, 0, 5, -24, 0x6f8ec4, 1.5);         // door gap moonlight
    box(30, 0.3, 30, 0, -0.2, 0, 0x16121a, 0.9);
    box(4, 0.4, 4, 5, 2.4, 6, 0xd97438, 2.6);          // braziers
    const pm = new THREE.PMREMGenerator(renderer); this.envRT = pm.fromScene(envScene, 0.04);
    scene.environment = this.envRT.texture; scene.environmentIntensity = 0.8; pm.dispose();
    envScene.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });

    // ---------- volumetrics: moon shaft + ground mist + dust ----------
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, uniforms: { uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vUv = uv; vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uT; void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.4); float beams = 0.65 + 0.35 * sin(atan(vP.z, vP.x) * 8.0 + uT * 0.22) * sin(atan(vP.z, vP.x) * 4.0 - uT * 0.11); float a = f * pow(1.0 - vUv.y, 1.4) * 0.035 * beams; gl_FragColor = vec4(vec3(0.62, 0.7, 0.9) * a, a); }',
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(4.6, 17, 36, 1, true), shaftMat); cone.frustumCulled = false; this.shafts.push(cone); this.fxGroup.add(cone);
    for (const [y, amt] of [[0.3, 0.3], [0.95, 0.22], [2.2, 0.12]] as const) {
      const mm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending, fog: false, uniforms: { uTime: { value: 0 }, uAmt: { value: amt } }, vertexShader: MIST_VS, fragmentShader: MIST_FS });
      const mp = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.halfX * 2, HZ * 2), mm); mp.rotation.x = -Math.PI / 2; mp.position.y = y; mp.renderOrder = 5; mp.frustumCulled = false; this.fxGroup.add(mp); this.mistMats.push(mm);
    }
    const n = 420, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([(Math.random() - 0.5) * 27, Math.random() * 16, (Math.random() - 0.5) * 58], i * 3);
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.055, color: 0xe0a898, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dust.frustumCulled = false; this.fxGroup.add(this.dust);

    // contact / ambient-occlusion blobs under the two characters (index 0 = soldier, 1 = creature)
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialBlob(), transparent: true, depthWrite: false, opacity: 0.75, fog: false, color: 0x000000 }));
      b.rotation.x = -Math.PI / 2; b.position.y = 0.035; b.renderOrder = 2; this.blobs.push(b); this.group.add(b);
    }
    scene.add(this.group, this.fxGroup);

    // reflection cubemap for the blood stream (captures red apse + windows)
    this.waterCubeRT = new THREE.WebGLCubeRenderTarget(128, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cubeCam = new THREE.CubeCamera(0.2, 80, this.waterCubeRT);
    cubeCam.position.set(0, 1.6, 4);
    water.visible = false;
    cubeCam.update(renderer, scene);
    water.visible = true;
    this.waterMat.envMap = this.waterCubeRT.texture;
    this.waterMat.needsUpdate = true;
  }

  setBlob(i: number, p: THREE.Vector3, r: number, opacity = 0.75) { const b = this.blobs[i]; if (!b) return; b.position.set(p.x, p.y + 0.035, p.z); b.scale.set(r * 2, r * 2, 1); (b.material as THREE.MeshBasicMaterial).opacity = opacity; }

  private tmpA = new THREE.Vector3();
  update(dt: number, t: number, p: THREE.Vector3) {
    // moonlight comes from a high side window and follows the hero's lane
    this.key.position.copy(this.moonPos); this.key.target.position.set(p.x * 0.6, 1.2, p.z); this.key.target.updateMatrixWorld();
    this.redKey.position.set(p.x + 8.5, 7.5, p.z - 3.5); this.redKey.target.position.set(p.x, 1.3, p.z); this.redKey.target.updateMatrixWorld();
    this.rim.position.set(p.x - 6, 4.6, p.z + 9.5); this.rim.target.position.set(p.x, 1.7, p.z); this.rim.target.updateMatrixWorld();
    this.kick.position.set(p.x, 3.0, p.z + 1.4);
    this.flameMat.uniforms.uTime.value = t;
    this.torchLights.forEach((l, i) => { l.intensity = 13 * (0.82 + 0.18 * Math.sin(t * 9.3 + i * 2.1) * Math.sin(t * 5.7 + i) + 0.1 * Math.sin(t * 23 + i * 5)); });
    this.redKey.intensity = 58 * (0.94 + 0.06 * Math.sin(t * 7.1) * Math.sin(t * 3.3));
    // the red apse light breathes & stutters like a dying heart
    const beat = 0.9 + 0.1 * Math.sin(t * 1.6) + 0.05 * Math.sin(t * 9.0) * Math.sin(t * 0.7) + Math.max(0, Math.sin(t * 0.43)) * 0.06 * Math.sin(t * 31);
    this.apseRed.intensity = 520 * beat; this.apseGlow.intensity = 90 * beat;
    this.gate.intensity = 30 * (0.88 + 0.12 * Math.sin(t * 1.3) + 0.04 * Math.sin(t * 9));
    this.church.update(t);
    const cone = this.shafts[0]; const from = this.key.position, to = this.key.target.position;
    const dir = this.tmpA.copy(to).sub(from); const len = dir.length(); dir.normalize();
    cone.scale.set(1, len / 17, 1); cone.position.copy(from).addScaledVector(dir, len / 2); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    (cone.material as THREE.ShaderMaterial).uniforms.uT.value = t;
    for (const m of this.mistMats) m.uniforms.uTime.value = t;
    this.waterFlowUniforms.uTime.value = t;
    if (this.waterMat.normalMap) this.waterMat.normalMap.offset.set(t * 0.006, -t * 0.03);
    this.fleshLiveUniforms.uTime.value = t;
    for (const om of this.organicMounds) {
      const sw = 1.0 + Math.sin(t * om.sp + om.ph) * 0.035;
      om.m.scale.set(om.baseS.x * (1 + (sw - 1) * 0.5), om.baseS.y * sw, om.baseS.z * (1 + (sw - 1) * 0.5));
    }
    for (const c of this.cysts) {
      const p2 = Math.sin(t * c.speed + c.phase);
      const breath = 1.0 + p2 * 0.095 + Math.pow(Math.max(0, p2), 4) * 0.06;
      c.m.scale.set(c.baseS.x * (1 + (breath - 1) * 0.65), c.baseS.y * breath, c.baseS.z * (1 + (breath - 1) * 0.65));
    }
    for (const b of this.bubbles) {
      b.age += dt;
      if (b.age >= b.dur) { b.age = b.age % b.dur; }
      const u = b.age / b.dur;
      if (u < 0.82) {
        const g = Math.sin((u / 0.82) * Math.PI * 0.5); const s = b.maxR * (0.3 + 0.7 * g);
        b.m.scale.set(s, s * (0.85 + 0.25 * u), s);
        b.m.position.set(b.x + Math.sin(t * 2.2 + b.z) * 0.025 * u, b.y0 + u * b.rise, b.z + Math.cos(t * 1.9 + b.x) * 0.025 * u);
      } else {
        const pU = (u - 0.82) / 0.18; const s = b.maxR * (1.0 + pU * 0.35) * (1 - pU * pU);
        b.m.scale.setScalar(Math.max(0.001, s)); b.m.position.y = b.y0 + b.rise * (0.82 + pU * 0.18);
      }
    }
    const a = this.embers.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) { const ti = Math.floor(i / 9); let y = a.getY(i) + dt * (0.55 + (i % 5) * 0.12); const sx = TORCHES[ti].x + Math.sin(t * 0.8 + this.emberSeed[i]) * 0.35 * (y - 1.9), sz = TORCHES[ti].z + Math.cos(t * 0.7 + this.emberSeed[i] * 1.3) * 0.35 * (y - 1.9); if (y > 6.5) y = 1.9; a.setXYZ(i, sx, y, sz); }
    a.needsUpdate = true;
    const d = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < d.count; i++) { let y = d.getY(i) + dt * 0.05 * (0.5 + (i % 5) * 0.2); const x = d.getX(i) + Math.sin(t * 0.3 + i) * dt * 0.06; if (y > 16) y = 0; d.setXYZ(i, x, y, d.getZ(i) + Math.cos(t * 0.27 + i * 1.3) * dt * 0.06); }
    d.needsUpdate = true;
  }

  setShadowMapSize(size: number) {
    if (size === this.shadowSize) return;
    this.shadowSize = size;
    if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
    this.key.shadow.mapSize.set(size, size);
    const r = Math.max(512, Math.round(size / 2));
    for (const l of [this.redKey, this.apseRed]) { if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; } l.shadow.mapSize.set(r, r); }
  }

  dispose() {
    this.envRT?.dispose(); this.envRT = null;
    this.waterCubeRT?.dispose(); this.waterCubeRT = null;
    this.key.shadow.map?.dispose(); this.redKey.shadow.map?.dispose(); this.apseRed.shadow.map?.dispose();
  }
}
