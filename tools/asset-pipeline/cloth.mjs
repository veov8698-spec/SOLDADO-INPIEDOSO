import sharp from 'sharp';
let tex = null;
export async function loadTex() { const { data, info } = await sharp('out/orig_tex0.jpg', { limitInputPixels: false }).resize(1024, 1024).raw().toBuffer({ resolveWithObject: true }); tex = { data, w: info.width, h: info.height, ch: info.channels }; }
export function sample(u, v) { const x = Math.min(tex.w - 1, Math.max(0, Math.floor((u % 1 + 1) % 1 * tex.w))), y = Math.min(tex.h - 1, Math.max(0, Math.floor(((v % 1) + 1) % 1 * tex.h))); const o = (y * tex.w + x) * tex.ch; return [tex.data[o], tex.data[o + 1], tex.data[o + 2]]; }
// returns Float32Array mask 0/1 per vertex
export function clothMask(uv, nv) {
  const m = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { const u = uv[i * 2], v = uv[i * 2 + 1]; if (u < 0.34 && v > 0.55) { const [r, g, b] = sample(u, v); if (r > 1.25 * g && r > 1.5 * b && r > 40) m[i] = 1; } }
  return m;
}
