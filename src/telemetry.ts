import { isAndroid, isDesktop, isWindows } from './platform';
import { uiLang } from './i18n';

import { registerPlugin } from '@capacitor/core';

const device = registerPlugin<{ code(): Promise<{ id: string }> }>('StatsDevice');
const key = 'lumo.telemetry.v2';
const endpoint = import.meta.env?.VITE_STATS_URL || '';
export const statsAvailable = (isAndroid || isDesktop) && /^https:\/\/[a-z0-9.-]+(:\d+)?\/stats\/report$/i.test(endpoint);
type State = { launches: number; seq: number };
let active: AbortController | undefined;
let timer: number | undefined;

function read(): State | null {
  if (!statsAvailable) return null;
  try {
    const s = JSON.parse(localStorage.getItem(key) || 'null');
    if (Number.isSafeInteger(s?.launches) && Number.isSafeInteger(s.seq))
      return { launches: s.launches, seq: s.seq };
  } catch { /* Skip reports if storage is unavailable or malformed. */ }
  return null;
}

export const statsEnabled = () => !!read();

function schedule(delay = 8000) {
  window.clearTimeout(timer);
  if (!document.hidden && statsEnabled()) timer = window.setTimeout(send, delay);
}

async function send() {
  const state = read();
  if (!state || active || !navigator.onLine) return;
  const controller = active = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const id = isDesktop ? await window.lumo!.statsCode() : (await device.code()).id;
    if (active !== controller || !statsEnabled() || !/^[0-9A-HJKMNP-TV-Z]{8}$/.test(id)) return;
    state.seq = Math.max(Date.now(), state.seq + 1);
    localStorage.setItem(key, JSON.stringify(state));
    const platform = isDesktop ? (isWindows ? 'windows' : 'macos')
      : matchMedia('(pointer: coarse)').matches ? 'android-touch' : 'android-tv';
    const body = JSON.stringify({
      ...state, id, platform, version: __APP_VERSION__, lang: uiLang(),
      width: screen.width, height: screen.height, cores: navigator.hardwareConcurrency || 0,
    });
    // Use browser fetch on Android too, so abort and redirect restrictions apply.
    const request = (window as Window & { CapacitorWebFetch?: typeof fetch }).CapacitorWebFetch || window.fetch;
    await request.call(window, endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
    });
  } catch { /* The next snapshot includes all launches. */ }
  finally {
    window.clearTimeout(timeout);
    if (active === controller) {
      active = undefined;
      schedule(30 * 60_000);
    }
  }
}

export function setStats(enabled: boolean) {
  window.clearTimeout(timer);
  active?.abort();
  active = undefined;
  try {
    if (!enabled) {
      localStorage.setItem(key, 'false');
      sessionStorage.removeItem(key);
    } else if (statsAvailable && !read()) {
      localStorage.setItem(key, JSON.stringify({ launches: 1, seq: 0 }));
      sessionStorage.setItem(key, '1');
      schedule();
    }
  } catch { window.dispatchEvent(new Event('lumo:storage-error')); }
}

export function installStats() {
  if (!statsAvailable) return;
  const state = read();
  if (!state) {
    try {
      if (localStorage.getItem(key) === null) setStats(true);
    } catch { return; }
  } else {
    // Interface language changes reload the renderer within the same session.
    try {
      if (!sessionStorage.getItem(key)) state.launches++;
      sessionStorage.setItem(key, '1');
      localStorage.setItem(key, JSON.stringify(state));
    } catch { return; }
    schedule();
  }
  window.addEventListener('online', () => schedule());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      window.clearTimeout(timer);
      void send();
    } else schedule();
  });
}
