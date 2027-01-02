import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isAndroid, isDesktop } from '.';

export function exitApp() {
  if (Capacitor.isNativePlatform()) App.exitApp();
}

export function onAppEvents(back: () => void, resume: () => void) {
  if (!Capacitor.isNativePlatform()) return;
  App.addListener('backButton', back);
  App.addListener('resume', resume);
}

/** What may build Home again (sync) and the updates wait until its rows have risen.
 * Android: the logo stays until Home is drawn under it with its posters, so that only ready pictures move then. */
export function afterFirstRender(background: () => void) {
  const root = document.documentElement;
  const economy = root.classList.contains('economy'); // nothing moves there, nothing to wait for
  const risen = economy ? 0 : 1600;
  if (isDesktop) return void setTimeout(background, risen);
  if (!isAndroid) return background();
  const launch = registerPlugin<{ rendered(): Promise<void> }>('Launch');
  const until = Date.now() + 4000; // no network: MainActivity hides the logo itself after 6 s
  const loading = () => [...document.querySelectorAll('.poster.pending')].some((el) => {
    const r = el.getBoundingClientRect();
    return r.top < innerHeight && r.left < innerWidth;
  });
  const check = () => {
    if (!economy && loading() && Date.now() < until) return void setTimeout(check, 50);
    setTimeout(() => {
      root.classList.remove('starting'); // the rows begin to rise (styles.css)
      void launch.rendered().catch(() => {});
      setTimeout(background, risen);
    }, economy ? 0 : 300); // to draw them
  };
  requestAnimationFrame(check);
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
