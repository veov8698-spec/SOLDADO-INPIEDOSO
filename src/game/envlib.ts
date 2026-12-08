import * as THREE from 'three';
import { fbmField, hash2 } from './proc';

export function waterNormal(S = 256) {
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
export function chippedBoxGeo(w: number, h: number, d: number, sx: number, sy: number, sz: number, seed: number, chip = 0.08, topBreak = 0, edgeIndent = 0.06) {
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

export const radialBlob = (() => { let t: THREE.CanvasTexture | null = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.38)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); t = new THREE.CanvasTexture(c); return t; }; })();
export const glowTex = (() => { let t: THREE.CanvasTexture | null = null; return () => { if (t) return t; const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,120,60,0.9)'); gr.addColorStop(0.25, 'rgba(255,50,20,0.38)'); gr.addColorStop(1, 'rgba(120,10,5,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); t = new THREE.CanvasTexture(c); return t; }; })();

export const FLAME_VS = `varying vec2 vUv; varying float vSeed;
void main(){ vUv = uv; vSeed = modelMatrix[3].x * 0.37 + modelMatrix[3].z * 0.71;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 sc = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  mv.xy += position.xy * sc; gl_Position = projectionMatrix * mv; }`;
export const FLAME_FS = `uniform float uTime; varying vec2 vUv; varying float vSeed;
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
export const MIST_FS = `uniform float uTime; uniform float uAmt; varying vec2 vW; varying float vD;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ return n(p) * 0.5 + n(p * 2.1 + 7.0) * 0.28 + n(p * 4.3 + 3.0) * 0.14; }
void main(){
  vec2 q = vW * 0.075 + vec2(uTime * 0.010, -uTime * 0.007);
  float d = fbm(q + fbm(q * 1.6 + uTime * 0.008) * 0.85);
  float a = smoothstep(0.42, 0.82, d) * uAmt * 0.34 * smoothstep(0.6, 4.2, vD);
  gl_FragColor = vec4(vec3(0.11, 0.11, 0.13) * a, a);
}`;
export const MIST_VS = `varying vec2 vW; varying float vD; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xz; vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
