// TorrServer (MatriX) API: https://github.com/YouROK/TorrServer
import { request, normalizeUrl, HttpError } from './http';
import { settings } from '../store';
import { canLocalTs, localTs, type LocalTsStatus } from '../platform';
import { t } from '../i18n';

export interface TsFile {
  id: number;
  path: string;
  length: number;
}

export interface TsTorrent {
  hash: string;
  title: string;
  stat?: number;
  download_speed?: number;
  active_peers?: number;
  upload_speed?: number;
  connected_seeders?: number;
  loaded_size?: number;
  torrent_size?: number;
  /** only grows, unlike loaded_size */
  bytes_read_useful_data?: number;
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
  const st = await localTs('start', { cacheMB: +settings().tsCacheMB || 0 });
  localUrl = st.running ? st.url : '';
  return st;
}

async function base(): Promise<string> {
  if (isLocal()) {
    const st = await startLocal();
    if (!st.running) throw new Error(st.error || t('Вбудований TorrServer не запустився'));
    return st.url;
  }
  const s = settings();
  if (!s.tsUrl.trim()) throw new Error(t('Вкажи адресу TorrServer у налаштуваннях'));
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
  return (isLocal() ? t('Вбудований TorrServer ') : 'TorrServer ') + String(v).trim();
}

export async function add(link: string, title: string, poster: string): Promise<TsTorrent> {
  const added = await torrents({ action: 'add', link, title, poster, save_to_db: false });
  if (!added || !added.hash) throw new Error(t('TorrServer не зміг додати торрент'));
  return added;
}

/** Is the release to blame for this failure? Not if TorrServer itself is off or refuses the password. */
export async function releaseFault(e: unknown): Promise<boolean> {
  if (e instanceof HttpError && (e.status === 401 || e.status === 403)) return false;
  return echo().then(() => true, () => false);
}

export function get(hash: string): Promise<TsTorrent> {
  return torrents({ action: 'get', hash });
}

interface Cache {
  Torrent?: TsTorrent;
  PiecesLength?: number;
  Pieces?: Record<string, { Id?: number; Completed?: boolean }>;
  Readers?: { Reader?: number }[];
}

/** Data the server already holds past the piece being read. -1 = unknown. */
export function cachedAhead({ Readers, Pieces, PiecesLength }: Cache): number {
  // With several readers there is no telling which one is ours.
  if (Readers?.length !== 1 || !Pieces) return -1;
  const complete = new Set(Object.values(Pieces).filter((p) => p.Completed).map((p) => p.Id || 0));
  const first = (Readers[0].Reader || 0) + 1;
  let next = first;
  while (complete.has(next)) next++;
  return (next - first) * (PiecesLength || 0);
}

/** The torrent while it plays: the cache state includes the same status as /torrents. */
export async function playing(hash: string): Promise<TsTorrent & { ahead: number }> {
  const cache = await request<Cache>((await base()) + '/cache', { method: 'POST', body: { action: 'get', hash }, headers: authHeaders(), timeout: 6000 });
  if (!cache?.Torrent) throw new Error('No torrent status');
  // TorrServer leaves zero values out of its answer.
  return { download_speed: 0, upload_speed: 0, active_peers: 0, connected_seeders: 0, bytes_read_useful_data: 0,
    ...cache.Torrent, ahead: cachedAhead(cache) };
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
  onStatus?: (tor: TsTorrent) => void,
): Promise<{ files: TsFile[]; hash: string }> {
  const start = Date.now();
  let readded = false;
  let lost = 0; // failed checks in a row
  while (!isCancelled()) {
    let tor: TsTorrent | null;
    try {
      tor = await get(hash);
      lost = 0;
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) {
        if (++lost > 1) throw e;
        await new Promise((r) => setTimeout(r, 1000)); // one lost request is not the end
        continue;
      }
      if (!readd || readded) throw new Error(t('Цієї роздачі вже немає в TorrServer. Вибери її знову через «Інша роздача».'));
      readded = true;
      hash = await readd();
      continue;
    }
    if (tor) onStatus?.(tor);
    if (tor?.file_stats?.length) return { files: tor.file_stats, hash };
    if (Date.now() - start > timeoutMs) throw new Error(t('Не вдалося отримати список файлів (мало сідів?)'));
    // Metadata often arrives within a second. Do not lose another one waiting for the next check.
    await new Promise((r) => setTimeout(r, Date.now() - start < 10000 ? 300 : 1500));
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
