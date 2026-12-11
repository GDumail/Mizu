import { el, tx } from './dom';
import { padsLive } from '../input/input';

declare const __APP_VERSION__: string;

/**
 * Title overlay. On black while the pond gets ready (its first frames are heavy), then the pond
 * shows through a dark veil and the prompt appears. Resolves on the first interaction after that
 * (unlocks audio).
 */
export function showTitle(parent: HTMLElement, ready: Promise<void>): Promise<void> {
  const root = el('div', 'title');
  const block = el('div', 'block');
  block.append(el('h1', '', 'Miz<span>u</span>'), tx('title.tagline', 'div', 'tagline'));
  const cta = el('div', 'cta');
  const touch = matchMedia('(pointer: coarse)').matches;
  cta.append(el('span', 'dot'), tx(touch ? 'title.start' : 'title.startKey'));
  block.appendChild(cta);
  root.append(block, el('div', 'ver', 'v' + __APP_VERSION__));
  parent.appendChild(root);
  let live = false;
  ready.then(() => { live = true; root.classList.add('live'); });
  return new Promise(resolve => {
    let done = false;
    const go = () => {
      if (done || !live) return;
      done = true;
      removeEventListener('keydown', go);
      clearInterval(pad);
      root.classList.add('out');
      setTimeout(() => root.remove(), 1000);
      resolve();
    };
    root.addEventListener('pointerdown', go);
    addEventListener('keydown', go);
    // gamepads: only a fresh press (released → pressed) after the title has settled counts
    const FACE = [0, 1, 2, 3, 9]; // A/B/X/Y (Cross/Circle/Square/Triangle) + Start/Options
    const born = performance.now();
    const prev = new Map<number, boolean[]>();
    const pad = window.setInterval(() => {
      for (const g of navigator.getGamepads?.() ?? []) {
        if (!g) continue;
        const now = g.buttons.map(b => b.pressed);
        const before = prev.get(g.index);
        prev.set(g.index, now);
        // in a computer's browser, only while the page has the focus
        if (before && padsLive() && performance.now() - born > 600 && FACE.some(i => now[i] && !before[i])) go();
      }
    }, 50);
  });
}
