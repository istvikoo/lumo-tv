// Remote config: a JSON file the owner can edit at any time, e.g.
// { "force": false, "settings": { "tsUrl": "https://ts.example.com", "tsPass": "..." } }
// Fetched on start and when the app returns to foreground.
import { request } from './api/http';
import { settings, setRemote } from './store';
import { t } from './i18n';

export interface RemoteResult {
  changed: string[];
}

function configured(url: string) {
  return !!url && !url.startsWith('__');
}

export async function refreshRemote(): Promise<RemoteResult> {
  const url = settings().configUrl.trim();
  if (!configured(url)) throw new Error(t('Адресу віддаленого конфігу не вказано'));
  const data = await request<any>(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { timeout: 8000 });
  if (!data || typeof data !== 'object' || typeof data.settings !== 'object' || !data.settings) {
    throw new Error(t('Невірний формат конфігу (потрібне поле "settings")'));
  }
  const changed = setRemote(data.settings, data.force === true);
  try {
    localStorage.setItem('remote-at', String(Date.now()));
  } catch {
    /* ignore */
  }
  return { changed };
}

export function remoteUpdatedAt(): number {
  try {
    return +(localStorage.getItem('remote-at') || 0);
  } catch {
    return 0;
  }
}
