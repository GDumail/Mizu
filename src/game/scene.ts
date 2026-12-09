import { clamp, css, mix } from '../core/math';
import { diag } from '../core/diag';
import type { KoiBody } from './koi/body';
import type { View } from './koi/render';
import type { Particles } from './particles';
import { waterLook, type BiomeW } from './world/biomes';
import type { BiomeDecor } from './world/decor';
import type { Environment } from './world/environment';
import type { Fauna, FaunaCtx } from './world/fauna';
import type { NightLife } from './world/nightlife';
import type { Caustics, PondFloor } from './world/pond';
import type { Sky } from './world/sky';
import type { LilyPads, Surface } from './world/surface';

/** Everything a piece of pond is drawn with: the open pond has one, the garden its own. */
export interface World {
  floor: PondFloor; caustics: Caustics; surface: Surface; lilies: LilyPads; decor: BiomeDecor;
  sky: Sky; nightlife: NightLife; fauna: Fauna; particles: Particles;
  fogTex: HTMLCanvasElement; vignette: HTMLCanvasElement;
}

/** What differs between the open pond and the garden: their koi, and a few touches of their own. */
export interface WorldPass {
  env: Environment; time: number; dt: number;
  /** biome weights of the floor under the camera (the water's look) */
  floorW: BiomeW;
  /** the caustics' clock */
  causticT: number;
  /** the koi swimming here (they bend the kelp; the night's fireflies follow them) */
  player: KoiBody; others: KoiBody[];
  /** builds the fauna's context (pads are filled in later) */
  fauna: Omit<FaunaCtx, 'v' | 'env' | 'time' | 'dt' | 'surface' | 'pads'>;
  /** draws the koi (rasterised, shadows, bodies), between the water and the scenery above it */
  koi: (ctx: CanvasRenderingContext2D) => void;
  /** where the lily pads give way (the koi's head and middle) */
  padHide: { x: number; y: number; r: number }[];
  /** optional touches, at their place in the layering */
  afterHigh?: (ctx: CanvasRenderingContext2D) => void;
  afterSurface?: (ctx: CanvasRenderingContext2D) => void;
  overlays?: (ctx: CanvasRenderingContext2D) => void;
  auras?: (ctx: CanvasRenderingContext2D) => void;
  spirits?: (ctx: CanvasRenderingContext2D) => void;
  late?: (ctx: CanvasRenderingContext2D) => void;
}

/**
 * One frame of the pond, layer by layer: floor, its scenery and creatures, the water, the koi,
 * what rises over them, the surface and its pads, petals and rain, mist and light, the sky's
 * reflections, glows and night life, and the vignette. The open pond and the garden both draw
 * through here, so they always look the same.
 */
export function renderWorld(ctx: CanvasRenderingContext2D, v: View, W: World, p: WorldPass) {
  const { env, time, dt } = p, pal = env.palette, w = env.weather;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  W.floor.draw(ctx, v, time);
  diag.lap('floor');
  // the koi brushing through kelp bend it: a few points along each spine, with their speed
  const push = W.decor.pushers;
  push.length = 0;
  for (const b of [p.player, ...p.others]) {
    const vx = Math.cos(b.heading) * b.speed, vy = Math.sin(b.heading) * b.speed;
    for (const i of [0, 4, 8, 12]) push.push({ x: b.px[i], y: b.py[i], r: b.length * (i === 12 ? 0.07 : 0.12), vx, vy });
  }
  W.decor.drawFloor(ctx, v, env, time);
  diag.lap('decorFloor');
  const fc: FaunaCtx = { ...p.fauna, v, env, time, dt, surface: W.surface, pads: [] };
  W.fauna.drawFloor(ctx, fc);
  diag.lap('faunaFloor');

  // every biome has its own water: clearer over shallows, milky, golden, dark... (see WATER)
  const wl = waterLook(p.floorW);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = css(mix(pal.water, [255, 255, 255], clamp(0.42 + wl.clear, 0.2, 0.97)));
  ctx.fillRect(0, 0, v.w, v.h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = css(mix(pal.water, wl.tint, Math.min(0.8, wl.tintK)), (pal.waterAlpha * 0.55 + w.cloud * 0.05) * clamp(1 - wl.veil, 0.1, 1.5));
  ctx.fillRect(0, 0, v.w, v.h);

  // caustics are part of the pond's identity: always drawn (moonlight keeps them alive at night,
  // the night tint applied later dims them naturally)
  const sunOrMoon = 0.6 + 0.4 * env.daylight;
  W.caustics.draw(ctx, v, p.causticT, 0.042 * pal.caustic * Math.max(0.1, 1 + wl.caustic) * sunOrMoon * (1 - w.cloud * 0.35) * (1 + w.fog * 0.6));
  diag.lap('water');

  p.koi(ctx);
  ctx.globalAlpha = 1;
  diag.lap('koiDraw');
  W.decor.drawHigh(ctx, v, env, time);
  diag.lap('decorHigh');
  W.fauna.drawWater(ctx, fc);
  diag.lap('faunaWater');
  p.afterHigh?.(ctx);
  diag.lap('veil');

  W.surface.pads = W.lilies.lastDraws.map(d => ({ x: d.x + d.s.width / 2, y: d.y + d.s.height / 2, r: d.r }));
  W.surface.update(dt, v, env, time);
  W.surface.draw(ctx, v, env, time);
  diag.lap('surface');
  p.afterSurface?.(ctx);
  diag.lap('rings');

  W.lilies.draw(ctx, v, env, time, dt, p.padHide);
  diag.lap('lilies');
  // the frogs sit on the pads as drawn this frame (last frame's spots lag a pixel behind as the view moves: they shook)
  fc.pads = W.lilies.lastDraws.map(d => ({ x: d.x + d.s.width / 2, y: d.y + d.s.height / 2, r: d.r, id: d.id, kind: d.kind }));
  W.fauna.drawPads(ctx, fc);
  W.fauna.drawSky(ctx, fc);
  diag.lap('faunaSky');
  W.decor.drawAir(ctx, v, env, time, dt, W.surface);
  diag.lap('decorAir');
  W.surface.drawAir(ctx);
  diag.lap('rain');

  if (w.fog > 0.02) {
    const ft = 128 * 3;
    const fx = ((time * 4 - v.camX * v.ppu * 1.1) % ft + ft) % ft, fy = ((time * 1.5 - v.camY * v.ppu * 1.1) % ft + ft) % ft;
    // a light, drifting mist: the water and its caustic tiles stay readable through it
    ctx.globalAlpha = w.fog * 0.5;
    for (let y = -ft + fy; y < v.h; y += ft) for (let x = -ft + fx; x < v.w; x += ft) ctx.drawImage(W.fogTex, Math.round(x), Math.round(y), ft, ft);
    ctx.globalAlpha = w.fog * 0.12;
    ctx.fillStyle = '#e8eeee';
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalAlpha = 1;
  }

  const tn = env.tint;
  if (tn[0] < 254 || tn[1] < 254 || tn[2] < 254) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = css(tn);
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalCompositeOperation = 'source-over';
  }
  p.overlays?.(ctx);
  // the sky on the water: moon, stars, aurora, rainbow, golden hours
  diag.lap('overlays');
  W.sky.draw(ctx, v, env, time, dt, W.lilies.lastDraws);
  diag.lap('sky');
  // auras glow through the night
  p.auras?.(ctx);
  W.surface.drawGlow(ctx, v, time);
  W.decor.drawGlow(ctx, v, env, time, dt);
  diag.lap('glow');
  W.nightlife.draw(ctx, v, env, time, dt, p.player, p.others, p.floorW, W.particles);
  diag.lap('nightlife');
  W.fauna.drawGlow(ctx, fc);
  diag.lap('faunaGlow');
  p.spirits?.(ctx);
  ctx.globalCompositeOperation = 'source-over';
  diag.lap('spirits');
  W.particles.draw(ctx, v);
  diag.lap('particles');
  p.late?.(ctx);

  if (env.lightning > 0) {
    ctx.globalAlpha = env.lightning * env.lightning * 0.55;
    ctx.fillStyle = '#f4f8ff';
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.globalAlpha = 1;
  }
  ctx.drawImage(W.vignette, 0, 0);
}

/** the vignette of a view of this size: the pond darkens softly toward the edges */
export function paintVignette(cv: HTMLCanvasElement, w: number, h: number) {
  cv.width = w; cv.height = h;
  const vc = cv.getContext('2d')!;
  const g = vc.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  g.addColorStop(0, 'rgba(10,30,36,0)');
  g.addColorStop(1, 'rgba(10,30,36,0.38)');
  vc.fillStyle = g; vc.fillRect(0, 0, w, h);
}
