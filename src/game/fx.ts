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
          float n = wnoise(vUv * 2.2 + vec2(vR * 1.7, -vR * 1.3)) * 0.22;
          float n2 = wnoise(vUv * 4.5 - vec2(vR * 2.3, vR * 1.1)) * 0.10;
          float a = smoothstep(1.0, 0.12, d + n + n2);
          a = pow(a, 1.55);
          // subtle wispy cloud shading (brighter upper edge, darker core)
          vec3 col = vC * (0.85 + 0.25 * (vUv.y * 0.5 + 0.5) + n * 0.25);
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
  flashT = 0; hitT = 0;
  decals: THREE.Mesh[] = []; decalHead = 0;
  shells: { m: THREE.Object3D; v: THREE.Vector3; w: THREE.Vector3; life: number; bounces: number }[] = [];
  onShellBounce: (() => void) | null = null;
  private shockMesh: THREE.Mesh;
  private shockMat: THREE.ShaderMaterial;
  private shockT = 1;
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
    scene.add(this.group, this.flashLight, this.hitLight);
    const dtex = radialTex('rgba(0,0,0,0.85)', 'rgba(0,0,0,0)');
    const dm = new THREE.MeshBasicMaterial({ map: dtex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x111111 });
    const dg = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(dg, dm); m.visible = false; scene.add(m); this.decals.push(m); }
    if (shellProto) for (let i = 0; i < 10; i++) {
      const m = shellProto.clone(); m.visible = false; m.scale.setScalar(2.15); scene.add(m);
      this.shells.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0, bounces: 0 });
    }
  }
  r(a: number) { return (Math.random() - 0.5) * a; }
  muzzleFlash(p: THREE.Vector3, d: THREE.Vector3) {
    this.flashLight.position.copy(p).addScaledVector(d, 0.4); this.flashLight.intensity = 180; this.flashT = 0.085;
    // Trigger 3D muzzle shockwave ring oriented perpendicular to barrel direction
    this.shockT = 0;
    this.shockMesh.visible = true;
    this.shockMesh.position.copy(p).addScaledVector(d, 0.18);
    this.shockMesh.lookAt(p.clone().addScaledVector(d, 5));
    this.shockMesh.scale.setScalar(0.25);

    const v = new THREE.Vector3();
    for (let i = 0; i < 4; i++) this.glow.spawn(p.clone().addScaledVector(d, 0.08 + i * 0.24), d.clone().multiplyScalar(2.5), 0.34 - i * 0.06, 0.06, i === 0 ? 0xfff5d8 : 0xff9a3a, 1.15, 0.35, 1.5, 0);
    this.glow.spawn(p.clone().addScaledVector(d, 0.06), v.set(0, 0, 0), 0.65, 0.055, 0xff6a1a, 0.55, 0.5, 1, 0);
    // Hot glowing ember shower
    for (let i = 0; i < 34; i++) {
      v.copy(d).multiplyScalar(12 + Math.random() * 24).add(new THREE.Vector3(this.r(7), this.r(7), this.r(7)));
      this.glow.spawn(p.clone().addScaledVector(d, 0.18), v, 0.032 + Math.random() * 0.03, 0.20 + Math.random() * 0.35, 0xffb858, 2.0, -0.02, 2.2, 6);
    }
    // Layered forward gas jet + swirling cordite smoke blast
    const up = new THREE.Vector3(0, 1, 0);
    const rt = new THREE.Vector3().crossVectors(d, up).normalize();
    const u2 = new THREE.Vector3().crossVectors(rt, d).normalize();
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + Math.random() * 0.3;
      const radial = 1.4 + Math.random() * 2.4;
      v.copy(d).multiplyScalar(3.2 + Math.random() * 6.5)
        .addScaledVector(rt, Math.cos(ang) * radial)
        .addScaledVector(u2, Math.sin(ang) * radial + 0.45);
      const warm = i < 6 ? 0x8f8274 : 0x6c6a66;
      this.smoke.spawn(p.clone().addScaledVector(d, 0.16 + Math.random() * 0.35), v, 0.22 + Math.random() * 0.18, 2.2 + Math.random() * 2.2, warm, 0.36, 1.45 + Math.random() * 0.8, 2.2, -0.35);
    }
  }
  /** Realistic continuous barrel smoke ribbon that follows the exact 3D trajectory of the moving shotgun */
  smokeTrail(prevPos: THREE.Vector3, curPos: THREE.Vector3, barrelDir: THREE.Vector3, dt: number, heat: number) {
    if (heat <= 0.02) return;
    const rate = 26 * heat + 10; // particles/sec scales down smoothly as barrel cools
    this.smokeAccum += dt * rate;
    const dist = prevPos.distanceTo(curPos);
    const count = Math.min(4, Math.max(Math.floor(this.smokeAccum), dist > 0.06 ? 2 : 0));
    if (count <= 0) return;
    this.smokeAccum = Math.max(0, this.smokeAccum - count);
    const muzzleVel = curPos.clone().sub(prevPos).divideScalar(Math.max(dt, 1e-3));
    if (muzzleVel.length() > 6) muzzleVel.setLength(6);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const spawnP = prevPos.clone().lerp(curPos, t).addScaledVector(barrelDir, 0.03);
      // Inherit subtle gun swing momentum + gentle curl drift + warm upward buoyancy
      const swirl = performance.now() * 0.002 + i * 1.7;
      const v = muzzleVel.clone().multiplyScalar(0.16)
        .addScaledVector(barrelDir, 0.28 * heat)
        .add(new THREE.Vector3(Math.sin(swirl) * 0.14 + this.r(0.18), 0.34 + 0.28 * heat + Math.random() * 0.18, Math.cos(swirl) * 0.14 + this.r(0.18)));
      const sz = 0.065 + 0.045 * heat + Math.random() * 0.03;
      const alpha = (0.14 + 0.18 * heat);
      const col = heat > 0.55 ? 0x878078 : 0x706e6a;
      this.smoke.spawn(spawnP, v, sz, 1.45 + Math.random() * 0.95, col, alpha, 0.55 + 0.35 * heat, 1.4, -0.22);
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
      const sz = 0.026 + Math.random() * 0.018 + exhale * 0.012;
      const alpha = 0.038 + exhale * 0.055;
      this.smoke.spawn(spawnP, v, sz, 0.95 + Math.random() * 0.55, 0xe4dfd4, alpha, 0.17 + exhale * 0.08, 1.5, -0.18);
    }

    // 2) Chestplate / collar warm armor vapor (very soft rising thermal wisps)
    this.chestSteamAcc += dt * 5.8;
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
      const sz = 0.042 + Math.random() * 0.032;
      const alpha = 0.030 + Math.random() * 0.026;
      this.smoke.spawn(spawnP, v, sz, 1.15 + Math.random() * 0.70, 0xdad5cb, alpha, 0.24 + Math.random() * 0.10, 1.4, -0.16);
    }
  }
  /** Warm eerie vapor/breath billowing slowly out of the creature's gaping wet jaws */
  creatureBreath(mouthPos: THREE.Vector3, mouthFwd: THREE.Vector3, time: number, dt: number, prox: number) {
    const exhale = Math.pow(Math.max(0, -Math.cos(time * 1.45)), 1.4);
    const windAng = Math.sin(time * 0.27) * 0.65 + 0.55;
    const windX = Math.sin(windAng) * 0.20, windZ = Math.cos(windAng) * 0.20;
    this.creatureBreathAcc += dt * (4.0 + exhale * (14.0 + prox * 6.0));
    while (this.creatureBreathAcc >= 1) {
      this.creatureBreathAcc -= 1;
      const spawnP = mouthPos.clone().add(new THREE.Vector3(this.r(0.14), this.r(0.08), this.r(0.12)));
      const v = mouthFwd.clone().multiplyScalar(0.32 + exhale * 0.72)
        .add(new THREE.Vector3(windX + this.r(0.24), 0.16 + exhale * 0.18 + Math.random() * 0.14, windZ + this.r(0.24)));
      const sz = 0.085 + Math.random() * 0.06 + exhale * 0.05;
      const alpha = 0.055 + exhale * (0.095 + prox * 0.03);
      // Warm sickly pale-ivory/ash breath mist
      this.smoke.spawn(spawnP, v, sz, 1.55 + Math.random() * 0.95, 0xd4d2c4, alpha, 0.48 + exhale * 0.26, 1.45, -0.15);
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
  decal(p: THREE.Vector3, n: THREE.Vector3, size = 0.25, color = 0x0e0e0e) {
    const m = this.decals[this.decalHead]; this.decalHead = (this.decalHead + 1) % this.decals.length;
    m.visible = true; m.position.copy(p).addScaledVector(n, 0.012); m.lookAt(p.clone().add(n));
    m.rotateZ(Math.random() * 6.28); m.scale.setScalar(size * (0.8 + Math.random() * 0.5)); (m.material as THREE.MeshBasicMaterial).color.setHex(0x0e0e0e);
    void color;
  }
  ejectShell(p: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3) {
    const s = this.shells.find((x) => x.life <= 0) || this.shells[0]; if (!s) return;
    s.life = 4; s.bounces = 0; s.m.visible = true; s.m.position.copy(p);
    s.v.copy(right).multiplyScalar(2.6 + Math.random()).addScaledVector(up, 2.6 + Math.random() * 1.2);
    s.w.set(this.r(30), this.r(30), this.r(30));
    s.m.quaternion.set(Math.random(), Math.random(), Math.random(), Math.random()).normalize();
  }
  update(dt: number) {
    this.smoke.update(dt); this.glow.update(dt);
    if (this.shockT < 1) {
      this.shockT = Math.min(1, this.shockT + dt * 5.8);
      this.shockMat.uniforms.uT.value = this.shockT;
      this.shockMesh.scale.setScalar(0.28 + this.shockT * 2.1);
      if (this.shockT >= 1) this.shockMesh.visible = false;
    }
    if (this.flashT > 0) { this.flashT -= dt; this.flashLight.intensity = Math.max(0, this.flashLight.intensity * Math.exp(-dt * 28)); if (this.flashT <= 0) this.flashLight.intensity = 0; }
    if (this.hitT > 0) { this.hitT -= dt; this.hitLight.intensity *= Math.exp(-dt * 24); if (this.hitT <= 0) this.hitLight.intensity = 0; }
    const q = new THREE.Quaternion(), e = new THREE.Euler();
    for (const s of this.shells) {
      if (s.life <= 0) continue; s.life -= dt;
      s.v.y -= 16 * dt; s.m.position.addScaledVector(s.v, dt);
      e.set(s.w.x * dt, s.w.y * dt, s.w.z * dt); q.setFromEuler(e); s.m.quaternion.premultiply(q);
      if (s.m.position.y < 0.04) {
        s.m.position.y = 0.04;
        if (Math.abs(s.v.y) > 1.2 && s.bounces < 3) { this.onShellBounce?.(); }
        s.v.y *= -0.35; s.v.x *= 0.55; s.v.z *= 0.55; s.w.multiplyScalar(0.5); s.bounces++;
        if (s.bounces > 3) { s.v.set(0, 0, 0); s.w.set(0, 0, 0); }
      }
      if (s.life <= 0) s.m.visible = false;
    }
  }
}
