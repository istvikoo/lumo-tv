// Debug API for the `lumo` command-line tool (scripts/lumo.mjs).
// The tool reaches it through the WebView / Electron DevTools protocol:
//   window.lumoDebug.info() / .set({...}) / .logs() / ...
// Everything here works on data, never on UI clicks, so it is safe to call any time.

import { settings, saveSettings, resetUserSettings, sourceOf, type Settings } from './store';
import { DEFAULTS } from './defaults';
import { refreshRemote, remoteUpdatedAt } from './remote';
import { logEntries, clearLog, log } from './log';
import { applyInputMode, platform } from './platform';
import { clearPlayerLog, playerLog } from './playback';
import { depth } from './router';
import { openSection, currentSection, type Section } from './screens/sections';
import { checkFollows, follows, statusOf } from './follows';
import { bindingLabel } from './releases';

const SECRET = /key|pass/i;

function mask(k: string, v: string) {
  if (!SECRET.test(k) || !v) return v;
  // long API keys: first 3 chars help to tell them apart; short passwords: length only
  return v.length >= 16 ? v.slice(0, 3) + '…' + ` (${v.length})` : `••• (${v.length})`;
}

/** Rebuild what is on screen so new values take effect (only at a root section). */
function refreshUi(changed: string[]) {
  if (changed.includes('inputMode')) applyInputMode();
  if (depth() === 1) openSection(currentSection());
}

function knownKeys(patch: Record<string, unknown>) {
  const bad = Object.keys(patch).filter((k) => !(k in DEFAULTS));
  if (bad.length) throw new Error('Невідомі ключі: ' + bad.join(', ') + '. Є: ' + Object.keys(DEFAULTS).join(', '));
}

export const lumoDebug = {
  version: __APP_VERSION__,

  /** Settings with their source (user / remote / default); secrets masked unless `reveal`. */
  info(reveal = false) {
    const s = settings();
    const rows: Record<string, { value: string; from: string }> = {};
    for (const k of Object.keys(s) as (keyof Settings)[]) {
      rows[k] = { value: reveal ? s[k] : mask(k, s[k]), from: sourceOf(k) };
    }
    return {
      version: __APP_VERSION__,
      platform,
      section: currentSection(),
      screens: depth(),
      remoteConfigAt: remoteUpdatedAt() ? new Date(remoteUpdatedAt()).toISOString() : null,
      userAgent: navigator.userAgent,
      settings: rows,
    };
  },

  /** Same as editing in Settings on the device (wins over gist and defaults). */
  set(patch: Record<string, string>) {
    knownKeys(patch);
    const clean: Partial<Settings> = {};
    for (const [k, v] of Object.entries(patch)) (clean as any)[k] = String(v);
    saveSettings(clean);
    log('info', 'debug set:', Object.keys(clean).map((k) => `${k}=${mask(k, (clean as any)[k])}`).join(' '));
    refreshUi(Object.keys(clean));
    return this.info();
  },

  /** Drop manual edits of these keys (back to gist / default). */
  unset(keys: string[]) {
    knownKeys(Object.fromEntries(keys.map((k) => [k, ''])));
    const raw = JSON.parse(localStorage.getItem('user-settings') || '{}');
    for (const k of keys) delete raw[k];
    localStorage.setItem('user-settings', JSON.stringify(raw));
    saveSettings({}); // re-reads the layers and drops the settings cache
    log('info', 'debug unset:', keys.join(' '));
    refreshUi(keys);
    return this.info();
  },

  /** Forget every manual edit on this device. */
  reset() {
    resetUserSettings();
    log('info', 'debug reset: all manual settings dropped');
    refreshUi(['inputMode']);
    return this.info();
  },

  /** Pull the remote config (gist) now. */
  async sync() {
    const r = await refreshRemote();
    log('info', 'debug sync: changed', r.changed.join(', ') || 'nothing');
    if (r.changed.length) refreshUi(r.changed);
    return r;
  },

  logs(since = 0) {
    return [...playerLog().filter((e) => e.t > since), ...logEntries(since)].sort((a, b) => a.t - b.t);
  },

  clearLogs() {
    clearLog();
    clearPlayerLog();
    return true;
  },

  /** Followed shows. No links: they may contain API keys. */
  follows() {
    const when = (t: number) => (t ? new Date(t).toISOString() : null);
    return follows().map((f) => {
      const st = statusOf(f);
      return {
        id: f.card.id,
        title: f.card.title,
        names: f.show.names,
        status: st.kind,
        ep: st.ep,
        offer: 'offer' in st ? st.offer.title : null,
        binding: f.binding && bindingLabel(f.binding),
        searchedAt: when(f.searchAt),
        failed: !!f.failed,
        tmdbAt: when(f.tmdbAt),
      };
    });
  },

  async checkFollows(force = true) {
    await checkFollows(force);
    return this.follows();
  },

  open(section: Section) {
    openSection(section);
    return currentSection();
  },

  reload() {
    setTimeout(() => location.reload(), 50);
    return true;
  },
};

declare global {
  interface Window {
    lumoDebug?: typeof lumoDebug;
  }
}

export function installDebug() {
  window.lumoDebug = lumoDebug;
}
