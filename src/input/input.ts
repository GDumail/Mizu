import { clamp } from '../core/math';
import { WALLPAPER } from '../wallpaper';

export type Action = 'menu' | 'action' | 'action2' | 'collection';

/**
 * Whether gamepads may drive the game. In a computer's browser, only while the game's page has the
 * focus: the pad may be playing something in another window. The wallpaper and the Android app
 * read them as before.
 */
export function padsLive(): boolean {
  if (WALLPAPER) return true;
  if ((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return true;
  return document.hasFocus();
}

/**
 * Unified input: keyboard (WASD/ZQSD by physical key + arrows), all standard gamepads
 * (Xbox, PlayStation, Switch via the Gamepad API) and a floating virtual joystick
 * driven by touch or mouse.
 */
export class Input {
  x = 0; y = 0;
  boost = false;
  source: 'keyboard' | 'gamepad' | 'pointer' = 'pointer';
  private keys = new Set<string>();
  private joy = { active: false, id: -1, cx: 0, cy: 0, x: 0, y: 0 };
  private padPrev: boolean[] = [];
  private listeners: Partial<Record<Action, (() => void)[]>> = {};
  readonly radius = 56;
  base: HTMLDivElement;
  knob: HTMLDivElement;
  enabled = true;
  /** off on the desktop wallpaper, where dragging draws the selection box */
  joystick = true;

  constructor(zone: HTMLElement) {
    this.base = document.createElement('div');
    this.base.className = 'joy';
    this.knob = document.createElement('div');
    this.knob.className = 'joy-knob';
    this.base.appendChild(this.knob);
    document.body.appendChild(this.base);

    addEventListener('keydown', e => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.source = 'keyboard';
      if (e.code === 'Escape') this.emit('menu');
      if (e.code === 'Space') this.emit('action');
      if (e.code === 'KeyE' || e.code === 'KeyF') this.emit('action2');
      if (e.code === 'KeyC' || e.code === 'Tab') { e.preventDefault(); this.emit('collection'); }
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.endJoy(); });

    zone.addEventListener('pointerdown', e => {
      if (!this.enabled || !this.joystick || this.joy.active) return;
      try { zone.setPointerCapture(e.pointerId); } catch { /* not capturable: window listeners below still track it */ }
      this.source = 'pointer';
      Object.assign(this.joy, { active: true, id: e.pointerId, cx: e.clientX, cy: e.clientY, x: 0, y: 0 });
      this.base.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      this.base.classList.add('on');
      this.knob.style.transform = 'translate(-50%, -50%)';
    });
    addEventListener('pointermove', e => {
      if (!this.joy.active || e.pointerId !== this.joy.id) return;
      let dx = e.clientX - this.joy.cx, dy = e.clientY - this.joy.cy;
      const d = Math.hypot(dx, dy);
      const R = this.radius;
      if (d > R) {
        // the base follows the finger so the stick never "sticks"
        const over = d - R;
        this.joy.cx += (dx / d) * over; this.joy.cy += (dy / d) * over;
        this.base.style.transform = `translate(${this.joy.cx}px, ${this.joy.cy}px)`;
        dx = e.clientX - this.joy.cx; dy = e.clientY - this.joy.cy;
      }
      this.joy.x = dx / R; this.joy.y = dy / R;
      this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    });
    const end = (e: PointerEvent) => { if (e.pointerId === this.joy.id) this.endJoy(); };
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  private endJoy() {
    this.joy.active = false; this.joy.id = -1; this.joy.x = this.joy.y = 0;
    this.base.classList.remove('on');
  }

  on(a: Action, fn: () => void) { (this.listeners[a] ??= []).push(fn); }
  private emit(a: Action) { this.listeners[a]?.forEach(f => f()); }

  update() {
    let x = 0, y = 0;
    const k = this.keys;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (x || y) { const l = Math.hypot(x, y); x /= l; y /= l; }
    this.boost = k.has('ShiftLeft') || k.has('ShiftRight');

    // gamepads
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const live = padsLive();
    for (const gp of pads) {
      if (!gp) continue;
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      // edge-triggered buttons: A/Cross = action, X/Square = action 2, Y/Triangle = collection, Start/Options/+ = menu
      const press = [b(0), b(9), b(2), b(3)];
      // out of focus: the pad is ignored, but its buttons are remembered, so that one still held
      // when the focus comes back doesn't count as a fresh press
      if (!live) { this.padPrev = press; break; }
      let gx = gp.axes[0] ?? 0, gy = gp.axes[1] ?? 0;
      const dz = Math.hypot(gx, gy);
      if (dz < 0.18) { gx = gy = 0; } else { const s = (dz - 0.18) / 0.82 / dz; gx *= s; gy *= s; }
      if (b(12)) gy = -1; if (b(13)) gy = 1; if (b(14)) gx = -1; if (b(15)) gx = 1;
      if (gx || gy) { x = gx; y = gy; this.source = 'gamepad'; }
      if (b(7) || b(5) || b(6) || b(4)) this.boost = true;
      if (press[0] && !this.padPrev[0]) { this.emit('action'); this.source = 'gamepad'; }
      if (press[1] && !this.padPrev[1]) this.emit('menu');
      if (press[2] && !this.padPrev[2]) this.emit('action2');
      if (press[3] && !this.padPrev[3]) this.emit('collection');
      this.padPrev = press;
      break;
    }

    if (this.joy.active) { x = this.joy.x; y = this.joy.y; }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    this.x = this.enabled ? clamp(x, -1, 1) : 0;
    this.y = this.enabled ? clamp(y, -1, 1) : 0;
    if (!this.enabled) this.boost = false; // a menu is open: it doesn't push the pilot either
  }
}
