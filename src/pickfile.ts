// Which file of a torrent to start, so that nobody has to be asked. Pure.
// Tests: npm run test:pickfile

import { epCompare, parseEp } from './releases';

interface Video {
  path: string;
  length: number;
}

/**
 * Without release "sample" clips (nCore and many others add them): "sample" as a word in
 * the file name or a folder, and small compared with the main video. Never hides everything.
 */
export function withoutSamples<T extends Video>(videos: T[]): T[] {
  const biggest = Math.max(0, ...videos.map((f) => f.length));
  const real = videos.filter(
    (f) => !(/(^|[^a-z])sample([^a-z]|$)/i.test(f.path) && (f.length < 500 * 1024 * 1024 || f.length < biggest * 0.1)),
  );
  return real.length ? real : videos;
}

/** Without the clips anime releases add: openings without titles, trailers, menus. Never hides everything. */
export function withoutClips<T extends Video>(videos: T[]): T[] {
  const clip =
    /(?:^|[^a-z])(?:nc ?(?:op|ed)|creditless|clean (?:op|ed|opening|ending))|(?:^|[^a-z])(?:pv|cm|menus?|trailers?|teasers?)[ ._-]?\d{0,2}(?![a-z0-9])|\[(?:op|ed)\d{0,2}\]/i;
  // only the file name and its folders, not the torrent's own name
  const real = videos.filter((f) => !clip.test(f.path.split('/').slice(f.path.includes('/') ? 1 : 0).join('/')));
  return real.length ? real : videos;
}

/** The film among its extras: much bigger than anything else. null = parts or several films. */
export function mainFilm<T extends Video>(videos: T[]): T | null {
  const list = videos.slice().sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  return list.length === 1 || list[0].length >= list[1].length * 3 ? list[0] : null;
}

/**
 * A pack chosen without saying which episode: go on from the last played one (itself, if it
 * is not finished), else the first unwatched one, else the very first.
 */
export function episodeInPack(labels: string[], watched: string[], last: string): string | null {
  const list = labels.filter((x) => parseEp(x)).sort((a, b) => epCompare(parseEp(a)!, parseEp(b)!));
  // extras (season 0) come after the show itself
  const order = list.filter((x) => parseEp(x)!.s).concat(list.filter((x) => !parseEp(x)!.s));
  const left = order.filter((x) => !watched.includes(x));
  const from = parseEp(last);
  return (from && left.find((x) => epCompare(parseEp(x)!, from) >= 0)) || left[0] || order[0] || null;
}
