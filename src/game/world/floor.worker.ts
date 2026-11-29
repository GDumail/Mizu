import { floorPixels } from './floorgen';

/** Builds floor chunk pixels off the main thread. */
self.onmessage = (e: MessageEvent<{ cx: number; cy: number; q: number }>) => {
  const { cx, cy, q } = e.data;
  const px = floorPixels(cx, cy, q);
  (self as unknown as Worker).postMessage({ cx, cy, q, px }, [px.buffer]);
};
