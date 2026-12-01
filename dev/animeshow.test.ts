// npm run test:animeshow — anime from AniList alone: seasons without TMDB, the automatic
// choice, following, and moving what was stored for a TMDB title.
const stored = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};

import { animeQueries, buildAnime, fixLabel, isNameOf, parseAnime, rootOf, sequels, withAnime, type Media } from '../src/anime';
import { pickSeason, type Prefs } from '../src/autopick';
import { animeState, foundEnough, authorsOf, bindingOf, covers, isShow, nextAfter, pick, searchText, type Release, type ShowState } from '../src/releases';
import { showInfo } from '../src/seasons';
import { favorites, getProgress, moveTitle, setKeyWatched, setProgress, toggleFavorite, watchedEpisodes, type Card } from '../src/store';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

/* ---------- seasons without TMDB ---------- */

type Row = [id: number, format: string, start: string, episodes: number, english: string, romaji?: string, more?: Partial<Media>];
/** A chain: each one is the sequel of the one before. */
function chain(rows: Row[]): Media[] {
  return rows.map(([id, format, start, episodes, english, romaji = '', more = {}], i) => ({
    id, format, start, end: start, episodes, english, romaji, status: 'FINISHED', next: null, native: '', synonyms: [],
    relations: [
      ...(rows[i - 1] ? [{ type: 'PREQUEL', id: rows[i - 1][0], format: 'TV' }] : []),
      ...(rows[i + 1] ? [{ type: 'SEQUEL', id: rows[i + 1][0], format: 'TV' }] : []),
    ],
    ...more,
  }));
}
/** Opened at `id` → "root: seasons". */
function open(list: Media[], id: number) {
  const known = new Map(list.map((m): [number, Media] => [m.id, m]));
  const m = known.get(id)!;
  const root = rootOf(m, sequels(m, known, true).list);
  return buildAnime(root, sequels(root, known).list);
}
const shape = (list: Media[], id: number) => open(list, id).seasons.map((s) => `${s.n}:${s.ids.join('+')}:${s.eps}`).join(' ');

const frieren = chain([
  [1, 'TV', '2023-09-29', 28, 'Frieren: Beyond Journey’s End', 'Sousou no Frieren'],
  [2, 'TV', '2026-01-16', 10, 'Frieren: Beyond Journey’s End Season 2', 'Sousou no Frieren 2nd Season', { end: '2026-03-27' }],
  [3, 'TV', '2027-10-01', 0, '', 'Sousou no Frieren 3rd Season', { status: 'NOT_YET_RELEASED' }],
]);
eq('Frieren by its 1st season', shape(frieren, 1), '1:1:28 2:2:10');
eq('… by the 2nd one: the same page', shape(frieren, 2), '1:1:28 2:2:10');
eq('… the 3rd one is announced', [open(frieren, 1).more, open(frieren, 1).last], [true, '2026-03-27']);
const naruto = chain([
  [1, 'TV', '2002-10-03', 220, 'Naruto', 'NARUTO'],
  [2, 'TV', '2007-02-15', 500, 'Naruto: Shippuden', 'NARUTO: Shippuuden'],
  [3, 'TV', '2017-04-05', 293, 'Boruto: Naruto Next Generations', ''],
]);
eq('Naruto, Shippuden and Boruto are apart', [shape(naruto, 1), shape(naruto, 2), shape(naruto, 3)], ['1:1:220', '1:2:500', '1:3:293']);
const titan = chain([
  [1, 'TV', '2013-04-07', 25, 'Attack on Titan', 'Shingeki no Kyojin'],
  [2, 'TV', '2017-04-01', 12, 'Attack on Titan Season 2', 'Shingeki no Kyojin Season 2'],
  [3, 'TV', '2018-07-23', 12, 'Attack on Titan Season 3', 'Shingeki no Kyojin Season 3'],
  [4, 'TV', '2019-04-29', 10, 'Attack on Titan Season 3 Part 2', 'Shingeki no Kyojin Season 3 Part 2'],
  [5, 'TV', '2020-12-07', 16, 'Attack on Titan Final Season', 'Shingeki no Kyojin: The Final Season'],
  [6, 'TV', '2022-01-10', 12, 'Attack on Titan Final Season Part 2', 'Shingeki no Kyojin: The Final Season Part 2'],
]);
eq('Attack on Titan, parts of seasons', shape(titan, 6), '1:1:25 2:2:12 3:3+4:22 4:5+6:28');
const slayer = chain([
  [1, 'TV', '2019-04-06', 26, 'Demon Slayer: Kimetsu no Yaiba', 'Kimetsu no Yaiba'],
  [2, 'MOVIE', '2020-10-16', 1, 'Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train', ''],
  [3, 'TV', '2021-10-10', 7, 'Demon Slayer: Kimetsu no Yaiba Mugen Train Arc', ''],
  [4, 'TV', '2021-12-05', 11, 'Demon Slayer: Kimetsu no Yaiba Entertainment District Arc', ''],
]);
eq('a film between seasons', shape(slayer, 4), '1:1:26 2:3:7 3:4:11');
eq('the film is on its own', rootOf(slayer[1], slayer).id, 2);
eq('Bleach: the new show', shape(chain([
  [1, 'TV', '2004-10-05', 366, 'Bleach', 'BLEACH'],
  [2, 'TV', '2022-10-11', 13, 'BLEACH: Thousand-Year Blood War', ''],
  [3, 'TV', '2023-07-08', 13, 'BLEACH: Thousand-Year Blood War - The Separation', ''],
]), 3), '1:2:13 2:3:13');
const ova = open(chain([[7, 'OVA', '2020-01-01', 2, 'Show OVA', 'Show OVA']]), 7);
eq('an OVA has its own page', [ova.kind, ova.seasons.length], ['OVA', 1]);
eq('… its episodes', parseAnime('Show OVA 2 [1080p]', ova)?.main, { from: 1, to: 1, eps: { from: 2, to: 2 } });
eq('… not a pack with the series', parseAnime('Show (TV-1 + OVA) [12 из 12]', ova)?.main, null);

/* ---------- is it this show, whose release ---------- */

const state = (list: Media[], id: number, today = '2026-12-01'): ShowState => {
  const a = open(list, id);
  const names = [...a.names, ...a.seasons.flatMap((s) => s.names)];
  return animeState(a, names, today);
};
const fr = state(frieren, 1);
eq('can be followed and chosen automatically', !!showInfo(withAnime({ genres: [{ name: 'Драма' }], original_language: 'ja' }, fr.anime!)), true);
const RU = 'Фрирен, провожающая в последний путь (ТВ-2) / Sousou no Frieren 2nd Season / Frieren: Beyond Journey\'s End Season 2 [TV] [10 из 10] [RUS(int), JAP+Sub] [2026, WEB-DL] [1080p]';
eq('enough found or not', [foundEnough([{ title: RU }, { title: RU }], fr), foundEnough([{ title: RU }, { title: RU }, { title: RU }], fr)], [false, true]);
const same: [string, boolean][] = [
  [RU, true],
  ['[SubsPlease] Sousou no Frieren S2 (01-10) (1080p) [Batch]', true],
  ['[SubsPlease] Sousou no Frieren - 29 (1080p) [ABCD1234].mkv', true],
  ['[Erai-raws] Sousou no Frieren 2nd Season [1080p CR WEBRip HEVC AAC][MultiSub]', true],
  ["[Salieri] Frieren - Beyond Journey's End S2 - BD (1080p) (HDR) [Dual Audio]", true],
  ['Frieren.Beyond.Journeys.End.Sousou.no.Frieren.S02.MULTI.1080p.WEBRip.x265.AAC-AnimesForAll', true],
  ['Sousou.No.Frieren.S02.MULTi.1080p.BluRay.x265-KAF', true],
  ['[LinRip] Sousou no Frieren 葬送のフリーレン 2nd Season [BDRip 1080p HEVC-10bit FLAC]', true],
  ['[DB] Sousou no Frieren 2nd Season | Frieren: Beyond Journey\'s End Season 2 [Dual Audio 10bit BD1080p]', true],
  ['[Piyoko] Sousou no Frieren - Marumaru no Mahou (Mini Anime) - 24 [WEB 1080p]', false],
  ['[X] Sousou no Frieren Soundtrack [FLAC]', false],
  ['[X] Another Show - 05 [1080p]', false],
];
for (const [t, exp] of same) eq('same show: ' + t.slice(0, 70), isShow(t, fr), exp);
eq('mini anime is not the 24th episode', covers({ title: same[9][0], date: 0 }, { s: 1, e: 24 }, fr), 'no');
eq('the group in brackets', authorsOf('[SubsPlease] Sousou no Frieren - 29 (1080p) [ABCD].mkv', ['Nyaa']), ['SubsPlease']);
eq('a tag in brackets is not a group', authorsOf('[1080p] Show - 05', ['X']), []);
eq('[TV] is not a group', authorsOf('[ТВ] Show', ['X']), []);
eq('scene group', authorsOf('Sousou.No.Frieren.S02.1080p.WEB.x265-KAF', ['nCore']), ['KAF']);
eq('a dubbing studio', authorsOf('Фрирен (ТВ-2) [10 из 10] AniLibria', ['RuTor']), ['AniLibria']);

/* ---------- what is searched for ---------- */

eq('the beginning of the English name', ['prowlarr', 'jackett'].map((t) => searchText(fr, '', t, 'S02E05')), ['Frieren', 'Frieren']);
eq('romaji has it inside: nothing more to ask', searchText(fr, '', 'jackett', 'S02E05', 1), '');
const named = (...names: string[]) => ({ ...fr.anime!, names });
eq('two different names', animeQueries(named('Attack on Titan', 'Shingeki no Kyojin')), ['Attack on Titan', 'Shingeki no Kyojin']);
eq('… the followed release has the second one', animeQueries(named('Attack on Titan', 'Shingeki no Kyojin'), 'shingeki no kyojin season 3'), ['Shingeki no Kyojin', 'Attack on Titan']);
eq('a dash', animeQueries(named('Re:ZERO -Starting Life in Another World-', 'Re:Zero kara Hajimeru Isekai Seikatsu')), ['Re ZERO']);
eq('not cut: another show is called that', animeQueries({ ...named('Naruto: Shippuden', 'NARUTO: Shippuuden'), others: ['Naruto'] }), ['Naruto Shippuden', 'NARUTO Shippuuden']);
eq('a film: the whole name and the year first', animeQueries(named('Chainsaw Man – The Movie: Reze Arc', 'Chainsaw Man Movie: Reze-hen'), '', '2025'), ['Chainsaw Man – The Movie Reze Arc 2025', 'Chainsaw Man 2025']);
eq('its own name in any spelling', ['Frieren: Beyond Journey’s End', "frieren beyond journey's end", 'Frieren', 'Frieren 1080p'].map((x) => isNameOf(fr.anime!, x)), [true, true, true, false]);
const usual: ShowState = { names: ['Tulsa King'], counts: {}, aired: null, next: null, ended: false };
eq('usual series as before', [searchText(usual, '', 'prowlarr', 'S04E05'), searchText(usual, '', 'jackett', 'S04E05')], ['Tulsa King S04E05', 'Tulsa King']);

/* ---------- automatic choice ---------- */

let n = 0;
const rel = (title: string, more: Partial<Release> = {}): Release => ({
  title, link: 'magnet:' + n++, trackers: ['Nyaa'], quality: '1080p', seeders: 10, size: 1e9,
  date: Date.parse('2026-06-01'), source: 'Prowlarr', page: '', ...more,
});
const prefs: Prefs = { quality: '1080p', tracker: 'nCore', codec: 'hevc' };
const chosen = (list: Release[], season: number, show = fr) =>
  Array.from(pickSeason(list, season, show, prefs)).map(([ep, x]) => `${ep} ${authorsOf(x.offer.title, x.offer.trackers)[0] || '?'}`);
const all = (eps: number, s: number, who: string) => Array.from({ length: eps }, (_, i) => `S0${s}E${i + 1 < 10 ? '0' : ''}${i + 1} ${who}`);
const batch1 = rel('[SubsPlease] Sousou no Frieren (01-28) (1080p) [Batch]');
const batch2 = rel('[Judas] Sousou no Frieren [29-38] [1080p][HEVC]');
eq('season 1', chosen([batch1, batch2], 1), all(28, 1, 'SubsPlease'));
eq('season 2 by numbers through the show', chosen([batch1, batch2], 2), all(10, 2, 'Judas'));
eq('a real title from RuTracker', chosen([rel(RU, { trackers: ['RuTracker'] })], 2), all(10, 2, '?'));
eq('nCore first', chosen([batch2, rel('Frieren.Beyond.Journeys.End.S02.1080p.WEB.H.264-CAKES', { trackers: ['nCore'] })], 2), all(10, 2, 'CAKES'));
eq('only the wanted quality', chosen([rel('[X1] Sousou no Frieren S2 [720p]', { quality: '720p' })], 2), []);
eq('no seeders: not chosen', chosen([rel('[SubsPlease] Sousou no Frieren S2 (01-10) (1080p)', { seeders: 0 })], 2), []);
eq('mini anime, OVA and a film are not episodes', chosen([
  rel(same[9][0]), rel('[X1] Sousou no Frieren OVA [1080p]'), rel('[X1] Sousou no Frieren Movie [1080p]'),
], 1), []);
const one = state(chain([[9, 'TV', '2024-01-01', 3, 'Short Show', '', { end: '2024-02-01' }]]), 9);
eq('one season: a title without numbers is enough', chosen([rel('[Judas] Short Show [1080p][HEVC]')], 1, one), all(3, 1, 'Judas'));

/* ---------- following ---------- */

const airing = chain([
  [1, 'TV', '2025-01-01', 12, 'Show', 'Shou', { end: '2025-03-20' }],
  [2, 'TV', '2026-10-04', 12, 'Show Season 2', 'Shou 2nd Season', { status: 'RELEASING', next: { episode: 9, date: '2026-12-05' } }],
]);
const st = state(airing, 2);
eq('aired and next', [st.aired, st.next, st.ended], [{ s: 2, e: 8, date: '2026-11-28' }, { s: 2, e: 9, date: '2026-12-05' }, false]);
eq('its day has come', state(airing, 2, '2026-12-05').aired, { s: 2, e: 9, date: '2026-12-05' });
const b = bindingOf(rel('[SubsPlease] Shou S2 - 07 (1080p) [AAAA].mkv'));
eq('who is followed', [b.authors, b.stem], [['SubsPlease'], 'shou']);
eq('searched as that author spells it', searchText(st, b.stem, 'prowlarr', 'S02E08'), 'Shou');
const found = (title: string, more: Partial<Release> = {}) => {
  const r = pick([rel(title, more)], b, { s: 2, e: 8 }, st);
  return r.ready ? 'ready' : r.alt ? 'alt' : 'none';
};
eq('a new episode', found('[SubsPlease] Shou S2 - 08 (1080p) [BBBB].mkv'), 'ready');
eq('… with a number through the show', found('[SubsPlease] Shou - 20 (1080p) [BBBB].mkv'), 'ready');
eq('… by another group', found('[Erai-raws] Shou 2nd Season - 08 [1080p].mkv'), 'alt');
eq('an old episode', found('[SubsPlease] Shou - 08 (1080p) [BBBB].mkv'), 'none');
eq('another tracker', found('[SubsPlease] Shou S2 - 08 (1080p).mkv', { trackers: ['RuTor'] }), 'none');

const openSeason = state(chain([
  [1, 'TV', '2017-10-03', 170, 'Black Clover', '', { end: '2021-03-30' }],
  [2, 'TV', '2026-10-03', 0, 'Black Clover Season 2', '', { status: 'RELEASING', next: { episode: 10, date: '2026-12-05' } }],
]), 2);
eq('a season without a known length is not over', covers({ title: '[X1] Black Clover S2 [1080p]', date: Date.parse('2026-11-30') }, { s: 2, e: 9 }, openSeason), 'maybe');
eq('… after S02E09 comes S02E10', nextAfter({ s: 2, e: 9 }, openSeason), { s: 2, e: 10 });

/* ---------- what was stored for the TMDB title ---------- */

const old: Card = { id: 209867, type: 'tv', title: 'Фрірен', original: '葬送のフリーレン', year: '2023', poster: '/x.jpg', vote: 8.8 };
const now: Card = { id: -1, type: 'tv', title: "Frieren: Beyond Journey's End", original: 'Sousou no Frieren', year: '2023', poster: 'https://x/y.jpg', vote: 9 };
toggleFavorite(old);
setProgress({ card: old, hash: 'h', torrent: 't', label: 'S01E29', eps: ['S01E28', 'S01E29'], watched: 1, total: 2, at: 5 });
for (const x of ['S01E28', 'S01E29']) setKeyWatched('tv:209867:' + x, true);
const fix = (label: string) => fixLabel(fr.anime!, label);
moveTitle(old, now, fix);
eq('bookmark', favorites().map((c) => c.id), [-1]);
eq('progress', [getProgress(old), getProgress(now)!.label, getProgress(now)!.eps], [undefined, 'S02E01', ['S01E28', 'S02E01']]);
eq('ticks', watchedEpisodes(now), ['S01E28', 'S02E01']);
eq('the old ticks and progress are kept', [watchedEpisodes(old).length, JSON.parse(stored.get('moved')!)['tv:209867'].progress.label], [2, 'S01E29']);
setKeyWatched('tv:-1:S02E01', false);
moveTitle(old, now, fix);
eq('a removed tick does not come back', watchedEpisodes(now), ['S01E28']);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
