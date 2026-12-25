import { request, HttpError } from './api/http';
import { updater } from './platforms/update';
import { compareVersions, newestBuild, type GitHubRelease, type Release } from './core/updates';
import { log } from './log';
import { t } from './i18n';

export { compareVersions, newestBuild, type Release } from './core/updates';

/** A GitHub release can contain builds for just one platform. */
export const REPO = 'istvikoo/lumo-tv';
const RELEASES = `https://api.github.com/repos/${REPO}/releases`;
const PAGE_SIZE = 100;
const KEY = 'update';
export const UPDATE_INTERVAL = 30 * 60 * 1000;

export const canUpdate = !!updater.install;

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

export async function checkUpdate(): Promise<Release | null> {
  let best: Omit<Release, 'at'> | null = null;
  for (let page = 1; ; page++) {
    let releases: GitHubRelease[];
    try {
      releases = await request<GitHubRelease[]>(`${RELEASES}?per_page=${PAGE_SIZE}&page=${page}`, {
        headers: { Accept: 'application/vnd.github+json' }, timeout: 15000,
      });
    } catch (e) {
      if (page === 1 && e instanceof HttpError && e.status === 404) break;
      throw e;
    }
    const build = newestBuild(releases, updater.asset);
    if (build && (!best || compareVersions(build.version, best.version) > 0)) best = build;
    if (releases.length < PAGE_SIZE) break;
  }
  const rel: Release = { ...(best ?? { version: __APP_VERSION__, notes: '', url: '' }), at: Date.now() };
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
 * installs from Lumo). Mac: Lumo.app is replaced and restarted, at once if prepareUpdate() got it ready.
 */
export async function installUpdate(rel: Release, onProgress: (pct: number) => void): Promise<void> {
  if (!updater.install) throw new Error(t('Оновлення тут не підтримується'));
  await updater.install(rel.url, onProgress);
}

/** Mac only: updates install themselves. */
export const silent = 'prepare' in updater && updater.prepare ? { prepare: updater.prepare, installIdle: updater.installIdle } : null;

// Got ready before this start, but still not installed: the swap failed. Ask instead of downloading it forever.
const PREPARED = 'update-prepared';
const stuck = localStorage.getItem(PREPARED);
let failedAt = 0;

/** true = the update is ready and needs no question */
export async function prepareUpdate(rel: Release): Promise<boolean> {
  if (!silent || stuck === rel.version || Date.now() - failedAt < UPDATE_INTERVAL) return false;
  try {
    await silent.prepare(rel.url);
    localStorage.setItem(PREPARED, rel.version);
    return true;
  } catch (e: any) {
    failedAt = Date.now();
    log('warn', 'silent update failed', e?.message || String(e));
    return false;
  }
}
