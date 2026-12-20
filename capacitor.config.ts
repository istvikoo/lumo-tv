import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.lumo.tv',
  appName: 'Lumo TV',
  webDir: 'dist',
  server: { androidScheme: 'http', cleartext: true },
  // Capacitor logs plugin arguments in debug builds, including proxy credentials.
  android: { backgroundColor: '#0f1115', allowMixedContent: true, loggingBehavior: 'none' },
  // Native fetch: no CORS problems with Jackett/Prowlarr/TorrServer on the LAN
  plugins: { CapacitorHttp: { enabled: true } },
};

export default config;
