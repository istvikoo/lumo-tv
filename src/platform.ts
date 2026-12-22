import { settings } from './store';
import { platform, isDesktop } from './platforms';

export * from './platforms';
export type { Place } from './core/playback/types';

/**
 * Built-in TorrServer: DISABLED (user tested it on Mac, it worked poorly — postponed).
 * Code is kept; flip to true and restore the build bits listed in CLAUDE.md to bring it back.
 */
export const LOCAL_TS_ENABLED = false;
export const canLocalTs = () => LOCAL_TS_ENABLED && !!window.lumo?.tsLocal;

document.documentElement.classList.add('p-' + platform);

/**
 * Remote (D-pad, TV) vs touch (phone / tablet) layout. "auto" picks touch when
 * the device has a touchscreen as its main pointer — TVs report none.
 */
export function applyInputMode() {
  const root = document.documentElement;
  if (isDesktop) return;
  const mode = settings().inputMode;
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const touch = mode === 'touch' || (mode !== 'remote' && coarse);
  root.classList.toggle('m-touch', touch);
  root.classList.toggle('m-remote', !touch);
}


applyInputMode();
/** The player can be told where to start (all but Infuse). */
export const canResume = () => !isDesktop || settings().desktopPlayer !== 'infuse';
