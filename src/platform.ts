import { Capacitor } from '@capacitor/core';
import { settings } from './store';

/** Bridge exposed by the macOS (Electron) preload script. */
export interface DesktopBridge {
  fetch(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string; timeout: number },
  ): Promise<{ status: number; text: string; error?: string }>;
  openPlayer(url: string, title: string, player: string): Promise<{ ok: boolean; error?: string; used?: string }>;
  players(): Promise<{ id: string; name: string; installed: boolean }[]>;
}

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
export const isTV = platform === 'android';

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

export const isTouch = () => document.documentElement.classList.contains('m-touch');

applyInputMode();
