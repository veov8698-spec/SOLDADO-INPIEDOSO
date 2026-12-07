import * as THREE from 'three';
import { asset, OBSTACLES, ROOM, TORCHES } from './config';

// ---------------------------------------------------------------------------------------------
//  Organic cavern sanctuary: real CC0 rock/mud/moss/organic PBR maps, flesh mounds, slime pools, bubbles
// ---------------------------------------------------------------------------------------------

function hash2(x: number, y: number, s: number) { let h = (x * 374761393 + y * 668265263 + s * 1274126177) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
/** tileable fbm value noise field in [0,1] */
function fbmField(S: number, base: number, seed: number, oct = 5, rough = 0.5): Float32Array {
  const out = new Float32Array(S * S);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    const n = base * (1 << o);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = (x / S) * n, fy = (y / S) * n; const ix = Math.floor(fx), iy = Math.floor(fy);
      let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = hash2(ix % n, iy % n, seed + o), b = hash2((ix + 1) % n, iy % n, seed + o), c = hash2(ix % n, (iy + 1) % n, seed + o), d = hash2((ix + 1) % n, (iy + 1) % n, seed + o);
      out[y * S + x] += amp * ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty);
    }
    tot += amp; amp *= rough;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

function stoneTextures(S = 512, seed = 3, redVeins = 1) {
  const f1 = fbmField(S, 4, seed, 6, 0.55), f2 = fbmField(S, 8, seed + 11, 4, 0.5), f3 = fbmField(S, 3, seed + 29, 3, 0.5);
  const alb = new Uint8ClampedArray(S * S * 4), bmp = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const n = f1[i], r = 1 - Math.abs(2 * f2[i] - 1);                 // ridged -> cracks
    const crack = Math.pow(Math.max(0, (r - 0.9) / 0.1), 1.6);
    const vein = Math.pow(Math.max(0, (1 - Math.abs(2 * f3[i] - 1) - 0.94) / 0.06), 1.5) * redVeins;
    const v = 24 + n * 48;
    const wet = f3[i] > 0.58 ? 0.8 : 1;
    alb[i * 4] = Math.min(255, (v * 0.96 + 2) * (1 - crack * 0.7) * wet + vein * 42);
    alb[i * 4 + 1] = (v * 0.92) * (1 - crack * 0.7) * wet + vein * 14;
    alb[i * 4 + 2] = (v * 0.94 + 2) * (1 - crack * 0.7) * wet + vein * 10;
    alb[i * 4 + 3] = 255;
    const b = Math.max(0, Math.min(255, 70 + n * 150 - crack * 90));
    bmp[i * 4] = bmp[i * 4 + 1] = bmp[i * 4 + 2] = b; bmp[i * 4 + 3] = 255;
  }
  const mk = (d: Uint8ClampedArray, srgb: boolean) => { const t = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  return { map: mk(alb, true), bump: mk(bmp, false) };
}

function waterNormal(S = 256) {
  const f = fbmField(S, 6, 91, 4, 0.55); const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) { const v = f[i] * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}

function bannerTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#5a0d0f'); gr.addColorStop(1, '#2a0508'); g.fillStyle = gr; g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 1800; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.18})`; g.fillRect(Math.random() * 256, Math.random() * 512, 1 + Math.random() * 2, 8 + Math.random() * 30); }
  g.strokeStyle = 'rgba(170,150,140,0.75)'; g.lineWidth = 5; g.beginPath(); g.arc(128, 220, 62, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.moveTo(128, 110); g.lineTo(128, 340); g.moveTo(88, 190); g.lineTo(168, 190); g.moveTo(98, 140); g.lineTo(128, 110); g.lineTo(158, 140); g.stroke();
  g.fillStyle = '#12090a'; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(i * 52, 512); g.lineTo(i * 52 + 26, 512 - 40 - Math.random() * 50); g.lineTo(i * 52 + 52, 512); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const radialBlob = (() => { let t: THREE.CanvasTexture | null = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.38)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); t = new THREE.CanvasTexture(c); return t; }; })();
const glowTex = (() => { let t: THREE.CanvasTexture | null = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,120,60,0.9)'); gr.addColorStop(0.25, 'rgba(255,50,20,0.38)'); gr.addColorStop(1, 'rgba(120,10,5,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); t = new THREE.CanvasTexture(c); return t; }; })();

const FLAME_VS = `varying vec2 vUv; varying float vSeed;
void main(){ vUv = uv; vSeed = modelMatrix[3].x * 0.37 + modelMatrix[3].z * 0.71;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 sc = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  mv.xy += position.xy * sc; gl_Position = projectionMatrix * mv; }`;
const FLAME_FS = `uniform float uTime; varying vec2 vUv; varying float vSeed;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
void main(){
  float t = uTime + vSeed * 5.0; float y = vUv.y; float x = (vUv.x - 0.5) * 2.0;
  float turb = (n(vec2(x * 1.8, y * 2.5 - t * 2.6)) - 0.5) * 0.95 + (n(vec2(x * 4.0, y * 5.0 - t * 4.5)) - 0.5) * 0.38;
  x += turb * y * 1.25;
  float width = mix(0.62, 0.04, pow(y, 0.8));
  float body = smoothstep(width, width * 0.15, abs(x));
  float lick = n(vec2(x * 3.0, y * 3.0 - t * 3.2));
  float flame = body * smoothstep(1.0, 0.05, y + (lick - 0.5) * 0.4);
  float core = smoothstep(0.6, 0.0, abs(x) / (width + 0.001)) * smoothstep(0.55, 0.0, y);
  vec3 col = mix(vec3(0.55, 0.16, 0.04), vec3(1.0, 0.56, 0.14), flame);
  col = mix(col, vec3(1.0, 0.90, 0.62), core * 0.78);
  float a = clamp(flame * 1.18, 0.0, 1.0);
  gl_FragColor = vec4(col * a * 1.2, a);
}`;
const MIST_FS = `uniform float uTime; uniform float uAmt; varying vec2 vW; varying float vD;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ return n(p) * 0.5 + n(p * 2.1 + 7.0) * 0.28 + n(p * 4.3 + 3.0) * 0.14; }
void main(){
  vec2 q = vW * 0.085 + vec2(uTime * 0.012, -uTime * 0.008);
  float d = fbm(q + fbm(q * 1.7 + uTime * 0.01) * 0.9);
  float a = smoothstep(0.38, 0.78, d) * uAmt * 0.82 * smoothstep(0.4, 3.5, vD);
  gl_FragColor = vec4(vec3(0.14, 0.13, 0.15) * a * 1.25, a);
}`;
const MIST_VS = `varying vec2 vW; varying float vD; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xz; vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;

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
  private flameMat!: THREE.ShaderMaterial;
  private mistMats: THREE.ShaderMaterial[] = [];
  private waterMat!: THREE.MeshStandardMaterial;
  private slimePoolMats: THREE.MeshPhysicalMaterial[] = [];
  private cysts: { m: THREE.Mesh; baseS: THREE.Vector3; speed: number; phase: number }[] = [];
  private tendons: { m: THREE.Mesh; baseRx: number; baseRz: number; ph: number; sp: number }[] = [];
  private bubbles: { m: THREE.Mesh; x: number; y0: number; z: number; maxR: number; age: number; dur: number; rise: number }[] = [];
  private banners: THREE.Mesh[] = [];
  private embers!: THREE.Points;
  private emberSeed: number[] = [];
  private envRT: THREE.WebGLRenderTarget | null = null;
  private shadowSize = 2048;
  private gate!: THREE.PointLight;
  private sky = new THREE.Vector3(-5.5, 19.2, -3.5);

  constructor(public scene: THREE.Scene, renderer: THREE.WebGLRenderer, shadowSize = 2048, torchCount = 8, redShadows = true) {
    this.shadowSize = shadowSize;
    const H = ROOM.half, HH = ROOM.height;
    scene.background = new THREE.Color(0x07080b);
    scene.fog = new THREE.FogExp2(0x0b0b0f, 0.023);

    // ---------- load real photographic CC0 PBR texture sets + procedural fallback detail ----------
    const tl = new THREE.TextureLoader();
    const loadTex = (file: string, srgb: boolean, rx: number, ry: number) => {
      const t = tl.load(asset(`textures/${file}`));
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const mkPBR = (prefix: string, rx: number, ry: number, rough: number, nrmScale: number, tint: number, envI = 0.65) =>
      new THREE.MeshStandardMaterial({
        map: loadTex(`${prefix}_diff.jpg`, true, rx, ry),
        normalMap: loadTex(`${prefix}_nor.jpg`, false, rx, ry),
        normalScale: new THREE.Vector2(nrmScale, nrmScale),
        roughnessMap: loadTex(`${prefix}_rough.jpg`, false, rx, ry),
        roughness: rough,
        metalness: 0.06,
        color: tint,
        envMapIntensity: envI,
      });

    const tx = stoneTextures(512, 3, 0.15);
    const mk = (rx: number, ry: number, rough = 0.78, bump = 2.2, tint = 0xffffff) => {
      const m = tx.map.clone(); m.repeat.set(rx, ry); m.needsUpdate = true; const b = tx.bump.clone(); b.repeat.set(rx, ry); b.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map: m, bumpMap: b, bumpScale: bump, roughness: rough, metalness: 0.05, color: tint, envMapIntensity: 0.48 });
    };
    void mk;

    // floor (real photographic cavern rocky ground + damp moss crevices)
    const floorMat = mkPBR('cavern_floor', 11, 11, 0.86, 1.45, 0x76726e, 0.62);
    const floorGeo = new THREE.PlaneGeometry(H * 2, H * 2, 72, 72); floorGeo.rotateX(-Math.PI / 2);
    { const p = floorGeo.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, Math.max(0, (Math.sin(x * 0.7) * Math.sin(z * 0.63) + Math.sin(x * 1.9 + z * 1.3) * 0.4)) * 0.035 * (Math.abs(z) > 6 ? 1 : 0.2)); } floorGeo.computeVertexNormals(); }
    const floor = new THREE.Mesh(floorGeo, floorMat); floor.receiveShadow = true; this.group.add(floor);

    // dark viscous organic stream cutting across the cavern
    const wGeo = new THREE.PlaneGeometry(H * 2, 7.2, 96, 10); wGeo.rotateX(-Math.PI / 2);
    const streamCenterZ = (x: number) => Math.sin(x * 0.17) * 2.6 + Math.sin(x * 0.07 + 1.3) * 3;
    { const p = wGeo.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); const cz = streamCenterZ(x); const wd = 0.66 + 0.36 * Math.sin(x * 0.23 + 0.7); p.setXYZ(i, x, 0.018, cz + z * wd - 0.5); } wGeo.computeVertexNormals(); }
    const wn = waterNormal(); wn.repeat.set(9, 1.4);
    this.waterMat = new THREE.MeshStandardMaterial({ color: 0x160a09, roughness: 0.07, metalness: 0.38, normalMap: loadTex('slime_mud_nor.jpg', false, 8, 1.6), normalScale: new THREE.Vector2(0.7, 0.7), bumpMap: wn, bumpScale: 0.85, envMapIntensity: 1.45, transparent: true, opacity: 0.93 });
    const water = new THREE.Mesh(wGeo, this.waterMat); water.receiveShadow = true; water.renderOrder = 1; this.group.add(water);

    // cave walls (real photographic dark fissured rock)
    const wallMat = mkPBR('cave_rock', 8, 5, 0.92, 1.65, 0x625f64, 0.45); wallMat.side = THREE.DoubleSide;
    const wall = (x: number, z: number, ry: number) => {
      const g = new THREE.PlaneGeometry(H * 2, HH + 4, 56, 20); const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { const u = p.getX(i), v = p.getY(i); const d = (Math.sin(u * 0.41 + 1.3) * Math.sin(v * 0.37 + u * 0.09) * 0.5 + 0.5) * 1.8 + (Math.sin(u * 1.3) * Math.sin(v * 1.1 + 2.0) * 0.5 + 0.5) * 0.6 + (Math.sin(u * 0.13 + v * 0.07) * 0.5 + 0.5) * 1.3; p.setZ(i, -d); }
      g.computeVertexNormals();
      const w = new THREE.Mesh(g, wallMat); w.position.set(x, (HH + 4) / 2 - 2, z); w.rotation.y = ry; w.receiveShadow = true; this.group.add(w);
    };
    wall(0, -H, 0); wall(0, H, Math.PI); wall(-H, 0, Math.PI / 2); wall(H, 0, -Math.PI / 2);
    // ceiling with real cave rock + mossy damp stalactites
    const ceilG = new THREE.PlaneGeometry(H * 2 + 8, H * 2 + 8, 40, 40); ceilG.rotateX(Math.PI / 2);
    { const p = ceilG.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, (Math.sin(x * 0.3) * Math.sin(z * 0.27 + 1) * 0.5 + 0.5) * 2.4); } ceilG.computeVertexNormals(); }
    const ceilMat = mkPBR('cave_rock', 7, 7, 0.94, 1.5, 0x4b494e, 0.38); const ceil = new THREE.Mesh(ceilG, ceilMat); ceil.position.y = HH; this.group.add(ceil);
    const stalG = new THREE.ConeGeometry(1, 1, 7, 1, true); stalG.translate(0, -0.5, 0); stalG.rotateX(0);
    const stalPositions: [number, number, number][] = [];
    const stal = new THREE.InstancedMesh(stalG, mkPBR('mossy_rock', 1, 2, 0.85, 1.2, 0x565458, 0.42), 70); stal.castShadow = false;
    { const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); for (let i = 0; i < 70; i++) { const x = (hash2(i, 1, 5) - 0.5) * 56, z = (hash2(i, 2, 5) - 0.5) * 56; const len = 2.5 + hash2(i, 3, 5) * 7, r = 0.3 + hash2(i, 4, 5) * 0.9; e.set((hash2(i, 5, 5) - 0.5) * 0.12, hash2(i, 6, 5) * 6, (hash2(i, 7, 5) - 0.5) * 0.12); q.setFromEuler(e); m.compose(new THREE.Vector3(x, HH + 0.8, z), q, new THREE.Vector3(r, len, r)); stal.setMatrixAt(i, m); if (i % 3 === 0 && Math.abs(x) < 22 && Math.abs(z) < 22) stalPositions.push([x, HH + 0.8 - len * 0.85, z]); } stal.instanceMatrix.needsUpdate = true; }
    this.group.add(stal);

    // obstacle blocks -> damp mossy cavern ruins
    const blockMat = mkPBR('mossy_rock', 2, 2, 0.84, 1.4, 0x767474, 0.55);
    for (const o of OBSTACLES) {
      if (o.deco) continue;
      const m = new THREE.Mesh(new THREE.BoxGeometry(o.hx * 2, o.h, o.hz * 2, 4, Math.max(2, Math.round(o.h)), 4), blockMat);
      m.position.set(o.x, o.h / 2, o.z); m.castShadow = true; m.receiveShadow = true; this.group.add(m); this.colliders.push(m);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(o.hx * 2 + 0.25, 0.22, o.hz * 2 + 0.25), blockMat); cap.position.set(o.x, o.h + 0.0, o.z); cap.castShadow = true; this.group.add(cap);
    }

    // ---------- temple gate with restrained smoldering doorway (behind the creature) ----------
    const gz = H - 3.2;
    for (const sx of [-1, 1]) { const col = new THREE.Mesh(new THREE.BoxGeometry(3.4, 13, 3.4, 3, 8, 3), blockMat); col.position.set(sx * 7, 6.5, gz + 0.2); col.castShadow = true; col.receiveShadow = true; this.group.add(col); }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(17.5, 3, 3.4, 8, 2, 2), blockMat); lintel.position.set(0, 14.5, gz + 0.2); lintel.castShadow = true; this.group.add(lintel);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.75, 8, 28, Math.PI), blockMat); arch.position.set(0, 7.4, gz + 0.9); this.group.add(arch);
    const doorGlow = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 12), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 } }, fog: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform float uTime; void main(){ float x = abs(vUv.x - 0.5) * 2.0; float arch = smoothstep(1.0, 0.7, x) * smoothstep(1.0, 0.82, vUv.y + x * x * 0.18); float f = 0.75 + 0.25 * sin(uTime * 2.3 + vUv.y * 9.0) * sin(uTime * 1.3 + vUv.x * 5.0); vec3 c = mix(vec3(0.18, 0.03, 0.03), vec3(0.62, 0.15, 0.05), pow(1.0 - vUv.y, 1.6)) * f; gl_FragColor = vec4(c * 0.85, arch * 0.65); }' }));
    doorGlow.position.set(0, 6, gz + 1.0); this.group.add(doorGlow); this.fxGroup.add(new THREE.Group());
    this.gate = new THREE.PointLight(0xc84522, 34, 38, 1.6); this.gate.position.set(0, 5, gz - 2); scene.add(this.gate);
    for (let i = 0; i < 7; i++) { const st = new THREE.Mesh(new THREE.BoxGeometry(14 - i * 0.3, 0.22, 1.1), blockMat); st.position.set(0, 0.11 + i * 0.2, H - 4.8 + i * 0.7 - 0.1); st.receiveShadow = true; this.group.add(st); }

    // banners (weathered crimson cloth with sigil) on the side walls
    const bm = new THREE.MeshStandardMaterial({ map: bannerTexture(), roughness: 0.92, side: THREE.DoubleSide, envMapIntensity: 0.2 });
    for (const [x, z, ry] of [[-H + 0.6, -8, Math.PI / 2], [H - 0.6, 6, -Math.PI / 2], [3.6, -H + 0.6, 0]] as const) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 8.4, 4, 8), bm); b.position.set(x, 12.2, z); b.rotation.y = ry; this.group.add(b); this.banners.push(b);
    }

    // scattered perimeter rocks (real pitted mossy rock PBR)
    const rockG = new THREE.IcosahedronGeometry(1, 2); { const p = rockG.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const k = 0.72 + hash2(Math.round(p.getX(i) * 40), Math.round(p.getY(i) * 40) + Math.round(p.getZ(i) * 40), 9) * 0.55; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.7, p.getZ(i) * k); } rockG.computeVertexNormals(); }
    const rocks = new THREE.InstancedMesh(rockG, mkPBR('pitted_flesh_rock', 1.4, 1.4, 0.62, 1.35, 0x6c6662, 0.52), 46); rocks.castShadow = true; rocks.receiveShadow = true;
    { const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(); for (let i = 0; i < 46; i++) { const side = Math.floor(hash2(i, 1, 8) * 4); const t = (hash2(i, 2, 8) - 0.5) * 52, d = 22 + hash2(i, 3, 8) * 7; const x = side < 2 ? (side ? d : -d) : t, z = side < 2 ? t : (side === 2 ? d : -d); const s = 0.5 + hash2(i, 4, 8) * 1.9; e.set(hash2(i, 5, 8) * 3, hash2(i, 6, 8) * 6, hash2(i, 7, 8) * 3); q.setFromEuler(e); m.compose(new THREE.Vector3(x, s * 0.25, z), q, new THREE.Vector3(s * 1.3, s, s * 1.1)); rocks.setMatrixAt(i, m); } rocks.instanceMatrix.needsUpdate = true; }
    this.group.add(rocks);

    // ---------- ORGANIC FLESH MOUNDS, SLIME POOLS, HANGING TENDONS & LIVING BUBBLES ----------
    const fleshMat = new THREE.MeshPhysicalMaterial({
      map: loadTex('organic_crust_diff.jpg', true, 2, 2),
      normalMap: loadTex('organic_crust_nor.jpg', false, 2, 2),
      normalScale: new THREE.Vector2(1.9, 1.9),
      roughnessMap: loadTex('organic_crust_rough.jpg', false, 2, 2),
      color: new THREE.Color(0x521c1b),
      roughness: 0.24,
      metalness: 0.04,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.05,
    });
    const goreMossMat = new THREE.MeshPhysicalMaterial({
      map: loadTex('pitted_flesh_rock_diff.jpg', true, 2.2, 2.2),
      normalMap: loadTex('pitted_flesh_rock_nor.jpg', false, 2.2, 2.2),
      normalScale: new THREE.Vector2(1.65, 1.65),
      roughnessMap: loadTex('pitted_flesh_rock_rough.jpg', false, 2.2, 2.2),
      color: new THREE.Color(0x462620),
      roughness: 0.34,
      metalness: 0.02,
      clearcoat: 0.72,
      clearcoatRoughness: 0.14,
      envMapIntensity: 0.85,
    });

    const mkOrganicGeo = (seed: number, flatten = 0.48) => {
      const g = new THREE.IcosahedronGeometry(1, 3);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
        const fold = Math.sin(vx * 5.2 + seed) * Math.cos(vz * 4.8 - seed * 0.7) * 0.16
          + Math.sin((vx + vz) * 8.5 + vy * 6.0) * 0.08
          + (hash2(Math.round(vx * 14), Math.round(vz * 14) + Math.round(vy * 14), seed) - 0.5) * 0.14;
        const sc = 0.85 + fold;
        p.setXYZ(i, vx * sc, Math.max(-0.12, vy * sc * flatten), vz * sc);
      }
      g.computeVertexNormals();
      return g;
    };
    const fleshGeoA = mkOrganicGeo(17, 0.45);
    const fleshGeoB = mkOrganicGeo(43, 0.56);

    // Organic biomass & flesh clusters around the cavern, creature lair, and obstacle bases (outside core walkway center)
    const moundSpots: [number, number, number][] = [
      [-6.5, 12.2, 1.85], [6.8, 12.6, 1.95], [-9.4, 9.0, 1.55], [9.8, 8.8, 1.7],
      [-5.2, 15.8, 2.1], [5.5, 16.0, 2.05], [0.2, 18.8, 2.3], [-12.5, 14.5, 1.75], [12.4, 14.2, 1.8],
      [-15.2, 3.8, 1.6], [14.8, -2.5, 1.65], [-13.6, -11.5, 1.5], [13.2, -13.0, 1.45],
      [-7.8, -3.5, 1.25], [8.4, -4.8, 1.3], [-17.5, -6.0, 1.9], [18.0, 4.5, 2.0],
      [-4.2, 4.2, 1.05], [4.6, 3.6, 1.15], [-10.5, 0.6, 1.4], [10.6, 1.2, 1.35],
    ];
    const poolZones: [number, number, number][] = [];
    moundSpots.forEach(([mx, mz, ms], idx) => {
      const m = new THREE.Mesh(idx % 2 === 0 ? fleshGeoA : fleshGeoB, idx % 3 === 0 ? goreMossMat : fleshMat);
      m.position.set(mx, -0.02, mz);
      m.rotation.y = hash2(idx, 2, 19) * Math.PI * 2;
      m.scale.set(ms * 1.15, ms * (0.7 + hash2(idx, 3, 19) * 0.45), ms);
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
      // 1-2 smaller pulsing organic cysts / slime sacs attached to each mound
      for (let k = 0; k < (idx % 2 === 0 ? 2 : 1); k++) {
        const ang = hash2(idx, k + 5, 23) * Math.PI * 2;
        const rad = ms * (0.35 + k * 0.25);
        const cs = ms * (0.22 + hash2(idx, k + 9, 23) * 0.16);
        const cyst = new THREE.Mesh(fleshGeoB, fleshMat);
        cyst.position.set(mx + Math.cos(ang) * rad, cs * 0.38, mz + Math.sin(ang) * rad);
        cyst.rotation.set(0.2 * Math.sin(ang), ang, 0.2 * Math.cos(ang));
        const baseS = new THREE.Vector3(cs, cs * 0.85, cs);
        cyst.scale.copy(baseS);
        cyst.receiveShadow = true;
        this.group.add(cyst);
        this.cysts.push({ m: cyst, baseS, speed: 1.4 + hash2(idx, k, 31) * 1.8, phase: hash2(idx, k, 37) * 6.28 });
      }
      if (idx % 2 === 0) poolZones.push([mx, mz, ms]);
    });

    // Glossy thick slime puddles around organic clusters & stream banks
    const poolGeo = new THREE.CircleGeometry(1, 20); poolGeo.rotateX(-Math.PI / 2);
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
      map: loadTex('slime_mud_diff.jpg', true, 1.5, 1.5),
      normalMap: loadTex('slime_mud_nor.jpg', false, 1.8, 1.8),
      normalScale: new THREE.Vector2(0.85, 0.85),
      bumpMap: wn,
      bumpScale: 0.45,
      color: new THREE.Color(0x280d0b),
      roughness: 0.04,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.88,
      envMapIntensity: 1.55,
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
      this.group.add(pool);
    });

    // Hanging fleshy tendons / slime strands descending from cavern ceiling, stalactites & ruins
    const tendonGeo = new THREE.CylinderGeometry(0.015, 0.075, 1, 6, 4);
    tendonGeo.translate(0, -0.5, 0);
    for (let i = 0; i < 24; i++) {
      const sp = stalPositions[i % Math.max(1, stalPositions.length)] || [(hash2(i, 1, 61) - 0.5) * 32, HH - 2.5, (hash2(i, 2, 61) - 0.5) * 32];
      const len = 1.6 + hash2(i, 3, 61) * 3.4;
      const td = new THREE.Mesh(tendonGeo, fleshMat);
      td.position.set(sp[0] + (hash2(i, 4, 61) - 0.5) * 0.5, Math.min(HH - 0.4, sp[1] + 0.6), sp[2] + (hash2(i, 5, 61) - 0.5) * 0.5);
      td.scale.set(0.75 + hash2(i, 6, 61) * 0.7, len, 0.75 + hash2(i, 7, 61) * 0.7);
      this.group.add(td);
      this.tendons.push({ m: td, baseRx: (hash2(i, 8, 61) - 0.5) * 0.08, baseRz: (hash2(i, 9, 61) - 0.5) * 0.08, ph: hash2(i, 10, 61) * 6.28, sp: 0.75 + hash2(i, 11, 61) * 0.9 });
    }

    // Rising/popping translucent slime bubbles emerging across slime pools & the underground stream
    const bubbleGeo = new THREE.SphereGeometry(1, 10, 8);
    const bubbleMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x521d18),
      emissive: new THREE.Color(0x180504),
      roughness: 0.05,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.68,
      envMapIntensity: 1.8,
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
        bx = (hash2(i, 4, 73) - 0.5) * 44;
        bz = streamCenterZ(bx) + (hash2(i, 5, 73) - 0.5) * 3.0;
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

    // ---------- lights: cold god-ray key + restrained warm ember shadow + cool steel rim ----------
    this.hemi = new THREE.HemisphereLight(0x4c5468, 0x161418, 0.34); scene.add(this.hemi);
    this.key = new THREE.SpotLight(0xd6dae6, 520, 80, 0.50, 0.88, 1.4);
    this.key.castShadow = true; this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0003; this.key.shadow.normalBias = 0.04; this.key.shadow.camera.near = 8; this.key.shadow.camera.far = 42; this.key.shadow.radius = 5;
    this.key.position.copy(this.sky); scene.add(this.key, this.key.target);
    // subdued warm torch-ember spot (subtle warm depth without washing the whole floor in bright red!)
    this.redKey = new THREE.SpotLight(0xd46032, 68, 46, 0.82, 0.94, 1.5);
    this.redKey.castShadow = redShadows; const rs = Math.max(512, Math.round(shadowSize / 2)); this.redKey.shadow.mapSize.set(rs, rs);
    this.redKey.shadow.bias = -0.0004; this.redKey.shadow.normalBias = 0.05; this.redKey.shadow.camera.near = 2; this.redKey.shadow.camera.far = 40; this.redKey.shadow.radius = 5;
    scene.add(this.redKey, this.redKey.target);
    this.rim = new THREE.SpotLight(0x8298bd, 76, 44, 0.9, 0.9, 1.5); scene.add(this.rim, this.rim.target);
    this.fill = new THREE.DirectionalLight(0x586274, 0.20); this.fill.position.set(-5, 6, 4); scene.add(this.fill);
    this.kick = new THREE.PointLight(0xe07c3e, 0.45, 9, 2); scene.add(this.kick);

    // ---------- environment map (IBL): balanced cool skylight + subtle warm torch glint ----------
    const envScene = new THREE.Scene(); envScene.background = new THREE.Color(0x07080b);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, i: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); envScene.add(m); };
    box(6, 0.4, 6, -3, 10, -2, 0xe4eaf6, 7.5);      // cold skylight
    box(0.5, 4, 7, 10, 3, 2, 0xd97438, 3.0);         // warm ember right
    box(0.5, 4, 7, -10, 3, -3, 0x6f8ec4, 2.8);       // cool steel rim left
    box(10, 6, 0.5, 0, 4, 11, 0xb85a32, 2.2);        // subdued portal glow behind
    box(8, 2, 0.5, 0, 3, -11, 0x9aa6b8, 1.8);
    box(30, 0.3, 30, 0, -0.2, 0, 0x16161a, 0.9);
    const pm = new THREE.PMREMGenerator(renderer); this.envRT = pm.fromScene(envScene, 0.04);
    scene.environment = this.envRT.texture; scene.environmentIntensity = 0.42; pm.dispose();
    envScene.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });

    // ---------- volumetrics: god-ray shaft, ground mist layers, ash/dust ----------
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vUv = uv; vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uT; void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.3); float beams = 0.65 + 0.35 * sin(atan(vP.z, vP.x) * 9.0 + uT * 0.25) * sin(atan(vP.z, vP.x) * 4.0 - uT * 0.13); float a = f * pow(1.0 - vUv.y, 1.25) * 0.075 * beams * (0.85 + 0.15 * sin(uT * 0.6 + vUv.y * 5.0)); gl_FragColor = vec4(vec3(0.82, 0.86, 1.0) * a, a); }',
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(7.5, 17, 40, 1, true), shaftMat); cone.frustumCulled = false; this.shafts.push(cone); this.fxGroup.add(cone);
    // visible skylight opening
    const skyDisc = new THREE.Mesh(new THREE.CircleGeometry(3.4, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xdde6ff).multiplyScalar(2.2), fog: false })); skyDisc.rotation.x = Math.PI / 2; skyDisc.position.set(this.sky.x, HH + 0.3, this.sky.z); this.fxGroup.add(skyDisc);
    for (const [y, amt] of [[0.28, 0.34], [0.8, 0.26], [1.5, 0.16]] as const) {
      const mm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending, fog: false, uniforms: { uTime: { value: 0 }, uAmt: { value: amt } }, vertexShader: MIST_VS, fragmentShader: MIST_FS });
      const mp = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, H * 2), mm); mp.rotation.x = -Math.PI / 2; mp.position.y = y; mp.renderOrder = 5; mp.frustumCulled = false; this.fxGroup.add(mp); this.mistMats.push(mm);
    }
    const n = 360, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([(Math.random() - 0.5) * 50, Math.random() * 14, (Math.random() - 0.5) * 50], i * 3);
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.05, color: 0xe0a898, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dust.frustumCulled = false; this.fxGroup.add(this.dust);

    // contact / ambient-occlusion blobs under the two characters (index 0 = soldier, 1 = creature)
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialBlob(), transparent: true, depthWrite: false, opacity: 0.75, fog: false, color: 0x000000 }));
      b.rotation.x = -Math.PI / 2; b.position.y = 0.035; b.renderOrder = 2; this.blobs.push(b); this.group.add(b);
    }
    // static AO under obstacles
    for (const o of OBSTACLES) { if (o.deco) continue; const b = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialBlob(), transparent: true, depthWrite: false, opacity: 0.8, fog: false, color: 0x000000 })); b.rotation.x = -Math.PI / 2; b.position.set(o.x, 0.03, o.z); b.scale.set(o.hx * 2 + 2.2, o.hz * 2 + 2.2, 1); this.group.add(b); }
    scene.add(this.group, this.fxGroup);
  }

  setBlob(i: number, p: THREE.Vector3, r: number, opacity = 0.75) { const b = this.blobs[i]; if (!b) return; b.position.set(p.x, 0.035, p.z); b.scale.set(r * 2, r * 2, 1); (b.material as THREE.MeshBasicMaterial).opacity = opacity; }

  private tmpA = new THREE.Vector3();
  update(dt: number, t: number, p: THREE.Vector3) {
    // cold skylight key stays in the cavern opening; follows the hero with its aim only
    this.key.position.copy(this.sky); this.key.target.position.set(p.x * 0.8, 1.2, p.z * 0.8); this.key.target.updateMatrixWorld();
    // red shadow-casting spot: high from the torch bank, always aimed at the hero (-> long crimson shadows)
    this.redKey.position.set(p.x + 9.5, 7.5, p.z - 3.5); this.redKey.target.position.set(p.x, 1.3, p.z); this.redKey.target.updateMatrixWorld();
    this.rim.position.set(p.x - 6, 4.6, p.z + 9.5); this.rim.target.position.set(p.x, 1.7, p.z); this.rim.target.updateMatrixWorld();
    this.kick.position.set(p.x, 3.0, p.z + 1.4);
    // torch flicker (layered noise so each fire breathes independently)
    this.flameMat.uniforms.uTime.value = t;
    this.torchLights.forEach((l, i) => { l.intensity = 13 * (0.82 + 0.18 * Math.sin(t * 9.3 + i * 2.1) * Math.sin(t * 5.7 + i) + 0.1 * Math.sin(t * 23 + i * 5)); });
    this.redKey.intensity = 68 * (0.94 + 0.06 * Math.sin(t * 7.1) * Math.sin(t * 3.3));
    this.gate.intensity = 34 * (0.9 + 0.1 * Math.sin(t * 2.2) + 0.05 * Math.sin(t * 11));
    // god-ray cone from skylight to hero
    const cone = this.shafts[0]; const from = this.key.position, to = this.key.target.position;
    const dir = this.tmpA.copy(to).sub(from); const len = dir.length(); dir.normalize();
    cone.scale.set(1, len / 17, 1); cone.position.copy(from).addScaledVector(dir, len / 2); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    (cone.material as THREE.ShaderMaterial).uniforms.uT.value = t;
    for (const m of this.mistMats) m.uniforms.uTime.value = t;
    // water ripples & slime pool surface ooze
    const wb = this.waterMat.bumpMap as THREE.Texture; wb.offset.set(t * 0.012, t * 0.02);
    if (this.waterMat.normalMap) this.waterMat.normalMap.offset.set(-t * 0.008, t * 0.015);
    for (let i = 0; i < this.slimePoolMats.length; i++) {
      const m = this.slimePoolMats[i];
      if (m.bumpMap) m.bumpMap.offset.set(t * 0.006 * (i ? -1 : 1), t * 0.009);
    }
    // pulsing living flesh cysts
    for (const c of this.cysts) {
      const p2 = Math.sin(t * c.speed + c.phase);
      const breath = 1.0 + p2 * 0.095 + Math.pow(Math.max(0, p2), 4) * 0.06;
      c.m.scale.set(c.baseS.x * (1 + (breath - 1) * 0.65), c.baseS.y * breath, c.baseS.z * (1 + (breath - 1) * 0.65));
    }
    // swaying organic ceiling tendons
    for (const td of this.tendons) {
      td.m.rotation.x = td.baseRx + Math.sin(t * td.sp + td.ph) * 0.065;
      td.m.rotation.z = td.baseRz + Math.cos(t * td.sp * 0.8 + td.ph) * 0.055;
    }
    // rising & popping slime bubbles
    for (const b of this.bubbles) {
      b.age += dt;
      if (b.age >= b.dur) { b.age = b.age % b.dur; }
      const u = b.age / b.dur;
      if (u < 0.82) {
        const g = Math.sin((u / 0.82) * Math.PI * 0.5);
        const s = b.maxR * (0.3 + 0.7 * g);
        b.m.scale.set(s, s * (0.85 + 0.25 * u), s);
        b.m.position.set(b.x + Math.sin(t * 2.2 + b.z) * 0.025 * u, b.y0 + u * b.rise, b.z + Math.cos(t * 1.9 + b.x) * 0.025 * u);
      } else {
        const pU = (u - 0.82) / 0.18;
        const s = b.maxR * (1.0 + pU * 0.35) * (1 - pU * pU);
        b.m.scale.setScalar(Math.max(0.001, s));
        b.m.position.y = b.y0 + b.rise * (0.82 + pU * 0.18);
      }
    }
    // banners sway
    this.banners.forEach((b, i) => { const g = b.geometry.attributes.position as THREE.BufferAttribute; for (let k = 0; k < g.count; k++) { const y = g.getY(k); g.setZ(k, Math.sin(t * 1.1 + y * 0.6 + i) * 0.12 * (1 - (y + 4.2) / 8.4)); } g.needsUpdate = true; });
    // rising embers around the fires
    const a = this.embers.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) { const ti = Math.floor(i / 9); let y = a.getY(i) + dt * (0.55 + (i % 5) * 0.12); const sx = TORCHES[ti].x + Math.sin(t * 0.8 + this.emberSeed[i]) * 0.35 * (y - 1.9), sz = TORCHES[ti].z + Math.cos(t * 0.7 + this.emberSeed[i] * 1.3) * 0.35 * (y - 1.9); if (y > 6.5) y = 1.9; a.setXYZ(i, sx, y, sz); }
    a.needsUpdate = true;
    // ash / dust
    const d = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < d.count; i++) { let y = d.getY(i) + dt * 0.05 * (0.5 + (i % 5) * 0.2); const x = d.getX(i) + Math.sin(t * 0.3 + i) * dt * 0.06; if (y > 14) y = 0; d.setXYZ(i, x, y, d.getZ(i) + Math.cos(t * 0.27 + i * 1.3) * dt * 0.06); }
    d.needsUpdate = true;
  }

  setShadowMapSize(size: number) {
    if (size === this.shadowSize) return;
    this.shadowSize = size;
    if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
    this.key.shadow.mapSize.set(size, size);
    if (this.redKey.shadow.map) { this.redKey.shadow.map.dispose(); this.redKey.shadow.map = null; }
    const r = Math.max(512, Math.round(size / 2)); this.redKey.shadow.mapSize.set(r, r);
  }

  dispose() {
    this.envRT?.dispose(); this.envRT = null;
    this.key.shadow.map?.dispose(); this.redKey.shadow.map?.dispose();
  }
}
