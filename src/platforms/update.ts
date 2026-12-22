import { asset as macAsset } from './desktop/macos';
import { platform } from '.';
import { androidUpdater } from './android/update';
import { desktopUpdater } from './desktop/update';

// The web preview historically checks the Mac asset but cannot install it.
export const updater = platform === 'android'
  ? androidUpdater()
  : platform === 'desktop' ? desktopUpdater() : { asset: macAsset, install: undefined };
