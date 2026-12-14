import { Capacitor } from '@capacitor/core';
import { settings } from './store';

/** Bridge exposed by the macOS (Electron) preload script. */
export interface DesktopBridge {
  /** darwin / win32 (0.30.0) */
  os?: string;
  fetch(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string; timeout: number },
  ): Promise<{ status: number; text: string; error?: string }>;
  openPlayer(url: string, title: string, player: string): Promise<{ ok: boolean; error?: string; used?: string }>;
  players(): Promise<{ id: string; name: string; installed: boolean }[]>;
  /** built-in TorrServer (child process bound to 127.0.0.1) */
  tsLocal(action: 'start' | 'stop' | 'restart' | 'status', opts?: { cacheMB?: number }): Promise<LocalTsStatus>;
  /** lumo:// links opened on the Mac */
  onUrl?(cb: (url: string) => void): void;
  /** download Lumo-mac.zip, replace Lumo.app, restart (src/update.ts) */
  update?(url: string): Promise<{ ok?: boolean; error?: string }>;
  onUpdateProgress?(cb: (pct: number) => void): void;
}

export interface LocalTsStatus {
  running: boolean;
  starting: boolean;
  url: string;
  port: number;
  version: string;
  error: string;
}

/**
 * Built-in TorrServer: DISABLED (user tested it on Mac, it worked poorly — postponed).
 * Code is kept; flip to true and restore the build bits listed in CLAUDE.md to bring it back.
 */
export const LOCAL_TS_ENABLED = false;
export const canLocalTs = () => LOCAL_TS_ENABLED && !!window.lumo?.tsLocal;

declare global {
  interface Window {
    lumo?: DesktopBridge;
  }
}

export type Platform = 'android' | 'desktop' | 'web';

export const platform: Platform = window.lumo
  ? 'desktop'
  : Capacitor.isNativePlatform()
    ? 'android'
    : 'web';

export const isDesktop = platform === 'desktop';
/** The Windows build of the desktop app (0.30.0). */
export const isWindows = isDesktop && window.lumo?.os === 'win32';
export const isAndroid = platform === 'android';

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
/** The player can be told where to start, and says where it was stopped (not yet on Mac / Windows). */
export const canResume = !isDesktop;
