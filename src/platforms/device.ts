import { isDesktop, isWindows } from '.';
import { registerPlugin } from '@capacitor/core';

const device = registerPlugin<{ code(): Promise<{ id: string }> }>('StatsDevice');

export async function deviceCode() {
  return isDesktop ? await window.lumo!.statsCode() : (await device.code()).id;
}

export function devicePlatform() {
  return isDesktop ? (isWindows ? 'windows' : 'macos')
    : matchMedia('(pointer: coarse)').matches ? 'android-touch' : 'android-tv';
}

export function browserFetch(url: string, init: RequestInit) {
  const request = (window as Window & { CapacitorWebFetch?: typeof fetch }).CapacitorWebFetch || window.fetch;
  return request.call(window, url, init);
}
