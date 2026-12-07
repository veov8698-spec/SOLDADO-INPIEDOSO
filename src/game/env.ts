import * as THREE from 'three';
import { OBSTACLES, ROOM } from './config';

function checker(base1: number, base2: number, bump = false, maxAniso = 16) {
  const S = 512, T = S / 2;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const v = (x + y) % 2 ? base1 : base2;
    g.fillStyle = bump ? `rgb(${v},${v},${v})` : `rgb(${v},${v},${v + 3})`;
    g.fillRect(x * T, y * T, T, T);
    // brushed / worn variation per tile (fast startup)
    for (let i = 0; i < 550; i++) {
      const a = Math.random() * 0.075; const s = Math.random() * 10 + 1;
      g.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.6})`;
      g.fillRect(x * T + Math.random() * T, y * T + Math.random() * T, s * (Math.random() > 0.5 ? 3.5 : 1), s * 0.25);
    }
    for (let i = 0; i < 10; i++) {
      g.strokeStyle = `rgba(${bump ? '0,0,0' : '20,20,20'},${0.15 + Math.random() * 0.25})`; g.lineWidth = 1 + Math.random();
      g.beginPath(); const sx = x * T + Math.random() * T, sy = y * T + Math.random() * T;
      g.moveTo(sx, sy); g.lineTo(sx + (Math.random() - 0.5) * 90, sy + (Math.random() - 0.5) * 90); g.stroke();
    }
  }
  g.strokeStyle = bump ? '#000' : '#0c0c0d'; g.lineWidth = 4;
  g.strokeRect(0, 0, S, S); g.beginPath(); g.moveTo(T, 0); g.lineTo(T, S); g.moveTo(0, T); g.lineTo(S, T); g.stroke();
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso;
  if (!bump) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Studio {
  group = new THREE.Group();
  fxGroup = new THREE.Group(); // visual-only helpers hidden from AO pass
  key!: THREE.SpotLight; rim!: THREE.SpotLight; fill!: THREE.DirectionalLight; kick!: THREE.PointLight;
  hemi!: THREE.HemisphereLight;
  shafts: THREE.Mesh[] = [];
  dust!: THREE.Points;
  colliders: THREE.Mesh[] = [];
  private envRT: THREE.WebGLRenderTarget | null = null;
  private shadowSize = 2048;

  constructor(public scene: THREE.Scene, renderer: THREE.WebGLRenderer, shadowSize = 2048) {
    this.shadowSize = shadowSize;
    const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
    scene.background = new THREE.Color(0x050609);
    // Subtle dark atmospheric horror mist looming softly across the arena
    scene.fog = new THREE.FogExp2(0x090b0f, 0.0245);
    const H = ROOM.half, HH = ROOM.height;
    // Darker moody industrial concrete tiles (reduces bright glare & highlights dark atmosphere!)
    const map = checker(66, 44, false, maxAniso), bump = checker(145, 108, true, maxAniso);
    const mk = (rx: number, ry: number, rough = 0.72, metal = 0.18) => {
      const m = map.clone(); m.repeat.set(rx, ry); m.needsUpdate = true;
      const b = bump.clone(); b.repeat.set(rx, ry); b.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map: m, bumpMap: b, bumpScale: 1.35, roughness: rough, metalness: metal, envMapIntensity: 0.22 });
    };
    // floor 60x60 -> 4m tiles
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, H * 2), mk(H / 2, H / 2, 0.64, 0.22));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.group.add(floor);
    // walls
    const wallMat = mk(H / 2, HH / 4, 0.80, 0.12);
    const wall = (x: number, z: number, ry: number) => {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, HH), wallMat);
      w.position.set(x, HH / 2, z); w.rotation.y = ry; w.receiveShadow = true; this.group.add(w);
    };
    wall(0, -H, 0); wall(0, H, Math.PI); wall(-H, 0, Math.PI / 2); wall(H, 0, -Math.PI / 2);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(H * 2, H * 2), new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.92, metalness: 0.25 }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = HH; this.group.add(ceil);
    // ceiling beams (industrial feel)
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x111215, roughness: 0.85, metalness: 0.4 });
    for (let i = -3; i <= 3; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(H * 2, 0.8, 0.6), beamMat); b.position.set(0, HH - 0.4, i * 9); this.group.add(b);
    }
    // collision test blocks (dark concrete)
    const blockMat = new THREE.MeshStandardMaterial({ map: map.clone(), color: 0x62656b, roughness: 0.78, metalness: 0.16, bumpMap: bump.clone(), bumpScale: 1 });
    for (const o of OBSTACLES) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(o.hx * 2, o.h, o.hz * 2), blockMat);
      m.position.set(o.x, o.h / 2, o.z); m.castShadow = true; m.receiveShadow = true; this.group.add(m); this.colliders.push(m);
    }
    scene.add(this.group);

    // ---- lights: moody dark horror lighting with SOFTER, less harsh shadows ----
    this.hemi = new THREE.HemisphereLight(0x465266, 0x16181e, 0.36); scene.add(this.hemi);
    this.key = new THREE.SpotLight(0xdccbb8, 340, 62, 0.68, 0.95, 1.5);
    this.key.castShadow = true; this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0003; this.key.shadow.normalBias = 0.035; this.key.shadow.camera.near = 6; this.key.shadow.camera.far = 52;
    this.key.shadow.radius = 6;
    scene.add(this.key, this.key.target);
    this.rim = new THREE.SpotLight(0x6c86b5, 130, 44, 0.82, 0.92, 1.5); scene.add(this.rim, this.rim.target);
    this.fill = new THREE.DirectionalLight(0x6e788a, 0.22); this.fill.position.set(-5, 4, 6); scene.add(this.fill);
    this.kick = new THREE.PointLight(0xd96b2c, 0.85, 10, 2); scene.add(this.kick); // subtle warm ember bounce

    // ---- environment map: dark moody horror studio (keeps crisp armor steel glints without washing out creature!) ----
    const envScene = new THREE.Scene(); envScene.background = new THREE.Color(0x050608);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, i: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); envScene.add(m);
    };
    box(16, 0.4, 7, 0, 9.5, 2, 0xd8cdb8, 5.5);       // moody overhead dim key strip
    box(0.4, 7, 16, -10, 4.5, 0, 0x7a9ad0, 3.0);     // cold steel blue left rim
    box(0.4, 4.5, 11, 10, 3.8, -3, 0xb87a4e, 2.2);   // dim warm bronze bounce
    box(12, 3.5, 0.4, 0, 3.5, -10, 0x9aa6b8, 1.5);   // soft back rim
    box(10, 2.5, 0.4, 0, 4.5, 10, 0xa8a49c, 1.3);    // faint front catchlight
    box(30, 0.3, 30, 0, -0.2, 0, 0x101216, 0.8);
    const pm = new THREE.PMREMGenerator(renderer);
    this.envRT = pm.fromScene(envScene, 0.04);
    scene.environment = this.envRT.texture; scene.environmentIntensity = 0.36; pm.dispose();
    envScene.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });

    // ---- atmosphere: light shaft cones + drifting dust ----
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uT: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv=uv; vN=normalize(normalMatrix*normal); vec4 mv=modelViewMatrix*vec4(position,1.); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; uniform float uT; void main(){ float f=pow(abs(dot(normalize(vN),normalize(vV))),1.6); float a=f*pow(1.-vUv.y,1.5)*0.02*(0.85+0.15*sin(uT*0.6+vUv.y*5.)); gl_FragColor=vec4(vec3(1.0,0.86,0.68)*a,a); }',
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(7, 17, 40, 1, true), shaftMat); // apex at top
    cone.frustumCulled = false; this.shafts.push(cone); this.fxGroup.add(cone);
    const n = 320, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos.set([(Math.random() - 0.5) * 24, Math.random() * 14, (Math.random() - 0.5) * 24], i * 3); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.045, color: 0xd8cbb8, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dust.frustumCulled = false; this.fxGroup.add(this.dust);
    scene.add(this.fxGroup);
  }

  update(dt: number, t: number, p: THREE.Vector3) {
    this.key.position.set(p.x + 6.5, 15, p.z + 4.5); this.key.target.position.set(p.x, 1.2, p.z); this.key.target.updateMatrixWorld();
    this.rim.position.set(p.x - 6.5, 5.5, p.z - 8.5); this.rim.target.position.set(p.x, 1.6, p.z); this.rim.target.updateMatrixWorld();
    this.kick.position.set(p.x, 3.2, p.z + 1.4);
    const cone = this.shafts[0] as THREE.Mesh;
    const from = this.key.position, to = this.key.target.position;
    const dir = to.clone().sub(from); const len = dir.length(); dir.normalize();
    cone.scale.set(1, len / 17, 1);
    cone.position.copy(from).addScaledVector(dir, len / 2);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0).negate().negate(), dir);
    // cone apex is +Y in three: point apex to light => axis from apex to base is -Y -> direction `dir`
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    (cone.material as THREE.ShaderMaterial).uniforms.uT.value = t;
    const a = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) {
      let y = a.getY(i) + dt * 0.06 * (0.5 + (i % 5) * 0.2); let x = a.getX(i) + Math.sin(t * 0.3 + i) * dt * 0.05; if (y > 14) y = 0;
      a.setXYZ(i, x, y, a.getZ(i) + Math.cos(t * 0.27 + i * 1.3) * dt * 0.05);
    }
    a.needsUpdate = true; this.dust.position.set(Math.round(p.x / 24) * 0, 0, 0);
  }

  setShadowMapSize(size: number) {
    if (size === this.shadowSize) return;
    this.shadowSize = size;
    if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; }
    this.key.shadow.mapSize.set(size, size);
  }

  dispose() {
    this.envRT?.dispose(); this.envRT = null;
    this.key.shadow.map?.dispose();
  }
}
