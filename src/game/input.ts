export class Input {
  keys = new Set<string>();
  hit = new Set<string>();
  mouse = [false, false, false];
  mouseHit = [false, false, false];
  shootClick = false;
  dx = 0;
  dy = 0;
  wheel = 0;
  edgeTurn = 0;
  locked = false;
  softLook = false;
  activeLook = false;
  dragging = false;
  shiftDownAt = -1;
  shiftTap = false;
  onUnlockByUser: (() => void) | null = null;

  private el: HTMLElement;
  private ac = new AbortController();
  private lastX = -1;
  private lastY = -1;
  private dragDist = 0;
  private lmbDown = false;
  private wasLocked = false;

  constructor(el: HTMLElement) {
    this.el = el;
    const { signal } = this.ac;
    const prevent = new Set(['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'KeyQ', 'KeyE']);
    window.addEventListener('keydown', (e) => {
      if (prevent.has(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) {
        this.hit.add(e.code);
        if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.shiftDownAt = performance.now();
      }
      this.keys.add(e.code);
    }, { signal });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && this.shiftDownAt > 0) {
        if (performance.now() - this.shiftDownAt < 230) this.shiftTap = true;
        this.shiftDownAt = -1;
      }
    }, { signal });
    window.addEventListener('blur', () => {
      this.keys.clear(); this.mouse = [false, false, false];
      this.dragging = false; this.lmbDown = false; this.edgeTurn = 0; this.lastX = this.lastY = -1;
    }, { signal });

    el.addEventListener('mousedown', (e) => {
      this.mouse[e.button] = true; this.mouseHit[e.button] = true;
      this.lastX = e.clientX; this.lastY = e.clientY;
      if (e.button === 0) {
        if (this.locked) {
          this.shootClick = true;
        } else {
          this.lmbDown = true;
          this.dragDist = 0;
          this.dragging = true;
        }
      } else if (!this.locked && (e.button === 1 || e.button === 2)) {
        this.dragging = true;
      }
    }, { signal });

    window.addEventListener('mouseup', (e) => {
      this.mouse[e.button] = false;
      if (e.button === 0 && this.lmbDown) {
        // Clean click (not a camera drag!) fires the shotgun
        if (this.dragDist < 6 && this.activeLook) this.shootClick = true;
        this.lmbDown = false;
      }
      if (!this.mouse[0] && !this.mouse[1] && !this.mouse[2]) this.dragging = false;
    }, { signal });

    el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.wheel += Math.sign(e.deltaY); }, { passive: false, signal });

    window.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.dx += e.movementX;
        this.dy += e.movementY;
        this.edgeTurn = 0;
        return;
      }
      const hasPrev = this.lastX >= 0 && this.lastY >= 0;
      const mx = hasPrev ? e.clientX - this.lastX : (e.movementX || 0);
      const my = hasPrev ? e.clientY - this.lastY : (e.movementY || 0);
      this.lastX = e.clientX; this.lastY = e.clientY;
      if (this.lmbDown) this.dragDist += Math.hypot(mx, my);

      if (this.dragging) {
        // Smooth 360° drag orbit (works identically in every browser & embedded webview!)
        this.dx += mx * 1.45;
        this.dy += my * 1.35;
        this.edgeTurn = 0;
      } else if (this.activeLook && this.softLook) {
        // Free mouse look without holding any button + gentle edge-turn for endless 360° orbit
        this.dx += mx;
        this.dy += my;
        const w = window.innerWidth || 1280;
        const margin = Math.max(48, w * 0.08);
        if (e.clientX < margin) this.edgeTurn = -(1 - e.clientX / margin);
        else if (e.clientX > w - margin) this.edgeTurn = (e.clientX - (w - margin)) / margin;
        else this.edgeTurn = 0;
      } else {
        this.edgeTurn = 0;
      }
    }, { signal });

    document.addEventListener('pointerlockchange', () => {
      const nowLocked = document.pointerLockElement === el;
      this.locked = nowLocked;
      if (nowLocked) {
        this.wasLocked = true;
        this.edgeTurn = 0;
      } else if (this.wasLocked && this.activeLook) {
        // User pressed Esc to exit pointer lock -> pause menu cleanly
        this.wasLocked = false;
        this.activeLook = false;
        this.onUnlockByUser?.();
      }
    }, { signal });
    document.addEventListener('pointerlockerror', () => { this.softLook = true; }, { signal });
  }

  dispose() { this.ac.abort(); }

  lock() {
    this.activeLook = true;
    this.softLook = true; // Immediately enable 360° fallback so camera NEVER gets stuck if pointer lock is blocked!
    this.lastX = this.lastY = -1;
    try {
      const p: any = this.el.requestPointerLock();
      if (p && p.catch) p.catch(() => { this.softLook = true; });
    } catch { this.softLook = true; }
  }

  unlock() {
    this.activeLook = false;
    this.dragging = false;
    this.lmbDown = false;
    this.edgeTurn = 0;
    this.wasLocked = false;
    try { if (document.pointerLockElement === this.el) document.exitPointerLock(); } catch { /* ignore */ }
  }

  down(c: string) { return this.keys.has(c); }
  pressed(c: string) { return this.hit.has(c); }
  endFrame() {
    this.hit.clear(); this.mouseHit = [false, false, false];
    this.shootClick = false;
    this.dx = 0; this.dy = 0; this.wheel = 0; this.shiftTap = false;
  }
}
