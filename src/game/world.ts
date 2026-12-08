import * as THREE from 'three';
import { OBSTACLES, ROOM } from './config';

export interface Hit { dist: number; normal: THREE.Vector3 }
const n = new THREE.Vector3();
/** analytic raycast against the closed studio (room planes + collision blocks) */
export function rayWorld(o: THREE.Vector3, d: THREE.Vector3, max: number, includeFloor = true): Hit | null {
  let best = max; let bn: THREE.Vector3 | null = null;
  const H = ROOM.half, HX = ROOM.halfX, HH = ROOM.height;
  const plane = (axis: 'x' | 'y' | 'z', val: number, nx: number, ny: number, nz: number) => {
    const dv = d[axis]; if (Math.abs(dv) < 1e-6) return; const t = (val - o[axis]) / dv;
    if (t > 0.001 && t < best) { best = t; bn = n.set(nx, ny, nz).clone(); }
  };
  plane('x', HX, -1, 0, 0); plane('x', -HX, 1, 0, 0); plane('z', H, 0, 0, -1); plane('z', -H, 0, 0, 1); plane('y', HH, 0, -1, 0);
  if (includeFloor) plane('y', 0, 0, 1, 0);
  for (const b of OBSTACLES) {
    const min = [b.x - b.hx, 0, b.z - b.hz], max_ = [b.x + b.hx, b.h, b.z + b.hz];
    let t0 = 0, t1 = best; let ax = -1, sg = 0; const oo = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dd[i]) < 1e-8) { if (oo[i] < min[i] || oo[i] > max_[i]) { t1 = -1; break; } continue; }
      let ta = (min[i] - oo[i]) / dd[i], tb = (max_[i] - oo[i]) / dd[i]; let s = -1;
      if (ta > tb) { const x = ta; ta = tb; tb = x; s = 1; }
      if (ta > t0) { t0 = ta; ax = i; sg = s; } if (tb < t1) t1 = tb; if (t0 > t1) { t1 = -1; break; }
    }
    if (t1 >= 0 && t0 > 0.001 && t0 < best && ax >= 0) { best = t0; const v = [0, 0, 0]; v[ax] = sg; bn = new THREE.Vector3(v[0], v[1], v[2]); }
  }
  return bn ? { dist: best, normal: bn } : null;
}
/** push a circle (x,z) out of blocks and keep inside room */
export function collideCircle(p: THREE.Vector3, r: number) {
  const lim = ROOM.half - r - 0.3, limX = ROOM.halfX - r - 0.3; p.x = Math.max(-limX, Math.min(limX, p.x)); p.z = Math.max(-lim, Math.min(lim, p.z));
  for (const b of OBSTACLES) {
    const cx = Math.max(b.x - b.hx, Math.min(p.x, b.x + b.hx)), cz = Math.max(b.z - b.hz, Math.min(p.z, b.z + b.hz));
    const dx = p.x - cx, dz = p.z - cz; const d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-8) { const d = Math.sqrt(d2); p.x = cx + (dx / d) * r; p.z = cz + (dz / d) * r; }
      else { const px = b.hx - Math.abs(p.x - b.x), pz = b.hz - Math.abs(p.z - b.z); if (px < pz) p.x = b.x + Math.sign(p.x - b.x || 1) * (b.hx + r); else p.z = b.z + Math.sign(p.z - b.z || 1) * (b.hz + r); }
    }
  }
}
export function ray_sphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number): number {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z; const b = ox * d.x + oy * d.y + oz * d.z; const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc; if (disc < 0) return -1; const t = -b - Math.sqrt(disc); return t > 0 ? t : -1;
}
