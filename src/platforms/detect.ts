export type Platform = 'android' | 'desktop' | 'web';

/** The Electron preload takes precedence. Older desktop bridges omit os. */
export function detectPlatform(bridge: { os?: string } | undefined, native: () => boolean) {
  const platform: Platform = bridge ? 'desktop' : native() ? 'android' : 'web';
  return {
    platform,
    isDesktop: platform === 'desktop',
    isWindows: bridge?.os === 'win32',
    isAndroid: platform === 'android',
  };
}

export function inputLayout(mode: string, coarse: boolean) {
  return mode === 'touch' || (mode !== 'remote' && coarse) ? 'touch' : 'remote';
}

/** The touch layout is on (platform.ts sets the class). */
export const isTouch = () => document.documentElement.classList.contains('m-touch');
/** The layout for a TV remote is on: not touch, not a computer. */
export const isRemote = () => document.documentElement.classList.contains('m-remote');
