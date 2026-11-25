import { Capacitor } from '@capacitor/core';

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
