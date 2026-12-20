import { installStats } from './telemetry';
import './styles.css';
import { installLogCapture } from './log';
import { installDebug } from './debug';
import { installDeepLinks } from './deeplink';

installLogCapture();
installDebug();

import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { move, focusFirst, mark, type Dir } from './nav';
import { grabbed, okDown, okRepeats, okUp, cancelHold } from './input';
import { back, current, depth } from './router';
import { openSection, currentSection } from './screens/sections';
import { toast, h, loader } from './ui/dom';
import { refreshRemote, remoteUpdatedAt } from './remote';
import { tmdbReady } from './api/tmdb';
import { isAndroid, isDesktop } from './platform';
import { isLocal, startLocal } from './api/torrserver';
import { checkFollows, installFollows } from './follows';
import { recoverPlay } from './playback';
import { startUpdates, remindUpdate } from './ui/updatePrompt';
import { installSync, syncNow } from './sync';
import { installTint } from './tint';
import { t } from './i18n';

window.addEventListener('lumo:storage-error', () => toast(t('Не вдалося зберегти зміни. Перевір вільне місце на пристрої.'), 5000));

const DIRS: Record<string, Dir> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Left: 'left',
  Right: 'right',
  Up: 'up',
  Down: 'down',
};
const KEYCODE_DIRS: Record<number, Dir> = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };

let lastBack = 0;
function goBack() {
  cancelHold();
  if (grabbed('back')) return; // a dialog or a menu item being moved
  if (current()?.onBack?.()) return;
  if (back()) return;
  // root screen: first press → go to Home, second press → exit
  if (currentSection() !== 'home') return openSection('home');
  if (isDesktop) return; // on Mac quit with ⌘Q
  if (Date.now() - lastBack < 2000) {
    if (Capacitor.isNativePlatform()) App.exitApp();
    return;
  }
  lastBack = Date.now();
  toast(t('Натисни «Назад» ще раз, щоб вийти'), 2000);
}

// Android TV may omit KeyboardEvent.repeat. Keyup always permits the next
// deliberate press, and a timeout handles a lost keyup after switching apps.
let lastLeft = -Infinity;
window.addEventListener('blur', () => { lastLeft = -Infinity; });
document.addEventListener('keydown', (e) => {
  const screen = current();
  if (!screen) return;
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return; // typing in a dialog
  if (e.metaKey && e.key === '[') {
    e.preventDefault();
    return goBack();
  }
  if (e.metaKey && (e.key === 'f' || e.key === 'k')) {
    e.preventDefault();
    return openSection('search');
  }
  const dir = DIRS[e.key] || KEYCODE_DIRS[e.keyCode];
  const now = performance.now();
  const heldLeft = dir === 'left' && (e.repeat || now - lastLeft < 800);
  lastLeft = dir === 'left' ? now : -Infinity;
  const isEnter = e.key === 'Enter' || e.keyCode === 13 || e.keyCode === 23;
  const repeat = isEnter && okRepeats(e);
  if (dir) cancelHold();
  if ((dir && grabbed(dir)) || (isEnter && !repeat && grabbed('ok'))) {
    e.preventDefault();
    return;
  }
  if (screen.busy && (dir || isEnter)) {
    e.preventDefault(); // overlay is up: only Back is allowed
    return;
  }
  if (dir) {
    e.preventDefault();
    screen.touched = true;
    move(screen.el, dir, heldLeft);
    return;
  }
  if (isEnter) {
    const t = document.activeElement as HTMLElement | null;
    if (t && t.classList.contains('f')) {
      e.preventDefault();
      okDown(t, repeat);
    } else if (!repeat) {
      focusFirst(screen.el);
    }
    return;
  }
  if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 27 || e.keyCode === 8) {
    e.preventDefault();
    goBack();
  }
});

document.addEventListener('keyup', (e) => {
  if ((DIRS[e.key] || KEYCODE_DIRS[e.keyCode]) === 'left') lastLeft = -Infinity;
  if (e.key !== 'Enter' && e.keyCode !== 13 && e.keyCode !== 23) return;
  okUp();
});

// Focus highlight via a class (works even when the window itself is not focused)
document.addEventListener('focusin', (e) => mark(e.target as HTMLElement));
import { applyPerformance } from './performance';
applyPerformance();
installTint();

// Scrolling a row under a stationary mouse must not steal keyboard focus.
document.addEventListener('mousemove', (e) => {
  if (!e.movementX && !e.movementY) return;
  const f = (e.target as HTMLElement).closest?.('.f') as HTMLElement | null;
  const screen = current();
  if (f && f !== document.activeElement && screen?.el.contains(f) && !screen.busy) {
    screen.touched = true;
    f.focus({ preventScroll: true });
    mark(f);
  }
});

// ← button on inner screens for mouse (Mac) and touch (phone) users; hidden in remote mode via CSS
const backBtn = h('button', { class: 'back-btn', title: t('Назад (Esc)'), onclick: () => goBack() }, '←');
document.body.appendChild(backBtn);
document.addEventListener('lumo:nav', (e) => backBtn.classList.toggle('show', (e as CustomEvent).detail > 1));

if (isDesktop) {
  document.addEventListener('mouseup', (e) => {
    if (e.button === 3) goBack(); // mouse "back" button
  });
  let lastSync = Date.now();
  window.addEventListener('focus', () => {
    remindUpdate();
    if (Date.now() - lastSync < 5 * 60 * 1000) return;
    lastSync = Date.now();
    syncRemote(true);
    checkFollows();
    syncNow().catch(() => {});
  });
}

if (Capacitor.isNativePlatform()) {
  App.addListener('backButton', goBack);
  App.addListener('resume', () => {
    syncRemote(true);
    checkFollows();
    remindUpdate();
    syncNow().catch(() => {});
  });
}

/** Pull remote config; tell the user if something actually changed. */
async function syncRemote(notify: boolean) {
  try {
    const r = await refreshRemote();
    if (r.changed.includes('performanceMode')) applyPerformance();
    if (r.changed.includes('fbApiKey') || r.changed.includes('fbProject')) syncNow().catch(() => {});
    if (notify && r.changed.length) toast(t('Налаштування оновлено віддалено'));
    return r;
  } catch {
    return null; // offline or not configured: keep cached values
  }
}

// Built-in TorrServer (Mac): start it in the background so the first torrent opens fast
if (isLocal()) startLocal().catch(() => {});

// Android can also open Home from local TMDB settings before the first config fetch.
(async () => {
  let uiShown = false;
  const first = syncRemote(false).then((r) => {
    // arrived after the UI was shown → rebuild Home only if the user is still on it
    if (uiShown && r?.changed.length) {
      toast(t('Налаштування оновлено віддалено'));
      if (depth() === 1 && currentSection() === 'home' && !current()?.touched) openSection('home');
    }
  });
  if (!remoteUpdatedAt() && !(isAndroid && tmdbReady())) {
    const wait = loader(t('Завантажую налаштування…'));
    document.getElementById('app')!.appendChild(wait);
    await Promise.race([first, new Promise((res) => setTimeout(res, 3000))]);
    wait.remove();
  }
  uiShown = true;
  // after a change of language Lumo starts again where the user was (Settings)
  const back = sessionStorage.getItem('lumo-open');
  sessionStorage.removeItem('lumo-open');
  openSection(back === 'settings' ? 'settings' : 'home');
  // Desktop recovery writes progress synchronously. Capture it before the first pull.
  installSync();
  recoverPlay(() => {
    if (depth() === 1 && currentSection() === 'home') openSection('home');
  });
  installFollows();
  // another device changed something: rebuild the section on screen if the user hasn't started moving there
  document.addEventListener('lumo:synced', (e) => {
    const keys = (e as CustomEvent<string[]>).detail;
    const sec = currentSection();
    const shows = (sec === 'home' && keys.some((k) => ['history', 'progress', 'follows', 'follows-seen', 'user-settings'].includes(k))) || (sec === 'favorites' && keys.includes('favorites')) || (sec === 'history' && keys.includes('history'));
    if (shows && depth() === 1 && !current()?.touched) openSection(sec);
  });
  installDeepLinks();
  const background = () => {
    installStats();
    syncNow().catch(() => {});
    startUpdates();
  };
  if (isAndroid) {
    const launch = registerPlugin<{ rendered(): Promise<void> }>('Launch');
    requestAnimationFrame(() => {
      void launch.rendered().catch(() => {});
      setTimeout(background, 0);
    });
  } else background();
})();
