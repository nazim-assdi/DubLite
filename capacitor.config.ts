import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ntech.dublite',
  appName: 'DubLite',
  webDir: 'dist',
  server: {
    // The native shell loads the hosted Express app so the existing AI API
    // endpoints, uploads, and export pipeline remain available on Android.
    url: 'https://dublite.onrender.com',
    cleartext: false,
    androidScheme: 'https',
  },
};

export default config;
