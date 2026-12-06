/**
 * Mouse parallax for the tilted 3D UI (desktop only). Exposes the smoothed cursor
 * position as CSS variables --px / --py, at half strength: [-0.5, 0.5]. Touch devices keep a flat UI (see CSS).
 */
export function initParallax() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const root = document.documentElement;
  /** how far the UI leans with the cursor (1 = the full angles written in the CSS) */
  const K = 0.5;
  let tx = 0, ty = 0, x = 0, y = 0, running = false;
  const tick = () => {
    x += (tx - x) * 0.08;
    y += (ty - y) * 0.08;
    root.style.setProperty('--px', (x * K).toFixed(4));
    root.style.setProperty('--py', (y * K).toFixed(4));
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.0005) requestAnimationFrame(tick);
    else running = false;
  };
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    tx = (e.clientX / innerWidth) * 2 - 1;
    ty = (e.clientY / innerHeight) * 2 - 1;
    if (!running) { running = true; requestAnimationFrame(tick); }
  });
  document.addEventListener('mouseleave', () => { tx = 0; ty = 0; if (!running) { running = true; requestAnimationFrame(tick); } });
}
