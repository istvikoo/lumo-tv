// What a series torrent contains, read from its TITLE (files are unknown until it is
// added to TorrServer), and checked against TMDB. Unknown format → null: no label is
// better than a wrong one. showInfo is null for anime: anime.ts does it by AniList's seasons.
// Tests with real titles: npm run test:seasons

export interface Contents {
  /** first / last season; 0–0 with `all` = "COMPLETE" without any numbers */
  from: number;
  to: number;
  all?: boolean;
  /** episodes; for several seasons they are numbered through */
  eps?: { from: number; to: number; total?: number };
  /** the title says episodes are still being added ("[+15 серия]") */
  growing?: boolean;
  /** the title says the season is whole ("Полный 5 сезон") */
  whole?: boolean;
}

export interface ShowInfo {
  /** season number → number of episodes; only seasons that have started airing */
  seasons: Map<number, number>;
  last: number;
  /** season that is still airing (0 = none) */
  airing: number;
}

export type Kind = 'full' | 'pack' | 'season' | 'part' | 'episode';
export interface SeasonLabel {
  text: string;
  kind: Kind;
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

/** TMDB details → what we need. null = no labels: not a series, anime, or no data. */
export function showInfo(d: any): ShowInfo | null {
  if (!d || !Array.isArray(d.seasons)) return null;
  const animation = (d.genres || []).some((g: any) => g.id === 16);
  if (animation && ['ja', 'zh', 'ko', 'cn'].includes(d.original_language)) return null;
  const aired = d.last_episode_to_air;
  const seasons = new Map<number, number>();
  for (const s of d.seasons) {
    if (s.season_number > 0 && s.episode_count > 0 && (!aired || s.season_number <= aired.season_number))
      seasons.set(s.season_number, s.episode_count);
  }
  if (!seasons.size) return null;
  const last = Math.max(...Array.from(seasons.keys()));
  const unfinished =
    !!aired &&
    (d.next_episode_to_air?.season_number === aired.season_number ||
      (d.status === 'Returning Series' && aired.episode_number < (seasons.get(aired.season_number) || 0)));
  return { seasons, last, airing: unfinished ? aired.season_number : 0 };
}

const OF = '(?:из|із|з|of)';

/** "серии 1-7 из 7", "1-7 серии (7)", "(1-8 из 8)" → episodes */
function episodesIn(t: string): Contents['eps'] | undefined {
  const total = `(?:\\s*${OF}\\s*(\\d{1,3})(?!\\d)|\\s*\\((\\d{1,3})\\))?`;
  const range = '(\\d{1,3})(?:\\s?-\\s?(\\d{1,3}))?(?!\\d)';
  const word = '(?:сер[иі][а-яії]*|эпизод[а-я]*|епізод[а-яії]*|episodes?)';
  const m =
    new RegExp(`${word}\\s*:?\\s*${range}${total}`).exec(t) ||
    new RegExp(`(?:^|[^\\d])${range}\\s*${word}${total}`).exec(t) ||
    new RegExp(`(?:^|[^\\d])(\\d{1,3})\\s?-\\s?(\\d{1,3})\\s*${OF}\\s*(\\d{1,3})(?!\\d)`).exec(t);
  if (!m) return undefined;
  const from = +m[1];
  const to = m[2] ? +m[2] : from;
  const n = +(m[3] || m[4] || 0);
  return to >= from ? { from, to, ...(n ? { total: n } : {}) } : undefined;
}

function valid(c: Contents): Contents | null {
  return c.to >= c.from && c.to <= 60 ? c : null;
}

export function parseContents(title: string): Contents | null {
  const t = title
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(/cезон/g, 'сезон') // Latin "c"
    .replace(/(\d)х(\d)/g, '$1x$2'); // Cyrillic "х"
  let m: RegExpExecArray | null;

  // S01E01-S05E16
  if ((m = /(?:^|[^a-z0-9])s(\d{1,2})e\d{1,3}\s?-\s?s(\d{1,2})e\d{1,3}/.exec(t)) && +m[2] > +m[1])
    return valid({ from: +m[1], to: +m[2] });

  // S02E06 · s05e01-03 · S01E01-E05 · S01E01E02
  if ((m = /(?:^|[^a-z0-9])s(\d{1,2})[ ._]?e(\d{1,3})(?:\s?-\s?e?(\d{1,3})(?![\da-z])|((?:e\d{1,3})+))?/.exec(t))) {
    const e = +m[2];
    const end = m[3] ? +m[3] : m[4] ? +m[4].split('e').pop()! : e;
    const n = new RegExp(`^\\s*${OF}\\s*(\\d{1,3})`).exec(t.slice(m.index + m[0].length));
    return valid({
      from: +m[1],
      to: +m[1],
      eps: { from: e, to: Math.max(e, end), ...(n ? { total: +n[1] } : {}) },
      ...(/(?:полный|повний)\s+\d{1,2}\s+сезон/.test(t) ? { whole: true } : {}),
    });
  }

  // 02x01-09 из 10 · 02x06 · 01-02x01-19 из 20
  if ((m = new RegExp(`(?:^|[^\\d])0?(\\d{1,2})(?:-0?(\\d{1,2}))?x(\\d{2,3})(?:-(\\d{2,3}))?(?!\\d)(?:\\s*${OF}\\s*(\\d{1,3}))?`).exec(t))) {
    const e = +m[3];
    return valid({
      from: +m[1],
      to: m[2] ? +m[2] : +m[1],
      eps: { from: e, to: m[4] ? Math.max(e, +m[4]) : e, ...(m[5] ? { total: +m[5] } : {}) },
    });
  }

  const eps = episodesIn(t);
  // "[+15 серия]" or gaps ("серии 1-4, 6-10"): what exactly is inside is unknown
  const added = /\+\s?\d{1,3}\s*сер|сер[иі][а-яії]*\s*:?\s*\d{1,3}\s?-\s?\d{1,3},\s*\d/.test(t);
  const rest = added ? { growing: true } : eps ? { eps } : {};

  // S01-S05 · S01-05 (not "S03-1080p" / "S01-10bit")
  if ((m = /(?:^|[^a-z0-9])s(\d{1,2})\s?-\s?s?(\d{1,2})(?![\da-z])/.exec(t)) && +m[2] > +m[1])
    return valid({ from: +m[1], to: +m[2], ...rest });

  // several separate seasons: S01.S02.S03 (only without gaps)
  const list: number[] = [];
  const re = /(?:^|[^a-z0-9])s(\d{1,2})(?![\da-z])/g;
  while ((m = re.exec(t))) if (!list.includes(+m[1])) list.push(+m[1]);
  if (list.length) {
    const from = Math.min(...list);
    const to = Math.max(...list);
    return to - from + 1 === list.length ? valid({ from, to, ...rest }) : null;
  }

  // 1-5 сезоны · 1-5. évad
  if ((m = /(?:^|[^\d])(\d{1,2})\s?-\s?(\d{1,2})\s*(?:-?[а-яії]{1,2}\s+)?(?:сезон|\.?\s?évad)/.exec(t)))
    return valid({ from: +m[1], to: +m[2], ...rest });
  // 3 сезон · 3-й сезон · 3. évad
  if ((m = /(?:^|[^\d])(\d{1,2})\s*(?:-?[а-яії]{1,2}\s+)?(?:сезон|\.?\s?évad)/.exec(t)))
    return valid({ from: +m[1], to: +m[1], ...rest });
  // Сезони 1-5 · Seasons 1-5 · Сезон: 3 · Season 3
  if ((m = /(?:сезон[а-яії]*|seasons?)[\s._]*:?[\s._]*(\d{1,2})(?:\s?-\s?(\d{1,2}))?(?!\d)/.exec(t)))
    return valid({ from: +m[1], to: m[2] ? +m[2] : +m[1], ...rest });

  // The Complete 5th and Final Season
  if ((m = /(?:^|[^\d])(\d{1,2})(?:st|nd|rd|th)(?:[\s._]+[a-z]+){0,2}[\s._]+season(?!s)/.exec(t)))
    return valid({ from: +m[1], to: +m[1], ...rest });
  // The Complete First Season: one season, but which one is not worth guessing
  if (/season(?!s)|сезон(?![иыі])/.test(t)) return null;

  if (/(?:^|[^a-z])complete(?![a-z])|(?:все|всі|усі) сезон|полный сериал|повний серіал|teljes sorozat/.test(t))
    return { from: 0, to: 0, all: true };
  return null;
}

/** Short label: FULL · S01–S03 · S03 · S03 · 1–7/13 · S03E05; "…" = still airing / being added. */
export function seasonLabel(c: Contents, show: ShowInfo): SeasonLabel {
  if (c.all) return { text: 'FULL', kind: 'full' };

  if (c.to > c.from) {
    const range = `S${pad(c.from)}–S${pad(c.to)}`;
    const cut = !!c.eps && (c.eps.from > 1 || (!!c.eps.total && c.eps.to < c.eps.total));
    const open = cut || !!c.growing || (show.airing > 0 && c.from <= show.airing && show.airing <= c.to);
    if (!open && c.from <= 1 && c.to === show.last) return { text: 'FULL', kind: 'full' };
    return { text: range + (open ? '…' : ''), kind: 'pack' };
  }

  const s = `S${pad(c.from)}`;
  const airing = show.airing === c.from;
  if (!c.eps) return { text: s + (c.growing || airing ? '…' : ''), kind: 'season' };

  const { from, to } = c.eps;
  const total = c.eps.total || show.seasons.get(c.from) || 0;
  if (from === to && total !== 1) return { text: `${s}E${pad(from)}`, kind: 'episode' };
  // "1-8 из 8" while TMDB says the season goes on: trust TMDB
  const need = airing ? Math.max(total, show.seasons.get(c.from) || 0) : total;
  if (from <= 1 && ((need > 0 && to >= need) || (c.whole && !airing))) return { text: s, kind: 'season' };
  return { text: `${s} · ${from}–${to}${need >= to ? '/' + need : ''}`, kind: 'part' };
}

/** Does the torrent include (at least a part of) this season? */
export function hasSeason(c: Contents, season: number): boolean {
  return !!c.all || (c.from <= season && season <= c.to);
}
