import { Capacitor } from '@capacitor/core';
import { settings } from './store';

/** Bridge exposed by the macOS (Electron) preload script. */
export interface DesktopBridge {
  statsCode(): Promise<string>;
  proxy?: import('./proxy').ProxyBridge;
  /** darwin / win32 (0.30.0) */
  os?: string;
  cancelFetch?(id: number): void;
  fetch(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string; timeout: number; id?: number },
  ): Promise<{ status: number; text: string; error?: string }>;
  /** `from` = where to start, ms. `watch` = the player will tell where it was stopped: see onPlay */
  playerStats?(id: number, speed?: number, peers?: number, upload?: number,
    seeders?: number, loaded?: number, total?: number): void;
  cancelPlayer?(id: number): void;
  openPlayer(url: string, title: string, player: string, from?: number, tracks?: Record<string, string | number | undefined>): Promise<{ ok: boolean; error?: string; used?: string; embedded?: boolean; watch?: number }>;
  /** what the players tell: the place while they play, one result at the end (null = it can't be known) */
  onPlay?(cb: (msg: { id: number; requestStats?: boolean; loading?: { ready: boolean; percent: number }; progress?: Place; result?: (Partial<Place> & { code: number; endBy?: string }) | null }) => void): void;
  players(): Promise<{ id: string; name: string; installed: boolean }[]>;
  /** built-in TorrServer (child process bound to 127.0.0.1) */
  tsLocal(action: 'start' | 'stop' | 'restart' | 'status', opts?: { cacheMB?: number }): Promise<LocalTsStatus>;
  /** lumo:// links opened on the Mac */
  onUrl?(cb: (url: string) => void): void;
  /** download Lumo-mac.zip, replace Lumo.app, restart (src/update.ts) */
  update?(url: string): Promise<{ ok?: boolean; error?: string }>;
  onUpdateProgress?(cb: (pct: number) => void): void;
}

/** ms */
export interface Place {
  position: number;
  duration: number;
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
/** The player can be told where to start (all but Infuse). */
export const canResume = () => !isDesktop || settings().desktopPlayer !== 'infuse';
