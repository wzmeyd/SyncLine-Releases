import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.syncline.player',
  appName: 'SyncLine',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
    allowNavigation: [
      '*.youtube.com',
      '*.youtube-nocookie.com',
      '*.googlevideo.com',
      '*.soundcloud.com',
      'w.soundcloud.com',
      'open.spotify.com',
      'syncwave-d99a41b53d61.herokuapp.com',
    ],
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
  },
  android: {
    backgroundColor: '#09090b',
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
  ios: {
    backgroundColor: '#09090b',
    allowsLinkPreview: false,
    contentInset: 'never',
    preferredContentMode: 'mobile',
    scrollEnabled: false,
  },
};

export default config;
