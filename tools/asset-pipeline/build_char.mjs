import fs from 'fs';
import * as THREE from 'three';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { io, readPrim, simplifyMesh } from './lib.mjs';
import { loadTex, clothMask } from './cloth.mjs';
await loadTex(); await MeshoptEncoder.ready;
const OUT = '/home/user/sandbox/public/models';
const doc = await io.read('/tmp/dl/rigged_out.glb'); const root = doc.getRoot();
const skin = root.listSkins()[0]; const meshNode = root.listNodes().find(n => n.getMesh());
const byName = n => root.listNodes().find(x => x.getName() === n);
const mat = root.listMaterials()[0];
// ---- ORIGINAL textures, untouched bytes ----
mat.getBaseColorTexture().setImage(fs.readFileSync('out/orig_tex0.jpg')).setMimeType('image/jpeg');
mat.getMetallicRoughnessTexture().setImage(fs.readFileSync('out/orig_tex1.jpg')).setMimeType('image/jpeg');
mat.getNormalTexture().setImage(fs.readFileSync('out/orig_tex2.jpg')).setMimeType('image/jpeg');
mat.setName('Soldier_Armor').setRoughnessFactor(1).setMetallicFactor(1);
const src = readPrim(doc); if (!(src.attrs.WEIGHTS_0.array instanceof Float32Array)) src.attrs.WEIGHTS_0.array = Float32Array.from(src.attrs.WEIGHTS_0.array);
const LODS = [{ tris: 330000, err: 0.02, uvw: 8 }, { tris: 95000, err: 0.5, uvw: 6, flags: ['Permissive'] }, { tris: 26000, err: 1.0, uvw: 4, flags: ['Permissive'] }, { tris: 6500, err: 2.0, uvw: 2, flags: ['Permissive'] }];
// ---- cloth rig layout (preview/world frame; height 1.093) ----
const CAPE = { name: 'Cape', parent: 'Chest', cols: 5, rows: 5, yTop: 0.92, band: 0.10, xHalf: 0.27 };
const TAB = { name: 'Tabard', parent: 'Hips', cols: 3, rows: 4, yTop: 0.64, band: 0.06, xHalf: 0.115 };
const W = p => [p[0] * 100, p[2] * 100, -p[1] * 100]; // raw -> world frame
const meshWorld = new THREE.Matrix4().fromArray(meshNode.getWorldMatrix());
const joints = skin.listJoints(); const baseJ = joints.length;
const ibmAcc = skin.getInverseBindMatrices(); const ibm = Array.from(ibmAcc.getArray());
const clothBones = []; // {name,node,pos}
function makeChain(def, particles) { // particles[c][r] = [x,y,z]
  const parentNode = byName(def.parent);
  for (let c = 0; c < def.cols; c++) { let par = parentNode; let parW = new THREE.Matrix4().fromArray(parentNode.getWorldMatrix());
    for (let r = 0; r < def.rows; r++) { const p = particles[c][r]; const bw = new THREE.Matrix4().makeTranslation(p[0], p[1], p[2]).multiply(new THREE.Matrix4().makeScale(100, 100, 100));
      const local = parW.clone().invert().multiply(bw); const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); local.decompose(t, q, s);
      const node = doc.createNode(`${def.name}_c${c}_r${r}`).setTranslation(t.toArray()).setRotation(q.toArray()).setScale([1, 1, 1]); par.addChild(node); skin.addJoint(node);
      ibm.push(...bw.clone().invert().multiply(meshWorld).toArray()); clothBones.push({ name: node.getName(), def, c, r }); par = node; parW = bw; } }
}
function canon(P) { const map = new Map(); const id = new Int32Array(P.length / 3); let n = 0; for (let i = 0; i < id.length; i++) { const k = Math.round(P[i*3]*1e8)+','+Math.round(P[i*3+1]*1e8)+','+Math.round(P[i*3+2]*1e8); let v = map.get(k); if (v === undefined) { v = n++; map.set(k, v); } id[i] = v; } return { id, n }; }
function layoutParticles(def, verts, W3) { // verts: array of world positions
  const ys = verts.map(v => v[1]).sort((a, b) => a - b); const yBot = Math.max(0.06, ys[Math.floor(ys.length * 0.03)] + 0.03); const dy = (def.yTop - yBot) / (def.rows - 1);
  const P = []; const lastZ = verts.reduce((s, v) => s + v[2], 0) / verts.length;
  for (let c = 0; c < def.cols; c++) { const x = -def.xHalf + (2 * def.xHalf) * c / (def.cols - 1); P.push([]); let pz = lastZ;
    for (let r = 0; r < def.rows; r++) { const y = def.yTop - r * dy; const near = verts.filter(v => Math.abs(v[0] - x) < def.xHalf / (def.cols - 1) && Math.abs(v[1] - y) < dy * 0.6).map(v => v[2]).sort((a, b) => a - b);
      const z = near.length > 4 ? near[Math.floor(near.length / 2)] : pz; pz = z; P[c].push([x, y, z]); } }
  def.dy = dy; def.yBot = yBot; return P;
}
const hk = (x, y, z) => ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
function smooth(e0, e1, x) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }
function clothWeights(lod, defs, ref) { // returns {J,Wt,stats}
  const A = lod.attrs; const P = A.POSITION.array; const nv = P.length / 3; const J = Uint16Array.from(A.JOINTS_0.array); const Wt = Float32Array.from(A.WEIGHTS_0.array);
  const { id, n } = canon(P); const mask0 = clothMask(A.TEXCOORD_0.array, nv);
  const cm = new Float32Array(n), cnt = new Float32Array(n); for (let i = 0; i < nv; i++) { cm[id[i]] += mask0[i]; cnt[id[i]]++; } for (let i = 0; i < n; i++) cm[i] = cm[i] / cnt[i] > 0.5 ? 1 : 0;
  // adjacency
  const deg = new Int32Array(n + 1); const I = lod.idx; const ed = []; for (let t = 0; t < I.length; t += 3) for (let j = 0; j < 3; j++) { const a = id[I[t+j]], b = id[I[t+(j+1)%3]]; if (a !== b) { ed.push(a, b); deg[a]++; deg[b]++; } }
  const off = new Int32Array(n + 1); for (let i = 0; i < n; i++) off[i+1] = off[i] + deg[i]; const fill = off.slice(0, n); const adj = new Int32Array(off[n]); for (let e = 0; e < ed.length; e += 2) { adj[fill[ed[e]]++] = ed[e+1]; adj[fill[ed[e+1]]++] = ed[e]; }
  // keep large components of mask
  const comp = new Int32Array(n).fill(-1); const sizes = []; for (let s = 0; s < n; s++) { if (!cm[s] || comp[s] >= 0) continue; const q = [s]; comp[s] = sizes.length; let cntc = 0; while (q.length) { const v = q.pop(); cntc++; for (let k = off[v]; k < off[v+1]; k++) { const w = adj[k]; if (cm[w] && comp[w] < 0) { comp[w] = sizes.length; q.push(w); } } } sizes.push(cntc); }
  const tot = sizes.reduce((a, b) => a + b, 0); for (let i = 0; i < n; i++) if (cm[i] && sizes[comp[i]] < Math.max(...sizes) * 0.012) cm[i] = 0;
  // hole fill x3 then 1 dilation
  for (let it = 0; it < 4; it++) { const nm = cm.slice(); for (let v = 0; v < n; v++) { if (cm[v]) continue; let c = 0, d = off[v+1] - off[v]; for (let k = off[v]; k < off[v+1]; k++) c += cm[adj[k]]; if (d && c / d >= (it < 3 ? 0.6 : 0.01)) nm[v] = 1; } cm.set(nm); }
  // canonical positions in world frame
  const cw = new Array(n); for (let i = 0; i < nv; i++) if (!cw[id[i]]) cw[id[i]] = W([P[i*3], P[i*3+1], P[i*3+2]]);
  // region assignment per canonical vertex
  const region = new Int8Array(n).fill(-1); const regVerts = [[], []];
  for (let v = 0; v < n; v++) { if (!cm[v]) continue; const p = cw[v]; if (p[2] < -0.05 && p[1] < CAPE.yTop) { region[v] = 0; regVerts[0].push(p); }  }
  // ring distance from non-cloth
  const dist = new Int32Array(n).fill(99); let q = []; for (let v = 0; v < n; v++) if (region[v] < 0) { dist[v] = 0; q.push(v); }
  for (let h = 0; h < q.length; h++) { const v = q[h]; if (dist[v] >= 4) continue; for (let k = off[v]; k < off[v+1]; k++) { const w = adj[k]; if (dist[w] > dist[v] + 1) { dist[w] = dist[v] + 1; q.push(w); } } }
  let refOut = null; const vReg = new Int8Array(nv), vS = new Float32Array(nv);
  for (let i = 0; i < nv; i++) { const v = id[i]; const rg = region[v]; vReg[i] = rg; if (rg < 0) continue; const def = defs[rg]; const p = cw[v]; vS[i] = Math.min(smooth(def.yTop, def.yTop - def.band, p[1]), smooth(0, 4, dist[v])); }
  if (ref) { const G = 0.012; const key = (x, y, z) => Math.floor(x / G) + ',' + Math.floor(y / G) + ',' + Math.floor(z / G); const rp = ref.pos; 
    for (let i = 0; i < nv; i++) { const w = W([P[i*3], P[i*3+1], P[i*3+2]]); let best = -1, bd = 1e9; const cx = Math.floor(w[0]/G), cy = Math.floor(w[1]/G), cz = Math.floor(w[2]/G);
      for (let r = 1; r <= 3 && best < 0; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) { const l = ref.grid.get(hk(cx+dx, cy+dy, cz+dz)); if (!l) continue; for (const j of l) { const d = (rp[j*3]-w[0])**2 + (rp[j*3+1]-w[1])**2 + (rp[j*3+2]-w[2])**2; if (d < bd) { bd = d; best = j; } } }
      vReg[i] = best >= 0 ? ref.reg[best] : -1; vS[i] = best >= 0 ? ref.s[best] : 0; } }
  else { const G = 0.012; const grid = new Map(); const pos = new Float32Array(nv * 3); for (let i = 0; i < nv; i++) { const w = W([P[i*3], P[i*3+1], P[i*3+2]]); pos.set(w, i*3); const k = hk(Math.floor(w[0]/G), Math.floor(w[1]/G), Math.floor(w[2]/G)); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(i); } refOut = { pos, grid, reg: vReg, s: vS }; }
  let nc = 0, nt = 0;
  const Pw = i => W([P[i*3], P[i*3+1], P[i*3+2]]);
  for (let i = 0; i < nv; i++) { const rg = vReg[i]; if (rg < 0) continue; const def = defs[rg]; const p = Pw(i);
    const s = vS[i]; if (s <= 0.001) continue;
    const f = Math.min(def.rows - 1 - 1e-4, Math.max(0, (def.yTop - p[1]) / def.dy)); const r0 = Math.floor(f), a = f - r0;
    const g = Math.min(def.cols - 1 - 1e-4, Math.max(0, (p[0] + def.xHalf) / (2 * def.xHalf) * (def.cols - 1))); const c0 = Math.floor(g), b = g - c0;
    const cand = [[c0, r0, (1-b)*(1-a)], [c0+1, r0, b*(1-a)], [c0, r0+1, (1-b)*a], [c0+1, r0+1, b*a]].map(([c, r, w]) => ({ j: def.jointBase + c * def.rows + r, w }));
    if (s >= 0.999) { for (let k = 0; k < 4; k++) { J[i*4+k] = cand[k].j; Wt[i*4+k] = cand[k].w; } }
    else { let bj = J[i*4], bw = Wt[i*4]; for (let k = 1; k < 4; k++) if (Wt[i*4+k] > bw) { bw = Wt[i*4+k]; bj = J[i*4+k]; }
      cand.sort((x, y) => y.w - x.w); const top = cand.slice(0, 3); const ts = top.reduce((u, x) => u + x.w, 0) || 1;
      J[i*4] = bj; Wt[i*4] = 1 - s; for (let k = 0; k < 3; k++) { J[i*4+k+1] = top[k].j; Wt[i*4+k+1] = s * top[k].w / ts; } }
    if (rg === 0) nc++; else nt++; }
  return { J, Wt, region: vReg, vS, id, regVerts, nc, nt, ref: refOut };
}
// ---- build LODs ----
const lods = LODS.map((L, i) => { const m = simplifyMesh(src, L.tris, { extra: ['WEIGHTS_0'], error: L.err, uvw: L.uvw, flags: L.flags || ['LockBorder'] }); console.log('LOD', i, m.idx.length / 3, 'tris', m.attrs.POSITION.array.length / 3, 'verts err', m.err.toFixed(4)); return m; });
// layout cloth on LOD1 (representative), create bones
const probe = clothWeights(lods[0], [{ ...CAPE, jointBase: 0, dy: 1 }, { ...TAB, jointBase: 0, dy: 1 }]);
const capeP = layoutParticles(CAPE, probe.regVerts[0], W), tabP = null;
CAPE.jointBase = baseJ; TAB.jointBase = baseJ + CAPE.cols * CAPE.rows;
makeChain(CAPE, capeP);
ibmAcc.setArray(new Float32Array(ibm));
const meta = { frameHeight: 1.093, cape: { ...CAPE, particles: capeP }, jointBase: baseJ, nJoints: baseJ + clothBones.length };
fs.writeFileSync(`${OUT}/soldier.meta.json`, JSON.stringify(meta));
// attach LODs
const prim0 = meshNode.getMesh().getPrimitives?.() ?? meshNode.getMesh().listPrimitives(); const mesh0 = meshNode.getMesh(); const parentOf = meshNode.getParentNode?.() ?? null;
const nodes = [];
let REF = null;
lods.forEach((L, i) => { const cw = clothWeights(L, [CAPE, TAB], i === 0 ? null : REF); if (i === 0) REF = cw.ref; console.log('LOD', i, 'cape verts', cw.nc, 'tabard verts', cw.nt);
  const mesh = i === 0 ? mesh0 : doc.createMesh(`Soldier_LOD${i}`); const prim = i === 0 ? mesh0.listPrimitives()[0] : doc.createPrimitive().setMaterial(mat); if (i) mesh.addPrimitive(prim);
  const mk = (arr, type, sz) => doc.createAccessor().setType(type).setArray(arr);
  prim.setAttribute('POSITION', mk(L.attrs.POSITION.array, 'VEC3')); prim.setAttribute('NORMAL', mk(L.attrs.NORMAL.array, 'VEC3')); prim.setAttribute('TEXCOORD_0', mk(L.attrs.TEXCOORD_0.array, 'VEC2'));
  prim.setAttribute('JOINTS_0', mk(cw.J, 'VEC4')); prim.setAttribute('WEIGHTS_0', mk(cw.Wt, 'VEC4')); prim.setIndices(mk(L.idx, 'SCALAR'));
  mesh.setName(`Soldier_LOD${i}`);
  if (i === 0) { meshNode.setName('Soldier_LOD0'); nodes.push(meshNode); } else { const nd = doc.createNode(`Soldier_LOD${i}`).setMesh(mesh).setSkin(skin).setTranslation(meshNode.getTranslation()).setRotation(meshNode.getRotation()).setScale(meshNode.getScale()); (meshNode.getParentNode?.() || root.listScenes()[0]).addChild(nd); nodes.push(nd); }
  if (i === 0) { const col = new Float32Array(cw.id.length * 3); const pp = L.attrs.POSITION.array; const out = new Float32Array(pp.length); for (let v = 0; v < cw.id.length; v++) { const rg = cw.region[v]; const isC = cw.vS[v] > 0.01; col[v*3] = isC ? (rg === 0 ? 1 : 0.2) : .55; col[v*3+1] = isC ? .15 : .55; col[v*3+2] = isC ? (rg === 1 ? 1 : .15) : .55; const w = W([pp[v*3], pp[v*3+1], pp[v*3+2]]); out.set(w, v * 3); }
    fs.writeFileSync('out/prev_cl.pos', Buffer.from(out.buffer)); fs.writeFileSync('out/prev_cl.idx', Buffer.from(L.idx.buffer)); fs.writeFileSync('out/prev_cl.col', Buffer.from(col.buffer)); } });
// shared single skeleton: all LOD nodes use same skin. Compress geometry losslessly (no quantization), keep texture bytes.
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.registerExtensions([EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(`${OUT}/soldier.glb`, doc);
console.log('wrote', fs.statSync(`${OUT}/soldier.glb`).size);
