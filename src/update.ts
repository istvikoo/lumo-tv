import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { request, HttpError } from './api/http';
import { isAndroid, isDesktop, isWindows } from './platform';
import { log } from './log';
import { t, tNative } from './i18n';

/**
 * Updates from GitHub releases of the (public) repository. A release `vX.Y.Z` carries
 * `Lumo.apk` (Android TV + phone) and `Lumo-mac.zip` (Lumo.app). Published by
 * `npm run release` (scripts/release.mjs). Nothing is installed without a button press.
 */
export const REPO = 'istvikoo/lumo-tv';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const KEY = 'update';
export const UPDATE_INTERVAL = 30 * 60 * 1000;

export interface Release {
  version: string;
  notes: string;
  /** asset for this platform; '' = the release has none */
  url: string;
  at: number;
}

interface UpdaterPlugin {
  install(o: { url: string }): Promise<void>;
  addListener(ev: 'progress', cb: (p: { pct: number }) => void): Promise<PluginListenerHandle>;
}
const Updater = isAndroid ? registerPlugin<UpdaterPlugin>('Updater') : null;

export const canUpdate = isAndroid || (isDesktop && !!window.lumo?.update);
const ASSET = isAndroid ? 'Lumo.apk' : isWindows ? 'Lumo-Setup.exe' : 'Lumo-mac.zip';

/** -1 / 0 / 1 for "0.19.2" vs "0.20.0" */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function stored(): Release | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
}

/** Last known release, if it is newer than this build. */
export function available(): Release | null {
  const s = stored();
  return s && s.url && compareVersions(s.version, __APP_VERSION__) > 0 ? s : null;
}

export function lastCheck(): number {
  return stored()?.at || 0;
}

/** Ask GitHub for the latest release (60 requests an hour per IP without a token: plenty). */
export async function checkUpdate(): Promise<Release | null> {
  let r: any;
  try {
    r = await request<any>(LATEST, { headers: { Accept: 'application/vnd.github+json' }, timeout: 15000 });
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
    r = { tag_name: __APP_VERSION__, assets: [] }; // no releases yet
  }
  const asset = (r.assets || []).find((a: any) => a.name === ASSET);
  const rel: Release = {
    version: String(r.tag_name || '').replace(/^v/, ''),
    notes: String(r.body || '').trim(),
    url: asset?.browser_download_url || '',
    at: Date.now(),
  };
  localStorage.setItem(KEY, JSON.stringify(rel));
  return available();
}

let checking: Promise<Release | null> | undefined;

export function autoCheck() {
  if (!canUpdate || Date.now() - lastCheck() < UPDATE_INTERVAL) return Promise.resolve(available());
  return checking ??= checkUpdate().catch((e) => {
    log('warn', 'update check failed', e?.message || String(e));
    return available();
  }).finally(() => { checking = undefined; });
}

/**
 * Download and install. Android: the system installer opens (first time: a screen to allow
 * installs from Lumo). Mac: Lumo.app is replaced and restarted.
 */
export async function installUpdate(rel: Release, onProgress: (pct: number) => void): Promise<void> {
  if (Updater) {
    const sub = await Updater.addListener('progress', (p) => onProgress(p.pct));
    try {
      await Updater.install({ url: rel.url });
    } catch (e: any) {
      if (e?.message) e.message = tNative(e.message); // the plugin speaks Ukrainian; `code` stays
      throw e;
    } finally {
      sub.remove();
    }
    return;
  }
  if (window.lumo?.update) {
    window.lumo.onUpdateProgress?.(onProgress);
    const r = await window.lumo.update(rel.url);
    if (r.error) throw new Error(tNative(r.error));
    return;
  }
  throw new Error(t('Оновлення тут не підтримується'));
}
