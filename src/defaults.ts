// Built-in defaults baked into the APK.
// Priority: user edits on the TV  >  remote config  >  these values.
import type { Settings } from './store';

export const DEFAULTS: Settings = {
  tmdbKey: '<TMDB_KEY>',
  tmdbApi: 'https://api.themoviedb.org/3',
  tmdbImg: 'https://image.tmdb.org/t/p/',
  lang: 'uk-UA',
  parserType: 'prowlarr',
  parserUrl: 'https://prowlarr.example.com',
  parserKey: '<PROWLARR_KEY>',
  tsUrl: 'https://ts.example.com',
  tsUser: 'user',
  tsPass: 'password',
  tsMode: 'remote',
  tsCacheMB: '256',
  playerPkg: '',
  inputMode: 'auto',
  src2On: '1',
  src2Url: 'https://jac.red',
  src2Key: '',
  desktopPlayer: '',
  configUrl: 'https://gist.githubusercontent.com/<github-user>/<GIST_ID>/raw/lumo-config.json',
};
