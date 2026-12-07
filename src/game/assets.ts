import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// @ts-ignore - untyped module
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { asset, SHOTGUN_SCALE, SWORD_SCALE } from './config';

export interface Assets { soldier: any; weapons: any; smeta: any; wmeta: any; locomotion: any; creature: any; cmeta: any }
export interface LoadOpts { maxTex?: number; maxAniso?: number; signal?: AbortSignal }
export const creatureUniforms = { uTime: { value: 0 }, uProx: { value: 0 } };

async function fetchBufferWithProgress(url: string, onProg: (p: number) => void, signal?: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`fetch for "${url}" responded with ${res.status}: ${res.statusText}`);
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onProg(1);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProg(Math.min(1, loaded / total));
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  onProg(1);
  return out.buffer;
}

function parseGLB(loader: GLTFLoader, buf: ArrayBuffer): Promise<any> {
  return new Promise((res, rej) => loader.parse(buf, '', res, rej));
}

export async function loadAssets(onProgress: (p: number, label: string) => void, opts: LoadOpts = {}): Promise<Assets> {
  const { signal } = opts;
  const maxAniso = Math.max(1, Math.min(16, opts.maxAniso ?? 16));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const prog = [0, 0, 0];
  const rep = (label: string) => onProgress((prog[0] + prog[1] + prog[2]) / 3, label);

  const [soldierBuf, weaponsBuf, creatureBuf, smeta, wmeta, cmeta, locomotion] = await Promise.all([
    fetchBufferWithProgress(asset('models/soldier.glb'), (p) => { prog[0] = p * 0.78; rep('Soldado OLHO DA MORTE'); }, signal),
    fetchBufferWithProgress(asset('models/weapons.glb'), (p) => { prog[1] = p * 0.78; rep('Armamentos'); }, signal),
    fetchBufferWithProgress(asset('models/creature.glb'), (p) => { prog[2] = p * 0.78; rep('Aberração Cósmica'); }, signal).catch(() => null),
    fetch(asset('models/soldier.meta.json'), { signal }).then((r) => { if (!r.ok) throw new Error(`meta 404`); return r.json(); }),
    fetch(asset('models/weapons.meta.json'), { signal }).then((r) => { if (!r.ok) throw new Error(`wmeta 404`); return r.json(); }),
    fetch(asset('models/creature.meta.json'), { signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(asset('models/locomotion.json'), { signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  onProgress(0.83, 'Decodificando malhas 3D');
  const soldier = await parseGLB(loader, soldierBuf);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  onProgress(0.90, 'Decodificando armamentos');
  const weapons = await parseGLB(loader, weaponsBuf);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  let creature: any = null;
  if (creatureBuf) {
    onProgress(0.95, 'Decodificando aberração');
    creature = await parseGLB(loader, creatureBuf);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  }

  const texCap = location.search.includes('lowtex') ? 512 : (opts.maxTex ?? 2048);
  const seen = new Set<any>();
  const scenes = creature ? [soldier.scene, weapons.scene, creature.scene] : [soldier.scene, weapons.scene];
  for (const sc of scenes) {
    sc.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      for (const t of [o.material.map, o.material.normalMap, o.material.metalnessMap, o.material.roughnessMap]) {
        if (!t || seen.has(t) || !t.image) continue;
        seen.add(t);
        const w = t.image.width || 0, h = t.image.height || 0;
        if (w > texCap || h > texCap) {
          const scale = texCap / Math.max(w, h);
          const nw = Math.max(64, Math.round(w * scale)), nh = Math.max(64, Math.round(h * scale));
          const c = document.createElement('canvas'); c.width = nw; c.height = nh;
          const ctx = c.getContext('2d')!;
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(t.image, 0, 0, nw, nh);
          t.image.close?.(); t.image = c; t.needsUpdate = true;
        }
      }
    });
  }

  soldier.scene.traverse((o: any) => {
    if (o.isMesh) tuneArmor(o.material, maxAniso);
  });
  weapons.scene.traverse((o: any) => {
    if (!o.isMesh || !o.material) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    for (const t of [mat.map, mat.normalMap, mat.metalnessMap, mat.roughnessMap]) {
      if (t) { t.anisotropy = maxAniso; t.needsUpdate = true; }
    }
  });
  if (creature) {
    let wetMat: THREE.MeshPhysicalMaterial | null = null;
    creature.scene.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      if (!wetMat) wetMat = tuneCreature(o.material as THREE.MeshStandardMaterial, maxAniso);
      o.material = wetMat;
    });
  }
  onProgress(1, 'Assets prontos');
  return { soldier, weapons, smeta, wmeta, locomotion, creature, cmeta };
}

/** Sinister matte-damp horror flesh: low gloss (never plastic!), dark crevice shadowing, subtle wet streaks & ribcage breathing motion */
export function tuneCreature(src: THREE.MeshStandardMaterial, maxAniso = 16): THREE.MeshPhysicalMaterial {
  for (const t of [src.map, src.normalMap, src.metalnessMap, src.roughnessMap]) {
    if (t) { t.anisotropy = maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; }
  }
  const m = new THREE.MeshPhysicalMaterial({
    name: 'Creature_DarkWetFlesh',
    map: src.map,
    normalMap: src.normalMap,
    normalScale: new THREE.Vector2(1.55, 1.55),
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    color: new THREE.Color(0.68, 0.59, 0.57),
    roughness: 0.74,
    metalness: 0.04,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
    ior: 1.40,
    reflectivity: 0.5,
    specularIntensity: 1.0,
    envMapIntensity: 0.95,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = creatureUniforms.uTime;
    sh.uniforms.uProx = creatureUniforms.uProx;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uProx;
        varying vec3 vCreatLocal; varying vec3 vCreatNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCreatLocal = position;
        vCreatNrm = normalize(objectNormal);
        // Ultra-subtle organic sub-dermal breathing ONLY on upper muscular torso (strictly ZERO on jaw, teeth, chin, hands & grounded feet!)
        float torsoMask = smoothstep(1.35, 1.95, position.y)
          * smoothstep(-2.0, -0.9, position.z)
          * (1.0 - smoothstep(1.15, 1.65, position.z))
          * (1.0 - smoothstep(1.15, 1.65, abs(position.x)));
        float w1 = sin(position.y * 4.5 - uTime * 2.1 + position.z * 3.0);
        float w2 = sin(position.x * 6.0 + position.z * 4.8 + uTime * 3.2);
        float crawl = (w1 * 0.65 + w2 * 0.35) * (0.0045 + 0.0025 * uProx) * torsoMask;
        transformed += objectNormal * crawl;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uProx;
        varying vec3 vCreatLocal; varying vec3 vCreatNrm;
        float cWet = 0.0;
        float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float vn(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float fbm3(vec3 p){ return vn(p) * 0.5 + vn(p * 2.03) * 0.25 + vn(p * 4.1) * 0.125 + vn(p * 8.3) * 0.0625; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // ---- wet layer mask: localized pools + running drip streaks + moist undersides (never a uniform plastic coat) ----
        float wn = fbm3(vCreatLocal * 1.35 + vec3(0.0, uTime * 0.008, 0.0));
        float pools = smoothstep(0.50, 0.66, wn);
        float dripCol = sin(vCreatLocal.x * 14.0 + sin(vCreatLocal.y * 3.0) * 2.0 + vCreatLocal.z * 6.0) * 0.5 + 0.5;
        float dripLen = smoothstep(0.38, 0.62, fbm3(vec3(vCreatLocal.x * 5.0, vCreatLocal.y * 0.9 + uTime * 0.03, vCreatLocal.z * 5.0)));
        float streak = smoothstep(0.72, 0.96, dripCol) * dripLen;
        float under = smoothstep(0.3, -0.4, vCreatNrm.y) * 0.28;
        cWet = clamp(pools * 0.85 + streak * 0.6 + under, 0.0, 1.0);
        // sinister cavity darkening + wet surfaces read darker/richer
        float underShade = mix(0.56, 1.0, smoothstep(-0.45, 0.65, vCreatNrm.y));
        float lumC = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb *= underShade * mix(0.76, 1.04, smoothstep(0.08, 0.52, lumC)) * (1.0 - 0.3 * cWet);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // dry skin: broad + micro roughness variation keeps pores/wrinkles alive; wet areas collapse to a glossy film
        float fineR = fbm3(vCreatLocal * 24.0), broadR = fbm3(vCreatLocal * 3.1 + 7.0);
        float dryR = clamp(roughnessFactor * mix(0.80, 1.08, fineR) * mix(0.9, 1.1, broadR), 0.5, 0.94);
        float wetR = mix(0.14, 0.30, fineR);
        roughnessFactor = mix(dryR, wetR, smoothstep(0.12, 0.72, cWet));`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat = clamp(0.08 + 0.92 * smoothstep(0.1, 0.7, cWet), 0.0, 1.0);
          material.clearcoatRoughness = mix(0.34, 0.045, smoothstep(0.1, 0.7, cWet));
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Very faint dark-crimson biological pulse deep inside raw fleshy folds
        float vPulse = 0.5 + 0.5 * sin(uTime * 1.8 + vCreatLocal.z * 2.4 - vCreatLocal.y * 1.8);
        float fleshy = smoothstep(0.10, 0.34, diffuseColor.r - diffuseColor.b * 0.72);
        totalEmissiveRadiance += vec3(0.18, 0.014, 0.01) * fleshy * (0.04 + 0.09 * vPulse) * (0.4 + 0.6 * uProx);`);
  };
  m.customProgramCacheKey = () => 'creature-wet-v3';
  return m;
}

const done = new WeakSet<any>();
export function tuneArmor(m: THREE.MeshStandardMaterial, maxAniso = 16) {
  if (done.has(m)) return; done.add(m);
  for (const t of [m.map, m.normalMap, m.metalnessMap, m.roughnessMap]) if (t) { t.anisotropy = maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; }
  // Subtle brushed-steel metallic reflection while keeping worn dark gothic iron look
  m.envMapIntensity = 1.48;
  m.roughness = 0.86;
  m.metalness = 1.0;
  m.normalScale.set(1.15, 1.15);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vArmP; varying vec3 vArmN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vArmP = position; vArmN = objectNormal;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vArmP; varying vec3 vArmN;
        float aGrime = 0.0, aEdge = 0.0, aSc = 0.0, aDent = 0.0, aNB = 0.5, aCloth = 0.0; vec3 aDc0 = vec3(0.0);
        float ah31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float avn(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(ah31(i), ah31(i + vec3(1,0,0)), f.x), mix(ah31(i + vec3(0,1,0)), ah31(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(ah31(i + vec3(0,0,1)), ah31(i + vec3(1,0,1)), f.x), mix(ah31(i + vec3(0,1,1)), ah31(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float afbm(vec3 p){ return avn(p) * 0.5 + avn(p * 2.03) * 0.25 + avn(p * 4.1) * 0.125; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          // ---- industrial wear: procedural grime, scratches, impact dents & edge wear (object space, never swims) ----
          aDc0 = diffuseColor.rgb;
          vec3 ap = vArmP * 100.0;                       // ~model units; +Z = up for the soldier mesh
          aCloth = smoothstep(0.18, 0.45, diffuseColor.r - max(diffuseColor.g, diffuseColor.b));
          aNB = afbm(ap * 9.0); float nF = afbm(ap * 38.0);
          float low = smoothstep(0.62, 0.04, ap.z);       // dirt climbs from the boots
          float up = smoothstep(0.1, 0.9, normalize(vArmN).z);   // dust settles on upward facing plates
          aGrime = clamp(low * 0.75 + smoothstep(0.5, 0.82, aNB) * 0.42 + up * 0.12, 0.0, 1.0);
          aSc = smoothstep(0.80, 0.97, avn(vec3(ap.x * 90.0, ap.y * 6.0, ap.z * 9.0))) + smoothstep(0.82, 0.97, avn(vec3(ap.x * 7.0, ap.y * 80.0, ap.z * 12.0)));
          aSc = clamp(aSc, 0.0, 1.0);
          aDent = smoothstep(0.90, 0.985, avn(ap * 24.0)) * smoothstep(0.35, 0.65, aNB);
          float curv = length(fwidth(normalize(vArmN))) / (length(fwidth(ap)) + 1e-5);
          aEdge = smoothstep(16.0, 52.0, curv) * smoothstep(0.30, 0.7, nF + 0.15);
          float w = 1.0 - aCloth;
          vec3 grimeCol = vec3(0.32, 0.30, 0.29);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * grimeCol * 2.5, aGrime * (0.14 + 0.20 * nF) * w);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.60, 0.58), aEdge * 0.42 * w * (1.0 - aGrime * 0.4));
          diffuseColor.rgb += vec3(0.05) * aSc * w;
          diffuseColor.rgb *= 1.0 - 0.08 * aDent * w;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Metallic plates: clean brushed steel with subtle wear (no heavy black blotches)
        roughnessFactor = mix(clamp(roughnessFactor * 0.78, 0.22, 0.92), clamp(roughnessFactor * 1.08, 0.65, 1.0), aCloth);
        roughnessFactor = mix(clamp(roughnessFactor + (aNB - 0.5) * 0.18 + aGrime * 0.14 - aEdge * 0.22 - aSc * 0.16, 0.22, 0.96), roughnessFactor, aCloth);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(clamp(metalnessFactor * 1.15 + 0.14, 0.0, 0.95), metalnessFactor * 0.2, aCloth);
        metalnessFactor = mix(clamp(metalnessFactor - aGrime * 0.22 * (1.0 - aEdge), 0.0, 1.0), metalnessFactor, aCloth);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 dc = aDc0; float warm = smoothstep(0.5, 0.85, dc.r) * smoothstep(0.22, 0.5, dc.g) * (1.0 - smoothstep(0.18, 0.5, dc.b));
          totalEmissiveRadiance += vec3(1.0, 0.55, 0.12) * warm * 7.0; }`);
  };
  m.customProgramCacheKey = () => 'armor-worn-v2';
}

export function enemyMaterial(base: THREE.MeshStandardMaterial) {
  const m = base.clone(); m.color.setRGB(0.5, 0.6, 0.5); m.envMapIntensity = 0.7;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { vec3 dc = diffuseColor.rgb; float warm = smoothstep(0.5, 0.85, dc.r) * smoothstep(0.22, 0.5, dc.g) * (1.0 - smoothstep(0.18, 0.5, dc.b));
        totalEmissiveRadiance += vec3(1.0, 0.1, 0.05) * warm * 8.0; }`);
  };
  m.customProgramCacheKey = () => 'enemy-red';
  return m;
}

/** Build a weapon group with real LOD meshes from weapons.glb */
export function buildWeapon(a: Assets, name: 'Shotgun' | 'Sword' | 'Shell', lodOffset = 0): THREE.Group {
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const lod = new THREE.LOD(); body.add(lod);
  const dist = [0, 6.5, 16];
  for (let i = lodOffset; i < 3; i++) {
    const src = a.weapons.scene.getObjectByName(`${name}_LOD${i}`) as THREE.Mesh | undefined; if (!src) continue;
    const m = new THREE.Mesh(src.geometry, src.material); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    lod.addLevel(m, i === lodOffset ? 0 : dist[i]);
  }
  const s = name === 'Sword' ? SWORD_SCALE : name === 'Shotgun' ? SHOTGUN_SCALE : 1; body.scale.setScalar(s);
  const mat = (lod.levels[0].object as THREE.Mesh).material as THREE.MeshStandardMaterial; mat.envMapIntensity = 1.35;
  mat.normalScale.set(1.12, 1.12);
  g.userData.body = body; g.userData.lod = lod; g.userData.scale = s;
  return g;
}
