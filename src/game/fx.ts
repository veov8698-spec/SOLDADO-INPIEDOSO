import * as THREE from 'three';

// ---------- Instanced billboard particles (single draw call per blend mode) ----------
export class Particles {
  mesh: THREE.Mesh;
  n: number;
  pos: Float32Array; vel: Float32Array; life: Float32Array; maxLife: Float32Array;
  size: Float32Array; grow: Float32Array; alpha0: Float32Array; drag: Float32Array; grav: Float32Array;
  rot: Float32Array; spin: Float32Array; col: Float32Array; stretch: Float32Array;
  aPos: THREE.InstancedBufferAttribute; aSize: THREE.InstancedBufferAttribute; aAlpha: THREE.InstancedBufferAttribute;
  aCol: THREE.InstancedBufferAttribute; aRot: THREE.InstancedBufferAttribute; aVel: THREE.InstancedBufferAttribute;
  head = 0;
  constructor(n: number, additive: boolean, public floorY = 0.02) {
    this.n = n;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = n;
    const mk = (s: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * s), s).setUsage(THREE.DynamicDrawUsage);
    this.aPos = mk(3); this.aSize = mk(1); this.aAlpha = mk(1); this.aCol = mk(3); this.aRot = mk(1); this.aVel = mk(3);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iSize', this.aSize); g.setAttribute('iAlpha', this.aAlpha);
    g.setAttribute('iCol', this.aCol); g.setAttribute('iRot', this.aRot); g.setAttribute('iVel', this.aVel);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {},
      vertexShader: `
        attribute vec3 iPos; attribute float iSize; attribute float iAlpha; attribute vec3 iCol; attribute float iRot; attribute vec3 iVel;
        varying vec2 vUv; varying float vA; varying vec3 vC; varying float vR;
        void main(){
          vUv = position.xy; vA = iAlpha; vC = iCol; vR = iRot;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          float c = cos(iRot), s = sin(iRot);
          vec2 q = mat2(c, -s, s, c) * position.xy;
          mv.xy += q * iSize;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec2 vUv; varying float vA; varying vec3 vC; varying float vR;
        float wnoise(vec2 p){
          return sin(p.x*3.7 + sin(p.y*2.9))*0.5 + sin(p.y*5.3 - cos(p.x*4.1))*0.3 + sin((p.x+p.y)*7.1)*0.2;
        }
        void main(){
          float d = length(vUv);
          float n = wnoise(vUv * 2.2 + vec2(vR * 1.7, -vR * 1.3)) * 0.16;
          float n2 = wnoise(vUv * 4.5 - vec2(vR * 2.3, vR * 1.1)) * 0.08;
          float a = smoothstep(0.96, 0.04, d + n + n2);
          a = pow(a, 2.15);
          // soft realistic diffuse vapor shading without hard sprite borders
          vec3 col = vC * (0.88 + 0.16 * (vUv.y * 0.5 + 0.5) + n * 0.15);
          gl_FragColor = vec4(col, a * vA);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 11 : 10;
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n); this.maxLife = new Float32Array(n).fill(1);
    this.size = new Float32Array(n); this.grow = new Float32Array(n); this.alpha0 = new Float32Array(n);
    this.drag = new Float32Array(n); this.grav = new Float32Array(n); this.rot = new Float32Array(n);
    this.spin = new Float32Array(n); this.col = new Float32Array(n * 3); this.stretch = new Float32Array(n);
    this.life.fill(0);
  }
  spawn(p: THREE.Vector3, v: THREE.Vector3, size: number, life: number, color: THREE.ColorRepresentation, alpha = 1, grow = 0, drag = 1, grav = 0) {
    const i = this.head; this.head = (this.head + 1) % this.n;
    this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x; this.vel[i * 3 + 1] = v.y; this.vel[i * 3 + 2] = v.z;
    this.life[i] = life; this.maxLife[i] = life; this.size[i] = size; this.grow[i] = grow; this.alpha0[i] = alpha;
    this.drag[i] = drag; this.grav[i] = grav; this.rot[i] = Math.random() * 6.28; this.spin[i] = (Math.random() - 0.5) * 1.6;
    const c = new THREE.Color(color); this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
  }
  update(dt: number) {
    const A = this.aPos.array as Float32Array, S = this.aSize.array as Float32Array, AL = this.aAlpha.array as Float32Array;
    const C = this.aCol.array as Float32Array, R = this.aRot.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { S[i] = 0; AL[i] = 0; continue; }
      this.life[i] -= dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt; this.vel[i * 3 + 2] *= k;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.grav[i] > 0 && this.pos[i * 3 + 1] < this.floorY) { this.pos[i * 3 + 1] = this.floorY; this.vel[i * 3 + 1] *= -0.35; this.vel[i * 3] *= 0.6; this.vel[i * 3 + 2] *= 0.6; }
      this.rot[i] += this.spin[i] * dt;
      A[i * 3] = this.pos[i * 3]; A[i * 3 + 1] = this.pos[i * 3 + 1]; A[i * 3 + 2] = this.pos[i * 3 + 2];
      S[i] = this.size[i] + this.grow[i] * t;
      AL[i] = this.alpha0[i] * Math.min(1, (1 - t) * 1.6) * Math.min(1, t * 14 + 0.25);
      C[i * 3] = this.col[i * 3]; C[i * 3 + 1] = this.col[i * 3 + 1]; C[i * 3 + 2] = this.col[i * 3 + 2];
      R[i] = this.rot[i];
    }
    this.aPos.needsUpdate = true; this.aSize.needsUpdate = true; this.aAlpha.needsUpdate = true; this.aCol.needsUpdate = true; this.aRot.needsUpdate = true;
  }
}

function radialTex(inner: string, outer: string, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); return t;
}

// ---------- Effects manager ----------
export class FX {
  group = new THREE.Group();
  smoke = new Particles(680, false);
  glow = new Particles(300, true);
  flashLight = new THREE.PointLight(0xff9a45, 0, 26, 2);
  hitLight = new THREE.PointLight(0xffc27a, 0, 10, 2);
  emberLight = new THREE.PointLight(0xff5a1a, 0, 9, 2);
  flashT = 0; hitT = 0; emberT = 0;
  /** thermal haze intensity (0..1) + world anchor read by the post-process heat-distortion pass */
  heat = 0; heatPos = new THREE.Vector3();
  decals: THREE.Mesh[] = []; decalHead = 0;
  bootDecals: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; maxAge: number; baseOp: number }[] = []; bootHead = 0;
  ripples: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number; dur: number; maxScale: number }[] = []; rippleHead = 0;
  shells: { m: THREE.Object3D; v: THREE.Vector3; w: THREE.Vector3; life: number; bounces: number; grav: number }[] = [];
  onShellBounce: (() => void) | null = null;
  private shockMesh: THREE.Mesh;
  private shockMat: THREE.ShaderMaterial;
  private shockT = 1;
  private tracers: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; a: THREE.Vector3; b: THREE.Vector3; age: number; dur: number }[] = [];
  private tracerHead = 0;
  private smokeAccum = 0;
  private visorSteamAcc = 0;
  private chestSteamAcc = 0;
  private creatureBreathAcc = 0;
  constructor(scene: THREE.Scene, shellProto: THREE.Object3D | null) {
    this.group.add(this.smoke.mesh, this.glow.mesh);
    // 3D Volumetric muzzle blast shockwave ring
    this.shockMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uT: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        varying vec2 vUv; uniform float uT;
        void main(){
          float r = length(vUv);
          float ring = exp(-pow((r - 0.78) / 0.14, 2.0));
          float inner = exp(-pow((r - 0.45) / 0.18, 2.0)) * 0.45;
          float a = (ring + inner) * pow(1.0 - clamp(uT, 0.0, 1.0), 1.8) * 0.65;
          vec3 col = mix(vec3(1.0, 0.72, 0.35), vec3(0.85, 0.9, 1.0), uT);
          gl_FragColor = vec4(col * a, a);
        }`,
    });
    this.shockMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shockMat);
    this.shockMesh.visible = false; this.shockMesh.frustumCulled = false; this.shockMesh.renderOrder = 12;
    this.group.add(this.shockMesh);
    scene.add(this.group, this.flashLight, this.hitLight, this.emberLight);
    const dtex = radialTex('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)');
    const dm = new THREE.MeshBasicMaterial({ map: dtex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x111111 });
    const dg = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(dg, dm); m.visible = false; scene.add(m); this.decals.push(m); }

    // Procedural tactical boot-sole bloody footprint decals (heel + lugged forefoot)
    const bCvs = document.createElement('canvas'); bCvs.width = 128; bCvs.height = 256;
    const bCtx = bCvs.getContext('2d')!;
    bCtx.clearRect(0, 0, 128, 256);
    const drawSolePart = (cx: number, cy: number, rx: number, ry: number, lugs: number) => {
      const g = bCtx.createRadialGradient(cx, cy, 4, cx, cy, ry * 1.15);
      g.addColorStop(0, 'rgba(92,8,8,0.92)'); g.addColorStop(0.68, 'rgba(65,4,6,0.75)'); g.addColorStop(1, 'rgba(35,2,4,0)');
      bCtx.fillStyle = g;
      bCtx.beginPath(); bCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); bCtx.fill();
      bCtx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < lugs; i++) {
        const y = cy - ry * 0.72 + (i / Math.max(1, lugs - 1)) * ry * 1.44;
        bCtx.fillStyle = 'rgba(0,0,0,0.48)';
        bCtx.fillRect(cx - rx * 0.92, y - 3, rx * 1.84, 5);
      }
      bCtx.globalCompositeOperation = 'source-over';
    };
    drawSolePart(64, 78, 34, 58, 5);
    drawSolePart(64, 194, 28, 36, 3);
    // Subtle blood smear droplets around heel/toe
    for (let i = 0; i < 12; i++) {
      bCtx.fillStyle = 'rgba(80,6,8,0.48)';
      bCtx.beginPath();
      bCtx.arc(28 + Math.random() * 72, 24 + Math.random() * 208, 2 + Math.random() * 4.5, 0, Math.PI * 2);
      bCtx.fill();
    }
    const bootTex = new THREE.CanvasTexture(bCvs);
    bootTex.colorSpace = THREE.SRGBColorSpace;
    const bootGeo = new THREE.PlaneGeometry(0.18, 0.36);
    bootGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: bootTex, transparent: true, opacity: 0.78, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, color: 0xffffff });
      const m = new THREE.Mesh(bootGeo, mat);
      m.visible = false; m.renderOrder = 3;
      scene.add(m);
      this.bootDecals.push({ m, mat, age: 0, maxAge: 20, baseOp: 0.78 });
    }

    // Expanding liquid blood ripples when boots splash into blood stream or pools
    const rCvs = document.createElement('canvas'); rCvs.width = 128; rCvs.height = 128;
    const rCtx = rCvs.getContext('2d')!;
    const rg = rCtx.createRadialGradient(64, 64, 26, 64, 64, 62);
    rg.addColorStop(0.0, 'rgba(0,0,0,0)');
    rg.addColorStop(0.65, 'rgba(185,28,24,0.0)');
    rg.addColorStop(0.82, 'rgba(215,52,42,0.88)');
    rg.addColorStop(0.92, 'rgba(255,140,120,0.45)');
    rg.addColorStop(1.0, 'rgba(0,0,0,0)');
    rCtx.fillStyle = rg; rCtx.fillRect(0, 0, 128, 128);
    const ripTex = new THREE.CanvasTexture(rCvs);
    const ripGeo = new THREE.PlaneGeometry(1, 1); ripGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: ripTex, transparent: true, opacity: 0.65, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -6 });
      const m = new THREE.Mesh(ripGeo, mat); m.visible = false; m.renderOrder = 5;
      scene.add(m);
      this.ripples.push({ m, mat, age: 1, dur: 0.85, maxScale: 0.9 });
    }

    if (shellProto) for (let i = 0; i < 12; i++) {
      const m = shellProto.clone(); m.visible = false; m.scale.setScalar(2.45); scene.add(m);
      this.shells.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0, bounces: 0, grav: 12 });
    }
    // High-velocity visible pellet trajectory streaks (stretched glowing bolt along shot path!)
    const trGeo = new THREE.CylinderGeometry(0.008, 0.016, 1, 5, 1, true);
    trGeo.translate(0, 0.5, 0); trGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 20; i++) {
      const tMat = new THREE.MeshBasicMaterial({ color: 0xffd699, transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending });
      const tm = new THREE.Mesh(trGeo, tMat);
      tm.visible = false; tm.frustumCulled = false; tm.renderOrder = 12;
      this.group.add(tm);
      this.tracers.push({ m: tm, mat: tMat, a: new THREE.Vector3(), b: new THREE.Vector3(), age: 1, dur: 0.14 });
    }
  }
  /** Visible pellet trajectory bolt + tight local smoke trail that follows the shot path briefly & dissipates near the barrel */
  shotTracer(start: THREE.Vector3, end: THREE.Vector3, idx: number) {
    const tr = this.tracers[this.tracerHead]; this.tracerHead = (this.tracerHead + 1) % this.tracers.length;
    tr.a.copy(start); tr.b.copy(end);
    tr.age = 0; tr.dur = 0.11 + Math.random() * 0.05;
    tr.m.visible = true;
    // Soft wispy smoke ribbon following the first ~2.6m of the pellet path, high-drag so smoke stays local & fades out fast!
    if (idx % 2 === 0) {
      const dir = end.clone().sub(start);
      const maxLen = Math.min(dir.length(), 2.8);
      if (maxLen > 0.25) {
        dir.normalize();
        const v = new THREE.Vector3();
        for (let k = 0; k < 4; k++) {
          const d = 0.28 + (k / 3) * (maxLen - 0.35) + Math.random() * 0.2;
          const p = start.clone().addScaledVector(dir, d);
          v.copy(dir).multiplyScalar(0.55 + Math.random() * 0.65).add(new THREE.Vector3(this.r(0.28), 0.18 + Math.random() * 0.25, this.r(0.28)));
          this.smoke.spawn(p, v, 0.045 + k * 0.018, 0.52 + Math.random() * 0.32, k === 0 ? 0x6b635b : 0x524f4c, 0.095 - k * 0.015, 0.22, 3.8, -0.14);
        }
      }
    }
  }
  r(a: number) { return (Math.random() - 0.5) * a; }
  muzzleFlash(p: THREE.Vector3, d: THREE.Vector3) {
    // Every shot is unique: random intensity / length / petal count / duration (never a repeated sprite!)
    const R = Math.random, I = 0.78 + R() * 0.55, Ln = 0.8 + R() * 0.7, dur = 0.8 + R() * 0.55;
    this.flashLight.position.copy(p).addScaledVector(d, 0.45); this.flashLight.intensity = 150 * I + 60; this.flashT = 0.09 * dur;
    this.flashLight.color.setHSL(0.075 + R() * 0.03, 1, 0.58);
    this.emberLight.position.copy(p).addScaledVector(d, 0.8); this.emberLight.intensity = 34 * I; this.emberT = 0.55;
    this.heat = 1; this.heatPos.copy(p).addScaledVector(d, 0.35);
    // 3D muzzle shockwave ring
    this.shockT = 0; this.shockMesh.visible = true;
    this.shockMesh.position.copy(p).addScaledVector(d, 0.18); this.shockMesh.lookAt(p.clone().addScaledVector(d, 5)); this.shockMesh.scale.setScalar(0.25);

    const v = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const rt = new THREE.Vector3().crossVectors(d, up).normalize();
    const u2 = new THREE.Vector3().crossVectors(rt, d).normalize();
    const at = (t: number) => p.clone().addScaledVector(d, t);
    // 1) blinding white-yellow core at the bore
    this.glow.spawn(at(0.05), v.set(0, 0, 0), 0.30 * I, 0.05 * dur, 0xfff6e0, 1.5, 0.28, 1, 0);
    this.glow.spawn(at(0.14), v.copy(d).multiplyScalar(3), 0.22 * I, 0.06 * dur, 0xffe2a0, 1.3, 0.2, 1.5, 0);
    // 2) forward flame jet: gradient white -> yellow -> orange -> deep red, tapering with length
    const cols = [0xffe9b8, 0xffc45e, 0xff9a30, 0xf06418, 0xc83a10, 0x8a1e0c];
    const nJet = 8 + Math.floor(R() * 3);
    for (let i = 0; i < nJet; i++) {
      const t = i / (nJet - 1);
      const lat = (R() - 0.5) * 0.05 * (1 + t * 2);
      v.copy(d).multiplyScalar(5 + R() * 9 + t * 5).addScaledVector(rt, lat * 14).addScaledVector(u2, (R() - 0.5) * 0.7);
      this.glow.spawn(at(0.08 + t * 0.55 * Ln).addScaledVector(rt, lat).addScaledVector(u2, (R() - 0.5) * 0.04), v, (0.2 - t * 0.09) * I * (0.8 + R() * 0.5), (0.05 + t * 0.07 + R() * 0.03) * dur, cols[Math.min(5, Math.floor(t * 5.4))], 1.0 - t * 0.25, 0.25 + t * 0.2, 2.4, 0);
    }
    // 3) radial "petals" licking sideways (irregular, like real burning powder gas)
    const petals = 5 + Math.floor(R() * 4);
    for (let i = 0; i < petals; i++) {
      const ang = (i / petals) * Math.PI * 2 + R() * 0.8, rad = 1.6 + R() * 3.2;
      v.copy(d).multiplyScalar(2 + R() * 4).addScaledVector(rt, Math.cos(ang) * rad).addScaledVector(u2, Math.sin(ang) * rad);
      this.glow.spawn(at(0.1 + R() * 0.22), v, (0.09 + R() * 0.09) * I, (0.045 + R() * 0.06) * dur, R() > 0.5 ? 0xff9a38 : 0xffb552, 0.9, 0.2, 3.6, 0);
    }
    // 4) hot orange gas ball
    this.glow.spawn(at(0.22 * Ln), v.copy(d).multiplyScalar(1.6), 0.38 * I, 0.11 * dur, 0xff5a1a, 0.5, 0.55, 2.0, 0);
    // 5) incandescent embers: fast streaks + slow drifting glowing ash
    const nE = 30 + Math.floor(R() * 22);
    for (let i = 0; i < nE; i++) {
      v.copy(d).multiplyScalar(6 + R() * 22).add(new THREE.Vector3(this.r(8), this.r(8) + 0.5, this.r(8)));
      this.glow.spawn(at(0.16), v, 0.011 + R() * 0.022, 0.25 + R() * 0.8, i % 3 ? 0xffb050 : 0xff6a22, 2.0, -0.008, 2.0, 7 + R() * 5);
    }
    for (let i = 0; i < 8; i++) {
      v.copy(d).multiplyScalar(0.8 + R() * 2).add(new THREE.Vector3(this.r(1.2), 0.2 + R() * 0.9, this.r(1.2)));
      this.glow.spawn(at(0.25 + R() * 0.3), v, 0.014 + R() * 0.012, 1.4 + R() * 1.4, 0xff4a14, 1.2, -0.006, 1.1, -0.35);
    }
    // 6) unburnt powder / combustion residue flecks (dark, ballistic)
    for (let i = 0; i < 16; i++) {
      v.copy(d).multiplyScalar(4 + R() * 10).add(new THREE.Vector3(this.r(4), this.r(4), this.r(4)));
      this.smoke.spawn(at(0.12), v, 0.008 + R() * 0.012, 0.5 + R() * 0.8, 0x1c1612, 0.9, 0, 1.5, 6);
    }
    // 7) smoke: subtle natural cordite wisps & soft dissipating powder cloud
    for (let i = 0; i < 4; i++) {
      v.copy(d).multiplyScalar(1.5 + R() * 2.8).addScaledVector(rt, this.r(1.8)).addScaledVector(u2, this.r(1.8) + 0.2);
      this.glow.spawn(at(0.2 + R() * 0.25), v, 0.18 + R() * 0.1, 0.24 + R() * 0.1, 0x8a2c12, 0.14, 0.45, 2.5, -0.2);
    }
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + R() * 0.35, radial = 1.0 + R() * 2.4;
      v.copy(d).multiplyScalar(2.4 + R() * 5.8).addScaledVector(rt, Math.cos(ang) * radial).addScaledVector(u2, Math.sin(ang) * radial + 0.4);
      this.smoke.spawn(at(0.16 + R() * 0.35), v, 0.18 + R() * 0.18, 2.0 + R() * 2.0, i < 6 ? 0x564c44 : 0x3f3d3b, 0.15, 1.35 + R() * 0.85, 2.3, -0.25);
    }
  }
  /** Swirling dust kickback & grit wake left behind on armored dodges */
  dodgeDust(p: THREE.Vector3, dodgeDir: THREE.Vector3, power = 1) {
    const v = new THREE.Vector3();
    const back = dodgeDir.clone().setY(0).normalize().negate();
    const side = new THREE.Vector3(-back.z, 0, back.x);
    const nSmoke = Math.max(2, Math.round(7 * power));
    for (let i = 0; i < nSmoke; i++) {
      const spread = (Math.random() - 0.5) * 2.2;
      v.copy(back).multiplyScalar(1.4 + Math.random() * 2.8 * power)
        .addScaledVector(side, spread)
        .add(new THREE.Vector3(0, 0.18 + Math.random() * 0.55, 0));
      const spawnP = p.clone().addScaledVector(back, 0.2 + Math.random() * 0.45)
        .addScaledVector(side, (Math.random() - 0.5) * 0.65)
        .add(new THREE.Vector3(0, 0.08 + Math.random() * 0.22, 0));
      this.smoke.spawn(spawnP, v, 0.12 + Math.random() * 0.16, 0.85 + Math.random() * 0.65, i % 2 ? 0x625850 : 0x4b443e, 0.13 + Math.random() * 0.06, 0.65 + Math.random() * 0.5, 2.1, -0.14);
    }
    const nGrit = Math.max(2, Math.round(6 * power));
    for (let i = 0; i < nGrit; i++) {
      v.copy(back).multiplyScalar(2.6 + Math.random() * 3.8).add(new THREE.Vector3(this.r(2.0), 0.7 + Math.random() * 1.4, this.r(2.0)));
      this.smoke.spawn(p.clone().add(new THREE.Vector3(this.r(0.35), 0.05, this.r(0.35))), v, 0.012 + Math.random() * 0.014, 0.42 + Math.random() * 0.35, 0x3d342e, 0.55, 0, 1.3, 11);
    }
  }
  /** Small, low-energy dust kicked up by a heavy boot plant (stone dust) */
  footDust(p: THREE.Vector3, power: number, speed: number, vel: THREE.Vector3) {
    const n = Math.min(5, 2 + Math.floor(power * 1.8 + speed * 0.4));
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(this.r(0.85), 0.10 + Math.random() * 0.26, this.r(0.85)).addScaledVector(vel, -0.12 - Math.random() * 0.08);
      this.smoke.spawn(p.clone().add(new THREE.Vector3(this.r(0.14), 0.0, this.r(0.14))), v, 0.032 + Math.random() * 0.04, 0.55 + Math.random() * 0.65, i % 2 ? 0x5c5048 : 0x4b413c, 0.065 + Math.random() * 0.055 + power * 0.025, 0.15 + Math.random() * 0.12, 2.4, -0.06);
    }
    if (power > 0.9 && speed > 2.5) { // tiny grit flung from the sole
      for (let i = 0; i < 4; i++) { v.set(this.r(1.6), 0.5 + Math.random() * 0.9, this.r(1.6)).addScaledVector(vel, -0.2); this.smoke.spawn(p, v, 0.007 + Math.random() * 0.007, 0.35 + Math.random() * 0.25, 0x3c322d, 0.65, 0, 1.2, 9); }
    }
  }
  /** Sparse, soft metallic sparks (armor plate / boot steel on stone). No flash light, kept subtle on purpose */
  metalSparks(p: THREE.Vector3, dir: THREE.Vector3, count = 3, power = 0.6) {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.copy(dir).multiplyScalar(-(0.6 + Math.random() * 1.6) * power).add(new THREE.Vector3(this.r(1.8), 0.5 + Math.random() * 1.3, this.r(1.8)).multiplyScalar(power));
      this.glow.spawn(p, v, 0.008 + Math.random() * 0.01, 0.16 + Math.random() * 0.3, Math.random() > 0.4 ? 0xffc27a : 0xffe6b0, 1.5, -0.004, 1.2, 9);
    }
  }
  /** Subtle continuous barrel smoke wisps that follow the exact 3D trajectory of the moving shotgun */
  smokeTrail(prevPos: THREE.Vector3, curPos: THREE.Vector3, barrelDir: THREE.Vector3, dt: number, heat: number) {
    if (heat <= 0.02) return;
    const rate = 20 * heat + 7;
    this.smokeAccum += dt * rate;
    const dist = prevPos.distanceTo(curPos);
    const count = Math.min(3, Math.max(Math.floor(this.smokeAccum), dist > 0.06 ? 2 : 0));
    if (count <= 0) return;
    this.smokeAccum = Math.max(0, this.smokeAccum - count);
    const muzzleVel = curPos.clone().sub(prevPos).divideScalar(Math.max(dt, 1e-3));
    if (muzzleVel.length() > 6) muzzleVel.setLength(6);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const spawnP = prevPos.clone().lerp(curPos, t).addScaledVector(barrelDir, 0.03);
      const swirl = performance.now() * 0.002 + i * 1.7;
      const v = muzzleVel.clone().multiplyScalar(0.16)
        .addScaledVector(barrelDir, 0.25 * heat)
        .add(new THREE.Vector3(Math.sin(swirl) * 0.14 + this.r(0.16), 0.32 + 0.24 * heat + Math.random() * 0.16, Math.cos(swirl) * 0.14 + this.r(0.16)));
      const sz = 0.054 + 0.038 * heat + Math.random() * 0.026;
      const alpha = (0.065 + 0.085 * heat);
      const col = heat > 0.55 ? 0x736d67 : 0x5c5a57;
      this.smoke.spawn(spawnP, v, sz, 1.35 + Math.random() * 0.85, col, alpha, 0.45 + 0.28 * heat, 1.5, -0.18);
    }
  }
  /** Soft warm vapor rising gently from the glowing helmet visor (breath) and heated chestplate vents */
  armorSteam(
    visorPos: THREE.Vector3, headFwd: THREE.Vector3,
    chestPos: THREE.Vector3, chestFwd: THREE.Vector3,
    charVel: THREE.Vector3, time: number, dt: number,
  ) {
    const windAng = Math.sin(time * 0.27) * 0.65 + 0.55;
    const windX = Math.sin(windAng) * 0.16, windZ = Math.cos(windAng) * 0.16;

    // 1) Helmet visor warm breath vapor (subtle rhythmic exhale synced with heavy breathing cycle)
    const exhale = Math.pow(Math.max(0, -Math.cos(time * 1.75)), 1.35);
    this.visorSteamAcc += dt * (2.6 + exhale * 9.5);
    while (this.visorSteamAcc >= 1) {
      this.visorSteamAcc -= 1;
      const spawnP = visorPos.clone().add(new THREE.Vector3(this.r(0.045), this.r(0.02), this.r(0.045)));
      const v = charVel.clone().multiplyScalar(0.24)
        .addScaledVector(headFwd, 0.12 + exhale * 0.22)
        .add(new THREE.Vector3(windX + this.r(0.09), 0.18 + exhale * 0.10 + Math.random() * 0.08, windZ + this.r(0.09)));
      const sz = 0.024 + Math.random() * 0.016 + exhale * 0.010;
      const alpha = 0.022 + exhale * 0.032;
      this.smoke.spawn(spawnP, v, sz, 0.95 + Math.random() * 0.55, 0xd8d4cb, alpha, 0.15 + exhale * 0.07, 1.5, -0.18);
    }

    // 2) Chestplate / collar warm armor vapor (ultra soft rising wisps)
    this.chestSteamAcc += dt * 4.5;
    while (this.chestSteamAcc >= 1) {
      this.chestSteamAcc -= 1;
      const side = new THREE.Vector3(-chestFwd.z, 0, chestFwd.x).normalize();
      const spreadX = (Math.random() - 0.5) * 0.28;
      const spawnP = chestPos.clone()
        .addScaledVector(side, spreadX)
        .addScaledVector(chestFwd, 0.04 + Math.random() * 0.04)
        .add(new THREE.Vector3(0, (Math.random() - 0.35) * 0.14, 0));
      const v = charVel.clone().multiplyScalar(0.20)
        .addScaledVector(chestFwd, 0.05 + Math.random() * 0.06)
        .add(new THREE.Vector3(windX * 1.1 + this.r(0.11), 0.24 + Math.random() * 0.14, windZ * 1.1 + this.r(0.11)));
      const sz = 0.038 + Math.random() * 0.026;
      const alpha = 0.016 + Math.random() * 0.014;
      this.smoke.spawn(spawnP, v, sz, 1.1 + Math.random() * 0.65, 0xd4d0c8, alpha, 0.2 + Math.random() * 0.08, 1.4, -0.16);
    }
  }
  /** Warm eerie vapor/breath billowing softly out of the giant creature's opening jaws */
  creatureBreath(mouthPos: THREE.Vector3, mouthFwd: THREE.Vector3, time: number, dt: number, intensity: number) {
    const k = Math.max(0, Math.min(1.5, intensity));
    const windAng = Math.sin(time * 0.27) * 0.65 + 0.55;
    const windX = Math.sin(windAng) * 0.24, windZ = Math.cos(windAng) * 0.24;
    this.creatureBreathAcc += dt * (3.5 + k * 14.0);
    while (this.creatureBreathAcc >= 1) {
      this.creatureBreathAcc -= 1;
      const spawnP = mouthPos.clone().add(new THREE.Vector3(this.r(0.32), this.r(0.14), this.r(0.22)));
      const v = mouthFwd.clone().multiplyScalar(0.55 + k * 1.15)
        .add(new THREE.Vector3(windX + this.r(0.35), 0.20 + k * 0.26 + Math.random() * 0.18, windZ + this.r(0.35)));
      const sz = 0.13 + Math.random() * 0.09 + k * 0.08;
      const alpha = 0.028 + k * 0.042;
      this.smoke.spawn(spawnP, v, sz, 1.75 + Math.random() * 1.05, 0xc2c0b6, alpha, 0.68 + k * 0.36, 1.45, -0.16);
    }
  }
  smokeLinger(p: THREE.Vector3, d: THREE.Vector3) {
    const v = new THREE.Vector3(this.r(0.25), 0.38 + Math.random() * 0.25, this.r(0.25));
    this.smoke.spawn(p.clone().addScaledVector(d, 0.05), v, 0.09, 1.6, 0x77746f, 0.22, 0.65, 1.3, -0.2);
  }
  sparks(p: THREE.Vector3, n: THREE.Vector3, count = 14, power = 1) {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.copy(n).multiplyScalar(2 + Math.random() * 5 * power).add(new THREE.Vector3(this.r(5), this.r(5) + 1, this.r(5)).multiplyScalar(power));
      this.glow.spawn(p, v, 0.02 + Math.random() * 0.02, 0.25 + Math.random() * 0.4, 0xffc070, 2.2, -0.01, 1.2, 14);
    }
    this.glow.spawn(p, v.set(0, 0, 0), 0.4 * power, 0.07, 0xffd090, 1.4, 0.4, 1, 0);
    this.hitLight.position.copy(p).addScaledVector(n, 0.3); this.hitLight.intensity = 60 * power; this.hitT = 0.09;
  }
  dust(p: THREE.Vector3, n = 8, spread = 1.2, size = 0.5) {
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.set(this.r(spread * 2), 0.1 + Math.random() * 0.5, this.r(spread * 2));
      this.smoke.spawn(p.clone().add(new THREE.Vector3(this.r(0.5), 0.05, this.r(0.5))), v, size * (0.5 + Math.random() * 0.6), 1.4 + Math.random(), 0x8d8a85, 0.28, size * 1.6, 2.2, -0.05);
    }
  }
  ichor(p: THREE.Vector3, dir: THREE.Vector3, count = 24, power = 1) {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.copy(dir).multiplyScalar((2 + Math.random() * 6) * power).add(new THREE.Vector3(this.r(4), Math.random() * 3, this.r(4)));
      this.smoke.spawn(p, v, 0.05 + Math.random() * 0.09, 0.5 + Math.random() * 0.7, i % 4 ? 0x5a0b0b : 0x2a0505, 0.95, 0.12, 0.9, 12);
    }
    for (let i = 0; i < 4; i++) this.smoke.spawn(p, v.set(dir.x * 1.5 + this.r(1), 0.3, dir.z * 1.5 + this.r(1)), 0.3, 0.9, 0x3a0707, 0.5, 0.5, 2.5, 0);
  }
  /** Heavy visceral flesh/ichor splatter + wet mucus mist + crimson flash when shotgun pellets tear into the creature */
  creatureImpact(p: THREE.Vector3, shotDir: THREE.Vector3, hitNormal: THREE.Vector3, intensity = 1) {
    const v = new THREE.Vector3();
    const sprayDir = hitNormal.clone().multiplyScalar(0.75).addScaledVector(shotDir, -0.45).add(new THREE.Vector3(0, 0.42, 0)).normalize();
    // 1) Heavy flying flesh chunks & thick dark-crimson blood droplets
    const nDrops = Math.round(18 * intensity);
    for (let i = 0; i < nDrops; i++) {
      const spd = (2.8 + Math.random() * 7.5) * intensity;
      v.copy(sprayDir).multiplyScalar(spd).add(new THREE.Vector3(this.r(4.6), Math.random() * 3.8, this.r(4.6)));
      const col = i % 5 === 0 ? 0x7a1612 : i % 3 === 0 ? 0x450808 : 0x240406;
      const sz = i % 6 === 0 ? 0.11 + Math.random() * 0.08 : 0.045 + Math.random() * 0.065;
      this.smoke.spawn(p.clone().add(new THREE.Vector3(this.r(0.18), this.r(0.18), this.r(0.18))), v, sz, 0.55 + Math.random() * 0.65, col, 0.96, 0.14, 0.85, 13.5);
    }
    // 2) Exit-mist & atomized bloody vapor cloud
    for (let i = 0; i < 5; i++) {
      v.copy(sprayDir).multiplyScalar(1.4 + Math.random() * 1.8).add(new THREE.Vector3(this.r(1.6), 0.35 + Math.random() * 0.7, this.r(1.6)));
      this.smoke.spawn(p, v, 0.24 + Math.random() * 0.18, 0.85 + Math.random() * 0.55, 0x3b0708, 0.46, 0.62, 2.4, 0.4);
    }
    // 3) Wet glistening gore sparks + warm crimson wound flash light
    for (let i = 0; i < 7; i++) {
      v.copy(sprayDir).multiplyScalar(3.5 + Math.random() * 5.2).add(new THREE.Vector3(this.r(3.2), Math.random() * 2.5, this.r(3.2)));
      this.glow.spawn(p, v, 0.032 + Math.random() * 0.025, 0.24 + Math.random() * 0.28, 0xc9261c, 1.8, -0.02, 1.0, 12);
    }
    this.glow.spawn(p, new THREE.Vector3(0, 0, 0), 0.36 * intensity, 0.09, 0xd83224, 1.35, 0.55, 1.0, 0);
    this.hitLight.color.setHex(0xb8241c);
    this.hitLight.position.copy(p).addScaledVector(hitNormal, 0.45);
    this.hitLight.intensity = 42 * intensity;
    this.hitT = 0.10;
  }
  decal(p: THREE.Vector3, n: THREE.Vector3, size = 0.25, color = 0x0e0e0e) {
    const m = this.decals[this.decalHead]; this.decalHead = (this.decalHead + 1) % this.decals.length;
    m.visible = true; m.position.copy(p).addScaledVector(n, 0.012); m.lookAt(p.clone().add(n));
    m.rotateZ(Math.random() * 6.28); m.scale.setScalar(size * (0.8 + Math.random() * 0.5)); (m.material as THREE.MeshBasicMaterial).color.setHex(0x0e0e0e);
    void color;
  }
  /** Wet bloody boot sole decal left on stone/altar when walking out of blood stream or organic mounds */
  footprintDecal(p: THREE.Vector3, yaw: number, side: -1 | 1, stain: number) {
    const b = this.bootDecals[this.bootHead]; this.bootHead = (this.bootHead + 1) % this.bootDecals.length;
    b.m.visible = true;
    b.m.position.set(p.x, p.y + 0.014, p.z);
    b.m.rotation.set(0, yaw + (Math.random() - 0.5) * 0.09, 0);
    b.m.scale.set(side * (0.95 + Math.random() * 0.12), 1, 0.96 + Math.random() * 0.10);
    b.age = 0; b.maxAge = 16 + stain * 8;
    b.baseOp = Math.min(0.92, 0.22 + stain * 0.68);
    b.mat.opacity = b.baseOp;
    b.mat.color.setHex(stain > 0.6 ? 0xffffff : 0xc8a4a4);
  }
  /** Liquid crimson blood splashes + expanding surface ripple when stepping into blood water or fleshy mounds */
  bloodSplash(p: THREE.Vector3, power = 1, vel?: THREE.Vector3, isLiquid = true) {
    const v = new THREE.Vector3();
    const nDrops = Math.round((isLiquid ? 14 : 9) * (0.65 + power * 0.6));
    for (let i = 0; i < nDrops; i++) {
      const ang = Math.random() * Math.PI * 2;
      const radSpd = (isLiquid ? 1.15 : 0.75) + Math.random() * (isLiquid ? 1.85 : 1.15) * power;
      v.set(Math.cos(ang) * radSpd, (isLiquid ? 1.35 : 0.75) + Math.random() * (isLiquid ? 2.15 : 1.05) * power, Math.sin(ang) * radSpd);
      if (vel) v.addScaledVector(vel, 0.16);
      const col = i % 4 === 0 ? 0x8f1414 : i % 2 === 0 ? 0x5c080a : 0x330406;
      const sz = (isLiquid ? 0.032 : 0.026) + Math.random() * 0.038;
      this.smoke.spawn(p.clone().add(new THREE.Vector3(this.r(0.14), 0.03, this.r(0.14))), v, sz, 0.42 + Math.random() * 0.36, col, isLiquid ? 0.92 : 0.85, 0.06, 0.75, 11.5);
    }
    if (isLiquid) {
      const r = this.ripples[this.rippleHead]; this.rippleHead = (this.rippleHead + 1) % this.ripples.length;
      r.m.visible = true; r.m.position.set(p.x, p.y + 0.018, p.z);
      r.age = 0; r.dur = 0.65 + power * 0.32; r.maxScale = 0.72 + power * 0.55;
      r.m.scale.setScalar(0.16); r.mat.opacity = 0.68;
      // Wet glint specks above splash
      for (let i = 0; i < 4; i++) {
        v.set(this.r(1.8), 1.0 + Math.random() * 1.4, this.r(1.8));
        this.glow.spawn(p.clone().add(new THREE.Vector3(0, 0.04, 0)), v, 0.018 + Math.random() * 0.014, 0.22 + Math.random() * 0.18, 0xe03224, 1.35, -0.01, 1.0, 10.5);
      }
    }
  }
  ejectShell(p: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, camPos?: THREE.Vector3, camRight?: THREE.Vector3, camUp?: THREE.Vector3) {
    const s = this.shells.find((x) => x.life <= 0) || this.shells[0]; if (!s) return;
    s.life = 4.2; s.bounces = 0; s.m.visible = true; s.m.position.copy(p);
    if (camPos && camRight && camUp) {
      // Dynamic cinematic arc: medium-slow floaty trajectory passing smoothly past the right side of the camera lens!
      const passTarget = camPos.clone().addScaledVector(camRight, 0.54 + Math.random() * 0.18).addScaledVector(camUp, -0.06 + Math.random() * 0.14);
      const dirToPass = passTarget.sub(p).normalize();
      s.v.copy(dirToPass).multiplyScalar(2.45 + Math.random() * 0.45)
        .addScaledVector(up, 1.62 + Math.random() * 0.32)
        .addScaledVector(right, 0.35 + Math.random() * 0.25);
      s.grav = 6.2; // slower floaty hang-time so the spinning brass shell is clearly visible crossing near the camera!
      s.w.set((Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 5), this.r(12), (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 6));
    } else {
      s.v.copy(right).multiplyScalar(2.1 + Math.random() * 0.6).addScaledVector(up, 2.2 + Math.random() * 0.8);
      s.grav = 9.5;
      s.w.set(this.r(18), this.r(18), this.r(18));
    }
    s.m.quaternion.set(Math.random(), Math.random(), Math.random(), Math.random()).normalize();
  }
  update(dt: number) {
    this.smoke.update(dt); this.glow.update(dt);
    // Fade persistent bloody footprints gently over time
    for (const b of this.bootDecals) {
      if (!b.m.visible) continue;
      b.age += dt;
      if (b.age >= b.maxAge) { b.m.visible = false; continue; }
      const fade = 1 - Math.pow(b.age / b.maxAge, 1.6);
      b.mat.opacity = b.baseOp * fade;
    }
    // Expand and fade liquid blood ripples
    for (const r of this.ripples) {
      if (!r.m.visible) continue;
      r.age += dt;
      const u = r.age / r.dur;
      if (u >= 1) { r.m.visible = false; continue; }
      const ease = 1 - (1 - u) * (1 - u);
      r.m.scale.setScalar(0.18 + ease * r.maxScale);
      r.mat.opacity = 0.68 * (1 - u) * (1 - u);
    }
    if (this.shockT < 1) {
      this.shockT = Math.min(1, this.shockT + dt * 5.8);
      this.shockMat.uniforms.uT.value = this.shockT;
      this.shockMesh.scale.setScalar(0.28 + this.shockT * 2.1);
      if (this.shockT >= 1) this.shockMesh.visible = false;
    }
    if (this.flashT > 0) { this.flashT -= dt; this.flashLight.intensity = Math.max(0, this.flashLight.intensity * Math.exp(-dt * 28)); if (this.flashT <= 0) this.flashLight.intensity = 0; }
    if (this.emberT > 0) { this.emberT -= dt; this.emberLight.intensity *= Math.exp(-dt * 4.2); if (this.emberT <= 0) this.emberLight.intensity = 0; }
    this.heat *= Math.exp(-dt * 1.7);
    if (this.hitT > 0) { this.hitT -= dt; this.hitLight.intensity *= Math.exp(-dt * 24); if (this.hitT <= 0) this.hitLight.intensity = 0; }
    // Animate pellet trajectory tracer bolts racing smoothly along start -> impact
    for (const tr of this.tracers) {
      if (!tr.m.visible) continue;
      tr.age += dt;
      const u = tr.age / tr.dur;
      if (u >= 1) { tr.m.visible = false; continue; }
      const head = Math.min(1, u * 1.45);
      const tail = Math.max(0, u * 1.15 - 0.38);
      const p0 = tr.a.clone().lerp(tr.b, tail);
      const p1 = tr.a.clone().lerp(tr.b, head);
      const len = Math.max(0.05, p0.distanceTo(p1));
      tr.m.position.copy(p0);
      tr.m.lookAt(p1);
      tr.m.scale.set(1, 1, len);
      tr.mat.opacity = 0.78 * (1 - u) * (1 - u);
    }
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    for (const s of this.shells) {
      if (s.life <= 0) continue; s.life -= dt;
      s.v.y -= s.grav * dt; s.m.position.addScaledVector(s.v, dt);
      e.set(s.w.x * dt, s.w.y * dt, s.w.z * dt); q.setFromEuler(e); s.m.quaternion.premultiply(q);
      if (s.m.position.y < 0.04) {
        s.m.position.y = 0.04; s.grav = 14;
        if (Math.abs(s.v.y) > 0.9 && s.bounces < 3) { this.onShellBounce?.(); }
        s.v.y *= -0.35; s.v.x *= 0.55; s.v.z *= 0.55; s.w.multiplyScalar(0.5); s.bounces++;
        if (s.bounces > 3) { s.v.set(0, 0, 0); s.w.set(0, 0, 0); }
      }
      if (s.life <= 0) s.m.visible = false;
    }
  }
}
