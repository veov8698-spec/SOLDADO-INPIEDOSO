import * as THREE from 'three';
import type { Character } from './rig';

const V3 = THREE.Vector3;

/** Waist holster geometry (hips-local frame, model units). The shotgun sits UPRIGHT across the lumbar belt line, barrel to the left. */
export const HOLSTER = {
  // gun origin (pistol grip) in hips-local space: centred across the lower back, flush against the back plate
  o: new V3(-0.165, -0.046, -0.131),
  // barrel -> character-left (+X), sights up, slight backward lean following the lumbar curve
  tiltDeg: -11,
  az: 90, el: -3,
  plateZ: -0.0935,       // belt back-plate centre
  gunCenterZ: -0.131,
};

// ---------- shared materials (brushed industrial steel / leather / brass) ----------
let _tex: THREE.CanvasTexture | null = null;
function wearTex() {
  if (_tex) return _tex;
  const S = 256; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  g.fillStyle = '#909090'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 1800; i++) { const a = Math.random() * 0.08; g.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`; g.fillRect(Math.random() * S, Math.random() * S, Math.random() * 14 + 1, Math.random() * 1.4 + 0.3); }
  _tex = new THREE.CanvasTexture(c); _tex.wrapS = _tex.wrapT = THREE.RepeatWrapping; return _tex;
}
const mats: Record<string, THREE.MeshStandardMaterial> = {};
function M(kind: 'steel' | 'dark' | 'leather' | 'brass' | 'rubber' | 'chrome') {
  if (mats[kind]) return mats[kind];
  const t = wearTex();
  const base = { bumpMap: t, bumpScale: 0.45, roughnessMap: t } as const;
  const m = kind === 'steel' ? new THREE.MeshStandardMaterial({ color: 0x565960, metalness: 0.9, roughness: 0.56, envMapIntensity: 1.25, side: THREE.DoubleSide, ...base })
    : kind === 'dark' ? new THREE.MeshStandardMaterial({ color: 0x2e3138, metalness: 0.85, roughness: 0.62, envMapIntensity: 1.0, side: THREE.DoubleSide, ...base })
    : kind === 'leather' ? new THREE.MeshStandardMaterial({ color: 0x2b1e19, metalness: 0.0, roughness: 0.78, envMapIntensity: 0.45, ...base })
    : kind === 'brass' ? new THREE.MeshStandardMaterial({ color: 0x8a6a36, metalness: 0.95, roughness: 0.42, envMapIntensity: 1.3 })
    : kind === 'chrome' ? new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 1.0, roughness: 0.22, envMapIntensity: 1.5 })
    : new THREE.MeshStandardMaterial({ color: 0x18191c, metalness: 0.0, roughness: 0.85 });
  mats[kind] = m; return m;
}
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; o.frustumCulled = false; return o; };
const bolt = (r = 0.0075, h = 0.006) => { const g = new THREE.Group(); const hd = mesh(new THREE.CylinderGeometry(r, r * 1.06, h, 6), M('brass')); hd.rotation.x = Math.PI / 2; g.add(hd); return g; };

/** Solid belt-mounted shotgun cradle (back plate + 2 clamp rings + strap + hardware). Child of model; follows the hips frame every frame. */
export function buildHolster(ch: Character) {
  const g = new THREE.Group(); g.name = 'WaistHolster';
  const H = HOLSTER; const gz = H.gunCenterZ;
  const plate = mesh(new THREE.BoxGeometry(0.36, 0.125, 0.012), M('dark')); plate.position.set(0, -0.012, H.plateZ - 0.002); g.add(plate);
  const rim = mesh(new THREE.BoxGeometry(0.372, 0.012, 0.016), M('steel')); rim.position.set(0, 0.058, H.plateZ - 0.003); g.add(rim);
  const rim2 = rim.clone(); rim2.position.y = -0.082; g.add(rim2);
  const pad = mesh(new THREE.BoxGeometry(0.26, 0.09, 0.006), M('rubber'), false); pad.position.set(0, -0.012, H.plateZ - 0.0105); g.add(pad);
  const ringAt = (x: number, top: number, bot: number, w: number) => {
    const yc = (top + bot) / 2, hh = top - bot; const r = new THREE.Group(); r.position.set(x, yc, 0);
    const back = mesh(new THREE.BoxGeometry(w, hh + 0.02, 0.008), M('leather')); back.position.z = gz - 0.035; r.add(back);
    const t = mesh(new THREE.BoxGeometry(w, 0.011, 0.07), M('leather')); t.position.set(0, hh / 2 + 0.0045, gz - 0.003); r.add(t);
    const b = t.clone(); b.position.y = -hh / 2 - 0.0045; r.add(b);
    const buckle = mesh(new THREE.BoxGeometry(w * 0.55, 0.026, 0.008), M('chrome')); buckle.position.set(0, hh / 2 - 0.012, gz - 0.0405); r.add(buckle);
    for (const dx of [-w * 0.32, w * 0.32]) { const bl = bolt(); bl.position.set(dx, -hh / 2 + 0.014, gz - 0.041); r.add(bl); }
    g.add(r);
  };
  ringAt(-0.1, 0.066, -0.10, 0.034);
  ringAt(0.085, 0.052, -0.012, 0.032);
  for (const [x, y] of [[-0.165, 0.04], [0.165, 0.04], [-0.165, -0.064], [0.165, -0.064]] as const) { const b = bolt(0.0085, 0.008); b.position.set(x, y, H.plateZ - 0.011); g.add(b); }
  const lever = mesh(new THREE.BoxGeometry(0.012, 0.05, 0.01), M('steel')); lever.position.set(0.165, -0.012, H.plateZ - 0.012); lever.rotation.z = 0.18; g.add(lever);
  ch.model.add(g); ch.holsterVis = g;
  // Separate always-on holster accessory capsule + full-length holstered shotgun capsule for cape collision!
  ch.holCap.a.set(-0.19, -0.018, gz - 0.008); ch.holCap.b.set(0.19, -0.018, gz - 0.008); ch.holCap.r = 0.094; ch.holCap.on = true;
  ch.gunCap.a.set(-0.245, -0.022, gz - 0.010); ch.gunCap.b.set(0.245, -0.022, gz - 0.010); ch.gunCap.r = 0.102; ch.gunCap.on = true;
}
