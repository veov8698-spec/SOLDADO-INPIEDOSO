import * as THREE from 'three';
import { aimQ } from './rig';

/** Weapon-hand keyframe in chest frame (offset from shoulder joint). Angles in degrees. */
export interface Key { t: number; o: [number, number, number]; az: number; el: number; roll: number; yaw: number; pitch: number; hyaw: number; e: number; q?: THREE.Quaternion }
export interface Attack {
  id: string; name: string; dur: number; hit: [number, number]; cancel: number; dmg: number; knock: number; stam: number;
  lunge: number; lungeT: [number, number]; keys: Key[]; heavy: boolean; floor?: boolean; swingAt: number; stance: number; shake: number;
}
export interface PoseSnap { o: THREE.Vector3; q: THREE.Quaternion; yaw: number; pitch: number; hyaw: number }
export const newSnap = (): PoseSnap => ({ o: new THREE.Vector3(), q: new THREE.Quaternion(), yaw: 0, pitch: 0, hyaw: 0 });

// e: 0 smooth, 1 ease-in (accelerating strike), 2 ease-out (decelerating windup)
const k = (t: number, ox: number, oy: number, oz: number, az: number, el: number, roll = 0, yaw = 0, pitch = 0, hyaw = 0, e = 0): Key => ({ t, o: [ox, oy, oz], az, el, roll, yaw, pitch, hyaw, e });
const at = (id: string, name: string, dur: number, hit: [number, number], cancel: number, dmg: number, knock: number, stam: number, lunge: number, lungeT: [number, number], swingAt: number, heavy: boolean, keys: Key[], extra: Partial<Attack> = {}): Attack =>
  ({ id, name, dur, hit, cancel, dmg, knock, stam, lunge, lungeT, keys, heavy, swingAt, stance: 1, shake: heavy ? 1 : 0.5, ...extra });

export const READY = k(0, 0.07, -0.26, 0.1, 6, -60);
export const ATTACKS: Record<string, Attack> = {
  light1: at('light1', 'Horizontal slash', 1.12, [0.5, 0.7], 0.78, 24, 3, 14, 0.7, [0.34, 0.62], 0.38, false, [
    k(0.34, 0.25, -0.06, -0.06, 112, -8, 0, 34, 4, 12, 2), k(0.52, 0.04, -0.07, 0.26, 20, -4, 0, -4, 6, -2, 1), k(0.66, -0.18, -0.1, 0.16, -88, -6, 0, -40, 6, -16, 2), k(0.98, -0.04, -0.2, 0.13, -30, -40, 0, -14, 2, -6), k(1.12, 0.07, -0.26, 0.1, 6, -60)]),
  light2: at('light2', 'Reverse slash', 1.02, [0.42, 0.62], 0.7, 26, 3, 14, 0.55, [0.28, 0.54], 0.3, false, [
    k(0.28, -0.2, -0.1, 0.12, -96, -6, 12, -36, 4, -14, 2), k(0.44, -0.02, -0.06, 0.26, -10, -2, 8, 6, 6, 2, 1), k(0.58, 0.22, -0.08, 0.06, 100, -4, 0, 38, 6, 16, 2), k(0.9, 0.05, -0.2, 0.13, 40, -40, 0, 14, 2, 6), k(1.02, 0.07, -0.26, 0.1, 6, -60)]),
  overhead: at('overhead', 'Heavy overhead strike', 1.6, [0.82, 1.0], 1.18, 52, 8, 26, 1.2, [0.6, 0.86], 0.62, true, [
    k(0.6, 0.1, 0.27, -0.02, 14, 70, 90, 8, -14, 0, 2), k(0.86, 0.04, -0.12, 0.29, 0, -72, 90, -4, 26, 0, 1), k(0.98, 0.03, -0.15, 0.28, 0, -78, 90, -4, 30, 0, 2), k(1.35, 0.05, -0.2, 0.15, 4, -55, 0, 0, 8, 0), k(1.6, 0.07, -0.26, 0.1, 6, -60)], { floor: true }),
  finisher: at('finisher', 'Crushing finisher', 1.75, [0.72, 1.02], 1.32, 60, 10, 30, 1.0, [0.55, 0.9], 0.55, true, [
    k(0.55, 0.27, -0.04, -0.1, 135, 0, 0, 58, 6, 24, 2), k(0.78, 0.0, -0.06, 0.28, 12, -2, 0, -10, 8, -2, 1), k(0.98, -0.25, -0.08, 0.1, -112, -4, 0, -64, 8, -28, 2), k(1.5, -0.02, -0.2, 0.14, -20, -45, 0, -20, 2, -8), k(1.75, 0.07, -0.26, 0.1, 6, -60)]),
  heavyH: at('heavyH', 'Heavy horizontal', 1.55, [0.74, 0.96], 1.15, 46, 7, 26, 0.9, [0.55, 0.84], 0.55, true, [
    k(0.58, 0.28, -0.02, -0.12, 126, -3, 0, 50, 4, 20, 2), k(0.8, 0.02, -0.07, 0.27, 16, -3, 0, -6, 8, -2, 1), k(0.94, -0.2, -0.1, 0.14, -92, -6, 0, -46, 8, -20, 2), k(1.3, -0.03, -0.2, 0.13, -30, -42, 0, -14, 2, -6), k(1.55, 0.07, -0.26, 0.1, 6, -60)]),
  vertical: at('vertical', 'Downward strike', 1.3, [0.64, 0.82], 0.96, 38, 6, 20, 1.0, [0.4, 0.66], 0.46, false, [
    k(0.42, 0.1, 0.25, -0.02, 10, 66, 90, 6, -10, 0, 2), k(0.66, 0.04, -0.12, 0.29, 0, -68, 90, -2, 22, 0, 1), k(0.78, 0.03, -0.14, 0.28, 0, -76, 90, -2, 26, 0, 2), k(1.1, 0.05, -0.2, 0.15, 4, -55, 0, 0, 6, 0), k(1.3, 0.07, -0.26, 0.1, 6, -60)], { floor: true }),
  diagR: at('diagR', 'Diagonal slash', 1.15, [0.5, 0.72], 0.82, 30, 4, 16, 0.6, [0.34, 0.64], 0.4, false, [
    k(0.34, 0.22, 0.2, -0.02, 70, 52, 25, 28, -4, 10, 2), k(0.54, 0.02, 0.02, 0.28, 8, 5, 40, -2, 8, 0, 1), k(0.68, -0.16, -0.2, 0.18, -55, -45, 30, -34, 12, -12, 2), k(1.0, -0.02, -0.2, 0.13, -20, -42, 0, -10, 2, -4), k(1.15, 0.07, -0.26, 0.1, 6, -60)]),
  upward: at('upward', 'Rising slash', 1.0, [0.44, 0.6], 0.74, 28, 5, 15, 0.5, [0.3, 0.5], 0.34, false, [
    k(0.3, -0.06, -0.3, 0.1, -10, -70, 0, -10, 10, -6, 2), k(0.48, 0.04, 0.12, 0.28, 0, 55, 0, 4, -8, 4, 1), k(0.62, 0.1, 0.24, 0.12, 10, 70, 0, 8, -14, 6, 2), k(0.88, 0.07, -0.1, 0.12, 8, -20, 0, 0, 0, 0), k(1.0, 0.07, -0.26, 0.1, 6, -60)]),
  running: at('running', 'Charging slash', 1.2, [0.44, 0.66], 0.8, 40, 6, 22, 3.4, [0.2, 0.62], 0.3, true, [
    k(0.26, 0.2, -0.08, -0.02, 105, -10, 0, 30, 18, 10, 2), k(0.46, 0.02, -0.06, 0.28, 14, -4, 0, -6, 20, -2, 1), k(0.62, -0.2, -0.1, 0.14, -84, -8, 0, -38, 18, -14, 2), k(1.0, -0.02, -0.2, 0.13, -20, -42, 0, -10, 6, -4), k(1.2, 0.07, -0.26, 0.1, 6, -60)], { stance: 0.4 }),
};
export const mirrorAttack = (a: Attack): Attack => ({ ...a, id: a.id + 'M', name: a.name + ' (L)', keys: a.keys.map((x) => ({ ...x, o: [-x.o[0] * 0.5 + 0.07, x.o[1], x.o[2]] as [number, number, number], az: -x.az, roll: -x.roll, yaw: -x.yaw, hyaw: -x.hyaw, q: undefined })) });
ATTACKS.diagL = { ...mirrorAttack(ATTACKS.diagR), id: 'diagL' };
export const LIGHT_CHAIN = ['light1', 'light2', 'overhead', 'finisher'];

const ease = (u: number, e: number) => (e === 1 ? u * u * (1.2 - 0.2 * u) : e === 2 ? 1 - (1 - u) * (1 - u) : u * u * (3 - 2 * u));
const tmp = new THREE.Vector3();
export function sampleAttack(a: Attack, t: number, snap: PoseSnap, out: PoseSnap, timeScale = 1) {
  t = Math.min(t / timeScale, a.dur) ;
  for (const key of a.keys) if (!key.q) key.q = aimQ(key.az, key.el, key.roll);
  let prev: { t: number; o: THREE.Vector3; q: THREE.Quaternion; yaw: number; pitch: number; hyaw: number } = { t: 0, o: snap.o, q: snap.q, yaw: snap.yaw, pitch: snap.pitch, hyaw: snap.hyaw };
  for (const key of a.keys) {
    if (t <= key.t || key === a.keys[a.keys.length - 1]) {
      const u = key.t > prev.t ? Math.min(1, Math.max(0, (t - prev.t) / (key.t - prev.t))) : 1; const f = ease(u, key.e);
      out.o.copy(prev.o).lerp(tmp.set(key.o[0], key.o[1], key.o[2]), f); out.q.copy(prev.q).slerp(key.q!, f);
      out.yaw = prev.yaw + (key.yaw * Math.PI / 180 - prev.yaw) * f; out.pitch = prev.pitch + (key.pitch * Math.PI / 180 - prev.pitch) * f; out.hyaw = prev.hyaw + (key.hyaw * Math.PI / 180 - prev.hyaw) * f;
      return;
    }
    prev = { t: key.t, o: new THREE.Vector3(key.o[0], key.o[1], key.o[2]), q: key.q!, yaw: key.yaw * Math.PI / 180, pitch: key.pitch * Math.PI / 180, hyaw: key.hyaw * Math.PI / 180 };
  }
}
