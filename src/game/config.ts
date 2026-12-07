// Global tunables + live (user adjustable) settings
export const K = 2.15; // model frame units (soldier = 1.093) -> meters (~2.35 m tall)
export const SWORD_SCALE = 0.62;
export const SHOTGUN_SCALE = 0.8;
export const ROOM = { half: 30, height: 20 };

export interface Obstacle { x: number; z: number; hx: number; hz: number; h: number; deco?: boolean }
export const CREATURE_ALTAR = { x: 0, z: 8.6, rx: 4.8, rz: 5.4, step: 0.56, steps: 4, h: 0.72 };
export function groundHeightAt(x: number, z: number): number {
  const dx = Math.abs(x - CREATURE_ALTAR.x), dz = Math.abs(z - CREATURE_ALTAR.z);
  const { rx, rz, step, steps, h } = CREATURE_ALTAR;
  if (dx <= rx && dz <= rz) return h;
  for (let i = 1; i <= steps - 1; i++) {
    const pad = i * step;
    if (dx <= rx + pad && dz <= rz + pad) return h * (1 - i / steps);
  }
  return 0;
}

export const streamCenterZ = (x: number) => Math.sin(x * 0.17) * 2.6 + Math.sin(x * 0.07 + 1.3) * 3 - 0.5;
export const streamHalfWidth = (x: number) => (0.66 + 0.36 * Math.sin(x * 0.23 + 0.7)) * 2.6;
export function inBloodStream(x: number, z: number): boolean {
  if (Math.abs(x - CREATURE_ALTAR.x) <= CREATURE_ALTAR.rx + CREATURE_ALTAR.step * 3 && Math.abs(z - CREATURE_ALTAR.z) <= CREATURE_ALTAR.rz + CREATURE_ALTAR.step * 3) return false;
  return Math.abs(z - streamCenterZ(x)) < streamHalfWidth(x);
}
export const ORGANIC_MOUNDS: [number, number, number][] = [
  [-6.8, 12.2, 1.75], [6.9, 12.6, 1.85], [-9.4, 9.0, 1.50], [9.8, 8.8, 1.65],
  [-5.6, 15.8, 1.95], [5.8, 16.0, 1.95], [0.2, 18.8, 2.15], [-12.5, 14.5, 1.7], [12.4, 14.2, 1.75],
  [-15.2, 3.8, 1.55], [14.8, -2.5, 1.60], [-13.6, -11.5, 1.45], [13.2, -13.0, 1.40],
  [-7.8, -3.5, 1.20], [8.4, -4.8, 1.25], [-17.5, -6.0, 1.80], [18.0, 4.5, 1.90],
  [-4.6, 3.8, 1.00], [4.9, 3.3, 1.08], [-10.5, 0.6, 1.35], [10.6, 1.2, 1.30],
];
export function inOrganicPatch(x: number, z: number): boolean {
  for (const [mx, mz, mr] of ORGANIC_MOUNDS) {
    const dx = x - mx, dz = z - mz;
    if (dx * dx + dz * dz < (mr * 1.15) * (mr * 1.15)) return true;
  }
  return false;
}
export function inBloodAltarArea(x: number, z: number): boolean {
  const dx = x - CREATURE_ALTAR.x, dz = z - (CREATURE_ALTAR.z - 0.5);
  return (dx * dx) / (4.4 * 4.4) + (dz * dz) / (3.8 * 3.8) < 1;
}

export const BRICK_PILLARS: { x: number; z: number; hw: number; h: number; broken?: boolean; tilt?: number }[] = [
  { x: -8.6, z: -2.4, hw: 0.72, h: 6.8 },
  { x: 9.4, z: 0.8, hw: 0.72, h: 4.4, broken: true, tilt: 0.04 },
  { x: -12.6, z: 11.4, hw: 0.78, h: 8.2 },
  { x: 11.8, z: 12.6, hw: 0.76, h: 5.2, broken: true, tilt: -0.05 },
  { x: -16.8, z: -13.6, hw: 0.80, h: 9.0 },
  { x: 16.2, z: -14.5, hw: 0.72, h: 3.6, broken: true, tilt: 0.06 },
  { x: -5.2, z: -15.0, hw: 0.68, h: 3.0, broken: true },
  { x: 15.6, z: 6.4, hw: 0.75, h: 6.5 },
];

export const OBSTACLES: Obstacle[] = [
  { x: 11, z: -7, hx: 2.4, hz: 2.4, h: 1.5 },
  { x: -15, z: 9, hx: 1.2, hz: 1.2, h: 20 },
  { x: 17, z: 15, hx: 3.2, hz: 0.7, h: 2.4 },
  { x: -9, z: -17, hx: 1.8, hz: 1.8, h: 1.1 },
  { x: -22, z: -6, hx: 0.9, hz: 4.0, h: 3.0 },
];
for (const bp of BRICK_PILLARS) OBSTACLES.push({ x: bp.x, z: bp.z, hx: bp.hw, hz: bp.hw, h: bp.h, deco: true });
/** Stone braziers (torches) scattered around the ruined temple cavern. Each one is also a collision pillar. */
export const TORCHES = [
  { x: -12, z: -3 }, { x: 13, z: 2.5 }, { x: -6.5, z: 16 }, { x: 7.5, z: 19 },
  { x: -24, z: 19 }, { x: 24, z: -13 }, { x: -20, z: -23 }, { x: 4, z: -26 },
];
for (const t of TORCHES) OBSTACLES.push({ x: t.x, z: t.z, hx: 0.55, hz: 0.55, h: 2.0, deco: true });
// temple gate (back wall, behind the creature): flanking pillars + stair block
OBSTACLES.push({ x: -7, z: 27.4, hx: 1.7, hz: 1.7, h: 13, deco: true }, { x: 7, z: 27.4, hx: 1.7, hz: 1.7, h: 13, deco: true }, { x: 0, z: 28.4, hx: 5.3, hz: 1.6, h: 1.4, deco: true });

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface QualitySpec {
  label: string;
  dprMax: number;
  renderScale: number;
  samples: number;
  shadowSize: number;
  aoScale: number;
  aoSamples: number;
  lodBias: number;
  enemyLodBias: number;
  maxTex: number;
  ao: boolean;
  bloom: boolean;
  shadows: boolean;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualitySpec> = {
  low: {
    label: 'Desempenho', dprMax: 1.0, renderScale: 0.8, samples: 0, shadowSize: 1024,
    aoScale: 0.5, aoSamples: 4, lodBias: 0.55, enemyLodBias: 0.35, maxTex: 1024,
    ao: false, bloom: false, shadows: true,
  },
  medium: {
    label: 'Equilibrada', dprMax: 1.0, renderScale: 0.92, samples: 0, shadowSize: 1024,
    aoScale: 0.5, aoSamples: 6, lodBias: 0.78, enemyLodBias: 0.42, maxTex: 1024,
    ao: true, bloom: true, shadows: true,
  },
  high: {
    label: 'Alta', dprMax: 1.25, renderScale: 1.0, samples: 2, shadowSize: 2048,
    aoScale: 0.5, aoSamples: 8, lodBias: 1.0, enemyLodBias: 0.52, maxTex: 2048,
    ao: true, bloom: true, shadows: true,
  },
  ultra: {
    label: 'Ultra', dprMax: 1.5, renderScale: 1.0, samples: 4, shadowSize: 2048,
    aoScale: 1.0, aoSamples: 12, lodBias: 1.2, enemyLodBias: 0.65, maxTex: 2048,
    ao: true, bloom: true, shadows: true,
  },
};

export const SETTINGS = {
  quality: 'high' as QualityPreset,
  autoOptimize: true,
  sensitivity: 1.0,
  motionBlur: 0.8,
  fovEffect: 1.0,
  shake: 1.0,
  volume: 0.8,
  ao: true,
  bloom: true,
  shadows: true,
  vhs: true,
  invertY: false,
};
export type Settings = typeof SETTINGS;

export function applyQualityDefaults(q: QualityPreset) {
  const spec = QUALITY_PRESETS[q];
  SETTINGS.quality = q;
  SETTINGS.ao = spec.ao;
  SETTINGS.bloom = spec.bloom;
  SETTINGS.shadows = spec.shadows;
}

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (a: number, b: number, lambda: number, dt: number) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const asset = (p: string) => new URL(p, document.baseURI).href;
