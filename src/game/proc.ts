import * as THREE from 'three';

// ---------------------------------------------------------------------------------------------
//  Procedural material lab: flagstones, aged wood, blood splatters, stained glass (lancets + rose)
// ---------------------------------------------------------------------------------------------

export function hash2(x: number, y: number, s: number) { let h = (x * 374761393 + y * 668265263 + s * 1274126177) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; }
const rnd = (seed: number) => { let s = seed * 9301 + 49297; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; };

/** tileable fbm value noise field in [0,1] */
export function fbmField(S: number, base: number, seed: number, oct = 5, rough = 0.5): Float32Array {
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

const dataTex = (d: Uint8Array, S: number, srgb: boolean, rx = 1, ry = 1) => {
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(rx, ry); t.needsUpdate = true; return t;
};

export function heightToNormal(h: Float32Array, S: number, strength: number) {
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const hL = h[y * S + ((x - 1 + S) % S)], hR = h[y * S + ((x + 1) % S)], hD = h[((y - 1 + S) % S) * S + x], hU = h[((y + 1) % S) * S + x];
    let nx = (hL - hR) * strength, ny = (hD - hU) * strength, nz = 1; const inv = 1 / Math.hypot(nx, ny, nz); nx *= inv; ny *= inv; nz *= inv;
    const o = (y * S + x) * 4; d[o] = (nx * 0.5 + 0.5) * 255; d[o + 1] = (ny * 0.5 + 0.5) * 255; d[o + 2] = (nz * 0.5 + 0.5) * 255; d[o + 3] = 255;
  }
  return d;
}

/** Large cracked, worn, dirty flagstones in running bond with deep mortar joints */
export function slabFloorTextures(S = 768, rx = 5, ry = 10) {
  const f1 = fbmField(S, 5, 3, 4, 0.55), f2 = fbmField(S, 3, 17, 3, 0.5), f3 = fbmField(S, 14, 29, 3, 0.55);
  const N = 4, ss = S / N;
  const alb = new Uint8Array(S * S * 4), rough = new Uint8Array(S * S * 4), H = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, row = Math.floor(y / ss), xs = (x + (row % 2) * ss / 2) % S, col = Math.floor(xs / ss);
    const u = xs % ss, v = y % ss; const nz = (f3[i] - 0.5) * 9;
    const d = Math.min(u, ss - u, v, ss - v) + nz;
    const tone = 0.74 + hash2(col, row, 5) * 0.34 + (f1[i] - 0.5) * 0.35;
    const grout = d < 3.2 ? 1 : 0;
    const bevel = Math.min(1, Math.max(0, (d - 3.2) / 9));
    const r = 1 - Math.abs(2 * f2[i] - 1); const crack = Math.pow(Math.max(0, (r - 0.965) / 0.035), 1.2) * (hash2(col, row, 9) > 0.35 ? 1 : 0.25);
    const dirt = Math.max(0, Math.min(1, (f1[i] - 0.5) * 2.2 + (f3[i] - 0.5)));
    let c = 78 * tone * (1 - crack * 0.8) * (1 - dirt * 0.45);
    if (grout) c = 20 + f3[i] * 14;
    const wet = f2[i] > 0.62 ? 1 : 0;
    alb[i * 4] = c * 1.0 + wet * -3; alb[i * 4 + 1] = c * 0.94; alb[i * 4 + 2] = c * 0.86; alb[i * 4 + 3] = 255;
    H[i] = grout ? 0 : 0.35 + bevel * 0.35 + (f3[i] - 0.5) * 0.12 - crack * 0.4;
    const rv = grout ? 255 : Math.min(255, (0.62 + dirt * 0.3 - wet * 0.35 + (f3[i] - 0.5) * 0.25) * 255);
    rough[i * 4] = rough[i * 4 + 1] = rough[i * 4 + 2] = rv; rough[i * 4 + 3] = 255;
  }
  return { map: dataTex(alb, S, true, rx, ry), normal: dataTex(heightToNormal(H, S, 5.5), S, false, rx, ry), rough: dataTex(rough, S, false, rx, ry) };
}

/** Aged, splintered, blood-stained dark wood planks (pews, doors, fallen cross) */
export function woodTextures(S = 512) {
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  const b = document.createElement('canvas'); b.width = b.height = S; const gb = b.getContext('2d')!;
  const R = rnd(11); const planks = 6, ph = S / planks;
  gb.fillStyle = '#808080'; gb.fillRect(0, 0, S, S);
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph, tone = 0.7 + R() * 0.5;
    g.fillStyle = `rgb(${Math.round(62 * tone)},${Math.round(40 * tone)},${Math.round(27 * tone)})`; g.fillRect(0, y0, S, ph);
    for (let k = 0; k < 90; k++) {
      const yy = y0 + R() * ph, a = 0.05 + R() * 0.16; g.strokeStyle = R() > 0.5 ? `rgba(14,8,5,${a})` : `rgba(120,86,58,${a * 0.6})`; g.lineWidth = 0.6 + R() * 1.6;
      g.beginPath(); g.moveTo(0, yy); let x = 0; while (x < S) { x += 40 + R() * 60; g.lineTo(x, yy + (R() - 0.5) * 3.2); } g.stroke();
    }
    for (let k = 0; k < 2; k++) { if (R() > 0.55) continue; const kx = R() * S, ky = y0 + ph * (0.25 + R() * 0.5); for (let r = 14; r > 2; r -= 3) { g.strokeStyle = 'rgba(10,5,3,0.16)'; g.lineWidth = 1.4; g.beginPath(); g.ellipse(kx, ky, r * 1.8, r * 0.7, 0, 0, Math.PI * 2); g.stroke(); } }
    g.fillStyle = 'rgba(3,2,2,0.95)'; g.fillRect(0, y0, S, 2.5); gb.fillStyle = '#101010'; gb.fillRect(0, y0, S, 3);
  }
  for (let k = 0; k < 40; k++) { const x = R() * S, y = R() * S, w = 20 + R() * 90; g.fillStyle = `rgba(0,0,0,${0.06 + R() * 0.12})`; g.fillRect(x, y, w, 1 + R() * 3); gb.fillStyle = 'rgba(0,0,0,0.25)'; gb.fillRect(x, y, w, 1.5); }
  for (let k = 0; k < 14; k++) { const x = R() * S, y = R() * S, rr = 14 + R() * 40; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, 'rgba(70,6,8,0.55)'); gr.addColorStop(1, 'rgba(70,6,8,0)'); g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  const bump = new THREE.CanvasTexture(b); bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  return { map, bump };
}

/** Large blood splatters with drag streaks & droplets, alpha-blended decals */
export function bloodSplatTexture(seed: number, S = 512) {
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!; const R = rnd(seed * 31 + 7);
  const blob = (x: number, y: number, r: number, a: number) => {
    const gr = g.createRadialGradient(x, y, r * 0.1, x, y, r); gr.addColorStop(0, `rgba(58,4,6,${a})`); gr.addColorStop(0.7, `rgba(42,3,5,${a * 0.95})`); gr.addColorStop(1, 'rgba(30,2,4,0)');
    g.fillStyle = gr; g.beginPath();
    const n = 14, rot = R() * 6.28; for (let i = 0; i <= n; i++) { const an = rot + (i / n) * Math.PI * 2, rr = r * (0.78 + R() * 0.42); const px = x + Math.cos(an) * rr, py = y + Math.sin(an) * rr; if (i) g.lineTo(px, py); else g.moveTo(px, py); }
    g.closePath(); g.fill();
  };
  const cx = S / 2, cy = S / 2;
  blob(cx, cy, S * (0.13 + R() * 0.07), 0.96);
  for (let i = 0; i < 6; i++) { const an = R() * 6.28, d = S * (0.06 + R() * 0.1); blob(cx + Math.cos(an) * d, cy + Math.sin(an) * d, S * (0.04 + R() * 0.06), 0.9); }
  for (let i = 0; i < 22; i++) {
    const an = R() * 6.28, len = S * (0.18 + R() * 0.3), w = 2 + R() * 7; const x1 = cx + Math.cos(an) * S * 0.1, y1 = cy + Math.sin(an) * S * 0.1;
    const x2 = cx + Math.cos(an) * len, y2 = cy + Math.sin(an) * len; g.strokeStyle = 'rgba(48,3,5,0.92)'; g.lineCap = 'round';
    g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); blob(x2, y2, w * (0.8 + R() * 1.2), 0.95);
  }
  for (let i = 0; i < 160; i++) { const an = R() * 6.28, d = S * (0.1 + Math.pow(R(), 0.6) * 0.4); blob(cx + Math.cos(an) * d, cy + Math.sin(an) * d, 1.2 + R() * 6 * (1 - d / S), 0.9); }
  g.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 30; i++) { const x = cx + (R() - 0.5) * S * 0.5, y = cy + (R() - 0.5) * S * 0.5, r = 3 + R() * 14; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(170,30,30,0.35)'); gr.addColorStop(1, 'rgba(170,30,30,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ---------------------------------------------------------------------------------------------
//  Stained glass
// ---------------------------------------------------------------------------------------------
export type GlassKind = 'mary' | 'saint' | 'crucifix' | 'ornament' | 'rose';

const PAL = ['#16348a', '#8c0f1f', '#1f4fb4', '#b8860b', '#0f6a3a', '#6a1070', '#c0391f'];
const SKIN = '#e8c8a4';

function lancetPath(g: CanvasRenderingContext2D, W: number, H: number, inset = 0) {
  const w = W - inset * 2, ay = 0.866 * w + inset;
  g.beginPath(); g.moveTo(inset, H - inset); g.lineTo(inset, ay);
  g.arc(inset + w, ay, w, Math.PI, Math.PI * 4 / 3); g.arc(inset, ay, w, Math.PI * 5 / 3, Math.PI * 2);
  g.lineTo(inset + w, H - inset); g.closePath();
}
/** pointed-arch outline (origin at sill centre, y up) */
export function lancetShape(w: number, h: number, yMin = 0): THREE.Shape {
  const s = new THREE.Shape(); const ay = h - 0.866 * w;
  s.moveTo(-w / 2, yMin); s.lineTo(w / 2, yMin); s.lineTo(w / 2, ay);
  const arc = (cx: number, a0: number, a1: number) => { for (let i = 1; i <= 14; i++) { const a = a0 + (a1 - a0) * (i / 14); s.lineTo(cx + Math.cos(a) * w, ay + Math.sin(a) * w); } };
  arc(-w / 2, 0, Math.PI / 3); arc(w / 2, 2 * Math.PI / 3, Math.PI); s.lineTo(-w / 2, yMin);
  return s;
}

function robe(g: CanvasRenderingContext2D, cx: number, y0: number, y1: number, w0: number, w1: number, c1: string, c2: string, s: number) {
  const gr = g.createLinearGradient(cx - w1, 0, cx + w1, 0); gr.addColorStop(0, c2); gr.addColorStop(0.5, c1); gr.addColorStop(1, c2);
  g.fillStyle = gr; g.beginPath(); g.moveTo(cx - w0, y0); g.bezierCurveTo(cx - w0 * 1.3, y0 + (y1 - y0) * 0.3, cx - w1 * 0.9, y0 + (y1 - y0) * 0.7, cx - w1, y1);
  g.lineTo(cx + w1, y1); g.bezierCurveTo(cx + w1 * 0.9, y0 + (y1 - y0) * 0.7, cx + w0 * 1.3, y0 + (y1 - y0) * 0.3, cx + w0, y0); g.closePath(); g.fill();
  g.strokeStyle = '#0a0808'; g.lineWidth = 2.6 * s; g.stroke();
  g.lineWidth = 1.6 * s; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(cx + i * w0 * 0.28, y0 + 10 * s); g.quadraticCurveTo(cx + i * w1 * 0.4, (y0 + y1) / 2, cx + i * w1 * 0.55, y1); g.stroke(); }
}
function head(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, veil: string | null, hair: string) {
  if (veil) { g.fillStyle = veil; g.beginPath(); g.ellipse(cx, cy + 6 * s, 27 * s, 34 * s, 0, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2.4 * s; g.stroke(); }
  g.fillStyle = hair; g.beginPath(); g.ellipse(cx, cy - 4 * s, 17 * s, 19 * s, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = SKIN; g.beginPath(); g.ellipse(cx, cy, 14 * s, 18 * s, 0, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2 * s; g.stroke();
  g.fillStyle = '#3a1a10'; g.fillRect(cx - 8 * s, cy - 3 * s, 5 * s, 2 * s); g.fillRect(cx + 3 * s, cy - 3 * s, 5 * s, 2 * s); g.fillRect(cx - 3 * s, cy + 9 * s, 6 * s, 1.8 * s);
}
function halo(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, s: number, cross = false) {
  const gr = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r); gr.addColorStop(0, '#fff2a0'); gr.addColorStop(1, '#d19a12');
  g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2.6 * s; g.stroke();
  if (cross) { g.fillStyle = '#a01820'; g.fillRect(cx - 4 * s, cy - r * 0.92, 8 * s, r * 1.84); g.fillRect(cx - r * 0.92, cy - 4 * s, r * 1.84, 8 * s); }
}
function hands(g: CanvasRenderingContext2D, x: number, y: number, s: number) { g.fillStyle = SKIN; g.beginPath(); g.ellipse(x, y, 9 * s, 13 * s, 0.4, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2 * s; g.stroke(); }

function drawFigure(g: CanvasRenderingContext2D, kind: GlassKind, W: number, H: number) {
  const s = W / 200, cx = W / 2;
  if (kind === 'mary') {
    const by = H * 0.9; halo(g, cx, by - 335 * s, 36 * s, s);
    robe(g, cx, by - 280 * s, by, 42 * s, 74 * s, '#c43a58', '#7a1530', s);
    robe(g, cx, by - 290 * s, by - 20 * s, 55 * s, 88 * s, 'rgba(24,56,168,0.92)', '#0e2260', s);
    head(g, cx, by - 335 * s, s, '#1d46b0', '#2a1a14'); hands(g, cx - 4 * s, by - 215 * s, s); hands(g, cx + 6 * s, by - 215 * s, s);
    g.fillStyle = '#e6c04a'; g.beginPath(); g.arc(cx, by - 255 * s, 8 * s, 0, 6.28); g.fill();
  } else if (kind === 'saint') {
    const by = H * 0.9; halo(g, cx, by - 335 * s, 36 * s, s);
    robe(g, cx, by - 285 * s, by, 44 * s, 76 * s, '#2a8a46', '#145a2a', s);
    robe(g, cx + 14 * s, by - 275 * s, by - 30 * s, 40 * s, 70 * s, 'rgba(194,150,30,0.95)', '#7a5a10', s);
    head(g, cx, by - 335 * s, s, null, '#c8c8c0'); g.strokeStyle = '#6a4a20'; g.lineWidth = 5 * s; g.beginPath(); g.moveTo(cx - 70 * s, by + 10 * s); g.lineTo(cx - 62 * s, by - 330 * s); g.stroke();
    g.fillStyle = '#e6c04a'; g.beginPath(); g.arc(cx - 62 * s, by - 340 * s, 11 * s, 0, 6.28); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2 * s; g.stroke(); hands(g, cx - 64 * s, by - 190 * s, s);
  } else if (kind === 'crucifix') {
    const top = H * 0.2, bot = H * 0.7; g.fillStyle = '#6b4220'; g.fillRect(cx - 9 * s, top, 18 * s, bot - top); g.fillRect(cx - 78 * s, top + 52 * s, 156 * s, 16 * s);
    g.strokeStyle = '#0a0808'; g.lineWidth = 2.6 * s; g.strokeRect(cx - 9 * s, top, 18 * s, bot - top); g.strokeRect(cx - 78 * s, top + 52 * s, 156 * s, 16 * s);
    g.fillStyle = '#f4efe0'; g.fillRect(cx - 22 * s, top - 22 * s, 44 * s, 15 * s); g.strokeRect(cx - 22 * s, top - 22 * s, 44 * s, 15 * s);
    halo(g, cx, top + 30 * s, 30 * s, s, true);
    g.strokeStyle = SKIN; g.lineWidth = 11 * s; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx - 74 * s, top + 60 * s); g.lineTo(cx - 14 * s, top + 78 * s); g.moveTo(cx + 74 * s, top + 60 * s); g.lineTo(cx + 14 * s, top + 78 * s); g.stroke();
    g.fillStyle = SKIN; g.beginPath(); g.ellipse(cx, top + 130 * s, 22 * s, 56 * s, 0, 0, 6.28); g.fill(); g.strokeStyle = '#0a0808'; g.lineWidth = 2.4 * s; g.stroke();
    head(g, cx + 4 * s, top + 30 * s, s * 0.9, null, '#3a2418');
    g.fillStyle = '#f2ece0'; g.beginPath(); g.moveTo(cx - 28 * s, top + 168 * s); g.lineTo(cx + 28 * s, top + 168 * s); g.lineTo(cx + 22 * s, top + 215 * s); g.lineTo(cx - 24 * s, top + 205 * s); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = '#a01820'; g.lineWidth = 3 * s; for (const dx of [-14, 0, 12]) { g.beginPath(); g.moveTo(cx + dx * s, top + 90 * s); g.lineTo(cx + dx * s * 1.3, top + 150 * s); g.stroke(); }
    const my = bot + 60 * s; halo(g, cx - 10 * s, my - 60 * s, 22 * s, s);
    robe(g, cx - 10 * s, my - 40 * s, my + 90 * s, 34 * s, 66 * s, '#1d46b0', '#0e2260', s); head(g, cx - 10 * s, my - 60 * s, s * 0.8, '#1d46b0', '#2a1a14');
  }
}

/** Gothic lancet stained glass painted on canvas. Broken panes are punched out (alpha = 0) with radiating crack lines. */
export function stainedGlassTexture(kind: GlassKind, W: number, H: number, seed: number, broken = 0.5) {
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!; const R = rnd(seed * 17 + 3);
  if (kind === 'rose') {
    roseGlass(g, W, R);
  } else {
    g.save(); lancetPath(g, W, H, 2); g.clip();
    const cs = W / 5; const flip = seed % 2;
    for (let r = -1; r < H / cs * 2 + 2; r++) for (let q = -1; q < 7; q++) {
      const x = q * cs + (r % 2 ? cs / 2 : 0), y = r * cs / 2;
      const idx = (q + r + flip) % 2 === 0 ? 0 : 1; const col = R() > 0.9 ? PAL[Math.floor(R() * PAL.length)] : idx ? '#8c0f1f' : '#1a3c96';
      g.fillStyle = col; g.beginPath(); g.moveTo(x, y - cs / 2); g.lineTo(x + cs / 2, y); g.lineTo(x, y + cs / 2); g.lineTo(x - cs / 2, y); g.closePath(); g.fill();
      g.fillStyle = 'rgba(240,200,80,0.8)'; g.beginPath(); g.arc(x, y, cs * 0.07, 0, 6.28); g.fill();
      g.strokeStyle = '#090707'; g.lineWidth = Math.max(2, W / 90); g.stroke();
    }
    g.lineJoin = 'round'; lancetPath(g, W, H, 2); g.lineWidth = W * 0.2; g.strokeStyle = '#b5841a'; g.stroke();
    lancetPath(g, W, H, W * 0.1); g.lineWidth = W * 0.045; g.strokeStyle = '#9c1020'; g.stroke(); g.lineWidth = 2.5; g.strokeStyle = '#090707'; g.stroke();
    const mx = W / 2, my = W * 0.62; for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; g.fillStyle = i % 2 ? '#e4b02a' : '#c0391f'; g.beginPath(); g.arc(mx + Math.cos(a) * W * 0.08, my + Math.sin(a) * W * 0.08, W * 0.075, 0, 6.28); g.fill(); g.strokeStyle = '#090707'; g.lineWidth = 2.4; g.stroke(); }
    const bg = g.createLinearGradient(0, H * 0.18, 0, H); bg.addColorStop(0, 'rgba(60,110,200,0.0)'); bg.addColorStop(0.35, 'rgba(70,120,210,0.85)'); bg.addColorStop(1, 'rgba(150,60,70,0.9)');
    g.fillStyle = bg; g.beginPath(); g.ellipse(W / 2, H * 0.58, W * 0.34, H * 0.34, 0, 0, 6.28); g.fill(); g.strokeStyle = '#090707'; g.lineWidth = 3; g.stroke();
    drawFigure(g, kind, W, H);
    for (let i = 0; i < 700; i++) { g.fillStyle = R() > 0.5 ? `rgba(255,255,255,${R() * 0.07})` : `rgba(0,0,0,${R() * 0.1})`; g.fillRect(R() * W, R() * H, 2 + R() * 14, 1 + R() * 6); }
    g.strokeStyle = 'rgba(8,6,6,0.9)'; g.lineWidth = Math.max(2, W / 100); for (let i = 1; i < 9; i++) { const y = H * i / 9 + (R() - 0.5) * 16; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y + (R() - 0.5) * 22); g.stroke(); }
    g.restore();
  }
  // grime + blood drips
  g.globalCompositeOperation = 'source-atop';
  const dg = g.createLinearGradient(0, H * 0.55, 0, H); dg.addColorStop(0, 'rgba(10,6,6,0)'); dg.addColorStop(1, 'rgba(10,6,6,0.55)'); g.fillStyle = dg; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 14; i++) { const x = R() * W, y = R() * H * 0.8, l = 40 + R() * 160; const gr = g.createLinearGradient(0, y, 0, y + l); gr.addColorStop(0, 'rgba(70,8,10,0.5)'); gr.addColorStop(1, 'rgba(70,8,10,0)'); g.fillStyle = gr; g.fillRect(x, y, 2 + R() * 4, l); }
  // broken panes: punch shards out and draw cracks around them
  const nb = Math.round(5 + broken * 12); const shards: [number, number, number][] = [];
  g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
  for (let i = 0; i < nb; i++) {
    const x = R() * W, y = (kind === 'rose' ? R() : 0.25 + 0.75 * Math.pow(R(), 0.7)) * H, r = Math.min(W, H) * (0.05 + R() * 0.11) * (0.6 + broken * 0.8); shards.push([x, y, r]);
    const n = 4 + Math.floor(R() * 4); g.beginPath(); for (let k = 0; k < n; k++) { const a = (k / n) * 6.283 + R() * 0.7, rr = r * (0.35 + R() * 0.9); const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * 1.3; if (k) g.lineTo(px, py); else g.moveTo(px, py); } g.closePath(); g.fill();
  }
  if (kind !== 'rose') { g.beginPath(); const cxm = R() > 0.5 ? 0 : W; g.moveTo(cxm, H); g.lineTo(cxm ? W - W * 0.5 * broken : W * 0.5 * broken, H); g.lineTo(cxm, H - H * 0.14 * (0.5 + broken)); g.closePath(); g.fill(); }
  g.globalCompositeOperation = 'source-atop'; g.strokeStyle = 'rgba(230,220,210,0.55)'; g.lineWidth = 1.2;
  for (const [x, y, r] of shards) for (let k = 0; k < 6; k++) { const a = R() * 6.28, l = r * (1.2 + R() * 2.4); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l * 0.5 + (R() - 0.5) * 10, y + Math.sin(a) * l * 0.5 + (R() - 0.5) * 10); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function roseGlass(g: CanvasRenderingContext2D, S: number, R: () => number) {
  const cx = S / 2, cy = S / 2, rad = S / 2 - 3; const lead = '#090707';
  g.save(); g.beginPath(); g.arc(cx, cy, rad, 0, 6.28); g.clip();
  const n = 16;
  for (let ring = 0; ring < 3; ring++) {
    const r0 = rad * (1 - ring * 0.2), r1 = rad * (1 - (ring + 1) * 0.2);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 6.283 + ring * 0.1, a1 = ((i + 1) / n) * 6.283 + ring * 0.1; const col = PAL[(i + ring * 3 + (R() > 0.85 ? 2 : 0)) % PAL.length];
      g.fillStyle = col; g.beginPath(); g.arc(cx, cy, r0, a0, a1); g.arc(cx, cy, r1, a1, a0, true); g.closePath(); g.fill(); g.strokeStyle = lead; g.lineWidth = 4; g.stroke();
    }
  }
  const pet = 8; for (let i = 0; i < pet; i++) { const a = (i / pet) * 6.283; const px = cx + Math.cos(a) * rad * 0.36, py = cy + Math.sin(a) * rad * 0.36; g.fillStyle = i % 2 ? '#c0391f' : '#e0a826'; g.beginPath(); g.arc(px, py, rad * 0.17, 0, 6.28); g.fill(); g.strokeStyle = lead; g.lineWidth = 4; g.stroke(); g.fillStyle = '#16348a'; g.beginPath(); g.arc(px, py, rad * 0.07, 0, 6.28); g.fill(); g.stroke(); }
  const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rad * 0.2); gr.addColorStop(0, '#fff0a0'); gr.addColorStop(1, '#c08a14'); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rad * 0.2, 0, 6.28); g.fill(); g.stroke();
  g.strokeStyle = lead; g.lineWidth = 3; for (let i = 0; i < n; i++) { const a = (i / n) * 6.283; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad); g.stroke(); }
  for (let i = 0; i < 500; i++) { g.fillStyle = R() > 0.5 ? `rgba(255,255,255,${R() * 0.07})` : `rgba(0,0,0,${R() * 0.12})`; g.fillRect(R() * S, R() * S, 2 + R() * 12, 1 + R() * 5); }
  g.restore(); g.strokeStyle = lead; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, rad, 0, 6.28); g.stroke();
}

/** soft gradient used for god-ray beams */
export function beamTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d')!;
  const gx = g.createLinearGradient(0, 0, 64, 0); gx.addColorStop(0, 'rgba(255,255,255,0)'); gx.addColorStop(0.5, 'rgba(255,255,255,1)'); gx.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gx; g.fillRect(0, 0, 64, 256);
  g.globalCompositeOperation = 'destination-in'; const gy = g.createLinearGradient(0, 0, 0, 256); gy.addColorStop(0, 'rgba(0,0,0,0.0)'); gy.addColorStop(0.12, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gy; g.fillRect(0, 0, 64, 256);
  return new THREE.CanvasTexture(c);
}
