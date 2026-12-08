import { defineConfig, type Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

/** Wallpaper Engine build: its project file (options panel, version) and preview beside the game. */
const wallpaperProject = (): Plugin => ({
  name: 'mizu-wallpaper',
  apply: 'build',
  generateBundle() {
    const project = JSON.parse(readFileSync(new URL('./wallpaper/project.json', import.meta.url), 'utf8'));
    project.description = project.description.replace(/\.?\s*$/, '') + ` (v${pkg.version}).`;
    this.emitFile({ type: 'asset', fileName: 'project.json', source: JSON.stringify(project, null, 2) + '\n' });
    const preview = new URL('./wallpaper/' + project.preview, import.meta.url);
    if (existsSync(preview)) this.emitFile({ type: 'asset', fileName: project.preview, source: readFileSync(preview) });
  },
});

export default defineConfig(({ mode }) => ({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2022', assetsInlineLimit: 0, outDir: mode === 'wallpaper' ? 'dist-wallpaper' : 'dist' },
  plugins: mode === 'wallpaper' ? [wallpaperProject()] : [],
}));
