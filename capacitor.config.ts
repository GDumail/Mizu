import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.gdumail.mizu',
  appName: 'Mizu',
  webDir: 'dist',
  backgroundColor: '#000000',
  android: { allowMixedContent: false },
  // black system bars with light icons, so launching never flashes a grey bar or a white page
  plugins: { SystemBars: { style: 'DARK' } },
};

export default config;
