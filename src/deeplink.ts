// lumo:// links — change settings with one command or a link / QR code:
//   lumo://set?tsUrl=https://ts.example.com&tsUser=me&tsPass=secret
//   lumo://reset   (drop manual edits)      lumo://sync   (pull the remote config now)
// Android: adb shell am start -a android.intent.action.VIEW -d "lumo://set?..."
// macOS:   open "lumo://set?..."
// Any app on the device can open such a link, so every change is confirmed on screen.

import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { DEFAULTS } from './defaults';
import { settings, saveSettings, resetUserSettings, type Settings } from './store';
import { refreshRemote } from './remote';
import { toast } from './ui/dom';
import { log } from './log';
import { applyInputMode } from './platform';
import { depth } from './router';
import { openSection, currentSection } from './screens/sections';
import { t } from './i18n';

const SECRET = /key|pass/i;
const show = (k: string, v: string) => (SECRET.test(k) ? (v ? '•'.repeat(Math.min(v.length, 8)) : t('(порожньо)')) : v || t('(порожньо)'));

function refreshUi() {
  applyInputMode();
  if (depth() === 1) openSection(currentSection());
}

export async function handleLink(url: string) {
  const m = /^lumo:\/\/([a-z]+)\/?(?:\?(.*))?$/i.exec(url.trim());
  if (!m) return;
  const action = m[1].toLowerCase();
  log('info', 'link:', action);

  if (action === 'sync') {
    try {
      const r = await refreshRemote();
      toast(r.changed.length ? t('Налаштування оновлено з віддаленого конфігу') : t('Віддалений конфіг: змін немає'));
      if (r.changed.length) refreshUi();
    } catch (e: any) {
      toast('✗ ' + (e?.message || e), 5000);
    }
    return;
  }

  if (action === 'reset') {
    if (!window.confirm(t('Посилання lumo:// просить скинути всі ручні налаштування на цьому пристрої. Скинути?'))) return;
    resetUserSettings();
    toast(t('Ручні налаштування скинуто'));
    refreshUi();
    return;
  }

  if (action !== 'set') {
    toast(t('Невідома дія в посиланні: ') + action);
    return;
  }

  const params = new URLSearchParams(m[2] || '');
  const patch: Partial<Settings> = {};
  const unknown: string[] = [];
  params.forEach((v, k) => {
    if (k in DEFAULTS) (patch as any)[k] = v;
    else unknown.push(k);
  });
  const keys = Object.keys(patch) as (keyof Settings)[];
  if (!keys.length) {
    toast(t('У посиланні немає налаштувань') + (unknown.length ? t(' (невідомі: {0})', unknown.join(', ')) : ''), 5000);
    return;
  }
  const cur = settings();
  const lines = keys.map((k) => `${k}: ${show(k, cur[k])} → ${show(k, (patch as any)[k])}`);
  const ok = window.confirm(
    t('Застосувати налаштування з посилання lumo://?\n\n') +
      lines.join('\n') +
      (unknown.length ? t('\n\nПропущено невідомі: {0}', unknown.join(', ')) : ''),
  );
  if (!ok) {
    log('info', 'link: declined');
    return;
  }
  saveSettings(patch);
  log('info', 'link: applied', keys.join(', '));
  toast(t('✓ Налаштування застосовано: ') + keys.join(', '), 4000);
  refreshUi();
}

/** Listen for lumo:// links (also the one that launched the app). */
export function installDeepLinks() {
  if (window.lumo?.onUrl) {
    window.lumo.onUrl((url) => handleLink(url));
    return;
  }
  if (!Capacitor.isNativePlatform()) return;
  App.addListener('appUrlOpen', (e) => handleLink(e.url));
  App.getLaunchUrl().then((r) => {
    if (r?.url) setTimeout(() => handleLink(r.url), 1500); // let the UI come up first
  });
}
