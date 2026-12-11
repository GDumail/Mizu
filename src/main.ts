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
import { initParallax } from './ui/parallax';
import { SettingsPanel } from './ui/settings';
import { showTitle } from './ui/title';

const ui = document.getElementById('ui')!;
diag.watch();
diag.event('start');
diag.root('sound', sound);
initParallax();
// the collection is read from IndexedDB first (the title stays on black meanwhile)
let save: SaveData = await load();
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
// fireworks are heard the moment they burst, the wider the louder
game.sky.onBurst = (size, crackle, pan) => sound.firework(size, crackle, pan);
game.sky.onShow = () => sound.fireworksSoon();
game.onJet = () => hud.toast(t('jet.small'), t('jet.big'));
const actions = new ActionBar(ui, game);
const collection = new Collection(ui, game);
collection.onClose = () => { game.paused = false; game.input.enabled = true; };
const garden = new Garden(ui, game, collection);
garden.onClose = () => { game.paused = false; game.input.enabled = true; };

const applySettings = () => {
  const s = save.settings;
  sound.setVolumes(s.music, s.sfx, s.ambience);
  // season, weather and time of day always follow their own course
  game.env.locks = { season: -1, weather: '', time: -1 };
  // the koi's card can be hidden on the desktop wallpaper only (hidden there by default)
  document.body.classList.toggle('no-card', WALLPAPER && !s.koiCard);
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
});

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
/** temporary: a fireworks show right now, to try them out */
const fireworks = () => { sound.tap(4); game.sky.show(45); };
hud.btnFireworks.onclick = fireworks;
/** on a computer (not the wallpaper): the koi follows the mouse, no joystick */
const DESK = !WALLPAPER && matchMedia('(hover: hover) and (pointer: fine)').matches;
const setAuto = (on: boolean, announce = true) => {
  game.autoplay = on;
  // on a computer, auto is the koi on its own: it stops following the mouse
  if (DESK) game.follow = !on;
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

// on a computer: the koi swims toward the mouse and stops where it rests (then meditates), it never takes
// over on its own (only the auto button does); a click also stirs the water
if (DESK) {
  game.input.joystick = false;
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') game.pointAt(e.clientX, e.clientY); });
  document.getElementById('game')!.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') game.pointAt(e.clientX, e.clientY, true); });
}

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
    [hud.card, () => { sound.tap(2); openCollection(); }], [hud.btnFireworks, fireworks],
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
        control: o.control,
      };
      const last = (s.wpPanel ??= {});
      const changed = (k: string) => { const c = last[k] !== now[k]; last[k] = now[k]; return c; };
      if (changed('music')) s.music = o.musicOn ? o.music : 0;
      if (changed('ambience')) s.ambience = o.soundOn ? o.ambience : 0;
      if (changed('sfx')) s.sfx = o.soundOn ? o.sfx : 0;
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

if (import.meta.env.DEV) Object.assign(window, { game, sound, diag });

// main loop
let last = performance.now();
let cost = 8, slowFor = 0, fastFor = 0, playFor = 0, calmFor = 0;
// launch: the pond stays hidden behind a black title until it runs smoothly (floor complete, then
// half a second of light frames in a row): the heavy first frames are never seen
let smooth = 0, isReady = false;
let markReady!: () => void;
const ready = new Promise<void>(r => { markReady = r; });
const born = performance.now();
/** errors already noted in the journal (each kind once) */
const frameErrors = new Set<string>();
function frame(now: number) {
  // the next frame is asked first: whatever goes wrong in this one, the pond keeps living (an error
  // in a single frame used to stop the game for good)
  requestAnimationFrame(frame);
  try { step(now); } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message} @ ${(e.stack ?? '').split('\n').slice(1, 4).map(s => s.trim()).join(' | ')}` : String(e);
    if (frameErrors.has(msg) || frameErrors.size > 20) return;
    frameErrors.add(msg);
    console.error('frame', e);
    diag.event('error', { msg: 'frame: ' + msg.slice(0, 600) });
  }
}
function step(now: number) {
  // held at 60 (or at the wallpaper's rate): on a faster screen, refreshes are skipped (evenly paced).
  // A struggling device gets fewer frames rather than less of the pond: 60 at reduced quality, 30 at low
  const gap = WALLPAPER ? wallpaperGap : game.quality === 0 ? 1000 / 30 - 3 : game.save.settings.fps60 || game.quality < 2 ? 13 : 0;
  if ((gap && now - last < gap) || wallpaperPaused) {
    if (wallpaperPaused) last = now;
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
  if (!isReady) {
    smooth = !game.building && spent < 12 && raw < 40 ? smooth + 1 : 0;
    if (smooth >= 30 || now - born > 12000) { isReady = true; diag.event('ready', { ms: Math.round(now - born) }); game.showPond(); markReady(); }
  }
  // auto quality: step down when frames get expensive, back up when there is headroom
  cost += (spent - cost) * 0.05;
  playFor = game.playing ? playFor + dt : 0;
  // the first seconds are always heavier (floor generation, JIT warm-up): never judge them; nor a
  // teleport and the building of the floor it lands on, nor the few seconds after
  calmFor = game.building ? 0 : calmFor + dt;
  if (game.playing && !document.hidden && playFor > 8 && calmFor > 4) {
    // down a step only after five seconds of heavy frames, and to the lowest (30 frames a second) only
    // when even 60 is out of reach; back up as soon as there is clear headroom for ten seconds (it
    // used to need frames under 5 ms for 20 s: a fast PC at 7 ms stayed stuck at 30 for good)
    slowFor = cost > (game.quality === 1 ? 16 : 13) ? slowFor + dt : 0;
    fastFor = cost < (game.quality === 0 ? 10 : 8) ? fastFor + dt : 0;
    if (slowFor > 5 && game.quality > 0) { diag.event('quality', { to: game.quality - 1, cost: Math.round(cost * 10) / 10 }); game.quality--; slowFor = 0; game.resize(); game.render(0); game.particles.cap = game.quality ? 600 : 250; }
    if (fastFor > 10 && game.quality < 2) { diag.event('quality', { to: game.quality + 1, cost: Math.round(cost * 10) / 10 }); game.quality++; fastFor = 0; game.resize(); game.render(0); game.particles.cap = 600; }
  }
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => { if (document.hidden) game.persist(true); });
addEventListener('pagehide', () => game.persist(true));

// Android hardware back: close what is open, otherwise open settings (never quits by accident)
const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
if (cap?.isNativePlatform?.()) {
  import('@capacitor/app').then(({ App }) => {
    App.addListener('backButton', () => {
      if (collection.isOpen) collection.close();
      else if (settings.isOpen) settings.close();
      else openSettings();
    });
    App.addListener('pause', () => game.persist(true));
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

(WALLPAPER ? ready : showTitle(ui, ready)).then(() => {
  sound.unlock().then(applySettings);
  applySettings();
  game.playing = true;
  diag.event('play', { auto: game.autoplay ? 1 : 0 });
  hud.show(true);
  actions.show(true);
  const src = matchMedia('(pointer: coarse)').matches ? 'tip.moveTouch' : navigator.getGamepads?.().some(Boolean) ? 'tip.movePad' : DESK ? 'tip.moveMouse' : 'tip.moveKeys';
  tip('move', src, 1400);
  game.onActiveChange = (prev => () => { prev?.(); if (game.actives.length && game.playing) tip('ability', 'tip.ability', 600); })(game.onActiveChange);
  hud.updateEnv(game.env);
});
