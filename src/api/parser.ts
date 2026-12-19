// Torrent search across several sources, queried in parallel:
//   1) main parser: Prowlarr or Jackett (user's own)
//   2) extra Jackett-compatible source, e.g. jac.red
import { request as httpRequest, normalizeUrl } from './http';
import { read, settings, write, type ParserType } from '../store';
import { codecOf } from '../autopick';
import { t } from '../i18n';

function invalidResponse() {
  return new Error(t('Невірна відповідь парсера. Перевір адресу та ключ API.'));
}

function request<T>(url: string, opts: Parameters<typeof httpRequest>[1]) {
  return httpRequest<T>(url, { ...opts, route: 'parser' });
}

export interface TorrentResult {
  title: string;
  tracker: string; // display: "Kinozal, RuTor"
  trackers: string[]; // canonical names, one per tracker
  size: number;
  seeders: number;
  peers: number;
  link: string; // magnet or .torrent URL
  date: number; // ms
  quality: string;
  source: string; // which search source returned it
  page: string; // the release's page on the tracker ('' if unknown)
  indexerId?: number; // Prowlarr only
}

export interface Source {
  name: string;
  type: ParserType;
  url: string;
  key: string;
}

/** Unparseable / missing date → 0 (NaN would break the date sort). */
function toTime(v: unknown): number {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : 0;
}

export function detectQuality(title: string): string {
  const t = title.toLowerCase();
  // explicit resolution wins: "1080p.UHD.BluRay" is 1080p, not 4K
  if (/2160p|\b4k\b/.test(t)) return '4K';
  if (/1080[pi]/.test(t)) return '1080p';
  if (/720p/.test(t)) return '720p';
  if (/\buhd\b/.test(t)) return '4K';
  if (/480p|dvdrip|\bsd\b/.test(t)) return 'SD';
  return '';
}

/**
 * Ukrainian audio or subtitles mentioned in a release title: "2xUkr/Eng", "UKR.DUB",
 * "UkrDub", "Ukrainian", "UA", "укр.", "український", "украинский".
 * Whole words only: "Укрытие", "Украденный" or the country "Украина" / "Ukraine" don't count.
 */
export function isUkrainian(title: string): boolean {
  const t = title.toLowerCase();
  return (
    /(?:^|[^a-z]|\dx)ukr(?:ainian)?[ ._-]?(?:dub|sub)?s?(?![a-z])/.test(t) ||
    /(?:^|[^a-z]|\dx)ukr(?:ainian)?(?![a-z])/.test(t) ||
    /(?:^|[^а-яёіїєґ])укр(?![а-яёіїєґ])/.test(t) ||
    /українськ|украинск/.test(t) ||
    /(?:^|[^A-Za-z])UA(?![A-Za-z])/.test(title)
  );
}

export function extraTags(title: string): string[] {
  const t = title.toLowerCase();
  const tags: string[] = [];
  if (/dolby ?vision|\bdv\b|\bdovi\b/.test(t)) tags.push('DV');
  if (/hdr10\+?|\bhdr\b/.test(t)) tags.push('HDR');
  if (/remux/.test(t)) tags.push('REMUX');
  if (codecOf(title) === 'hevc') tags.push('HEVC');
  if (isUkrainian(title)) tags.push('UKR');
  return tags;
}

// Same tracker is named differently by Prowlarr ("Toloka.to") and jac.red ("toloka").
const TRACKER_NAMES: Record<string, string> = {
  toloka: 'Toloka', tolokato: 'Toloka',
  rutor: 'RuTor', rutorinfo: 'RuTor',
  rutracker: 'RuTracker', rutrackerorg: 'RuTracker',
  nnmclub: 'NNM-Club', nonameclub: 'NNM-Club',
  kinozal: 'Kinozal', kinozaltv: 'Kinozal',
  ncore: 'nCore', huntorrent: 'HunTorrent',
  bitru: 'BitRu', megapeer: 'MegaPeer', torrentby: 'Torrent.by',
  korsars: 'Korsars', selezen: 'Selezen', mazepa: 'Mazepa', ultradox: 'Ultradox',
  anilibria: 'AniLibria', anifilm: 'AniFilm', animelayer: 'AnimeLayer',
  nyaasi: 'Nyaa', nyaa: 'Nyaa', torrentmasters: 'TorrentMasters', lostfilm: 'LostFilm',
};

/** "nnmclub, bitru" → ["NNM-Club", "BitRu"] */
function parseTrackers(raw: string): string[] {
  const out: string[] = [];
  for (const part of String(raw || '').split(/[,;|]/)) {
    const p = part.trim();
    if (!p) continue;
    const key = p.toLowerCase().replace(/[^a-z0-9]/g, '');
    const name = TRACKER_NAMES[key] || (p === p.toLowerCase() ? p.charAt(0).toUpperCase() + p.slice(1) : p);
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

function withTrackers<T extends { trackers: string[] }>(r: T): T & { tracker: string } {
  return { ...r, tracker: r.trackers.join(', ') };
}

function hostName(url: string) {
  try {
    return new URL(normalizeUrl(url)).host;
  } catch {
    return url;
  }
}

export function sources(): Source[] {
  const s = settings();
  const list: Source[] = [];
  if (s.parserUrl.trim())
    list.push({ name: s.parserType === 'prowlarr' ? 'Prowlarr' : 'Jackett', type: s.parserType, url: s.parserUrl, key: s.parserKey });
  if (s.src2On === '1' && s.src2Url.trim())
    list.push({ name: hostName(s.src2Url), type: 'jackett', url: s.src2Url, key: s.src2Key });
  return list;
}

export async function searchOne(src: Source, query: string, indexerId?: number, signal?: AbortSignal): Promise<TorrentResult[]> {
  const list = await fetchResults(src, query, indexerId, signal);
  remember(src, list.flatMap((r) => r.trackers));
  return list;
}

/* ---------- tracker names for the settings ---------- */

/** Tracker names each source has answered with (jac.red has no list of its own). */
type Seen = Record<string, string[]>;

function remember(src: Source, names: string[]) {
  const all = read<Seen>('trackers', {});
  const known = all[src.url] || [];
  const fresh = Array.from(new Set(names)).filter((n) => !known.includes(n));
  if (fresh.length) write('trackers', { ...all, [src.url]: known.concat(fresh) });
}

/** Known without asking anybody; only for the sources that are set up now. */
export function knownTrackers(): string[] {
  const all = read<Seen>('trackers', {});
  return Array.from(new Set(sources().flatMap((s) => all[s.url] || []))).sort((a, b) => a.localeCompare(b));
}

/** Ask the sources: Prowlarr has a list; for the others one sample search shows their trackers. */
export async function loadTrackers(signal?: AbortSignal): Promise<{ list: string[]; failed: string[] }> {
  const failed: string[] = [];
  await Promise.all(
    sources().map(async (src) => {
      try {
        if (src.type === 'prowlarr') {
          const data = await request<any[]>(`${normalizeUrl(src.url)}/api/v1/indexer`, {
            signal, headers: { 'X-Api-Key': src.key.trim() },
          });
          if (!Array.isArray(data)) throw invalidResponse();
          const on = data.filter((x) => x.enable && x.protocol !== 'usenet');
          remember(src, on.flatMap((x) => parseTrackers(x.name)));
        } else if ((read<Seen>('trackers', {})[src.url] || []).length < 6) {
          await searchOne(src, 'Matrix 1999', undefined, signal);
        }
      } catch {
        failed.push(src.name);
      }
    }),
  );
  return { list: knownTrackers(), failed };
}

async function fetchResults(src: Source, query: string, indexerId?: number, signal?: AbortSignal): Promise<TorrentResult[]> {
  const base = normalizeUrl(src.url);
  if (src.type === 'prowlarr') {
    const url =
      `${base}/api/v1/search?type=search&limit=200&query=${encodeURIComponent(query)}` +
      (indexerId ? `&indexerIds=${indexerId}` : '');
    const data = await request<any[]>(url, { signal, headers: { 'X-Api-Key': src.key.trim() }, timeout: 60000 });
    if (!Array.isArray(data)) throw invalidResponse();
    return data.map((r) => withTrackers({
      title: r.title || '',
      trackers: parseTrackers(r.indexer || ''),
      size: r.size || 0,
      seeders: r.seeders || 0,
      peers: r.leechers || 0,
      link: r.magnetUrl || r.downloadUrl || '',
      date: toTime(r.publishDate),
      quality: detectQuality(r.title || ''),
      source: src.name,
      page: r.infoUrl || '',
      ...(r.indexerId ? { indexerId: r.indexerId } : {}),
    }));
  }
  const url =
    `${base}/api/v2.0/indexers/all/results?apikey=${encodeURIComponent(src.key.trim())}` +
    `&Query=${encodeURIComponent(query)}`;
  const data = await request<any>(url, { signal, timeout: 60000 });
  if (!Array.isArray(data?.Results)) throw invalidResponse();
  return data.Results.map((r: any) => withTrackers({
    title: r.Title || '',
    trackers: parseTrackers(r.Tracker || r.TrackerId || ''),
    size: r.Size || 0,
    seeders: r.Seeders || 0,
    peers: r.Peers || 0,
    link: r.MagnetUri || r.Link || '',
    date: toTime(r.PublishDate),
    quality: detectQuality(r.Title || ''),
    source: src.name,
    page: r.Details || '',
  }));
}

function infoHash(link: string): string | null {
  const m = link.match(/xt=urn:btih:([a-z0-9]+)/i);
  return m ? m[1].toLowerCase() : null;
}

/** Same torrent from two sources → keep the one with more seeders, merge tracker lists. */
export function dedupe(list: TorrentResult[]): TorrentResult[] {
  const byKey = new Map<string, TorrentResult>();
  for (const r of list) {
    const key = infoHash(r.link) || (r.title.toLowerCase() + '|' + Math.round(r.size / 1e6));
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, r);
      continue;
    }
    const best = r.seeders > prev.seeders ? r : prev;
    const trackers = Array.from(new Set(prev.trackers.concat(r.trackers)));
    byKey.set(key, withTrackers({ ...best, trackers }));
  }
  return Array.from(byKey.values());
}

/**
 * Narrow search for a followed show: only the source (and, in Prowlarr, only the
 * tracker) its releases come from. `query`: see searchText() in releases.ts.
 */
export async function searchBound(
  bound: { source: string; indexerId?: number },
  query: (src: Source) => string,
): Promise<TorrentResult[]> {
  const list = sources();
  // the source may have been renamed / replaced in settings: then ask all of them
  const own = list.filter((s) => s.name === bound.source);
  const use = own.length ? own : list;
  if (!use.length) throw new Error(t('Не налаштовано жодного джерела торрентів'));
  const settled = await Promise.all(
    use.map((src) =>
      searchOne(
        src,
        query(src),
        own.length ? bound.indexerId : undefined,
      ).then(
        (r) => ({ r, e: null as unknown }),
        (e) => ({ r: [] as TorrentResult[], e }),
      ),
    ),
  );
  if (settled.every((x) => x.e)) throw settled[0].e;
  return dedupe(settled.flatMap((x) => x.r).filter((r) => r.link));
}

/** Check one configured source (index in sources()). */
export async function testSource(which: 'main' | 'extra', signal?: AbortSignal): Promise<string> {
  const s = settings();
  if (which === 'main') {
    if (!s.parserUrl.trim()) throw new Error(t('Адресу парсера не вказано'));
    const base = normalizeUrl(s.parserUrl);
    if (s.parserType === 'prowlarr') {
      const st = await request<any>(`${base}/api/v1/system/status`, { signal, headers: { 'X-Api-Key': s.parserKey.trim() } });
      if (typeof st?.version !== 'string' || !st.version.trim()) throw invalidResponse();
      return 'Prowlarr ' + st.version;
    }
  }
  const src: Source =
    which === 'main'
      ? { name: 'Jackett', type: 'jackett', url: s.parserUrl, key: s.parserKey }
      : { name: hostName(s.src2Url), type: 'jackett', url: s.src2Url, key: s.src2Key };
  if (!src.url.trim()) throw new Error(t('Адресу не вказано'));
  const r = await searchOne(src, 'Matrix 1999', undefined, signal);
  return t('{0} OK, тестовий пошук: {1} результатів', src.name, r.length);
}
