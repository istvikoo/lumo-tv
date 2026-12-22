import { Capacitor } from '@capacitor/core';
import { detectPlatform } from './detect';

export type { Platform } from './detect';
export type { DesktopBridge, LocalTsStatus } from './desktop/bridge';

export const { platform, isDesktop, isWindows, isAndroid } =
  detectPlatform(window.lumo, () => Capacitor.isNativePlatform());
