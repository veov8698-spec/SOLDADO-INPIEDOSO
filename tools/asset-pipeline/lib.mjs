import { MeshoptSimplifier } from 'meshoptimizer';
import { NodeIO } from '@gltf-transform/core';
export const io = new NodeIO();
await MeshoptSimplifier.ready;
export { MeshoptSimplifier };
// connected components over welded positions; returns Int32Array tri->component id (sorted by size) and counts
export function components(pos, idx) {
  const n = pos.length / 3; const parent = new Int32Array(n); for (let i = 0; i < n; i++) parent[i] = i;
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const map = new Map(); const weld = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.round(pos[i*3]*1e7)+','+Math.round(pos[i*3+1]*1e7)+','+Math.round(pos[i*3+2]*1e7); if (map.has(k)) weld[i] = map.get(k); else { map.set(k, i); weld[i] = i; } }
  for (let i = 0; i < idx.length; i += 3) { const a = find(weld[idx[i]]), b = find(weld[idx[i+1]]), c = find(weld[idx[i+2]]); parent[b] = a; parent[c] = a; }
  const roots = new Map(); const triRoot = new Int32Array(idx.length / 3);
  for (let t = 0; t < triRoot.length; t++) { const r = find(weld[idx[t*3]]); triRoot[t] = r; roots.set(r, (roots.get(r) || 0) + 1); }
  const order = [...roots.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  const rank = new Map(order.map((r, i) => [r, i]));
  const triComp = new Int32Array(triRoot.length); for (let t = 0; t < triRoot.length; t++) triComp[t] = rank.get(triRoot[t]);
  return { triComp, counts: order.map(r => roots.get(r)) };
}
// extract subset of triangles -> compact mesh with all attribute arrays
export function subset(attrs, idx, triMask) {
  const remap = new Int32Array(attrs.POSITION.array.length / 3).fill(-1); let nv = 0; const out = [];
  for (let t = 0; t < idx.length / 3; t++) { if (!triMask(t)) continue; for (let j = 0; j < 3; j++) { const v = idx[t*3+j]; if (remap[v] < 0) remap[v] = nv++; out.push(remap[v]); } }
  const res = {}; for (const [k, a] of Object.entries(attrs)) { const sz = a.size; const arr = new a.array.constructor(nv * sz); for (let v = 0; v < remap.length; v++) if (remap[v] >= 0) for (let c = 0; c < sz; c++) arr[remap[v]*sz+c] = a.array[v*sz+c]; res[k] = { array: arr, size: sz }; }
  return { attrs: res, idx: new Uint32Array(out) };
}
// simplify with attribute awareness. attrs: POSITION NORMAL TEXCOORD_0 (+WEIGHTS_0)
export function simplifyMesh(mesh, targetTris, opts = {}) {
  const { attrs, idx } = mesh; if (idx.length/3 <= targetTris) return { ...mesh, err: 0 }; const nv = attrs.POSITION.array.length / 3;
  const extra = opts.extra || [];
  const stride = 3 + 2 + extra.reduce((s, k) => s + attrs[k].size, 0);
  const A = new Float32Array(nv * stride); const w = [opts.nw ?? 1, opts.nw ?? 1, opts.nw ?? 1, opts.uvw ?? 4, opts.uvw ?? 4];
  for (const k of extra) for (let i = 0; i < attrs[k].size; i++) w.push(opts.ew ?? 1);
  for (let v = 0; v < nv; v++) { let o = v * stride; for (let c = 0; c < 3; c++) A[o++] = attrs.NORMAL.array[v*3+c]; for (let c = 0; c < 2; c++) A[o++] = attrs.TEXCOORD_0.array[v*2+c]; for (const k of extra) for (let c = 0; c < attrs[k].size; c++) A[o++] = attrs[k].array[v*attrs[k].size+c]; }
  const [sidx, err] = MeshoptSimplifier.simplifyWithAttributes(idx, attrs.POSITION.array, 3, A, stride, w, null, targetTris * 3, opts.error ?? 0.02, opts.flags ?? ['LockBorder']);
  // compact
  const remap = new Int32Array(nv).fill(-1); let n2 = 0; const nidx = new Uint32Array(sidx.length);
  for (let i = 0; i < sidx.length; i++) { const v = sidx[i]; if (remap[v] < 0) remap[v] = n2++; nidx[i] = remap[v]; }
  const res = {}; for (const [k, a] of Object.entries(attrs)) { const arr = new a.array.constructor(n2 * a.size); for (let v = 0; v < nv; v++) if (remap[v] >= 0) for (let c = 0; c < a.size; c++) arr[remap[v]*a.size+c] = a.array[v*a.size+c]; res[k] = { array: arr, size: a.size }; }
  return { attrs: res, idx: nidx, err };
}
export function readPrim(doc, which = 0) {
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0]; const attrs = {};
  for (const sem of prim.listSemantics()) { const a = prim.getAttribute(sem); attrs[sem] = { array: a.getArray(), size: a.getElementSize() }; }
  return { attrs, idx: Uint32Array.from(prim.getIndices().getArray()) };
}
// ---- PCA frame ----
export function pcaFrame(P) { // P Float32Array xyz
  const n = P.length / 3; const c = [0, 0, 0]; for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] += P[i*3+a] / n;
  const C = [[0,0,0],[0,0,0],[0,0,0]];
  for (let i = 0; i < n; i++) { const d = [P[i*3]-c[0], P[i*3+1]-c[1], P[i*3+2]-c[2]]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a]*d[b]/n; }
  // Jacobi
  let V = [[1,0,0],[0,1,0],[0,0,1]]; const A = C.map(r => r.slice());
  for (let it = 0; it < 60; it++) { let p = 0, q = 1, mx = 0; for (let a = 0; a < 3; a++) for (let b = a+1; b < 3; b++) if (Math.abs(A[a][b]) > mx) { mx = Math.abs(A[a][b]); p = a; q = b; }
    if (mx < 1e-14) break; const th = 0.5 * Math.atan2(2*A[p][q], A[q][q]-A[p][p]); const cs = Math.cos(th), sn = Math.sin(th);
    for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = cs*akp - sn*akq; A[k][q] = sn*akp + cs*akq; }
    for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = cs*apk - sn*aqk; A[q][k] = sn*apk + cs*aqk; }
    for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = cs*vkp - sn*vkq; V[k][q] = sn*vkp + cs*vkq; } }
  const ev = [A[0][0], A[1][1], A[2][2]]; const ord = [0,1,2].sort((a, b) => ev[b] - ev[a]);
  const axes = ord.map(k => [V[0][k], V[1][k], V[2][k]]); return { center: c, axes, ev: ord.map(k => ev[k]) };
}
