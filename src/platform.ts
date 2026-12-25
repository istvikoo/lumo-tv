import { inputLayout } from './platforms/detect';
import { settings } from './store';
import { platform, isDesktop, isWindows } from './platforms';

export * from './platforms';
export type { Place } from './core/playback/types';

export { LOCAL_TS_ENABLED, canLocalTs, localTs } from './platforms/desktop/torrserver';

document.documentElement.classList.add('p-' + platform);
if (isWindows) document.documentElement.classList.add('p-windows');
if (isDesktop && !isWindows) document.documentElement.classList.add('p-macos');

/**
 * Remote (D-pad, TV) vs touch (phone / tablet) layout. "auto" picks touch when
 * the device has a touchscreen as its main pointer — TVs report none.
 */
export function applyInputMode() {
  const root = document.documentElement;
  if (isDesktop) return;
  const mode = settings().inputMode;
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const layout = inputLayout(mode, coarse);
  root.classList.toggle('m-touch', layout === 'touch');
  root.classList.toggle('m-remote', layout === 'remote');
}


applyInputMode();
/** The player can be told where to start (all but Infuse). */
export const canResume = () => !isDesktop || settings().desktopPlayer !== 'infuse';
