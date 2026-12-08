import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { asset, CHURCH, CREATURE_ALTAR, PEWS, Pew, ROOM } from './config';
import { chippedBoxGeo } from './envlib';
import { beamTexture, bloodSplatTexture, GlassKind, hash2, lancetShape, slabFloorTextures, stainedGlassTexture, woodTextures } from './proc';

// ---------------------------------------------------------------------------------------------
//  Abandoned gothic cathedral builder: nave, vault, columns, lancet windows with broken stained
//  glass, great doors, apse with red-lit triple window, fallen cross, ruined pews and blood splatters.
// ---------------------------------------------------------------------------------------------

const SPRING = 14, VAULT_R = 16, VAULT_CX = 2;
/** ogive (pointed arch) profile of the vault, half-width HX */
export const vaultY = (x: number) => { const ax = Math.abs(x); return SPRING + Math.sqrt(Math.max(0, VAULT_R * VAULT_R - (ax - VAULT_CX) * (ax - VAULT_CX))) * (1 - 0.0) - 0; };

class Merger {
  private parts = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; cast: boolean }>();
  add(key: string, mat: THREE.Material, geo: THREE.BufferGeometry, m?: THREE.Matrix4, cast = true) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone(); if (m) g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    let p = this.parts.get(key); if (!p) { p = { mat, geos: [], cast }; this.parts.set(key, p); } p.geos.push(g);
  }
  build(group: THREE.Group) { for (const p of this.parts.values()) { const mg = mergeGeometries(p.geos, false); if (!mg) continue; const m = new THREE.Mesh(mg, p.mat); m.castShadow = p.cast; m.receiveShadow = true; group.add(m); } }
}
const mat4 = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const scaleUV = (g: THREE.BufferGeometry, su: number, sv: number) => { const uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv); return g; };

export class Church {
  glassMats: THREE.MeshBasicMaterial[] = [];
  beams: THREE.ShaderMaterial[] = [];
  voidMats: THREE.MeshBasicMaterial[] = [];
  cloth: THREE.Mesh[] = [];
  door!: THREE.Group; doorHinge!: THREE.Group; clothBase = new Map<THREE.Mesh, Float32Array>();
  stoneMat: THREE.MeshStandardMaterial; woodMat: THREE.MeshStandardMaterial; floorMat: THREE.MeshStandardMaterial;

  constructor(group: THREE.Group, fxGroup: THREE.Group) {
    const HX = ROOM.halfX, HZ = ROOM.half, W = CHURCH.wallX;
    const tl = new THREE.TextureLoader();
    const loadTex = (file: string, srgb: boolean) => { const t = tl.load(asset(`textures/${file}`)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    const mkPBR = (prefix: string, rough: number, nrm: number, tint: number, envI = 0.5) => new THREE.MeshStandardMaterial({
      map: loadTex(`${prefix}_diff.jpg`, true), normalMap: loadTex(`${prefix}_nor.jpg`, false), normalScale: new THREE.Vector2(nrm, nrm),
      roughnessMap: loadTex(`${prefix}_rough.jpg`, false), roughness: rough, metalness: 0.04, color: tint, envMapIntensity: envI, side: THREE.DoubleSide,
    });
    const slab = slabFloorTextures(768, (HX * 2) / 6, (HZ * 2) / 6);
    this.floorMat = new THREE.MeshStandardMaterial({ map: slab.map, normalMap: slab.normal, normalScale: new THREE.Vector2(1.1, 1.1), roughnessMap: slab.rough, roughness: 1, metalness: 0.02, envMapIntensity: 0.7 });
    const wallMat = mkPBR('ruin_brick', 0.92, 1.5, 0x5e5853, 0.4);
    const stoneMat = this.stoneMat = mkPBR('cracked_stone', 0.9, 1.4, 0x6a6560, 0.45);
    const wood = woodTextures(512);
    const woodMat = this.woodMat = new THREE.MeshStandardMaterial({ map: wood.map, bumpMap: wood.bump, bumpScale: 2.0, roughness: 0.82, metalness: 0.02, envMapIntensity: 0.35 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1b1a1c, metalness: 0.85, roughness: 0.5, envMapIntensity: 0.8 });
    const M = new Merger();

    // ---------------- floor ----------------
    const floorGeo = new THREE.PlaneGeometry(HX * 2, HZ * 2); floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, this.floorMat); floor.receiveShadow = true; group.add(floor);

    // ---------------- walls (UV scaled in meters so brick scale stays constant) ----------------
    const brickTile = 3.2;
    const sideWall = (x: number, ry: number) => { const g = new THREE.PlaneGeometry(HZ * 2, SPRING + 1.2); scaleUV(g, (HZ * 2) / brickTile, (SPRING + 1.2) / brickTile); const m = new THREE.Mesh(g, wallMat); m.position.set(x, (SPRING + 1.2) / 2, 0); m.rotation.y = ry; m.receiveShadow = true; group.add(m); };
    sideWall(-W, Math.PI / 2); sideWall(W, -Math.PI / 2);
    // end walls with the pointed gable profile
    const gable = () => {
      const s = new THREE.Shape(); s.moveTo(-W, 0); s.lineTo(-W, SPRING);
      for (let i = 1; i <= 24; i++) { const x = -W + (W * i) / 24; s.lineTo(x, vaultY(x)); }
      for (let i = 1; i <= 24; i++) { const x = (W * i) / 24; s.lineTo(x, vaultY(x)); }
      s.lineTo(W, 0); s.lineTo(-W, 0); const g = new THREE.ShapeGeometry(s); scaleUV(g, 1 / brickTile, 1 / brickTile); return g;
    };
    for (const sz of [-1, 1]) { const m = new THREE.Mesh(gable(), wallMat); m.position.set(0, 0, sz * (HZ - 0.05)); m.rotation.y = sz > 0 ? Math.PI : 0; m.receiveShadow = true; group.add(m); }

    // ---------------- vault (double sided pointed barrel) + ribs ----------------
    {
      const nx = 56, nz = 8; const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
        const x = -W + (2 * W * i) / nx; const bump = Math.sin(x * 1.3 + j * 3.1) * 0.12; pos.push(x, vaultY(x) + bump, -HZ + (2 * HZ * j) / nz); uv.push(x / 4, (-HZ + (2 * HZ * j) / nz) / 4);
      }
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      const vm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 1, side: THREE.DoubleSide, map: (wallMat.map as THREE.Texture), normalMap: wallMat.normalMap, envMapIntensity: 0.3 })); vm.receiveShadow = true; group.add(vm);
      // transverse ribs & ridge
      const ribPts: THREE.Vector3[] = []; for (let i = 0; i <= 40; i++) { const x = -W + (2 * W * i) / 40; ribPts.push(new THREE.Vector3(x, vaultY(x) - 0.28, 0)); }
      const ribCurve = new THREE.CatmullRomCurve3(ribPts); const ribGeo = new THREE.TubeGeometry(ribCurve, 60, 0.42, 6, false);
      for (let z = -HZ + 4; z <= HZ - 3; z += 8) M.add('stone', stoneMat, ribGeo, mat4(0, 0, z), true);
      const ridge = new THREE.BoxGeometry(0.5, 0.5, HZ * 2); M.add('stone', stoneMat, ridge, mat4(0, vaultY(0) - 0.3, 0), false);
      // diagonal ribs per bay
      for (let z = -HZ + 8; z <= HZ - 8; z += 8) for (const sx of [-1, 1]) {
        const p: THREE.Vector3[] = []; for (let i = 0; i <= 16; i++) { const t = i / 16; const x = sx * W * (1 - t); p.push(new THREE.Vector3(x, vaultY(x) - 0.25 + 0.0, z - 4 + t * 8 * 1)); }
        M.add('stone', stoneMat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 30, 0.22, 5, false), undefined, false);
        const p2 = p.map((v) => new THREE.Vector3(v.x, v.y, 2 * z - v.z)); M.add('stone', stoneMat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p2), 30, 0.22, 5, false), undefined, false);
      }
    }

    // ---------------- pilasters, cornice, plinth along the walls ----------------
    for (let z = -24; z <= 24; z += 8) for (const sx of [-1, 1]) {
      const geo = chippedBoxGeo(1.3, SPRING - 0.5, 0.9, 2, 8, 2, 400 + z + sx * 3, 0.06, 0.12, 0.05);
      M.add('stone', stoneMat, geo, mat4(sx * (W - 0.35), (SPRING - 0.5) / 2 + 0.3, z)); // slightly proud of the wall
      M.add('stone', stoneMat, new THREE.BoxGeometry(1.7, 0.5, 1.3), mat4(sx * (W - 0.45), 0.25, z));
      M.add('stone', stoneMat, new THREE.BoxGeometry(1.6, 0.6, 1.2), mat4(sx * (W - 0.4), SPRING - 0.3, z));
    }
    for (const sx of [-1, 1]) { M.add('stone', stoneMat, new THREE.BoxGeometry(0.5, 0.8, HZ * 2), mat4(sx * (W - 0.22), 0.4, 0), false); M.add('stone', stoneMat, new THREE.BoxGeometry(0.7, 0.5, HZ * 2), mat4(sx * (W - 0.3), SPRING + 0.1, 0), false); }

    // ---------------- free-standing nave columns with pointed arcade arches ----------------
    const colPos = (CHURCH.colZ as number[]);
    for (const sx of [-1, 1]) for (const z of colPos) {
      const x = sx * CHURCH.colX; const seed = z * 3 + sx;
      M.add('stone', stoneMat, chippedBoxGeo(1.9, 0.7, 1.9, 3, 1, 3, 500 + seed, 0.1, 0.05, 0.05), mat4(x, 0.35, z));
      const sh = new THREE.CylinderGeometry(0.66, 0.78, 10.6, 14, 6); const p = sh.attributes.position as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const k = 1 + (hash2(Math.round(p.getY(i) * 3), Math.round(Math.atan2(p.getZ(i), p.getX(i)) * 4), seed) - 0.5) * 0.06; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } sh.computeVertexNormals();
      M.add('stone', stoneMat, sh, mat4(x, 5.9, z));
      for (let k = 0; k < 4; k++) { const a = (k / 4) * 6.283; M.add('stone', stoneMat, new THREE.CylinderGeometry(0.16, 0.16, 10.4, 6), mat4(x + Math.cos(a) * 0.74, 5.9, z + Math.sin(a) * 0.74)); }
      M.add('stone', stoneMat, new THREE.CylinderGeometry(1.1, 0.8, 1.0, 14), mat4(x, 11.6, z));
      M.add('stone', stoneMat, new THREE.BoxGeometry(1.7, 0.35, 1.7), mat4(x, 12.25, z));
      if (z < colPos[colPos.length - 1]) { // arch to the next column
        const pts: THREE.Vector3[] = []; for (let i = 0; i <= 18; i++) { const t = i / 18; const zz = z + t * 8; const dz = Math.abs(t - 0.5) * 2; pts.push(new THREE.Vector3(x, 12.4 + Math.sqrt(Math.max(0, 1 - dz * dz * 0.92)) * 3.6 - dz * 0.5, zz)); }
        const missing = hash2(Math.round(z), sx, 7) > 0.8; // one arch collapsed
        if (!missing) M.add('stone', stoneMat, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.36, 6, false), undefined, false);
      }
    }
    // fallen column drums & masonry rubble
    for (let i = 0; i < 16; i++) {
      const x = (hash2(i, 1, 21) - 0.5) * 24, z = -22 + hash2(i, 2, 21) * 40; if (Math.abs(x) < 1.8) continue;
      const g = chippedBoxGeo(0.35 + hash2(i, 3, 21) * 0.7, 0.2 + hash2(i, 4, 21) * 0.3, 0.3 + hash2(i, 5, 21) * 0.5, 2, 2, 2, 600 + i, 0.07, 0.1, 0.05);
      M.add('stone', stoneMat, g, mat4(x, 0.14, z, hash2(i, 6, 21) * 0.5, hash2(i, 7, 21) * 6.28, hash2(i, 8, 21) * 0.5));
    }
    {
      const drum = new THREE.CylinderGeometry(0.7, 0.72, 1.5, 12); M.add('stone', stoneMat, drum, mat4(-9.8, 0.66, -13.5, 0, 0, Math.PI / 2 - 0.1)); M.add('stone', stoneMat, drum, mat4(10, 0.6, 9.5, 0, 0.6, Math.PI / 2));
    }

    // ---------------- stained glass windows ----------------
    const kinds: GlassKind[] = ['mary', 'crucifix', 'saint', 'ornament'];
    const glassCache = new Map<string, THREE.Texture>();
    const getGlass = (k: GlassKind, w: number, h: number, seed: number, broken: number) => { const key = `${k}-${w}-${h}-${seed}`; let t = glassCache.get(key); if (!t) { t = stainedGlassTexture(k, w, h, seed, broken); glassCache.set(key, t); } return t; };
    const frameFor = (shape: THREE.Shape, w: number, h: number, depth: number, border: number): THREE.BufferGeometry => {
      const outer = lancetShape(w + border * 2, h + border * 1.25); const inner = lancetShape(w, h);
      const o = new THREE.Shape(outer.getPoints(1)); const hole = new THREE.Path(inner.getPoints(1).reverse()); o.holes.push(hole); void shape;
      const g = new THREE.ExtrudeGeometry(o, { depth, bevelEnabled: false, curveSegments: 1 }); g.translate(0, -0.0, 0); return g;
    };
    const addWindow = (cx: number, y0: number, wz: number, facing: 1 | -1 | 2 | -2, w: number, h: number, kind: GlassKind, seed: number, voidCol: number, brightness: number, tint: number, broken: number) => {
      // facing: ±1 => wall normal ±x (side walls), ±2 => wall normal ±z (end walls)
      const grp = new THREE.Group(); const sh = lancetShape(w, h);
      const gGeo = new THREE.ShapeGeometry(sh); { const p = gGeo.attributes.position as THREE.BufferAttribute, uv = gGeo.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + w / 2) / w, p.getY(i) / h); }
      const glassMat = new THREE.MeshBasicMaterial({ map: getGlass(kind, Math.round(w * 100), Math.round(h * 100), seed, broken), alphaTest: 0.5, side: THREE.DoubleSide, color: new THREE.Color(tint).multiplyScalar(brightness) });
      this.glassMats.push(glassMat);
      const glass = new THREE.Mesh(gGeo, glassMat); glass.position.z = 0.06; grp.add(glass);
      const vm = new THREE.MeshBasicMaterial({ color: voidCol, fog: false }); this.voidMats.push(vm);
      const vd = new THREE.Mesh(new THREE.ShapeGeometry(sh), vm); vd.position.z = 0.02; grp.add(vd);
      const fr = new THREE.Mesh(frameFor(sh, w, h, 0.5, 0.42), stoneMat); fr.position.z = -0.02; fr.castShadow = false; fr.receiveShadow = true; grp.add(fr);
      // iron mullions / transom bars
      const bar = (bw: number, bh: number, x: number, y: number) => { const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.12), ironMat); b.position.set(x, y, 0.13); grp.add(b); };
      bar(0.07, h - 0.866 * w, 0, (h - 0.866 * w) / 2); bar(w, 0.06, 0, h * 0.28); bar(w, 0.06, 0, h * 0.52);
      grp.position.set(facing === 2 || facing === -2 ? cx : wz, y0, facing === 2 || facing === -2 ? wz : cx);
      grp.rotation.y = facing === 1 ? Math.PI / 2 : facing === -1 ? -Math.PI / 2 : facing === 2 ? Math.PI : 0;
      group.add(grp);
    };
    // side windows
    const sideZ = [-20, -12, -4, 4, 12, 20];
    sideZ.forEach((z, i) => { for (const sx of [-1, 1]) addWindow(z, 3.4, sx * (W - 0.02), sx === -1 ? 1 : -1, 2.8, 9.9, kinds[(i + (sx > 0 ? 2 : 0)) % 4], i * 2 + (sx > 0 ? 1 : 0) + 1, 0x16203a, 0.62, 0xb4b8d8, 0.55 + (i % 3) * 0.12); });
    // apse: triple window glowing red
    addWindow(0, 4.6, HZ - 0.03, 2, 3.6, 13.4, 'crucifix', 31, 0xd2281a, 1.0, 0xffc0b0, 0.6);
    addWindow(-5.6, 4.6, HZ - 0.03, 2, 2.9, 10.8, 'mary', 33, 0xd2281a, 1.0, 0xffc0b0, 0.7);
    addWindow(5.6, 4.6, HZ - 0.03, 2, 2.9, 10.8, 'saint', 35, 0xd2281a, 1.0, 0xffc0b0, 0.7);
    // rose window above the entrance
    {
      const rt = getGlass('rose', 512, 512, 41, 0.75); const rm = new THREE.MeshBasicMaterial({ map: rt, alphaTest: 0.5, side: THREE.DoubleSide, color: new THREE.Color(0xb8bcd8).multiplyScalar(0.7) }); this.glassMats.push(rm);
      const r = new THREE.Mesh(new THREE.CircleGeometry(3.6, 48), rm); r.position.set(0, 19.2, -HZ + 0.1); r.rotation.y = 0; group.add(r);
      const vm = new THREE.MeshBasicMaterial({ color: 0x1a2744, fog: false }); this.voidMats.push(vm); const vd = new THREE.Mesh(new THREE.CircleGeometry(3.6, 48), vm); vd.position.set(0, 19.2, -HZ + 0.06); group.add(vd);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(3.75, 0.28, 8, 48), stoneMat); ring.position.set(0, 19.2, -HZ + 0.15); group.add(ring);
      for (let i = 0; i < 8; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 7.4, 0.14), ironMat); b.position.set(0, 19.2, -HZ + 0.18); b.rotation.z = (i / 8) * Math.PI; group.add(b); }
    }
    // apse arch moldings & tracery posts between the windows
    for (const sx of [-1, 1]) { M.add('stone', stoneMat, chippedBoxGeo(1.4, 18, 1.2, 2, 8, 2, 700 + sx, 0.06, 0.1, 0.05), mat4(sx * 2.9, 9, HZ - 0.6)); M.add('stone', stoneMat, chippedBoxGeo(1.6, 20, 1.3, 2, 8, 2, 710 + sx, 0.06, 0.1, 0.05), mat4(sx * 8.6, 10, HZ - 0.6)); }

    // ---------------- great door (entrance, behind the player spawn) ----------------
    {
      const dz = -HZ, dw = 7.4, dh = 12.8, leafH = dh - 0.866 * dw; // arch starts at leafH
      const dg = new THREE.Group(); dg.position.set(0, 0, dz);
      // exterior void: moonlit fog gradient
      const c = document.createElement('canvas'); c.width = 8; c.height = 256; const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#0c1424'); gr.addColorStop(0.6, '#2c3a56'); gr.addColorStop(1, '#6b7ea0'); g.fillStyle = gr; g.fillRect(0, 0, 8, 256);
      const ct = new THREE.CanvasTexture(c); ct.colorSpace = THREE.SRGBColorSpace;
      const outsideMat = new THREE.MeshBasicMaterial({ map: ct, fog: false }); this.voidMats.push(outsideMat);
      const out = new THREE.Mesh(new THREE.ShapeGeometry(lancetShape(dw, dh)), outsideMat); out.position.set(0, 0, 0.12); { const p = out.geometry.attributes.position as THREE.BufferAttribute, uv = out.geometry.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5, p.getY(i) / dh); } dg.add(out);
      // transom stained glass above the doors
      const tg = new THREE.ShapeGeometry(lancetShape(dw, dh, leafH)); { const p = tg.attributes.position as THREE.BufferAttribute, uv = tg.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + dw / 2) / dw, p.getY(i) / dh); }
      const tm = new THREE.MeshBasicMaterial({ map: getGlass('ornament', 296, 512, 77, 0.9), alphaTest: 0.5, side: THREE.DoubleSide, color: new THREE.Color(0xb0b4d0).multiplyScalar(0.6) }); this.glassMats.push(tm);
      const tr = new THREE.Mesh(tg, tm); tr.position.z = 0.2; dg.add(tr);
      // 3 nested archivolt moldings
      for (let k = 0; k < 3; k++) { const o = lancetShape(dw + 0.6 + k * 0.9, dh + 0.5 + k * 0.8); const sh = new THREE.Shape(o.getPoints(1)); sh.holes.push(new THREE.Path(lancetShape(dw + k * 0.9, dh + k * 0.55).getPoints(1).reverse())); const eg = new THREE.ExtrudeGeometry(sh, { depth: 0.45 + k * 0.12, bevelEnabled: false }); const m = new THREE.Mesh(eg, stoneMat); m.position.set(0, -0.02, -0.1 + (2 - k) * 0.1); m.receiveShadow = true; dg.add(m); }
      // left leaf: closed, barricaded & splintered
      const leafW = dw / 2 - 0.05;
      const mkLeaf = (seed: number) => { const lg = new THREE.Group(); const body = new THREE.Mesh(chippedBoxGeo(leafW, leafH, 0.28, 3, 8, 1, 800 + seed, 0.05, 0.1, 0.04), woodMat); body.position.set(0, leafH / 2, 0); body.castShadow = true; body.receiveShadow = true; lg.add(body);
        for (const y of [0.18, 0.5, 0.82]) { const st = new THREE.Mesh(new THREE.BoxGeometry(leafW * 0.96, 0.22, 0.06), ironMat); st.position.set(0, leafH * y, 0.17); lg.add(st); } return lg; };
      const left = mkLeaf(1); left.position.set(-dw / 4, 0, 0.35); dg.add(left);
      for (const [a, y] of [[0.5, 1.5], [-0.42, 3.4], [0.28, 5.0]] as const) { const pl = new THREE.Mesh(chippedBoxGeo(5.6, 0.34, 0.1, 6, 1, 1, 810 + y, 0.05, 0.08, 0.04), woodMat); pl.position.set(-dw / 4 + 0.2, y, 0.62); pl.rotation.z = a * 0.35; pl.castShadow = true; dg.add(pl); }
      // right leaf: torn off one hinge, swung half open into the nave
      const hinge = new THREE.Group(); hinge.position.set(dw / 2 - 0.05, 0, 0.35); const right = mkLeaf(2); right.position.set(-leafW / 2, 0, 0); hinge.add(right); hinge.rotation.set(0.0, 1.05, 0.0); right.rotation.z = -0.05; hinge.rotation.z = 0.02; dg.add(hinge); this.doorHinge = hinge;
      // ring handles + threshold + steps
      const ringG = new THREE.TorusGeometry(0.32, 0.05, 6, 16); const rg = new THREE.Mesh(ringG, ironMat); rg.position.set(0.5 - dw / 4 - 0.6, 2.0, 0.55); dg.add(rg);
      const th = new THREE.Mesh(chippedBoxGeo(dw + 1.2, 0.2, 1.6, 6, 1, 2, 820, 0.1, 0.05, 0.05), stoneMat); th.position.set(0, 0.1, 0.9); th.receiveShadow = true; dg.add(th);
      this.door = dg; group.add(dg);
      // fallen splinters at the entrance
      for (let i = 0; i < 9; i++) M.add('wood', woodMat, chippedBoxGeo(0.9 + hash2(i, 1, 55) * 1.6, 0.1, 0.18, 4, 1, 1, 830 + i, 0.05, 0.1, 0.03), mat4((hash2(i, 2, 55) - 0.5) * 6, 0.07, -HZ + 1.8 + hash2(i, 3, 55) * 3.2, 0.05, hash2(i, 4, 55) * 3.1, 0.12));
    }

    // ---------------- altar block (steps / balustrades / broken stones) ----------------
    // ---------- WEATHERED, CHIPPED & BROKEN TEMPLE ALTAR (no clean straight CG edges!) ----------
    {
      const A = CREATURE_ALTAR;
      const stepH = A.h / A.steps;
      for (let s = A.steps - 1; s >= 0; s--) {
        const pad = s * A.step;
        const yBot = (A.steps - 1 - s) * stepH;
        const tierGeo = chippedBoxGeo((A.rx + pad) * 2, stepH, (A.rz + pad) * 2, 18, 2, 18, 30 + s * 7, 0.14, 0.03, 0.09);
        const tier = new THREE.Mesh(tierGeo, stoneMat);
        tier.position.set(A.x + (hash2(s, 1, 51) - 0.5) * 0.08, yBot + stepH * 0.5, A.z + (hash2(s, 2, 51) - 0.5) * 0.08);
        tier.rotation.y = (hash2(s, 3, 51) - 0.5) * 0.018;
        tier.castShadow = true; tier.receiveShadow = true;
        group.add(tier);
      }

      // Chipped irregular front staircase slabs (some sunken, cracked, tilted or split!)
      const stairFrontZ = A.z - A.rz;
      for (let s = 1; s < A.steps; s++) {
        const yStep = (A.steps - s) * stepH;
        const zStep = stairFrontZ - (s - 0.5) * A.step;
        for (let k = -3; k <= 3; k++) {
          if (hash2(s, k + 15, 67) < 0.14) continue;
          const wSlab = 1.05 + hash2(s, k + 20, 67) * 0.25;
          const slabGeo = chippedBoxGeo(wSlab, stepH * 0.38, A.step + 0.16, 4, 2, 3, 100 + s * 11 + k, 0.075, 0.04, 0.05);
          const slab = new THREE.Mesh(slabGeo, stoneMat);
          slab.position.set(
            A.x + k * 1.24 + (hash2(s, k + 9, 44) - 0.5) * 0.10,
            yStep - 0.025 + (hash2(s, k + 4, 44) - 0.5) * 0.03,
            zStep + (hash2(s, k + 7, 44) - 0.5) * 0.08,
          );
          slab.rotation.set(
            (hash2(s, k + 1, 45) - 0.5) * 0.06,
            (hash2(s, k + 2, 44) - 0.5) * 0.08,
            (hash2(s, k + 3, 45) - 0.5) * 0.07,
          );
          slab.castShadow = true; slab.receiveShadow = true;
          group.add(slab);
        }
      }

      // Broken weathered side balustrades + uneven ruined corner monolith stumps + fallen stone chunks
      for (const sx of [-1, 1]) {
        const railGeo = chippedBoxGeo(0.72, A.h * 0.92, A.step * 3.3, 4, 4, 8, 70 + sx * 5, 0.12, 0.18, 0.08);
        const rail = new THREE.Mesh(railGeo, stoneMat);
        rail.position.set(A.x + sx * (A.rx - 0.12), A.h * 0.44, stairFrontZ - A.step * 1.45);
        rail.rotation.z = sx * 0.03;
        rail.castShadow = true; rail.receiveShadow = true;
        group.add(rail);
        for (const sz of [-1, 1]) {
          const hC = 0.75 + hash2(sx + 2, sz + 2, 83) * 0.95;
          const cpGeo = chippedBoxGeo(0.88, hC, 0.88, 4, 5, 4, 80 + sx * 3 + sz, 0.11, 0.28, 0.09);
          const cornerP = new THREE.Mesh(cpGeo, stoneMat);
          cornerP.position.set(A.x + sx * (A.rx - 0.45), A.h + hC * 0.48, A.z + sz * (A.rz - 0.45));
          cornerP.rotation.set((hash2(sx, sz, 84) - 0.5) * 0.08, sx * sz * 0.12, (hash2(sz, sx, 85) - 0.5) * 0.09);
          cornerP.castShadow = true; cornerP.receiveShadow = true;
          group.add(cornerP);
        }
      }
      for (let i = 0; i < 6; i++) {
        const rx = A.x + (hash2(i, 1, 99) - 0.5) * 8.2;
        const rz = stairFrontZ - A.step * 3.1 - hash2(i, 2, 99) * 1.1;
        const fg = chippedBoxGeo(0.55 + hash2(i, 3, 99) * 0.5, 0.22 + hash2(i, 4, 99) * 0.18, 0.45 + hash2(i, 5, 99) * 0.35, 3, 2, 3, 150 + i, 0.08, 0.08, 0.05);
        const fm = new THREE.Mesh(fg, stoneMat);
        fm.position.set(rx, 0.11, rz);
        fm.rotation.set((hash2(i, 6, 99) - 0.5) * 0.2, hash2(i, 7, 99) * 3.1, (hash2(i, 8, 99) - 0.5) * 0.2);
        fm.castShadow = true; fm.receiveShadow = true; group.add(fm);
      }

      // Dark blood pooling atop the altar & cascading down the front stairs onto the cavern floor
      const bloodAltMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(0x280607), roughness: 0.25, metalness: 0.08, clearcoat: 0.72, clearcoatRoughness: 0.24,
        transparent: true, opacity: 0.82, depthWrite: false, envMapIntensity: 0.85,
      });
      const topPool = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), bloodAltMat);
      topPool.rotation.x = -Math.PI / 2; topPool.scale.set(1.25, 1.05, 1);
      topPool.position.set(A.x, A.h + 0.009, A.z - 0.5); topPool.receiveShadow = true;
      group.add(topPool);
      for (const bx of [-1.4, -0.25, 1.15]) {
        for (let s = 0; s < A.steps; s++) {
          const yStep = (A.steps - s) * stepH;
          const zStep = stairFrontZ - s * A.step;
          const runT = new THREE.Mesh(new THREE.PlaneGeometry(0.75 + Math.abs(bx) * 0.15, A.step + 0.2), bloodAltMat);
          runT.rotation.x = -Math.PI / 2; runT.position.set(A.x + bx, yStep + 0.012, zStep - A.step * 0.45);
          group.add(runT);
        }
      }
    }

    // ---------------- giant fallen cross behind the altar ----------------
    {
      const cross = new THREE.Group(); const L = 11.5, Wd = 0.78, D = 0.62;
      const crossMat = woodMat.clone(); crossMat.color = new THREE.Color(0xb09a88); crossMat.emissive = new THREE.Color(0x2a0605); crossMat.emissiveIntensity = 1.0; crossMat.roughness = 0.7;
      const stem = new THREE.Mesh(chippedBoxGeo(Wd, L, D, 2, 14, 2, 900, 0.05, 0.45, 0.05), crossMat); stem.position.y = L / 2; cross.add(stem);
      const arm = new THREE.Mesh(chippedBoxGeo(6.6, Wd * 0.9, D * 0.9, 12, 2, 2, 901, 0.05, 0.3, 0.05), crossMat); arm.position.set(0.0, L * 0.72, 0.0); cross.add(arm);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.4, 0.1), woodMat); plate.position.set(0, L * 0.9, D / 2 + 0.06); cross.add(plate);
      for (const [nx, ny] of [[-2.7, L * 0.72], [2.7, L * 0.72], [0, L * 0.35]] as const) { const n = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.04, 0.5, 6), ironMat); n.rotation.x = Math.PI / 2; n.position.set(nx, ny, D / 2); cross.add(n); }
      // hanging tattered burial cloth
      const cg = new THREE.PlaneGeometry(1.8, 4.2, 6, 14); const cm = new THREE.MeshStandardMaterial({ color: 0x4a0d10, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.2 });
      const cl = new THREE.Mesh(cg, cm); cl.position.set(-1.7, L * 0.72 - 2.2, D / 2 + 0.08); cl.castShadow = true; cross.add(cl); this.cloth.push(cl); this.clothBase.set(cl, new Float32Array((cg.attributes.position as THREE.BufferAttribute).array));
      cross.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      cross.position.set(-2.4, 0, 25.4); cross.rotation.set(0.27, 0.0, 0.36); group.add(cross);
      // snapped arm lying across the rear steps
      const broken = new THREE.Mesh(chippedBoxGeo(3.4, 0.7, 0.56, 8, 2, 2, 905, 0.06, 0.35, 0.05), woodMat); broken.position.set(2.6, 0.5, 21.8); broken.rotation.set(0.1, 0.5, 0.15); broken.castShadow = true; group.add(broken);
    }

    // ---------------- iron chandeliers fallen / hanging from the vault ----------------
    for (const [x, z, ty] of [[-3, -6, 0], [3.2, 6, 0.25]] as const) {
      const ch = new THREE.Group(); const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.07, 6, 20), ironMat); ring.rotation.x = Math.PI / 2 + ty; ch.add(ring);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; const cdl = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 6), new THREE.MeshStandardMaterial({ color: 0xcfc6ad, roughness: 0.9 })); cdl.position.set(Math.cos(a), 0.15, Math.sin(a)); ch.add(cdl); }
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 8, 5), ironMat); chain.position.y = 4; ch.add(chain); ch.position.set(x, 11, z); group.add(ch);
    }

    // ---------------- ruined pews ----------------
    this.buildPews(group, woodMat);

    // ---------------- blood: big splatters, drag marks, wall sprays ----------------
    this.buildBlood(group);
    this.buildBeams(fxGroup);
    M.build(group);
  }

  private buildPews(group: THREE.Group, woodMat: THREE.Material) {
    const box = (geos: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, chip = 0.02, brk = 0, seed = 1) => {
      const g = chippedBoxGeo(w, h, d, Math.max(1, Math.round(w * 2)), 1, 2, seed, chip, brk, 0.015); g.applyMatrix4(mat4(x, y, z, rx, ry, rz)); const ng = g.toNonIndexed(); ng.deleteAttribute('uv1' as any); geos.push(ng);
    };
    const build = (p: Pew) => {
      const G: THREE.BufferGeometry[] = []; const L = p.len, s = p.seed; const rr = (k: number) => hash2(s, k, 3);
      const intact = (side = 0) => { // side: -1/+1 => that end is collapsed
        box(G, L, 0.07, 0.5, 0, 0.5, 0, 0, 0, side ? 0.0 : 0, 0.02, 0.08, s);
        box(G, L, 0.7, 0.07, 0, 0.9, -0.24, -0.06, 0, 0, 0.02, 0.18, s + 1);
        for (const e of [-1, 1]) { if (side === e) continue; box(G, 0.1, 1.05, 0.62, e * (L / 2 - 0.05), 0.52, -0.05, 0, 0, 0, 0.03, 0.2, s + 2 + e); }
        box(G, L - 0.3, 0.1, 0.3, 0, 0.12, 0.38, 0, 0, 0, 0.02, 0.05, s + 4);
      };
      if (p.state === 0) { intact(); }
      else if (p.state === 1) { const e = rr(1) > 0.5 ? 1 : -1; box(G, L * 0.97, 0.07, 0.5, -e * 0.08, 0.38, 0.0, 0, 0, e * 0.34, 0.02, 0.12, s); box(G, L, 0.7, 0.07, 0, 0.82, -0.24, -0.1, 0, -e * 0.07, 0.02, 0.28, s + 1); box(G, 0.1, 1.05, 0.62, -e * (L / 2 - 0.05), 0.52, -0.05, 0, 0, 0, 0.03, 0.2, s + 2); box(G, 0.1, 0.5, 0.62, e * (L / 2 - 0.05), 0.1, 0.1, 0.1, 0.3, 1.2, 0.03, 0.2, s + 3); }
      else if (p.state === 2) { box(G, L * 0.52, 0.07, 0.5, -L * 0.24, 0.42, 0, 0, 0, 0.16, 0.02, 0.2, s); box(G, L * 0.44, 0.07, 0.5, L * 0.27, 0.22, 0.04, 0, 0.08, -0.45, 0.02, 0.25, s + 1); box(G, L * 0.5, 0.7, 0.07, -L * 0.25, 0.9, -0.24, -0.08, 0, 0.1, 0.02, 0.3, s + 2); box(G, 1.2, 0.5, 0.07, L * 0.15, 0.1, -0.2, 1.4, 0.3, 0.3, 0.02, 0.2, s + 5); box(G, 0.1, 1.05, 0.62, -(L / 2 - 0.05), 0.52, -0.05, 0, 0, 0.04, 0.03, 0.2, s + 3); }
      else if (p.state === 3) { intact(); const gg = mergeGeometries(G, false)!; gg.applyMatrix4(mat4(0, 0.5, 0, 0, 0, p.side * (1.45 + rr(2) * 0.12))); return gg; }
      else { for (let k = 0; k < 9; k++) box(G, 0.5 + rr(k) * 1.6, 0.06 + rr(k + 9) * 0.05, 0.1 + rr(k + 18) * 0.35, (rr(k + 27) - 0.5) * L, 0.06 + (k % 3) * 0.04, (rr(k + 36) - 0.5) * 1.1, rr(k + 40) * 0.5, rr(k + 45) * 3.1, rr(k + 50) * 0.5, 0.02, 0.2, s + k); box(G, 0.1, 1.0, 0.6, L / 2 - 0.05, 0.5, 0, 0.0, 0, 0.08, 0.03, 0.4, s + 77); }
      return mergeGeometries(G, false)!;
    };
    for (const p of PEWS) {
      const g = build(p); if (!g) continue;
      const m = new THREE.Mesh(g, woodMat); m.position.set(p.x, 0, p.z); m.rotation.y = (hash2(p.seed, 5, 9) - 0.5) * 0.12 + (p.state >= 3 ? (hash2(p.seed, 6, 9) - 0.5) * 0.6 : 0); m.castShadow = true; m.receiveShadow = true; group.add(m);
    }
  }

  private buildBlood(group: THREE.Group) {
    const texs = [1, 2, 3, 4, 5].map((s) => bloodSplatTexture(s, 512));
    const mats = texs.map((t) => new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.22, metalness: 0.05, emissive: new THREE.Color(0x120001), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMapIntensity: 1.2 }));
    const floorSplat = (x: number, z: number, size: number, rot: number, k: number, sx = 1, sz = 1) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(size * sx, size * sz), mats[k % mats.length]); m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(x, 0.012 + (k % 5) * 0.0008, z); m.receiveShadow = true; m.renderOrder = 2; group.add(m); };
    // BIG blood clumps
    const big: [number, number, number][] = [[0, 8.2, 8.5], [-6.5, -2, 6.2], [5.4, -9.5, 7.2], [0.5, -21, 7.8], [-3, -26.2, 5.4], [-8.5, 9, 6.0], [8.2, 8, 5.6], [-1, -13.5, 6.6], [3.2, 1, 5.2], [-12, -22, 5.6], [-9, 17, 6.8], [9.5, 19, 6.2], [-3.2, 22, 5.0], [3.0, 23, 4.6], [10, -16, 4.4], [-10.8, -9.5, 5.0]];
    big.forEach(([x, z, s], i) => floorSplat(x, z, s, hash2(i, 1, 5) * 6.28, i));
    // medium splatters across the nave
    for (let i = 0; i < 36; i++) { const x = (hash2(i, 2, 71) - 0.5) * 25, z = -26 + hash2(i, 3, 71) * 52; floorSplat(x, z, 1.8 + hash2(i, 4, 71) * 3.2, hash2(i, 5, 71) * 6.28, i + 3); }
    // drag marks along the aisle (elongated)
    for (let i = 0; i < 7; i++) floorSplat(0.3 + Math.sin(i * 1.3) * 0.5, -25 + i * 4.2, 5.0, Math.PI / 2 + (hash2(i, 9, 3) - 0.5) * 0.2, i + 1, 1.0, 0.42);
    // wall sprays + column splashes
    const wallSplat = (x: number, y: number, z: number, ry: number, size: number, k: number) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mats[k % mats.length]); m.position.set(x, y, z); m.rotation.y = ry; m.renderOrder = 2; group.add(m); };
    for (let i = 0; i < 14; i++) { const z = -26 + hash2(i, 1, 81) * 52; const sx = i % 2 ? 1 : -1; wallSplat(sx * (CHURCH.wallX - 0.42), 1.4 + hash2(i, 2, 81) * 3, z, sx > 0 ? -Math.PI / 2 : Math.PI / 2, 3 + hash2(i, 3, 81) * 3.4, i); }
    for (const z of CHURCH.colZ) for (const sx of [-1, 1]) { if (hash2(z, sx, 84) > 0.55) continue; const x = sx * CHURCH.colX; wallSplat(x - sx * 0.82, 1.3, z + (hash2(z, sx, 85) - 0.5), sx > 0 ? -Math.PI / 2 : Math.PI / 2, 2.4, z + 9); }
    wallSplat(0, 3, CHURCH.apseZ - 0.4, Math.PI, 7, 2); wallSplat(-7.5, 2.4, CHURCH.apseZ - 0.4, Math.PI, 4.6, 4); wallSplat(7.5, 2.8, CHURCH.apseZ - 0.4, Math.PI, 5, 0);
    wallSplat(-3, 2.4, -CHURCH.apseZ + 0.4, 0, 5, 3); wallSplat(3.5, 2, -CHURCH.apseZ + 0.4, 0, 4.2, 1);
  }

  private buildBeams(fxGroup: THREE.Group) {
    const tex = beamTexture();
    const mk = (color: number, intensity: number) => { const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, uniforms: { uMap: { value: tex }, uCol: { value: new THREE.Color(color) }, uI: { value: intensity }, uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D uMap; uniform vec3 uCol; uniform float uI; uniform float uT; float h(float x){return fract(sin(x*91.3)*43758.5);} void main(){ vec4 t = texture2D(uMap, vUv); float dust = 0.78 + 0.22 * sin(vUv.y * 34.0 - uT * 0.35 + sin(vUv.x * 9.0 + uT * 0.2) * 2.0); float flick = 0.92 + 0.08 * sin(uT * 1.7 + vUv.x * 6.0); float a = t.a * uI * dust * flick; gl_FragColor = vec4(uCol * a, a); }' }); this.beams.push(m); return m; };
    // beam quad from (x0,y0,z0) to (x1,y1,z1) with width, two crossed planes
    const beam = (a: THREE.Vector3, b: THREE.Vector3, width: number, mat: THREE.ShaderMaterial) => {
      const dir = b.clone().sub(a); const len = dir.length(); dir.normalize();
      for (let k = 0; k < 2; k++) { const g = new THREE.PlaneGeometry(width, len); const m = new THREE.Mesh(g, mat); m.position.copy(a).addScaledVector(dir, len / 2); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().negate()); m.rotateY(k * Math.PI / 2); m.frustumCulled = false; m.renderOrder = 6; fxGroup.add(m); }
    };
    const red = mk(0xff2a18, 0.17), redS = mk(0xff3a20, 0.12), cold = mk(0x7f9ccf, 0.1);
    const Zs = CHURCH.apseZ;
    // apse red rays slanting into the nave
    beam(new THREE.Vector3(0, 12, Zs - 0.5), new THREE.Vector3(0.4, 0.0, 12.0), 5.0, red);
    beam(new THREE.Vector3(-5.6, 10, Zs - 0.5), new THREE.Vector3(-3.4, 0.0, 14.5), 3.4, redS);
    beam(new THREE.Vector3(5.6, 10, Zs - 0.5), new THREE.Vector3(3.6, 0.0, 14.5), 3.4, redS);
    // pale moonlight through side windows
    for (const z of [-20, -4, 12]) { beam(new THREE.Vector3(-CHURCH.wallX + 0.4, 11, z), new THREE.Vector3(-4.2, 0.0, z + 5), 2.6, cold); beam(new THREE.Vector3(CHURCH.wallX - 0.4, 11, z + 4), new THREE.Vector3(4.6, 0.0, z + 9), 2.6, cold); }
    // cold light leaking in through the half-open great door
    beam(new THREE.Vector3(1.5, 6.0, -ROOM.half + 0.8), new THREE.Vector3(1.0, 0.0, -20.0), 3.6, cold);
  }

  update(t: number) {
    for (const b of this.beams) b.uniforms.uT.value = t;
    for (const cl of this.cloth) { const g = cl.geometry.attributes.position as THREE.BufferAttribute; const base = this.clothBase.get(cl)!; for (let i = 0; i < g.count; i++) { const y = base[i * 3 + 1]; const k = (2.1 - y) / 4.2; g.setZ(i, Math.sin(t * 1.1 + y * 1.3 + base[i * 3] * 2) * 0.16 * Math.max(0, k)); } g.needsUpdate = true; }
    if (this.doorHinge) this.doorHinge.rotation.y = 1.05 + Math.sin(t * 0.37) * 0.018 + Math.sin(t * 0.9) * 0.006;
  }
}

