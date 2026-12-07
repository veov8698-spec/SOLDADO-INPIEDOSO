import * as THREE from 'three';
import { asset, BRICK_PILLARS, CREATURE_ALTAR, OBSTACLES, ROOM, TORCHES } from './config';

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
  // Smooth low-frequency tangent-space normal map for viscous crimson blood current (zero subpixel sparkle!)
  const f = fbmField(S, 3, 91, 3, 0.45); const d = new Uint8Array(S * S * 4);
  const strength = 2.6;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const hL = f[y * S + ((x - 1 + S) % S)], hR = f[y * S + ((x + 1) % S)];
    const hD = f[((y - 1 + S) % S) * S + x], hU = f[((y + 1) % S) * S + x];
    let nx = (hL - hR) * strength, ny = (hD - hU) * strength, nz = 1.0;
    const inv = 1 / Math.hypot(nx, ny, nz);
    nx *= inv; ny *= inv; nz *= inv;
    const o = (y * S + x) * 4;
    d[o] = Math.round((nx * 0.5 + 0.5) * 255);
    d[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    d[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    d[o + 3] = 255;
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}

/** Sculpted stone/brick box geometry with chipped edges, weathered irregularity & optional jagged broken top fracture */
function chippedBoxGeo(w: number, h: number, d: number, sx: number, sy: number, sz: number, seed: number, chip = 0.08, topBreak = 0, edgeIndent = 0.06) {
  const g = new THREE.BoxGeometry(w, h, d, sx, sy, sz);
  const p = g.attributes.position as THREE.BufferAttribute;
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const tiltX = (hash2(seed, 1, 77) - 0.5) * topBreak;
  const tiltZ = (hash2(seed, 2, 77) - 0.5) * topBreak;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const nx = Math.abs(x) / Math.max(0.01, hw);
    const ny = (y + hh) / Math.max(0.01, h);
    const nz = Math.abs(z) / Math.max(0.01, hd);
    const hVal = hash2(Math.round(x * 7 + seed * 3), Math.round(y * 7) * 13 + Math.round(z * 7), seed);
    const wave = Math.sin(x * 3.1 + y * 2.4 + seed) * Math.cos(z * 2.9 - seed * 0.7);
    const corner = Math.max(0, (nx + nz) - 1.25);
    const shrink = (corner * chip * (0.4 + hVal) + (nx > 0.85 || nz > 0.85 ? edgeIndent * (hVal - 0.35) : 0));
    x -= Math.sign(x || 1) * shrink * 0.7;
    z -= Math.sign(z || 1) * shrink * 0.7;
    x += wave * chip * 0.35;
    z += Math.sin(z * 2.6 + y * 3.1 + seed) * chip * 0.35;
    y += (hVal - 0.5) * chip * 0.45 * (ny > 0.15 ? 1 : 0.25);
    if (topBreak > 0 && ny > 0.62) {
      const topAmt = (ny - 0.62) / 0.38;
      const fracSlope = (x / Math.max(0.1, hw)) * tiltX + (z / Math.max(0.1, hd)) * tiltZ;
      const notch = (hVal - 0.42) * topBreak * 0.45 + Math.sin(x * 5.5 + z * 4.5 + seed) * topBreak * 0.18;
      y += (fracSlope + notch) * topAmt;
    }
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function moonTexture(S = 256) {
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  g.fillStyle = '#c8cdd4'; g.fillRect(0, 0, S, S);
  const f = fbmField(S, 3, 211, 5, 0.54);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const n = f[i];
    const mare = Math.max(0, Math.min(1, (n - 0.35) / 0.38));
    const v = 132 + mare * 92;
    img.data[i * 4] = v * 0.98; img.data[i * 4 + 1] = v * 0.99; img.data[i * 4 + 2] = v * 1.03; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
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
  vec2 q = vW * 0.075 + vec2(uTime * 0.010, -uTime * 0.007);
  float d = fbm(q + fbm(q * 1.6 + uTime * 0.008) * 0.85);
  float a = smoothstep(0.42, 0.82, d) * uAmt * 0.34 * smoothstep(0.6, 4.2, vD);
  gl_FragColor = vec4(vec3(0.11, 0.11, 0.13) * a, a);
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
  private waterMat!: THREE.MeshPhysicalMaterial;
  private waterFlowUniforms = { uTime: { value: 0 } };
  private waterCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  private slimePoolMats: THREE.MeshPhysicalMaterial[] = [];
  private fleshLiveUniforms = { uTime: { value: 0 } };
  private moonMesh!: THREE.Mesh;
  private moonCloudMat!: THREE.MeshBasicMaterial;
  private holeRedLight!: THREE.SpotLight;
  private cysts: { m: THREE.Mesh; baseS: THREE.Vector3; speed: number; phase: number }[] = [];
  private organicMounds: { m: THREE.Mesh; baseS: THREE.Vector3; ph: number; sp: number }[] = [];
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

    // ---------- WEATHERED, CHIPPED & BROKEN TEMPLE ALTAR (no clean straight CG edges!) ----------
    {
      const A = CREATURE_ALTAR;
      const stepH = A.h / A.steps;
      for (let s = A.steps - 1; s >= 0; s--) {
        const pad = s * A.step;
        const yBot = (A.steps - 1 - s) * stepH;
        const tierGeo = chippedBoxGeo((A.rx + pad) * 2, stepH, (A.rz + pad) * 2, 18, 2, 18, 30 + s * 7, 0.14, 0.03, 0.09);
        const tier = new THREE.Mesh(tierGeo, floorMat);
        tier.position.set(A.x + (hash2(s, 1, 51) - 0.5) * 0.08, yBot + stepH * 0.5, A.z + (hash2(s, 2, 51) - 0.5) * 0.08);
        tier.rotation.y = (hash2(s, 3, 51) - 0.5) * 0.018;
        tier.castShadow = true; tier.receiveShadow = true;
        this.group.add(tier);
      }

      // Chipped irregular front staircase slabs (some sunken, cracked, tilted or split!)
      const stairFrontZ = A.z - A.rz;
      for (let s = 1; s < A.steps; s++) {
        const yStep = (A.steps - s) * stepH;
        const zStep = stairFrontZ - (s - 0.5) * A.step;
        for (let k = -3; k <= 3; k++) {
          if (hash2(s, k + 15, 67) < 0.14) continue;
          const wSlab = 1.05 + hash2(s, k + 20, 67) * 0.25;
          const slabGeo = chippedBoxGeo(wSlab, stepH * 0.38, A.step + 0.16, 4, 2, 3, 100 + s * 11 + k, 0.075, 0.04, 0.05);
          const slab = new THREE.Mesh(slabGeo, floorMat);
          slab.position.set(
            A.x + k * 1.24 + (hash2(s, k + 9, 44) - 0.5) * 0.10,
            yStep - 0.025 + (hash2(s, k + 4, 44) - 0.5) * 0.03,
            zStep + (hash2(s, k + 7, 44) - 0.5) * 0.08,
          );
          slab.rotation.set(
            (hash2(s, k + 1, 45) - 0.5) * 0.06,
            (hash2(s, k + 2, 44) - 0.5) * 0.08,
            (hash2(s, k + 3, 45) - 0.5) * 0.07,
          );
          slab.castShadow = true; slab.receiveShadow = true;
          this.group.add(slab);
        }
      }

      // Broken weathered side balustrades + uneven ruined corner monolith stumps + fallen stone chunks
      for (const sx of [-1, 1]) {
        const railGeo = chippedBoxGeo(0.72, A.h * 0.92, A.step * 3.3, 4, 4, 8, 70 + sx * 5, 0.12, 0.18, 0.08);
        const rail = new THREE.Mesh(railGeo, floorMat);
        rail.position.set(A.x + sx * (A.rx - 0.12), A.h * 0.44, stairFrontZ - A.step * 1.45);
        rail.rotation.z = sx * 0.03;
        rail.castShadow = true; rail.receiveShadow = true;
        this.group.add(rail);
        for (const sz of [-1, 1]) {
          const hC = 0.75 + hash2(sx + 2, sz + 2, 83) * 0.95;
          const cpGeo = chippedBoxGeo(0.88, hC, 0.88, 4, 5, 4, 80 + sx * 3 + sz, 0.11, 0.28, 0.09);
          const cornerP = new THREE.Mesh(cpGeo, floorMat);
          cornerP.position.set(A.x + sx * (A.rx - 0.45), A.h + hC * 0.48, A.z + sz * (A.rz - 0.45));
          cornerP.rotation.set((hash2(sx, sz, 84) - 0.5) * 0.08, sx * sz * 0.12, (hash2(sz, sx, 85) - 0.5) * 0.09);
          cornerP.castShadow = true; cornerP.receiveShadow = true;
          this.group.add(cornerP);
        }
      }
      for (let i = 0; i < 6; i++) {
        const rx = A.x + (hash2(i, 1, 99) - 0.5) * 8.2;
        const rz = stairFrontZ - A.step * 3.1 - hash2(i, 2, 99) * 1.1;
        const fg = chippedBoxGeo(0.55 + hash2(i, 3, 99) * 0.5, 0.22 + hash2(i, 4, 99) * 0.18, 0.45 + hash2(i, 5, 99) * 0.35, 3, 2, 3, 150 + i, 0.08, 0.08, 0.05);
        const fm = new THREE.Mesh(fg, floorMat);
        fm.position.set(rx, 0.11, rz);
        fm.rotation.set((hash2(i, 6, 99) - 0.5) * 0.2, hash2(i, 7, 99) * 3.1, (hash2(i, 8, 99) - 0.5) * 0.2);
        fm.castShadow = true; fm.receiveShadow = true; this.group.add(fm);
      }

      // Dark blood pooling atop the altar & cascading down the front stairs onto the cavern floor
      const bloodAltMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x280607), roughness: 0.25, metalness: 0.08, clearcoat: 0.72, clearcoatRoughness: 0.24,
        transparent: true, opacity: 0.82, depthWrite: false, envMapIntensity: 0.85,
      });
      const topPool = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), bloodAltMat);
      topPool.rotation.x = -Math.PI / 2; topPool.scale.set(1.25, 1.05, 1);
      topPool.position.set(A.x, A.h + 0.009, A.z - 0.5); topPool.receiveShadow = true;
      this.group.add(topPool);
      for (const bx of [-1.4, -0.25, 1.15]) {
        for (let s = 0; s < A.steps; s++) {
          const yStep = (A.steps - s) * stepH;
          const zStep = stairFrontZ - s * A.step;
          const runT = new THREE.Mesh(new THREE.PlaneGeometry(0.75 + Math.abs(bx) * 0.15, A.step + 0.2), bloodAltMat);
          runT.rotation.x = -Math.PI / 2; runT.position.set(A.x + bx, yStep + 0.012, zStep - A.step * 0.45);
          this.group.add(runT);
        }
      }
    }

    // ---------- REALISTIC CRIMSON BLOOD STREAM (native PBR MeshPhysicalMaterial in fxGroup -> ZERO GTAO/Reflector color bug!) ----------
    const wGeo = new THREE.PlaneGeometry(H * 2, 7.4, 96, 10); wGeo.rotateX(-Math.PI / 2);
    const streamCenterZ = (x: number) => Math.sin(x * 0.17) * 2.6 + Math.sin(x * 0.07 + 1.3) * 3;
    { const p = wGeo.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); const cz = streamCenterZ(x); const wd = 0.66 + 0.36 * Math.sin(x * 0.23 + 0.7); p.setXYZ(i, x, 0, cz + z * wd - 0.5); } wGeo.computeVertexNormals(); }
    const bedMat = mkPBR('wet_mud', 10, 2, 0.48, 0.85, 0x24100e, 0.45);
    bedMat.transparent = true; bedMat.opacity = 0.90;
    const waterBed = new THREE.Mesh(wGeo.clone(), bedMat);
    waterBed.position.y = 0.010; waterBed.scale.set(1, 1, 1.12); waterBed.receiveShadow = true;
    this.group.add(waterBed);

    const wn = waterNormal(); wn.repeat.set(9, 1.5);
    this.waterMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x1e0304),
      roughness: 0.20,
      metalness: 0.14,
      clearcoat: 0.88,
      clearcoatRoughness: 0.20,
      normalMap: wn,
      normalScale: new THREE.Vector2(0.45, 0.45),
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      envMapIntensity: 1.45,
    });
    this.waterMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.waterFlowUniforms.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vStreamUv;\nvarying vec3 vStreamWPos;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvStreamUv = uv;`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>\nvStreamWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec2 vStreamUv;\nvarying vec3 vStreamWPos;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float flow = 0.5 + 0.5 * sin(vStreamWPos.x * 0.85 - uTime * 0.85 + sin(vStreamWPos.z * 2.0 + uTime * 0.35) * 1.2);
          float vein = smoothstep(0.4, 0.95, sin(vStreamWPos.x * 1.4 - uTime * 0.55 + vStreamWPos.z * 2.1) * 0.5 + 0.5);
          diffuseColor.rgb = mix(vec3(0.032, 0.004, 0.005), vec3(0.14, 0.015, 0.014), flow * 0.65 + vein * 0.35);
          float bankNoise = sin(vStreamWPos.x * 1.15) * 0.08 + sin(vStreamWPos.x * 2.9 + 1.4) * 0.045;
          float margin = 0.5 - abs(vStreamUv.y - 0.5);
          diffuseColor.a *= smoothstep(0.02, 0.26 + bankNoise, margin);`);
    };
    this.waterMat.customProgramCacheKey = () => 'blood-stream-pbr-v1';
    const water = new THREE.Mesh(wGeo, this.waterMat);
    water.position.y = 0.024; water.receiveShadow = true; water.renderOrder = 3;
    this.fxGroup.add(water);

    // cave walls (real photographic dark fissured rock)
    const wallMat = mkPBR('cave_rock', 8, 5, 0.92, 1.65, 0x625f64, 0.45); wallMat.side = THREE.DoubleSide;
    const wall = (x: number, z: number, ry: number) => {
      const g = new THREE.PlaneGeometry(H * 2, HH + 4, 56, 20); const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { const u = p.getX(i), v = p.getY(i); const d = (Math.sin(u * 0.41 + 1.3) * Math.sin(v * 0.37 + u * 0.09) * 0.5 + 0.5) * 1.8 + (Math.sin(u * 1.3) * Math.sin(v * 1.1 + 2.0) * 0.5 + 0.5) * 0.6 + (Math.sin(u * 0.13 + v * 0.07) * 0.5 + 0.5) * 1.3; p.setZ(i, -d); }
      g.computeVertexNormals();
      const w = new THREE.Mesh(g, wallMat); w.position.set(x, (HH + 4) / 2 - 2, z); w.rotation.y = ry; w.receiveShadow = true; this.group.add(w);
    };
    wall(0, -H, 0); wall(0, H, Math.PI); wall(-H, 0, Math.PI / 2); wall(H, 0, -Math.PI / 2);
    // ceiling with genuine jagged cavern hole carved around sky opening
    const ceilG = new THREE.PlaneGeometry(H * 2 + 8, H * 2 + 8, 48, 48); ceilG.rotateX(Math.PI / 2);
    {
      const p = ceilG.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const dHole = Math.hypot(x - this.sky.x, z - this.sky.z);
        const holeWob = Math.sin(Math.atan2(z - this.sky.z, x - this.sky.x) * 5.0 + 0.8) * 0.65;
        const rimBoost = dHole < 4.5 + holeWob ? Math.pow(Math.max(0, 1 - dHole / (4.5 + holeWob)), 1.4) * 11.5 : 0;
        p.setY(i, (Math.sin(x * 0.3) * Math.sin(z * 0.27 + 1) * 0.5 + 0.5) * 2.4 + rimBoost);
      }
      ceilG.computeVertexNormals();
    }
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

    // ---------- SHATTERED, DECAYED BRICK PILLARS (real CC0 broken_brick & cracked_stone + jagged chipped ruins!) ----------
    const brokenBrickMat = mkPBR('broken_brick', 1.4, 2.8, 0.90, 1.6, 0x706763, 0.48);
    const crackedStoneMat = mkPBR('cracked_stone', 1.2, 1.6, 0.88, 1.45, 0x625f5c, 0.48);
    BRICK_PILLARS.forEach((bp, idx) => {
      const grp = new THREE.Group();
      grp.position.set(bp.x, 0, bp.z);
      if (bp.tilt) { grp.rotation.z = bp.tilt; grp.rotation.x = bp.tilt * 0.6; }

      const baseGeo = chippedBoxGeo(bp.hw * 2 + 0.36, 0.46, bp.hw * 2 + 0.36, 4, 2, 4, 200 + idx, 0.11, 0.05, 0.08);
      const base = new THREE.Mesh(baseGeo, crackedStoneMat);
      base.position.y = 0.22; base.castShadow = true; base.receiveShadow = true; grp.add(base);

      const shaftH = Math.max(0.9, bp.h - 0.44);
      const nSeg = bp.h > 5.5 ? 3 : 2;
      const segH = shaftH / nSeg;
      for (let s = 0; s < nSeg; s++) {
        const isTop = s === nSeg - 1;
        const wSeg = bp.hw * 2 * (1 - s * 0.035);
        const sg = chippedBoxGeo(wSeg, segH + 0.04, wSeg, 5, Math.max(3, Math.round(segH * 2)), 5, 220 + idx * 17 + s * 5, 0.10, isTop ? 0.48 : 0.04, 0.09);
        const sm = new THREE.Mesh(sg, brokenBrickMat);
        sm.position.set((hash2(idx, s, 91) - 0.5) * 0.05, 0.42 + s * segH + segH * 0.5, (hash2(idx, s, 92) - 0.5) * 0.05);
        sm.rotation.y = (hash2(idx, s, 94) - 0.5) * 0.06;
        sm.castShadow = true; sm.receiveShadow = true; grp.add(sm);
      }

      for (let b = 0; b < 5; b++) {
        const ang = (b / 5) * Math.PI * 2 + hash2(idx, b, 96) * 0.8;
        const rad = bp.hw * 0.68;
        const tg = chippedBoxGeo(0.42, 0.24 + hash2(idx, b + 5, 96) * 0.35, 0.36, 2, 2, 2, 260 + idx * 9 + b, 0.05, 0.14, 0.04);
        const tm = new THREE.Mesh(tg, b % 2 === 0 ? brokenBrickMat : crackedStoneMat);
        tm.position.set(Math.cos(ang) * rad, bp.h - 0.14 + (hash2(idx, b + 10, 96) - 0.5) * 0.25, Math.sin(ang) * rad);
        tm.rotation.set((hash2(idx, b, 97) - 0.5) * 0.35, ang, (hash2(idx, b, 98) - 0.5) * 0.35);
        tm.castShadow = true; tm.receiveShadow = true; grp.add(tm);
      }

      if (bp.broken) {
        const fallenGeo = chippedBoxGeo(bp.hw * 1.4, 0.85, bp.hw * 1.3, 4, 3, 4, 300 + idx, 0.12, 0.32, 0.09);
        const fallen = new THREE.Mesh(fallenGeo, brokenBrickMat);
        const fAng = hash2(idx, 1, 90) * Math.PI * 2;
        fallen.position.set(Math.cos(fAng) * (bp.hw + 0.95), 0.35, Math.sin(fAng) * (bp.hw + 0.95));
        fallen.rotation.set(0.95, fAng, 0.42);
        fallen.castShadow = true; fallen.receiveShadow = true; grp.add(fallen);
      }
      for (let r = 0; r < 6; r++) {
        const ang = hash2(idx, r + 1, 91) * Math.PI * 2;
        const dist = bp.hw + 0.38 + hash2(idx, r + 4, 91) * 0.85;
        const rGeo = chippedBoxGeo(0.28 + (r % 3) * 0.10, 0.14 + (r % 2) * 0.07, 0.22 + (r % 2) * 0.06, 2, 2, 2, 340 + idx * 7 + r, 0.04, 0.05, 0.03);
        const rb = new THREE.Mesh(rGeo, r % 3 === 0 ? crackedStoneMat : brokenBrickMat);
        rb.position.set(Math.cos(ang) * dist, 0.08, Math.sin(ang) * dist);
        rb.rotation.set((hash2(idx, r, 93) - 0.5) * 0.45, ang, (hash2(idx, r, 95) - 0.5) * 0.4);
        rb.castShadow = true; rb.receiveShadow = true; grp.add(rb);
      }
      this.group.add(grp);
    });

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

    // Organic biomass & flesh clusters around the cavern, creature altar perimeter, and pillar bases
    const moundSpots: [number, number, number][] = [
      [-6.8, 12.2, 1.75], [6.9, 12.6, 1.85], [-9.4, 9.0, 1.50], [9.8, 8.8, 1.65],
      [-5.6, 15.8, 1.95], [5.8, 16.0, 1.95], [0.2, 18.8, 2.15], [-12.5, 14.5, 1.7], [12.4, 14.2, 1.75],
      [-15.2, 3.8, 1.55], [14.8, -2.5, 1.60], [-13.6, -11.5, 1.45], [13.2, -13.0, 1.40],
      [-7.8, -3.5, 1.20], [8.4, -4.8, 1.25], [-17.5, -6.0, 1.80], [18.0, 4.5, 1.90],
      [-4.6, 3.8, 1.00], [4.9, 3.3, 1.08], [-10.5, 0.6, 1.35], [10.6, 1.2, 1.30],
    ];
    const poolZones: [number, number, number][] = [];
    moundSpots.forEach(([mx, mz, ms], idx) => {
      const m = new THREE.Mesh(organicGeos[idx % organicGeos.length], idx % 3 === 0 ? goreMossMat : fleshMat);
      m.position.set(mx, -0.02, mz);
      m.rotation.y = hash2(idx, 2, 19) * Math.PI * 2;
      const baseMScale = new THREE.Vector3(ms * 1.12, ms * (0.65 + hash2(idx, 3, 19) * 0.4), ms);
      m.scale.copy(baseMScale);
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m);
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
        this.group.add(cyst);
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
      this.group.add(pool);
    });

    // Hanging fleshy tendons / slime strands descending from cavern ceiling & stalactites
    const tendonGeo = new THREE.CylinderGeometry(0.015, 0.075, 1, 8, 5);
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

    // ---------- lights: natural lunar key through jagged ceiling chasm + subtle desaturated red rim glow ----------
    this.hemi = new THREE.HemisphereLight(0x4a505e, 0x161418, 0.34); scene.add(this.hemi);
    this.key = new THREE.SpotLight(0xd2d4de, 430, 80, 0.52, 0.90, 1.4);
    this.key.castShadow = true; this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0003; this.key.shadow.normalBias = 0.04; this.key.shadow.camera.near = 8; this.key.shadow.camera.far = 42; this.key.shadow.radius = 5;
    this.key.position.copy(this.sky); scene.add(this.key, this.key.target);
    // Real crimson atmospheric skylight beam pouring obliquely from the jagged roof chasm & lighting up part of the cavern!
    this.holeRedLight = new THREE.SpotLight(0xb8352c, 340, 56, 0.56, 0.84, 1.35);
    this.holeRedLight.position.set(this.sky.x, HH + 1.6, this.sky.z);
    this.holeRedLight.target.position.set(-1.2, 0.4, 2.6);
    this.holeRedLight.castShadow = redShadows;
    if (redShadows) {
      const hrs = Math.max(512, Math.round(shadowSize / 2));
      this.holeRedLight.shadow.mapSize.set(hrs, hrs);
      this.holeRedLight.shadow.bias = -0.0004; this.holeRedLight.shadow.normalBias = 0.05;
      this.holeRedLight.shadow.camera.near = 4; this.holeRedLight.shadow.camera.far = 48; this.holeRedLight.shadow.radius = 5;
    }
    scene.add(this.holeRedLight, this.holeRedLight.target);
    // subdued warm torch-ember spot
    this.redKey = new THREE.SpotLight(0xc9683c, 64, 46, 0.82, 0.94, 1.5);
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

    // ---------- volumetrics: soft natural lunar god-ray + desaturated red chasm haze + real Moon passing overhead! ----------
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vUv = uv; vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uT; void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.4); float beams = 0.65 + 0.35 * sin(atan(vP.z, vP.x) * 8.0 + uT * 0.22) * sin(atan(vP.z, vP.x) * 4.0 - uT * 0.11); float a = f * pow(1.0 - vUv.y, 1.4) * 0.048 * beams * (0.85 + 0.15 * sin(uT * 0.6 + vUv.y * 5.0)); vec3 col = mix(vec3(0.76, 0.78, 0.84), vec3(0.66, 0.30, 0.28), smoothstep(0.15, 0.85, vUv.y)); gl_FragColor = vec4(col * a, a); }',
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(6.4, 17, 40, 1, true), shaftMat); cone.frustumCulled = false; this.shafts.push(cone); this.fxGroup.add(cone);

    // Wide realistic crimson volumetric god-ray beam descending from the ceiling chasm to bathe part of the cavern floor & blood stream!
    const redShaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vUv = uv; vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uT; void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 1.25); float rays = 0.58 + 0.42 * sin(atan(vP.z, vP.x) * 11.0 + uT * 0.18) * cos(atan(vP.z, vP.x) * 5.0 - uT * 0.09); float axial = smoothstep(0.0, 0.14, vUv.y) * pow(1.0 - vUv.y, 1.15); float a = f * axial * rays * 0.095 * (0.9 + 0.1 * sin(uT * 0.7 + vUv.y * 4.0)); gl_FragColor = vec4(vec3(0.76, 0.17, 0.14) * a, a); }',
    });
    const redCone = new THREE.Mesh(new THREE.ConeGeometry(8.6, 20, 44, 1, true), redShaftMat);
    redCone.frustumCulled = false;
    {
      const rFrom = this.holeRedLight.position, rTo = this.holeRedLight.target.position;
      const rDir = rTo.clone().sub(rFrom); const rLen = rDir.length(); rDir.normalize();
      redCone.scale.set(1, rLen / 20, 1);
      redCone.position.copy(rFrom).addScaledVector(rDir, rLen * 0.5);
      redCone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), rDir);
    }
    this.shafts.push(redCone); this.fxGroup.add(redCone);

    // Real dark night sky & detailed Moon passing gracefully across the carved cavern ceiling hole (ZERO blown-out white blob!)
    const nightBack = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), new THREE.MeshBasicMaterial({ color: 0x050508, fog: false }));
    nightBack.rotation.x = Math.PI / 2; nightBack.position.set(this.sky.x, HH + 15.5, this.sky.z); this.fxGroup.add(nightBack);
    const moonMat = new THREE.MeshStandardMaterial({
      map: moonTexture(), color: 0xd0d4dc, emissive: new THREE.Color(0x9ea5b2), emissiveMap: moonTexture(), emissiveIntensity: 0.72,
      roughness: 0.95, metalness: 0.0, fog: false,
    });
    this.moonMesh = new THREE.Mesh(new THREE.SphereGeometry(2.35, 32, 24), moonMat);
    this.moonMesh.position.set(this.sky.x - 0.6, HH + 12.2, this.sky.z + 0.3);
    this.fxGroup.add(this.moonMesh);
    // Thin drifting night clouds & restrained muted red skylight halo ringing the chasm rim
    const cloudC = document.createElement('canvas'); cloudC.width = cloudC.height = 128;
    const cg = cloudC.getContext('2d')!; const cgr = cg.createRadialGradient(64, 64, 4, 64, 64, 62);
    cgr.addColorStop(0, 'rgba(135,58,54,0.28)'); cgr.addColorStop(0.55, 'rgba(90,34,34,0.12)'); cgr.addColorStop(1, 'rgba(10,10,14,0)');
    cg.fillStyle = cgr; cg.fillRect(0, 0, 128, 128);
    this.moonCloudMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cloudC), transparent: true, depthWrite: false, fog: false });
    const chasmHalo = new THREE.Mesh(new THREE.PlaneGeometry(13, 13), this.moonCloudMat);
    chasmHalo.rotation.x = Math.PI / 2; chasmHalo.position.set(this.sky.x, HH + 5.2, this.sky.z);
    this.fxGroup.add(chasmHalo);
    // Jagged rim rock silhouettes framing the ceiling opening cleanly
    const rimRockMat = mkPBR('cave_rock', 1, 1, 0.94, 1.4, 0x302e32, 0.25);
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + (hash2(i, 1, 88) - 0.5) * 0.2;
      const rad = 3.9 + hash2(i, 2, 88) * 1.1;
      const rk = new THREE.Mesh(new THREE.SphereGeometry(0.9 + hash2(i, 3, 88) * 0.8, 10, 8), rimRockMat);
      rk.position.set(this.sky.x + Math.cos(ang) * rad, HH + 1.1 + hash2(i, 4, 88) * 0.9, this.sky.z + Math.sin(ang) * rad);
      rk.scale.set(1.2, 0.75, 1.2);
      this.group.add(rk);
    }

    for (const [y, amt] of [[0.28, 0.26], [0.85, 0.20]] as const) {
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

    // Capture a clean 360° reflection cubemap of the cavern, moon, torches & red beam for realistic blood-stream reflections!
    this.waterCubeRT = new THREE.WebGLCubeRenderTarget(128, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cubeCam = new THREE.CubeCamera(0.2, 70, this.waterCubeRT);
    cubeCam.position.set(0, 1.4, 0);
    water.visible = false;
    cubeCam.update(renderer, scene);
    water.visible = true;
    this.waterMat.envMap = this.waterCubeRT.texture;
    this.waterMat.needsUpdate = true;
  }

  setBlob(i: number, p: THREE.Vector3, r: number, opacity = 0.75) { const b = this.blobs[i]; if (!b) return; b.position.set(p.x, p.y + 0.035, p.z); b.scale.set(r * 2, r * 2, 1); (b.material as THREE.MeshBasicMaterial).opacity = opacity; }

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
    if (this.shafts[1]) (this.shafts[1].material as THREE.ShaderMaterial).uniforms.uT.value = t;
    for (const m of this.mistMats) m.uniforms.uTime.value = t;
    // realistic crimson blood stream waves & organic mound breathing
    this.waterFlowUniforms.uTime.value = t;
    if (this.waterMat.normalMap) this.waterMat.normalMap.offset.set(-t * 0.022, t * 0.012);
    this.fleshLiveUniforms.uTime.value = t;
    if (this.moonMesh) {
      this.moonMesh.position.x = this.sky.x + Math.sin(t * 0.035) * 1.45;
      this.moonMesh.position.z = this.sky.z + Math.cos(t * 0.025) * 0.95;
      this.moonMesh.rotation.y = t * 0.015;
    }
    for (const om of this.organicMounds) {
      const sw = 1.0 + Math.sin(t * om.sp + om.ph) * 0.035;
      om.m.scale.set(om.baseS.x * (1 + (sw - 1) * 0.5), om.baseS.y * sw, om.baseS.z * (1 + (sw - 1) * 0.5));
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
    this.waterCubeRT?.dispose(); this.waterCubeRT = null;
    this.key.shadow.map?.dispose(); this.redKey.shadow.map?.dispose();
  }
}
