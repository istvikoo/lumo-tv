import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.lumo.tv',
  appName: 'Lumo TV',
  webDir: 'dist',
  server: { androidScheme: 'http', cleartext: true },
  android: { allowMixedContent: true },
  // Native fetch: no CORS problems with Jackett/Prowlarr/TorrServer on the LAN
  plugins: { CapacitorHttp: { enabled: true } },
};

export default config;
