import '@fontsource-variable/montserrat/wght-italic.css';
import './ui/styles.css';
import { sound } from './audio/sound';
import { diag } from './core/diag';
import { effectName } from './game/effects';
import { Game } from './game/game';
import { setLang, t } from './i18n';
import { defaultSave, fingerprint, importCode, load, persist, setReadOnly, wipe, type SaveData } from './save/save';
import { listenWallpaper, WALLPAPER } from './wallpaper';
import { ActionBar } from './ui/actions';
import { CaptureCard, hint } from './ui/capture';
import { el, snack } from './ui/dom';
import { dragScroll, press, scrollZones } from './ui/dragscroll';
import { Collection } from './ui/collection';
import { Garden } from './ui/garden';
import { rarityName, speciesName } from './game/koi/catalog';
import { Hud } from './ui/hud';
import { Bench } from './game/bench';
import { BenchBar } from './ui/bench';
import { exportBench } from './core/diag';
import { initParallax } from './ui/parallax';
import { SettingsPanel } from './ui/settings';
import { showTitle } from './ui/title';

const ui = document.getElementById('ui')!;
diag.watch();
diag.event('start');
initParallax();
let save: SaveData = load();
if (save.settings.lang) setLang(save.settings.lang);

const hud = new Hud(ui);
const game = new Game(save, hud);
const card = new CaptureCard(ui);
game.onCapture = e => {
  card.push(e);
  if (game.save.koi.length >= 2) tip('collection', 'tip.collection', 4200);
};
/** One-time tips, remembered in the save. */
function tip(id: string, k: Parameters<typeof t>[0], delay = 0) {
  if (WALLPAPER || game.save.hints?.includes(id)) return;
  (game.save.hints ??= []).push(id);
  setTimeout(() => hint(t(k)), delay);
}
game.onHint = k => hint(t(k));
game.onMaxBonus = e => setTimeout(() => hud.toast(t('capture.maxBonus'), effectName(e)), 1800);
// the frozen lake only freezes in winter: the rest of the year it is a clear mountain lake
game.onBiome = b => hud.toast(t('biome.zone'), t(('biome.' + (b === 'frost' && game.env.season !== 'winter' ? 'frostThaw' : b)) as Parameters<typeof t>[0]));
// fireworks are heard a moment after they are seen
game.sky.onBurst = (delay, size) => sound.firework(delay, size);
game.onJet = () => hud.toast(t('jet.small'), t('jet.big'));
const actions = new ActionBar(ui, game);
const collection = new Collection(ui, game);
collection.onClose = () => { game.paused = false; game.input.enabled = true; };
const garden = new Garden(ui, game);
garden.onClose = () => { game.paused = false; game.input.enabled = true; };

const applySettings = () => {
  const s = save.settings;
  sound.setVolumes(s.music, s.sfx, s.ambience);
  game.env.locks = { season: s.lockSeason ?? -1, weather: (s.lockWeather ?? '') as typeof game.env.locks.weather, time: s.lockTime ?? -1 };
  document.body.classList.toggle('no-card', !(s.koiCard ?? !WALLPAPER));
  game.resize();
  persist(save);
};

/** another save takes over (imported from a code) */
const replaceSave = (d: SaveData) => { save = d; game.save = d; game.setActive(d.active); if (d.settings.lang) setLang(d.settings.lang); applySettings(); };

const settings = new SettingsPanel(ui, {
  save: () => save,
  apply: applySettings,
  replace: replaceSave,
  reset: () => {
    wipe();
    save = defaultSave();
    game.save = save;
    game.setActive(save.active);
    applySettings();
  },
  close: () => { game.paused = false; game.input.enabled = true; },
  bench: () => startBench(),
});

// benchmark: the koi tours every area in every season, then the result goes into the downloads
const bench = new Bench(game);
const benchBar = new BenchBar(ui, () => bench.stop());
let benchShown = 0;
const benchLine = () => {
  const s = bench.stops[bench.i];
  if (s) benchBar.set(bench.i, bench.stops.length, s.biome, s.season, s.time, s.weather, bench.remaining);
};
bench.onStop = () => benchLine();
bench.onDone = async text => {
  benchBar.show(false);
  hud.show(true); actions.show(true);
  if (!text) { snack(t('bench.stopped')); return; }
  const how = await exportBench(text);
  snack(t(('diag.' + how) as Parameters<typeof t>[0]));
};
function startBench() {
  if (bench.running) return;
  settings.close();
  hud.show(false); actions.show(false);
  benchBar.show(true);
  // let the settings sheet slide away before the (short) search for the areas
  setTimeout(() => bench.start(), 450);
}

const openGarden = () => {
  if (!game.playing || settings.isOpen || collection.isOpen) return;
  if (garden.isOpen) { garden.close(); return; }
  game.paused = true;
  game.input.enabled = false;
  garden.open();
};

const openCollection = () => {
  if (!game.playing || settings.isOpen || garden.isOpen) return;
  if (collection.isOpen) { collection.close(); return; }
  game.paused = true;
  game.input.enabled = false;
  collection.open();
};

const openSettings = () => {
  if (!game.playing) return;
  if (collection.isOpen) { collection.close(); return; }
  if (garden.isOpen) { garden.close(); return; }
  if (settings.isOpen) { settings.close(); return; }
  game.paused = true;
  game.input.enabled = false;
  settings.open();
};
hud.btnSettings.onclick = () => { sound.tap(3); openSettings(); };
hud.btnCollection.onclick = () => { sound.tap(1); openCollection(); };
hud.btnGarden.onclick = () => { sound.tap(2); openGarden(); };
const setAuto = (on: boolean, announce = true) => {
  game.autoplay = on;
  diag.event('autoplay', { on: on ? 1 : 0 });
  save.settings.autoplay = on;
  hud.btnAuto.classList.toggle('on', on);
  persist(save);
  if (announce) { sound.tap(on ? 4 : 1); snack(t(on ? 'auto.on' : 'auto.off')); }
};
hud.btnAuto.onclick = () => setAuto(!game.autoplay);
addEventListener('keydown', e => { if (e.code === 'KeyP' && game.playing && !e.repeat) setAuto(!game.autoplay); });
game.onAutoUse = i => actions.flash(i);
setAuto(!!save.settings.autoplay, false);

// desktop wallpaper (Wallpaper Engine): no title, no joystick (dragging on the desktop draws the
// selection box), the koi swims on its own and/or toward the mouse, options from Wallpaper Engine's panel
/** shortest time between two frames (ms): 30 per second unless Wallpaper Engine says otherwise */
let wallpaperGap = 1000 / 30 - 3;
let wallpaperPaused = false;
/** Mizu's own frame rate from the panel (0: follow Wallpaper Engine's setting, `engineFps`) */
let ownFps = 0, engineFps = 30;
const pace = () => { wallpaperGap = Math.max(0, 1000 / (ownFps || engineFps) - 3); };
if (WALLPAPER) {
  document.body.classList.add('wallpaper');
  game.input.joystick = false;
  // the mouse resting somewhere doesn't hold the koi back for long
  game.manualHold = 6;
  addEventListener('pointermove', e => game.pointAt(e.clientX, e.clientY));
  document.getElementById('game')!.addEventListener('pointerdown', e => game.pointAt(e.clientX, e.clientY, true));
  // the game's own buttons (auto, garden, collection, settings) react on the press there (see `press`)
  const auto = () => {
    const c = save.settings.wpControl === 'auto' ? 'both' : 'auto';
    setControl(c);
    persist(save);
    sound.tap(c === 'auto' ? 4 : 1);
    notice(t(c === 'auto' ? 'wp.autoFull' : 'wp.autoIdle'));
  };
  for (const [b, fn] of [
    [hud.btnAuto, auto], [hud.btnGarden, () => { sound.tap(2); openGarden(); }],
    [hud.btnCollection, () => { sound.tap(1); openCollection(); }], [hud.btnSettings, () => { sound.tap(3); openSettings(); }],
    [hud.card, () => { sound.tap(2); openCollection(); }],
  ] as [HTMLElement, () => void][]) { b.onclick = null; press(b, fn); }
  // no wheel on the desktop: bands at the ends of the sheets' lists scroll them, and so does dragging
  scrollZones(ui);
  dragScroll(ui);
  // should two copies of the wallpaper ever share one storage, only the first writes the save
  navigator.locks?.request('mizu.save', { ifAvailable: true }, lock => {
    if (!lock) { setReadOnly(true); return; }
    return new Promise<void>(() => {});
  }).catch(() => {});
  // a short line on the pond, seen even with the interface hidden
  const note = el('div', 'wp-note');
  document.body.appendChild(note);
  let noteT = 0;
  const notice = (msg: string) => {
    note.textContent = msg; note.classList.add('on');
    clearTimeout(noteT); noteT = window.setTimeout(() => note.classList.remove('on'), 3500);
  };
  // a young koi born in the garden is told on the pond too (the capture card is hidden with the interface)
  const onCapture = game.onCapture;
  game.onCapture = e => {
    onCapture?.(e);
    if (e.born) notice(`${t('garden.born')} · ${speciesName(e.species)} · ${rarityName(e.species.rarity)}`);
  };
  // a save code pasted in the panel replaces the wallpaper's progress, once (the panel keeps the code
  // and sends it again at every start: its fingerprint, kept in the save, says it was taken)
  const takeCode = (code: string) => {
    if (!code) return;
    const mark = fingerprint(code);
    if (save.settings.wpImported === mark) return;
    const d = importCode(code);
    if (!d) { save.settings.wpImported = mark; persist(save); notice(t('wp.importBad')); return; }
    d.settings.wpImported = mark;
    d.settings.wpPanel = save.settings.wpPanel;
    d.settings.wpControl = save.settings.wpControl;
    replaceSave(d);
    notice(t('wp.imported'));
  };
  /**
   * How the koi swims: on its own ('auto'), toward the mouse ('mouse'), or on its own while the mouse
   * rests ('both'); the auto button switches between the first and the last
   */
  const setControl = (c: string) => {
    save.settings.wpControl = c;
    game.follow = c !== 'auto';
    setAuto(c !== 'mouse', false);
    hud.btnAuto.classList.toggle('on', c === 'auto');
  };
  listenWallpaper({
    options: o => {
      takeCode(o.code);
      const s = save.settings;
      // only what was changed in the panel since last time (the rest may have been changed on the pond)
      const now: Record<string, number | string> = {
        music: o.musicOn ? o.music : 0, ambience: o.soundOn ? o.ambience : 0, sfx: o.soundOn ? o.sfx : 0,
        time: o.time, season: o.season, weather: o.weather, control: o.control,
      };
      const last = (s.wpPanel ??= {});
      const changed = (k: string) => { const c = last[k] !== now[k]; last[k] = now[k]; return c; };
      if (changed('music')) s.music = o.musicOn ? o.music : 0;
      if (changed('ambience')) s.ambience = o.soundOn ? o.ambience : 0;
      if (changed('sfx')) s.sfx = o.soundOn ? o.sfx : 0;
      if (changed('time')) s.lockTime = o.time;
      if (changed('season')) s.lockSeason = o.season;
      if (changed('weather')) s.lockWeather = o.weather;
      setControl(changed('control') ? o.control : s.wpControl ?? o.control);
      document.body.classList.toggle('wp-noui', !o.ui);
      document.body.classList.toggle('wp-btns-on', o.buttons);
      ownFps = o.fps; pace();
      applySettings();
    },
    fps: n => { engineFps = n; pace(); },
    paused: on => {
      wallpaperPaused = on;
      sound.pause(on);
      if (on) game.persist();
    },
  });
}
hud.card.style.cursor = 'pointer';
if (!WALLPAPER) hud.card.onclick = () => { sound.tap(2); openCollection(); };
game.input.on('collection', openCollection);
game.input.on('action', () => actions.fire(0));
game.input.on('action2', () => actions.fire(1));
game.input.on('menu', openSettings);

if (import.meta.env.DEV) Object.assign(window, { game, sound, diag, bench });

// main loop
let last = performance.now();
let cost = 8, slowFor = 0, fastFor = 0, playFor = 0, calmFor = 0;
function frame(now: number) {
  // held at 60 (or at the wallpaper's rate): on a faster screen, refreshes are skipped (evenly paced).
  // A struggling device gets fewer frames rather than less of the pond: 60 at reduced quality, 30 at low
  const gap = WALLPAPER ? wallpaperGap : game.quality === 0 ? 1000 / 30 - 3 : game.save.settings.fps60 || game.quality < 2 ? 13 : 0;
  if ((gap && now - last < gap) || wallpaperPaused) {
    if (wallpaperPaused) last = now;
    requestAnimationFrame(frame);
    return;
  }
  const raw = now - last;
  const dt = Math.min(0.05, Math.max(0, raw / 1000));
  last = now;
  const t0 = performance.now();
  diag.begin();
  game.update(dt);
  diag.lap('update');
  game.render(dt);
  diag.lap('rest');
  const spent = performance.now() - t0;
  diag.end(raw, spent);
  if (bench.running) {
    bench.frame(dt, raw, spent);
    if ((benchShown += dt) > 1) { benchShown = 0; benchLine(); }
  }
  // auto quality: step down when frames get expensive, back up when there is headroom
  cost += (spent - cost) * 0.05;
  playFor = game.playing ? playFor + dt : 0;
  // the first seconds are always heavier (floor generation, JIT warm-up): never judge them; nor a
  // teleport and the building of the floor it lands on, nor the few seconds after
  calmFor = game.building ? 0 : calmFor + dt;
  if (game.playing && !document.hidden && playFor > 8 && calmFor > 4 && !bench.running) {
    slowFor = cost > 13 ? slowFor + dt : 0;
    fastFor = cost < 5 ? fastFor + dt : 0;
    if (slowFor > 3 && game.quality > 0) { diag.event('quality', { to: game.quality - 1, cost: Math.round(cost * 10) / 10 }); game.quality--; slowFor = 0; game.resize(); game.render(0); game.particles.cap = game.quality ? 600 : 250; }
    if (fastFor > 20 && game.quality < 2) { diag.event('quality', { to: game.quality + 1, cost: Math.round(cost * 10) / 10 }); game.quality++; fastFor = 0; game.resize(); game.render(0); game.particles.cap = 600; }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => { if (document.hidden) game.persist(); });
addEventListener('pagehide', () => game.persist());

// Android hardware back: close what is open, otherwise open settings (never quits by accident)
const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
if (cap?.isNativePlatform?.()) {
  import('@capacitor/app').then(({ App }) => {
    App.addListener('backButton', () => {
      if (collection.isOpen) collection.close();
      else if (settings.isOpen) settings.close();
      else openSettings();
    });
    App.addListener('pause', () => game.persist());
  });
} else if ('serviceWorker' in navigator && import.meta.env.PROD && !WALLPAPER) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// music starts on the title screen, at the player's saved volumes. Browsers may block audio until
// the first touch / key / click: in that case it starts on that first interaction.
sound.setVolumes(save.settings.music, save.settings.sfx, save.settings.ambience);
sound.unlock().catch(() => {});
const wake = () => { sound.unlock().catch(() => {}); };
for (const ev of ['pointerdown', 'keydown', 'touchstart'] as const) addEventListener(ev, wake, { once: true, capture: true });

(WALLPAPER ? Promise.resolve() : showTitle(ui)).then(() => {
  sound.unlock().then(applySettings);
  applySettings();
  game.playing = true;
  diag.event('play', { auto: game.autoplay ? 1 : 0 });
  hud.show(true);
  actions.show(true);
  const src = matchMedia('(pointer: coarse)').matches ? 'tip.moveTouch' : navigator.getGamepads?.().some(Boolean) ? 'tip.movePad' : 'tip.moveKeys';
  tip('move', src, 1400);
  game.onActiveChange = (prev => () => { prev?.(); if (game.actives.length && game.playing) tip('ability', 'tip.ability', 600); })(game.onActiveChange);
  hud.updateEnv(game.env);
});
