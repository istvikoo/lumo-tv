// Built-in defaults baked into the APK.
// Priority: user edits on the TV  >  remote config  >  these values.
import type { Settings } from './store';

// Private values (keys, servers, passwords) come from .env.local at build time —
// never commit them. Template: .env.example.
const env = import.meta.env;

export const DEFAULTS: Settings = {
  tmdbKey: env.VITE_TMDB_KEY || '',
  tmdbApi: 'https://api.themoviedb.org/3',
  tmdbImg: 'https://image.tmdb.org/t/p/',
  lang: 'uk-UA',
  parserType: 'prowlarr',
  parserUrl: env.VITE_PARSER_URL || '',
  parserKey: env.VITE_PARSER_KEY || '',
  tsUrl: env.VITE_TS_URL || '',
  tsUser: env.VITE_TS_USER || '',
  tsPass: env.VITE_TS_PASS || '',
  tsMode: 'remote',
  tsCacheMB: '256',
  playerPkg: '',
  inputMode: 'auto',
  src2On: '1',
  src2Url: 'https://jac.red',
  src2Key: '',
  posterQuality: '1',
  autoPick: '1',
  pickQuality: '1080p',
  pickTracker: 'nCore',
  pickCodec: 'hevc',
  desktopPlayer: '',
  configUrl: env.VITE_CONFIG_URL || '',
};
