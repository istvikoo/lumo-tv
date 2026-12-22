import { platform } from './platform';
import * as android from './platforms/android/player';
import * as desktop from './platforms/desktop/player';
import * as web from './platforms/web/player';

export type { PlayerLoading, EpisodeMenu } from './core/playback/types';
export { EMBEDDED_PLAYER, SYSTEM_CHOICE, installedPlayers, chosenPlayer, type AndroidPlayer } from './platforms/android/player';

export const player = { android, desktop, web }[platform];
export const playExternal = player.play;
