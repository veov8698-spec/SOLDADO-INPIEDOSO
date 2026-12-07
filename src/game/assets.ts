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

/** Upgrade creature flesh material with wet slimy mucus clearcoat, dripping specular sheen & organic sub-dermal crawling skin motion! */
export function tuneCreature(src: THREE.MeshStandardMaterial, maxAniso = 16): THREE.MeshPhysicalMaterial {
  for (const t of [src.map, src.normalMap, src.metalnessMap, src.roughnessMap]) {
    if (t) { t.anisotropy = maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; }
  }
  const m = new THREE.MeshPhysicalMaterial({
    name: 'Creature_WetFlesh',
    map: src.map,
    normalMap: src.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    color: new THREE.Color(0.92, 0.88, 0.86),
    roughness: 0.42,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.085,
    ior: 1.46,
    reflectivity: 0.9,
    envMapIntensity: 1.85,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = creatureUniforms.uTime;
    sh.uniforms.uProx = creatureUniforms.uProx;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uProx;
        varying vec3 vCreatLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCreatLocal = position;
        // Organic crawling sub-dermal peristalsis & wet muscle tremor (zeroed near grounded feet y < 0.22m!)
        float moveMask = smoothstep(0.22, 0.72, position.y);
        float w1 = sin(position.y * 8.5 - uTime * 2.4 + position.z * 5.2);
        float w2 = sin(position.x * 11.0 + position.z * 9.0 + uTime * 3.8);
        float pulse = sin(uTime * 1.45) * 0.5 + 0.5;
        float crawl = (w1 * 0.65 + w2 * 0.35) * (0.0085 + 0.0045 * pulse + 0.004 * uProx) * moveMask;
        transformed += objectNormal * crawl;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uProx;
        varying vec3 vCreatLocal;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Glistening dripping mucus/slime film flowing slowly downward across the creature's wet skin!
        float drip1 = sin(vCreatLocal.x * 18.0 + sin(vCreatLocal.y * 6.0 + uTime * 0.5) * 2.0) * 0.5 + 0.5;
        float drip2 = sin(vCreatLocal.y * 14.0 + uTime * 1.35 + vCreatLocal.z * 9.0) * 0.5 + 0.5;
        float wetStreak = smoothstep(0.22, 0.85, drip1 * 0.55 + drip2 * 0.45);
        roughnessFactor = clamp(mix(roughnessFactor * 0.46, 0.09, wetStreak), 0.07, 0.48);`)
      .replace('#include <clearcoat_roughness_fragment>', `#include <clearcoat_roughness_fragment>
        float slimeGlint = sin(vCreatLocal.y * 16.0 + uTime * 1.65 + vCreatLocal.x * 12.0) * 0.5 + 0.5;
        clearcoatRoughnessFactor = clamp(mix(0.05, 0.19, slimeGlint), 0.04, 0.22);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Subtle eerie warm organic vein/gullet pulse deep in dark crevices (intensifies as player gets close)
        float vPulse = 0.5 + 0.5 * sin(uTime * 2.1 + vCreatLocal.z * 4.5 - vCreatLocal.y * 3.0);
        float fleshy = smoothstep(0.08, 0.35, diffuseColor.r - diffuseColor.b * 0.7);
        totalEmissiveRadiance += vec3(0.38, 0.04, 0.02) * fleshy * (0.05 + 0.14 * vPulse) * (0.45 + 0.55 * uProx);`);
  };
  m.customProgramCacheKey = () => 'creature-wet-slime-v1';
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
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Give metallic armor plates a subtle polished steel sheen (leave crimson cloth matte)
        float isCloth = smoothstep(0.18, 0.45, diffuseColor.r - max(diffuseColor.g, diffuseColor.b));
        roughnessFactor = mix(clamp(roughnessFactor * 0.78, 0.22, 0.92), clamp(roughnessFactor * 1.08, 0.65, 1.0), isCloth);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        float isClothM = smoothstep(0.18, 0.45, diffuseColor.r - max(diffuseColor.g, diffuseColor.b));
        metalnessFactor = mix(clamp(metalnessFactor * 1.15 + 0.14, 0.0, 0.95), metalnessFactor * 0.2, isClothM);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 dc = diffuseColor.rgb; float warm = smoothstep(0.5, 0.85, dc.r) * smoothstep(0.22, 0.5, dc.g) * (1.0 - smoothstep(0.18, 0.5, dc.b));
          totalEmissiveRadiance += vec3(1.0, 0.55, 0.12) * warm * 7.0; }`);
  };
  m.customProgramCacheKey = () => 'armor-amber-steel';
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
