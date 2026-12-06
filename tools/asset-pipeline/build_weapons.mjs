import fs from 'fs';
import sharp from 'sharp';
import { Document } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { io, readPrim, components, subset, simplifyMesh, pcaFrame } from './lib.mjs';
await MeshoptEncoder.ready;
const OUT = '/home/user/sandbox/public/models';
const W = '/tmp/dl/weapons.fbm/';
// ---- textures: originals untouched, MR composed losslessly-from-source (two separate PNG maps -> one ORM, q95 4:4:4) ----
const base = fs.readFileSync(W + 'texture-dplf9g5g.jpg'), normal = fs.readFileSync(W + 'texture-w_vu_5st.jpg');
async function chan(file) { const { data, info } = await sharp(file, { limitInputPixels: false }).raw().toBuffer({ resolveWithObject: true }); const ch = info.channels; const sd = []; for (let c = 0; c < Math.min(3, ch); c++) { let m = 0, m2 = 0, n = 0; for (let i = c; i < data.length; i += ch * 97) { m += data[i]; m2 += data[i] * data[i]; n++; } sd.push(m2 / n - (m / n) ** 2); } const best = sd.indexOf(Math.max(...sd)); console.log(file.split('/').pop(), 'channels', ch, 'var', sd.map(v => v.toFixed(0)), 'use', best); const out = Buffer.alloc(info.width * info.height); for (let i = 0, p = 0; i < data.length; i += ch, p++) out[p] = data[i + best]; return { out, w: info.width, h: info.height }; }
const rough = await chan(W + 'Shader Nodetree_Roughness_Green_separated.png'), metal = await chan(W + 'Shader Nodetree_Metallic_Blue_separated.png');
const raw = Buffer.alloc(rough.w * rough.h * 3); for (let p = 0; p < rough.out.length; p++) { raw[p*3] = 255; raw[p*3+1] = rough.out[p]; raw[p*3+2] = metal.out[p]; }
const mr = await sharp(raw, { raw: { width: rough.w, height: rough.h, channels: 3 }, limitInputPixels: false }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer(); console.log('MR bytes', mr.length);
const src = await io.read('/tmp/dl/weapons_out.glb'); const w = readPrim(src); const { triComp } = components(w.attrs.POSITION.array, w.idx);
const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene('Weapons');
const T = (data, name) => doc.createTexture(name).setImage(data).setMimeType('image/jpeg');
const mat = doc.createMaterial('Weapons_PBR').setBaseColorTexture(T(base, 'wbase')).setNormalTexture(T(normal, 'wnormal')).setMetallicRoughnessTexture(T(mr, 'wmr')).setMetallicFactor(1).setRoughnessFactor(1);
const meta = {};
function build(name, comp, lods, rule, grip) {
  const s = subset(w.attrs, w.idx, t => triComp[t] === comp); const nv = s.attrs.POSITION.array.length / 3;
  // to world frame
  const P = s.attrs.POSITION.array, N = s.attrs.NORMAL.array, Tg = s.attrs.TANGENT?.array;
  const Wp = new Float32Array(P.length); for (let i = 0; i < nv; i++) { Wp[i*3] = P[i*3]*100; Wp[i*3+1] = P[i*3+2]*100; Wp[i*3+2] = -P[i*3+1]*100; }
  const f = pcaFrame(Wp); let ax = f.axes[1], ay = f.axes[2], az = f.axes[0];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; az = cross(ax, ay);
  let R = [ax, ay, az]; const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const proj = () => { let zmin = 1e9, zmax = -1e9; const zs = new Float32Array(nv); for (let i = 0; i < nv; i++) { const d = [Wp[i*3]-f.center[0], Wp[i*3+1]-f.center[1], Wp[i*3+2]-f.center[2]]; zs[i] = dot(R[2], d); zmin = Math.min(zmin, zs[i]); zmax = Math.max(zmax, zs[i]); } return { zs, zmin, zmax }; };
  let pr = proj(); const flip = () => { R = [R[0].map(v => -v), R[1], R[2].map(v => -v)]; pr = proj(); };
  if (rule === 'sword') { const L = pr.zmax - pr.zmin; let lo = 0, hi = 0, nl = 0, nh = 0; for (let i = 0; i < nv; i++) { const t = (pr.zs[i] - pr.zmin) / L; const d = [Wp[i*3]-f.center[0], Wp[i*3+1]-f.center[1], Wp[i*3+2]-f.center[2]]; const r = Math.hypot(dot(R[0], d), dot(R[1], d)); if (t < .2) { lo += r; nl++; } if (t > .8) { hi += r; nh++; } } if (lo / nl > hi / nh) flip(); }
  else if (Math.abs(pr.zmin) > Math.abs(pr.zmax)) flip();
  const gz = grip(pr); const out = (arr, isPos) => { const o = new Float32Array(arr.length); return o; };
  const tp = new Float32Array(nv * 3), tn = new Float32Array(nv * 3), tt = Tg ? new Float32Array(nv * 4) : null;
  for (let i = 0; i < nv; i++) { const d = [Wp[i*3]-f.center[0], Wp[i*3+1]-f.center[1], Wp[i*3+2]-f.center[2]]; tp[i*3] = dot(R[0], d); tp[i*3+1] = dot(R[1], d); tp[i*3+2] = dot(R[2], d) - gz;
    const n = [N[i*3], N[i*3+2], -N[i*3+1]]; tn[i*3] = dot(R[0], n); tn[i*3+1] = dot(R[1], n); tn[i*3+2] = dot(R[2], n);
    if (tt) { const t = [Tg[i*4], Tg[i*4+2], -Tg[i*4+1]]; tt[i*4] = dot(R[0], t); tt[i*4+1] = dot(R[1], t); tt[i*4+2] = dot(R[2], t); tt[i*4+3] = Tg[i*4+3]; } }
  const full = { attrs: { POSITION: { array: tp, size: 3 }, NORMAL: { array: tn, size: 3 }, TEXCOORD_0: s.attrs.TEXCOORD_0, ...(tt ? { TANGENT: { array: tt, size: 4 } } : {}) }, idx: s.idx };
  meta[name] = { length: pr.zmax - pr.zmin, zmin: pr.zmin - gz, zmax: pr.zmax - gz, tris: s.idx.length / 3 };
  lods.forEach((tris, li) => { const m = li === 0 && tris >= full.idx.length / 3 ? full : simplifyMesh(full, tris, { error: li === 0 ? 0.02 : 1, uvw: 8, flags: li === 0 ? ['LockBorder'] : ['Permissive'] });
    console.log(name, 'LOD', li, m.idx.length / 3, 'tris');
    const prim = doc.createPrimitive().setMaterial(mat).setIndices(doc.createAccessor().setType('SCALAR').setArray(m.idx).setBuffer(buf));
    for (const [k, a] of Object.entries(m.attrs)) prim.setAttribute(k, doc.createAccessor().setType(a.size === 4 ? 'VEC4' : a.size === 3 ? 'VEC3' : 'VEC2').setArray(a.array).setBuffer(buf));
    const mesh = doc.createMesh(`${name}_LOD${li}`).addPrimitive(prim); const node = doc.createNode(`${name}_LOD${li}`).setMesh(mesh); scene.addChild(node); });
}
build('Shotgun', 0, [150000, 42000, 11000], 'gun', pr => -0.04);
build('Sword', 1, [120000, 32000, 8000], 'sword', pr => pr.zmin + 0.12);
build('Shell', 2, [999999], 'gun', pr => 0);
fs.writeFileSync(`${OUT}/weapons.meta.json`, JSON.stringify(meta)); console.log(meta);
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.registerExtensions([EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(`${OUT}/weapons.glb`, doc);
console.log('wrote', fs.statSync(`${OUT}/weapons.glb`).size);
