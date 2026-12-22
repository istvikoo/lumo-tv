import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isAndroid } from '.';

export function exitApp() {
  if (Capacitor.isNativePlatform()) App.exitApp();
}

export function onAppEvents(back: () => void, resume: () => void) {
  if (!Capacitor.isNativePlatform()) return;
  App.addListener('backButton', back);
  App.addListener('resume', resume);
}

export function afterFirstRender(background: () => void) {
  if (isAndroid) {
    const launch = registerPlugin<{ rendered(): Promise<void> }>('Launch');
    requestAnimationFrame(() => {
      void launch.rendered().catch(() => {});
      setTimeout(background, 0);
    });
  } else background();
}

export function onAppUrl(receive: (url: string) => void) {
  if (window.lumo?.onUrl) {
    window.lumo.onUrl((url) => receive(url));
    return;
  }
  if (!Capacitor.isNativePlatform()) return;
  App.addListener('appUrlOpen', (e) => receive(e.url));
  App.getLaunchUrl().then((r) => {
    if (r?.url) setTimeout(() => receive(r.url), 1500); // let the UI come up first
  });
}
