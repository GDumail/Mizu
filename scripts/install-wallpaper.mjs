// Copies the Wallpaper Engine build (dist-wallpaper, from `npm run build:wallpaper`) into Wallpaper
// Engine's own projects, where it shows up in the library as "Mizu". Wallpaper Engine's folder can be
// given with WALLPAPER_ENGINE_DIR when it isn't in Steam's default library.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const found = [process.env.WALLPAPER_ENGINE_DIR, 'C:/Program Files (x86)/Steam/steamapps/common/wallpaper_engine']
  .find(d => d && existsSync(join(d, 'projects', 'myprojects')));
if (!found) {
  console.error('Wallpaper Engine not found: set WALLPAPER_ENGINE_DIR to its folder.');
  process.exit(1);
}
if (!existsSync('dist-wallpaper/project.json')) {
  console.error('No build: run `npm run build:wallpaper` first.');
  process.exit(1);
}
const to = join(found, 'projects', 'myprojects', 'mizu');
rmSync(to, { recursive: true, force: true });
cpSync('dist-wallpaper', to, { recursive: true });
console.log('Mizu installed in', to);
