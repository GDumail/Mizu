/**
 * Scrolling by dragging, for the desktop wallpaper: Wallpaper Engine passes the mouse's moves and
 * clicks on to the page, but not its wheel, so the sheets' lists are pulled up and down instead.
 * A drag of more than a few pixels scrolls, and the click that ends it opens nothing.
 */
export function dragScroll(root: HTMLElement) {
  let el: HTMLElement | null = null, id = -1, y0 = 0, top0 = 0, moved = false;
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
    el = scrollable(e.target);
    if (el) { id = e.pointerId; y0 = e.clientY; top0 = el.scrollTop; }
  }, true);
  addEventListener('pointermove', e => {
    if (!el || e.pointerId !== id) return;
    const dy = e.clientY - y0;
    if (Math.abs(dy) > 6) moved = true;
    if (moved) el.scrollTop = top0 - dy;
  }, true);
  addEventListener('pointerup', () => { el = null; }, true);
  addEventListener('click', e => { if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); } }, true);
}
