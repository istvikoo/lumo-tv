// TorrServer (MatriX) API: https://github.com/YouROK/TorrServer
import { request, normalizeUrl, HttpError } from './http';
import { settings } from '../store';
import { canLocalTs, type LocalTsStatus } from '../platform';

export interface TsFile {
  id: number;
  path: string;
  length: number;
}

export interface TsTorrent {
  hash: string;
  title: string;
  stat?: number;
  file_stats?: TsFile[];
}

export const VIDEO_EXT = /\.(mkv|mp4|avi|m4v|mov|ts|m2ts|webm|wmv|mpg|mpeg|flv|3gp|vob)$/i;

/** Built-in TorrServer selected (and available on this platform). */
export function isLocal() {
  return settings().tsMode === 'local' && canLocalTs();
}

let localUrl = '';

/** Start (or reuse) the built-in TorrServer and return its URL. */
export async function startLocal(): Promise<LocalTsStatus> {
  const st = await window.lumo!.tsLocal('start', { cacheMB: +settings().tsCacheMB || 0 });
  localUrl = st.running ? st.url : '';
  return st;
}

async function base(): Promise<string> {
  if (isLocal()) {
    const st = await startLocal();
    if (!st.running) throw new Error(st.error || 'Вбудований TorrServer не запустився');
    return st.url;
  }
  const s = settings();
  if (!s.tsUrl.trim()) throw new Error('Вкажи адресу TorrServer у налаштуваннях');
  return normalizeUrl(s.tsUrl);
}

function authHeaders(): Record<string, string> {
  const s = settings();
  if (isLocal() || !s.tsUser) return {};
  return { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(s.tsUser + ':' + s.tsPass))) };
}

async function torrents(body: Record<string, unknown>) {
  return request<any>((await base()) + '/torrents', { method: 'POST', body, headers: authHeaders(), timeout: 30000 });
}

export async function echo(): Promise<string> {
  const v = await request<string>((await base()) + '/echo', { headers: authHeaders() });
  return (isLocal() ? 'Вбудований TorrServer ' : 'TorrServer ') + String(v).trim();
}

export async function add(link: string, title: string, poster: string): Promise<TsTorrent> {
  const t = await torrents({ action: 'add', link, title, poster, save_to_db: false });
  if (!t || !t.hash) throw new Error('TorrServer не зміг додати торрент');
  return t;
}

export function get(hash: string): Promise<TsTorrent> {
  return torrents({ action: 'get', hash });
}

/**
 * Wait until TorrServer has fetched torrent metadata (file list).
 * Torrents are added without saving, so after a TorrServer restart the hash is
 * unknown (404): then `readd` puts the torrent back and returns its hash.
 */
export async function waitFiles(
  hash: string,
  isCancelled: () => boolean,
  readd?: () => Promise<string>,
  timeoutMs = 90000,
): Promise<{ files: TsFile[]; hash: string }> {
  const start = Date.now();
  let readded = false;
  while (!isCancelled()) {
    let t: TsTorrent | null;
    try {
      t = await get(hash);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e;
      if (!readd || readded) throw new Error('Цієї роздачі вже немає в TorrServer. Вибери її знову через «Інша роздача».');
      readded = true;
      hash = await readd();
      continue;
    }
    if (t?.file_stats?.length) return { files: t.file_stats, hash };
    if (Date.now() - start > timeoutMs) throw new Error('Не вдалося отримати список файлів (мало сідів?)');
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { files: [], hash };
}

/** Direct stream URL for an external player. Credentials go into the URL. */
export function streamUrl(hash: string, file: TsFile): string {
  const s = settings();
  if (isLocal()) {
    // the file list was just fetched through base(), so the local URL is known
    const name = file.path.split('/').pop() || 'video';
    return `${localUrl}/stream/${encodeURIComponent(name)}?link=${hash}&index=${file.id}&play`;
  }
  let b = normalizeUrl(s.tsUrl);
  if (s.tsUser) {
    const cred = encodeURIComponent(s.tsUser) + ':' + encodeURIComponent(s.tsPass) + '@';
    b = b.replace(/^(https?:\/\/)/i, '$1' + cred);
  }
  const name = file.path.split('/').pop() || 'video';
  return `${b}/stream/${encodeURIComponent(name)}?link=${hash}&index=${file.id}&play`;
}
