import { platform } from '.';
import { androidUpdater } from './android/update';
import { desktopUpdater } from './desktop/update';

// The web preview historically checks the Mac asset but cannot install it.
export const updater = platform === 'android' ? androidUpdater() : desktopUpdater();
