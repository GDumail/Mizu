import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.gdumail.mizu',
  appName: 'Mizu',
  webDir: 'dist',
  backgroundColor: '#eef3f1',
  android: { allowMixedContent: false },
};

export default config;
