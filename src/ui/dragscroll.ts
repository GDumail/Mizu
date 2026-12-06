import { el, ICONS } from './dom';

/**
 * Scrolling the sheets without a wheel, for the desktop wallpaper: Wallpaper Engine passes the
 * mouse's moves and clicks on to the page, but not its wheel, and dragging a scrollbar doesn't work.
 */

/**
 * A button that reacts on the press, as the action buttons do (Wallpaper Engine can report the release
 * somewhere else). Only the press: a release alone comes from a click that began in another window
 * (minimising one over the corner, say) and must not toggle anything on the pond.
 */
export function press(b: HTMLElement, fn: () => void) {
  b.addEventListener('pointerdown', e => { e.stopPropagation(); fn(); });
}

/** The list of the sheet open in `root`, if it scrolls (a koi's detail first, when it does). */
function openList(root: HTMLElement): HTMLElement | null {
  const m = root.querySelector<HTMLElement>('.modal.on');
  if (!m) return null;
  // a koi's detail open over the list: only it (when it scrolls), never the list under it
  const det = m.querySelector<HTMLElement>('.coll-detail.on');
  if (det) return det.scrollHeight > det.clientHeight + 1 ? det : null;
  // the garden's list of koi to place, open over its sheet
  const pick = m.querySelector<HTMLElement>('.garden-picker.on .gp-grid');
  if (pick) return pick;
  return m.querySelector<HTMLElement>('.sheet.wide .body') ?? m.querySelector<HTMLElement>('.sheet');
}

/**
 * A band at the top and at the bottom of the open list, with a chevron, shown when there is more
 * that way: resting the mouse on one scrolls (faster nearer the edge), clicking one turns a page.
 */
export function scrollZones(root: HTMLElement) {
  const H = 52;
  const zones = ([-1, 1] as const).map(dir => {
    const z = el('div', 'wscroll ' + (dir < 0 ? 'up' : 'down'), dir < 0 ? ICONS.up : ICONS.down);
    return { z, dir, on: false };
  });
  let over: { dir: number; depth: number; since: number } | null = null;
  for (const { z, dir } of zones) {
    z.addEventListener('pointermove', e => {
      const r = z.getBoundingClientRect(), k = (e.clientY - r.top) / r.height;
      over = { dir, depth: dir < 0 ? 1 - k : k, since: over?.dir === dir ? over.since : performance.now() };
    });
    z.addEventListener('pointerleave', () => { over = null; });
    press(z, () => {
      const t = openList(root);
      t?.scrollBy({ top: dir * t.clientHeight * 0.8, behavior: 'smooth' });
    });
  }
  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = openList(root);
    for (const zz of zones) {
      let on = false;
      if (t) {
        const room = zz.dir < 0 ? t.scrollTop > 1 : t.scrollTop < t.scrollHeight - t.clientHeight - 1;
        // below a header that stays at the top of the list (the settings' title and close button)
        const head = t.querySelector<HTMLElement>(':scope > header')?.offsetHeight ?? 0;
        on = room && t.offsetHeight > H * 3;
        if (on) place(zz.z, t, zz.dir < 0 ? head : t.offsetHeight - H, H);
      }
      if (on !== zz.on) { zz.on = on; zz.z.classList.toggle('on', on); }
    }
    // a short pause first, so passing over a band on the way somewhere doesn't scroll
    if (t && over && now - over.since > 160 && zones.some(z => z.on && z.dir === over!.dir)) {
      t.scrollTop += over.dir * (260 + 1100 * over.depth * over.depth) * dt;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Lays a band over the list `t`, `y` pixels from its top: inside the list's sheet's window (the
 * modal), where it leans with the sheet (the same 3D turn about the same point), so it always
 * covers the sheet exactly, wherever the mouse leans it.
 */
function place(z: HTMLElement, t: HTMLElement, y: number, h: number) {
  const m = t.closest<HTMLElement>('.modal'), sheet = t.closest<HTMLElement>('.sheet');
  if (!m || !sheet) return;
  if (z.parentElement !== m) m.appendChild(z);
  // positions in the modal as laid out (before any transform)
  const at = (e: HTMLElement) => {
    let x = 0, yy = 0;
    for (let c: HTMLElement | null = e; c && c !== m; c = c.offsetParent as HTMLElement | null) { x += c.offsetLeft; yy += c.offsetTop; }
    return [x, yy];
  };
  const [lx, ly] = at(t), [sx, sy] = at(sheet);
  const cs = getComputedStyle(sheet);
  const top = ly + y;
  Object.assign(z.style, {
    left: lx + 'px', width: t.offsetWidth + 'px', top: top + 'px', height: h + 'px',
    // the sheet fades in as it opens: the band with it (or it shows alone, a white strip)
    opacity: cs.opacity,
    transform: cs.transform,
    transformOrigin: `${sx + sheet.offsetWidth / 2 - lx}px ${sy + sheet.offsetHeight / 2 - top}px`,
  });
}

/**
 * Dragging the list itself, in case the mouse's moves come through while its button is held:
 * a drag of more than a few pixels scrolls, and the click that ends it opens nothing.
 */
export function dragScroll(root: HTMLElement) {
  let list: HTMLElement | null = null, id = -1, y0 = 0, top0 = 0, moved = false;
  const scrollable = (t: EventTarget | null) => {
    for (let e = t instanceof HTMLElement ? t : null; e && e !== root; e = e.parentElement) {
      const o = getComputedStyle(e).overflowY;
      if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 1) return e;
    }
    return null;
  };
  root.addEventListener('pointerdown', e => {
    moved = false;
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    list = scrollable(e.target);
    if (list) { id = e.pointerId; y0 = e.clientY; top0 = list.scrollTop; }
  }, true);
  addEventListener('pointermove', e => {
    if (!list || e.pointerId !== id) return;
    const dy = e.clientY - y0;
    if (Math.abs(dy) > 6) moved = true;
    if (moved) list.scrollTop = top0 - dy;
  }, true);
  addEventListener('pointerup', () => { list = null; }, true);
  addEventListener('click', e => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);
}
