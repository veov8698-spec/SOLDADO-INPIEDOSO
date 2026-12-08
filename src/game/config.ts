// Global tunables + live (user adjustable) settings
export const K = 2.15; // model frame units (soldier = 1.093) -> meters (~2.35 m tall)
export const SWORD_SCALE = 0.62;
export const SHOTGUN_SCALE = 0.8;
// Abandoned gothic cathedral: nave runs along +Z (door at -Z, altar/apse at +Z)
export const ROOM = { half: 30, halfX: 14.6, height: 31 };
export const CHURCH = { wallX: 14, bayZ: [-20, -12, -4, 4, 12], colX: 7.2, colZ: [-24, -16, -8, 0], apseZ: 29.4, doorZ: -29.4 };

export interface Obstacle { x: number; z: number; hx: number; hz: number; h: number; deco?: boolean }
export const CREATURE_ALTAR = { x: 0, z: 14, rx: 4.8, rz: 5.4, step: 0.56, steps: 4, h: 0.72 };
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

// Blood stream relocated: it now winds down the RIGHT side aisle from the altar steps to the cathedral door
const sst = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const streamCenterX = (z: number) => {
  const base = 10.9 + Math.sin(z * 0.23) * 0.9 + Math.sin(z * 0.09 + 1.1) * 0.6;
  return base + (4.6 - base) * sst(1.5, 8.5, z);
};
export const streamHalfWidth = (z: number) => (1.05 + 0.32 * Math.sin(z * 0.31 + 0.7)) + 0.9 * sst(2, 8, z);
export const STREAM_Z0 = -27, STREAM_Z1 = 7.2;
export function inBloodStream(x: number, z: number): boolean {
  if (z < STREAM_Z0 || z > STREAM_Z1) return false;
  return Math.abs(x - streamCenterX(z)) < streamHalfWidth(z) * 0.92;
}
// large clumps of flesh / congealed blood ("tufos de sangue") that the hero sinks into
export const ORGANIC_MOUNDS: [number, number, number][] = [
  [-10.6, -17.5, 2.5], [-11.2, -4.5, 2.9], [-10.2, 6.5, 2.3], [-12.0, 12.5, 3.1], [11.8, 13.5, 2.7],
  [9.6, -23.5, 1.9], [5.7, 5.0, 1.55], [-6.4, 4.4, 1.8], [-3.2, -12.5, 1.7], [3.8, -18.8, 1.5],
  [-9.0, -24.5, 2.1], [0.9, -3.2, 1.25], [-12.8, -10.0, 1.7], [12.6, 22.0, 2.2], [-12.4, 22.5, 2.4],
  [6.2, -6.5, 1.3], [-5.0, 20.5, 1.6],
];
export function inOrganicPatch(x: number, z: number): boolean {
  for (const [mx, mz, mr] of ORGANIC_MOUNDS) {
    const dx = x - mx, dz = z - mz;
    if (dx * dx + dz * dz < (mr * 1.1) * (mr * 1.1)) return true;
  }
  return false;
}
export function inBloodAltarArea(x: number, z: number): boolean {
  const dx = x - CREATURE_ALTAR.x, dz = z - (CREATURE_ALTAR.z - 0.5);
  return (dx * dx) / (4.4 * 4.4) + (dz * dz) / (3.8 * 3.8) < 1;
}

export const BRICK_PILLARS: { x: number; z: number; hw: number; h: number; broken?: boolean; tilt?: number }[] = [];

/** Pew rows (broken wooden benches) flanking the central aisle. state: 0 intact-ish, 1 half collapsed, 2 snapped, 3 toppled, 4 splintered pile */
export interface Pew { x: number; z: number; len: number; state: number; seed: number; side: number }
export const PEWS: Pew[] = [];
{
  let k = 0;
  for (let r = 0; r < 13; r++) {
    const z = -21.5 + r * 2.05;
    for (const side of [-1, 1]) {
      const h = Math.abs(Math.sin(r * 12.9898 + side * 78.233) * 43758.5453) % 1;
      if ((r === 5 && side === -1) || (r === 9 && side === 1)) continue; // gaps where the benches were dragged away
      const state = h < 0.22 ? 0 : h < 0.45 ? 1 : h < 0.66 ? 2 : h < 0.84 ? 3 : 4;
      PEWS.push({ x: side * 4.3, z, len: 4.3, state, seed: ++k * 7 + r, side });
    }
  }
}

export const OBSTACLES: Obstacle[] = [];
for (const p of PEWS) if (p.state < 3) OBSTACLES.push({ x: p.x, z: p.z, hx: p.len / 2, hz: 0.42, h: p.state === 0 ? 0.95 : 0.55, deco: true });
for (const z of CHURCH.colZ) for (const sx of [-1, 1]) OBSTACLES.push({ x: sx * CHURCH.colX, z, hx: 0.78, hz: 0.78, h: 14, deco: true });
/** Iron braziers / candle stands scattered in the cathedral. Each one is also a collision pillar. */
export const TORCHES = [
  { x: -10.8, z: -8 }, { x: 13.2, z: -4 }, { x: -7.6, z: 14.5 }, { x: 7.6, z: 15 },
  { x: -3.8, z: -26.2 }, { x: 3.8, z: -26.2 }, { x: -10.8, z: 3 }, { x: 13.2, z: -17 },
  { x: -4.2, z: 24.8 }, { x: 4.2, z: 24.8 }, { x: 13.2, z: 5 }, { x: -10.8, z: -20 },
];
for (const t of TORCHES) OBSTACLES.push({ x: t.x, z: t.z, hx: 0.5, hz: 0.5, h: 2.0, deco: true });
// altar-side stone tombs & the great door steps
OBSTACLES.push({ x: -10.5, z: 19.5, hx: 1.2, hz: 2.2, h: 1.0, deco: true }, { x: 10.5, z: 19.5, hx: 1.2, hz: 2.2, h: 1.0, deco: true });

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
