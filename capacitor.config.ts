import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.jarys8.printfarmos',
  appName: 'PrintFarm OS',
  webDir: 'dist',
  // Camera streams and printer pages are plain HTTP on the local network.
  android: { allowMixedContent: true }
};

export default config;
