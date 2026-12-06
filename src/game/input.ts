export class Input {
  keys = new Set<string>();
  hit = new Set<string>();
  mouse = [false, false, false];
  mouseHit = [false, false, false];
  dx = 0;
  dy = 0;
  wheel = 0;
  locked = false;
  softLook = false;
  dragging = false;
  shiftDownAt = -1;
  shiftTap = false;
  private el: HTMLElement;
  private ac = new AbortController();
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
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse = [false, false, false]; this.dragging = false; }, { signal });
    el.addEventListener('mousedown', (e) => {
      this.mouse[e.button] = true; this.mouseHit[e.button] = true;
      if (!this.locked && (e.button === 0 || e.button === 1 || e.button === 2)) this.dragging = true;
    }, { signal });
    window.addEventListener('mouseup', (e) => { this.mouse[e.button] = false; if (!this.mouse[0] && !this.mouse[1] && !this.mouse[2]) this.dragging = false; }, { signal });
    el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.wheel += Math.sign(e.deltaY); }, { passive: false, signal });
    window.addEventListener('mousemove', (e) => {
      if (this.locked || this.softLook || this.dragging) { this.dx += e.movementX; this.dy += e.movementY; }
    }, { signal });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === el; }, { signal });
    document.addEventListener('pointerlockerror', () => { this.softLook = true; }, { signal });
  }
  dispose() { this.ac.abort(); }
  lock() {
    try { const p: any = this.el.requestPointerLock(); if (p && p.catch) p.catch(() => { this.softLook = true; }); } catch { this.softLook = true; }
  }
  down(c: string) { return this.keys.has(c); }
  pressed(c: string) { return this.hit.has(c); }
  endFrame() { this.hit.clear(); this.mouseHit = [false, false, false]; this.dx = 0; this.dy = 0; this.wheel = 0; this.shiftTap = false; }
}
