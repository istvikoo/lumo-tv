// Built-in defaults baked into the APK.
// Priority: user edits on the TV  >  remote config  >  these values.
import type { Settings } from './store';

// Private values (keys, servers, passwords) come from .env.local at build time —
// never commit them. Template: .env.example.
const env = import.meta.env;

/** Catalog languages Lumo offers (Settings → «Мова»). */
export const LANGS = ['uk-UA', 'ru-RU', 'en-US'] as const;

/**
 * The device's own language if Lumo has it, else English (0.22.0, at the user's request).
 * Android WebView and Electron give the system language in navigator.languages.
 */
export function deviceLang(list: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : []): string {
  for (const l of list) {
    const code = String(l || '').slice(0, 2).toLowerCase();
    const hit = LANGS.find((x) => x.startsWith(code + '-'));
    if (hit) return hit;
  }
  return 'en-US';
}

export const DEFAULTS: Settings = {
  tmdbKey: env.VITE_TMDB_KEY || '',
  // the public build points at the TMDB proxy (proxy/tmdb-worker.js) and has no key of its own
  tmdbApi: env.VITE_TMDB_API || 'https://api.themoviedb.org/3',
  tmdbImg: 'https://image.tmdb.org/t/p/',
  lang: deviceLang(),
  parserType: 'prowlarr',
  parserUrl: env.VITE_PARSER_URL || '',
  parserKey: env.VITE_PARSER_KEY || '',
  // TorrServer on this very device (the TorrServer app on Android, the program on a Mac) unless told otherwise
  tsUrl: env.VITE_TS_URL || 'http://127.0.0.1:8090',
  tsUser: env.VITE_TS_USER || '',
  tsPass: env.VITE_TS_PASS || '',
  tsMode: 'remote',
  tsCacheMB: '256',
  playerPkg: 'lumo', // the built-in player (0.39.1)
  inputMode: 'auto',
  src2On: '1',
  src2Url: 'https://jac.red',
  src2Key: '',
  posterQuality: '1',
  posterTint: '1',
  homeLayout: '',
  homeLimit: '0',
  watchedPercent: '85',
  performanceMode: 'quality',
  autoPick: '1',
  pickQuality: '1080p',
  pickTracker: 'any',
  pickCodec: 'any',
  desktopPlayer: typeof window !== 'undefined' && window.lumo?.os === 'darwin' ? 'lumo' : '',
  configUrl: env.VITE_CONFIG_URL || '',
  syncUrl: env.VITE_SYNC_URL || '',
  syncKey: env.VITE_SYNC_KEY || '',
  fbApiKey: env.VITE_FB_API_KEY || '',
  fbProject: env.VITE_FB_PROJECT || '',
  fbEmulator: '',
};
