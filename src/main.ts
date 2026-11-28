import '@fontsource-variable/montserrat/wght-italic.css';
import './ui/styles.css';
import { sound } from './audio/sound';
import { Game } from './game/game';
import { setLang, t } from './i18n';
import { defaultSave, load, persist, wipe, type SaveData } from './save/save';
import { snack } from './ui/dom';
import { CaptureCard, hint } from './ui/capture';
import { Hud } from './ui/hud';
import { SettingsPanel } from './ui/settings';
import { showTitle } from './ui/title';

const ui = document.getElementById('ui')!;
let save: SaveData = load();
if (save.settings.lang) setLang(save.settings.lang);

const hud = new Hud(ui);
const game = new Game(save, hud);
const card = new CaptureCard(ui);
game.onCapture = e => card.push(e);
game.onHint = k => hint(t(k));

const applySettings = () => {
  const s = save.settings;
  sound.setVolumes(s.music, s.sfx, s.ambience);
  game.resize();
  persist(save);
};

const settings = new SettingsPanel(ui, {
  save: () => save,
  apply: applySettings,
  replace: d => { save = d; game.save = d; game.setActive(d.active); if (d.settings.lang) setLang(d.settings.lang); applySettings(); },
  reset: () => {
    wipe();
    save = defaultSave();
    game.save = save;
    game.setActive(save.active);
    applySettings();
  },
  close: () => { game.paused = false; game.input.enabled = true; },
});

const openSettings = () => {
  if (!game.playing) return;
  if (settings.isOpen) { settings.close(); return; }
  game.paused = true;
  game.input.enabled = false;
  settings.open();
};
hud.btnSettings.onclick = () => { sound.tap(3); openSettings(); };
hud.btnCollection.onclick = () => { sound.tap(1); snack(t('menu.soon')); };
game.input.on('menu', openSettings);

if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;

// main loop
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  game.update(dt);
  game.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

document.addEventListener('visibilitychange', () => { if (document.hidden) game.persist(); });
addEventListener('pagehide', () => game.persist());

showTitle(ui).then(() => {
  sound.unlock().then(applySettings);
  applySettings();
  game.playing = true;
  hud.show(true);
  hud.updateEnv(game.env);
});
