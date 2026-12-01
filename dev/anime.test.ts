// npm run test:anime — AniList entries → seasons, real release titles (Nyaa, rutracker style), files.
import {
  animeEpisode, animeLabel, animeQueries, animeShow, buildAnime, fixLabel, hasEpisode, parseAnime, pickRoot, queryOf, sequels, sourceQuery, withAnime, type Media,
} from '../src/anime';
import { epName, episodeLabel } from '../src/episodes';
import { episodeToPlay } from '../src/next';
import { episodeInPack, withoutClips } from '../src/pickfile';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

const media = (
  id: number, format: string, start: string, episodes: number, english: string, romaji: string, more: Partial<Media> = {},
): Media => ({ id, format, start, end: '', episodes, english, romaji, status: 'FINISHED', next: null, native: '', synonyms: [], relations: [], ...more });
const seq = (...ids: number[]) => ids.map((id) => ({ type: 'SEQUEL', id, format: 'TV' }));
const build = (list: Media[], d: any) => buildAnime(list[0], list, d);
const counts = (list: Media[], d: any) => build(list, d).seasons.map((s) => `${s.n}:${s.eps}`);
const tmdb = (seasons: [number, string][], last = '2026-12-01') => ({
  seasons: seasons.map(([n, date], i) => ({ season_number: i + 1, episode_count: n, air_date: date })),
  last_episode_to_air: { season_number: seasons.length, episode_number: seasons[seasons.length - 1][0], air_date: last },
});

/* ---------- Frieren, as AniList and TMDB have it ---------- */

const JP = '葬送のフリーレン';
const s1 = media(154587, 'TV', '2023-09-29', 28, 'Frieren: Beyond Journey’s End', 'Sousou no Frieren', { native: JP, relations: seq(182255) });
const s2 = media(182255, 'TV', '2026-01-16', 10, 'Frieren: Beyond Journey’s End Season 2', 'Sousou no Frieren 2nd Season', {
  native: JP + ' 第2期',
  relations: seq(209939),
});
const s3 = media(209939, 'TV', '2027-10-01', 0, '', 'Sousou no Frieren 3rd Season', { status: 'NOT_YET_RELEASED' });
const mini = media(170068, 'ONA', '2023-10-11', 12, '', 'Sousou no Frieren: ●● no Mahou', { native: JP + ' ～●●の魔法～' });
const D = { ...tmdb([[38, '2023-09-29']], '2026-03-27'), genres: [{ id: 16 }], original_language: 'ja' };

eq('the series, not the mini anime', pickRoot([mini, s2, s1], 'tv', [JP, "Frieren: Beyond Journey's End"], '2023-09-29')?.id, 154587);
eq('nothing similar', pickRoot([media(1, 'TV', '2010-01-01', 12, 'Other', 'Other')], 'tv', [JP], '2023-09-29'), null);
eq('sequels still to load', sequels(s1, new Map([[1, s1]])).missing, [182255]);
const all = new Map([s1, s2, s3].map((m): [number, Media] => [m.id, m]));
const fr = buildAnime(s1, sequels(s1, all).list, D);
eq('Frieren: names', fr.names, ['Frieren: Beyond Journey’s End', 'Sousou no Frieren']);
const q = queryOf(fr.names[0]);
eq('Frieren: query', q, "Frieren Beyond Journey's End");
eq('… for Prowlarr and jac.red', [sourceQuery(q, 'prowlarr'), sourceQuery(q, 'jackett')], ['Frieren Beyond', 'Frieren Beyond Journeys End']);
eq('no dots after words', [queryOf('Your Name.'), queryOf('Dr. STONE')], ['Your Name', 'Dr STONE']);
eq('searched by the beginning of the name', [animeQueries(fr), animeQueries(fr, 'sousou no frieren')], [['Frieren'], ['Frieren']]);
eq('too little would be left', sourceQuery("Hell's Paradise", 'prowlarr'), "Hell's Paradise");
eq('Frieren: seasons', fr.seasons.map((s) => [s.n, s.eps, s.airing]), [[1, 28, false], [2, 10, false]]);
const d2 = withAnime(D, fr);
eq('TMDB is replaced', [d2.number_of_seasons, d2.number_of_episodes, d2.last_episode_to_air.episode_number], [2, 38, 10]);
eq('after S01E28', episodeToPlay('S01E28', ['S01E28'], [], d2).label, 'S02E01');
eq('after the last one', episodeToPlay('S02E10', ['S02E10'], [], d2).label, null);
eq(
  'old numbers',
  [fixLabel(fr, 'S01E38'), fixLabel(fr, 'S01E28'), fixLabel(fr, 'S00E05'), fixLabel(null, 'S01E38')],
  ['S02E10', 'S01E28', 'S00E05', 'S01E38'],
);

/* ---------- other shows: how seasons are numbered ---------- */

eq(
  'Naruto: Shippuden is another show',
  counts(
    [media(20, 'TV', '2002-10-03', 220, 'Naruto', 'NARUTO'), media(1735, 'TV', '2007-02-15', 500, 'Naruto: Shippuden', 'NARUTO: Shippuuden')],
    tmdb([[220, '2002-10-03']], '2007-02-08'),
  ),
  ['1:220'],
);
eq(
  'parts of one season',
  counts(
    [
      media(1, 'TV', '2013-04-07', 25, 'Attack on Titan', 'Shingeki no Kyojin'),
      media(2, 'TV', '2017-04-01', 12, 'Attack on Titan Season 2', 'Shingeki no Kyojin Season 2'),
      media(3, 'TV', '2018-07-23', 12, 'Attack on Titan Season 3', 'Shingeki no Kyojin Season 3'),
      media(4, 'TV', '2019-04-29', 10, 'Attack on Titan Season 3 Part 2', 'Shingeki no Kyojin Season 3 Part 2'),
      media(5, 'TV', '2020-12-07', 16, 'Attack on Titan Final Season', 'Shingeki no Kyojin: The Final Season'),
      media(6, 'TV', '2022-01-10', 12, 'Attack on Titan Final Season Part 2', 'Shingeki no Kyojin: The Final Season Part 2'),
    ],
    tmdb([[25, '2013-04-07'], [12, '2017-04-01'], [22, '2018-07-23'], [28, '2020-12-07']], '2023-11-05'),
  ),
  ['1:25', '2:12', '3:22', '4:28'],
);
eq(
  'TMDB keeps two entries together',
  counts(
    [
      media(1, 'TV', '2012-10-06', 26, 'JoJo’s Bizarre Adventure', 'JoJo no Kimyou na Bouken'),
      media(2, 'TV', '2014-04-05', 24, 'JoJo’s Bizarre Adventure: Stardust Crusaders', ''),
      media(3, 'TV', '2015-01-10', 24, 'JoJo’s Bizarre Adventure: Stardust Crusaders - Battle in Egypt', ''),
    ],
    tmdb([[26, '2012-10-05'], [48, '2014-04-05']], '2015-06-20'),
  ),
  ['1:26', '2:48'],
);
eq(
  'a number in the name is not a season',
  counts(
    [
      media(1, 'TV', '2024-04-13', 12, 'Kaiju No. 8', 'Kaijuu 8-gou'),
      media(2, 'TV', '2025-07-19', 11, 'Kaiju No. 8 Season 2', 'Kaijuu 8-gou 2nd Season'),
    ],
    tmdb([[23, '2024-04-13']]),
  ),
  ['1:12', '2:11'],
);
eq(
  'roman numbers; a film and an ONA between seasons',
  counts(
    [
      media(1, 'TV', '2015-07-07', 13, 'Overlord', 'Overlord'),
      media(2, 'MOVIE', '2017-02-25', 1, 'Overlord: The Undead King', ''),
      media(3, 'ONA', '2017-06-01', 8, '', 'Ple Ple Pleiades'),
      media(4, 'TV', '2018-01-09', 13, 'Overlord II', 'Overlord II'),
    ],
    tmdb([[13, '2015-07-07'], [13, '2018-01-09']]),
  ),
  ['1:13', '2:13'],
);
const piece = build(
  [media(21, 'TV', '1999-10-20', 0, 'ONE PIECE', 'ONE PIECE', { status: 'RELEASING', next: { episode: 1151, date: '2026-12-06' } })],
  tmdb([[61, '1999-10-20'], [1089, '2001-01-01']]),
);
eq('One Piece', [piece.seasons[0].eps, piece.seasons[0].open, piece.next], [1150, true, { s: 1, e: 1151, date: '2026-12-06' }]);
eq('One Piece: a fresh episode', parseAnime('[SubsPlease] One Piece - 1151 (1080p) [AB].mkv', piece)?.main, {
  from: 1, to: 1, eps: { from: 1151, to: 1151 },
});
const naruto = build([media(20, 'TV', '2002-10-03', 220, 'Naruto', 'NARUTO')], tmdb([[52, '2002-10-03'], [52, '2003-10-01'], [54, '2004-10-01'], [62, '2005-10-01']]));
eq('a season only TMDB has', [fixLabel(naruto, 'S03E05'), fixLabel(naruto, 'S01E30'), fixLabel(naruto, 'S09E05')], ['S01E109', 'S01E30', 'S09E05']);
eq('… with numbers through the show', fixLabel(piece, 'S02E1100'), 'S01E1100');
eq('… as a pack', animeLabel(parseAnime('Naruto.S03.1080p.WEB-DL', naruto)!, animeShow(naruto)!).text, 'S01 · 105–158/220');
const n2 = withAnime({}, naruto);
eq('… goes on', episodeToPlay(fixLabel(naruto, 'S03E05'), ['S01E109'], [], n2).label, 'S01E110');
const airing = build(
  [
    media(1, 'TV', '2025-01-01', 12, 'Show', 'Shou'),
    media(2, 'TV', '2026-10-01', 12, 'Show Season 2', '', { status: 'RELEASING', next: { episode: 9, date: '2026-12-05' } }),
  ],
  tmdb([[12, '2025-01-01'], [12, '2026-10-01']]),
);
eq('airing: aired and next', [airing.seasons[1].eps, airing.seasons[1].aired, airing.next], [12, 8, { s: 2, e: 9, date: '2026-12-05' }]);
eq('the next one is not out yet', episodeToPlay('S02E08', ['S02E08'], [], withAnime({}, airing)).label, null);
const slayer = build(
  [
    media(1, 'TV', '2019-04-06', 26, 'Demon Slayer: Kimetsu no Yaiba', 'Kimetsu no Yaiba'),
    media(2, 'TV', '2021-10-10', 7, 'Demon Slayer: Kimetsu no Yaiba Mugen Train Arc', 'Kimetsu no Yaiba: Mugen Ressha-hen'),
    media(3, 'TV', '2021-12-05', 11, 'Demon Slayer: Kimetsu no Yaiba Entertainment District Arc', 'Kimetsu no Yaiba: Yuukaku-hen'),
  ],
  tmdb([[26, '2019-04-06'], [7, '2021-10-10'], [11, '2021-12-05']]),
);
eq('a season by its own name', parseAnime('[Judas] Kimetsu no Yaiba: Yuukaku-hen [1080p][HEVC]', slayer)?.main, { from: 3, to: 3 });

/* ---------- release titles ---------- */

const show = animeShow(fr)!;
const label = (t: string) => {
  const c = parseAnime(t, fr);
  return c ? animeLabel(c, show).text : null;
};
const titles: [string, string | null][] = [
  ['[AI-Raws] 葬送のフリーレン / Frieren: Beyond Journey`s End / 葬送的芙莉莲 S1-S2 BDRip 1080p MKV', 'FULL'],
  ['【喵萌奶茶屋】★01月新番★[葬送的芙莉蓮 / Sousou no Frieren][29-38][BDRip][1080p][繁日雙語]', 'S02'],
  ['[Erai-raws] Sousou no Frieren 2nd Season [1080p CR WEBRip HEVC AAC][MultiSub] (unofficial batch)', 'S02'],
  ['[AUTISM] Sousou no Frieren - S01v2 (BD Remux 1080p AVC FLAC/TrueHD/AAC 2.0/5.1) [Dual-Audio, Multi-Audio]', 'S01'],
  ['[7³ACG & ktnbytes​] Sousou no Frieren 葬送のフリーレン S1 [BDRip 1080p AV1 OPUS] + X265 >', 'S01'],
  ["[Salieri] Frieren - Beyond Journey's End S2 - BD (1080p) (HDR) [Dual Audio]", 'S02'],
  ['[Xspitfire911] Sousou No Frieren S01 + S02 BDRIP 1080p X265 10bit VOSTFR', 'FULL'],
  ['Sousou.No.Frieren.S02.MULTi.1080p.BluRay.x265-KAF', 'S02'],
  ['[H-Enc] 葬送的芙莉莲 第二季 / Sousou no Frieren (BDRip 1080p HEVC FLAC)', 'S02'],
  ['[AsukaRaws] Sousou no Frieren S1+S2 - 01-38 (BD 1280x720 x264 AAC)', 'FULL'],
  ["[neoDESU] Frieren - Beyond Journey's End [Season 2] [BD 1080p AV1 OPUS AAC] [Dual Audio]", 'S02'],
  ['[ReinForce] Sousou no Frieren (BDRip 1920x1080 x264 FLAC)', null],
  ['[Greek-Nakama] Sousou no Frieren S2 - 08 [1080p][8FDFCEA1].mkv', 'S02E08'],
  ['[NanakoRaws] Sousou no Frieren S2 01-10 (TV 1080p HEVC AAC)', 'S02'],
  ['[SubsPlease] Sousou no Frieren S2 (01-10) (1080p) [Batch]', 'S02'],
  ['[SubsPlease] Sousou no Frieren (01-28) (1080p) [V2] [Batch]', 'S01'],
  ['[Piyoko] Sousou no Frieren - Marumaru no Mahou (Mini Anime) - 24 [WEB 1080p YT VP9 AAC 2.0]', 'ONA'],
  ["[No0bSubs] Frieren - Beyond Journey's End S1+S2 01-38 + Specials + Soundtracks (1080p AV1 SUPER MULTI Audio)", 'FULL + спешли'],
  ['[千夏字幕組][葬送的芙莉蓮_Sousou no Frieren][第29-38話][1080p_AVC][繁體][合集]', 'S02'],
  ['[北宇治字幕组] 葬送的芙莉莲 / 葬送的芙莉蓮 / Sousou no Frieren [38][WebRip][HEVC_AAC][简繁日内封]', 'S02E10'],
  ['【悠哈璃羽字幕社】[葬送的芙莉莲 第二季/Sousou no Frieren 2nd Season -S2][38][1080p HEVC][CHT]', 'S02E10'],
  ['[❀拨雪寻春❀] 送葬者芙莉莲 第二季 / 葬送のフリーレン 第二期 / Sousou no Frieren 2nd Season - 36 [WebRip][HEVC-10bit 1080p]', 'S02E08'],
  ['Frieren Beyond Journeys End S02E10 A Beautiful Sight 1080p CR WEB-DL MULTi AAC2.0 H 264-VARYG', 'S02E10'],
  ["HunTorrent | Frieren - Beyond Journey's End S01 720p", 'S01'],
  ['[SubsPlease] Sousou no Frieren - 29 (1080p) [ABCD1234].mkv', 'S02E01'],
  ['Frieren (2023) [BluRay.1080p.x265.FLAC.ITA.JPN.Subs.Ita.Eng.Jpn] [42.6GB]', null],
  // real, from the user's projector (jac.red)
  ['Фрирен, провожающая в последний путь (ТВ-1) / Sousou no Frieren / Frieren: Beyond Journey\'s End [TV] [28 из 28] [RUS(int), JAP+Sub] [2023, драма, приключения, фэнтези, WEB-DL] [1080p]', 'S01'],
  ['Фрирен, провожающая в последний путь (ТВ-2) / Sousou no Frieren 2nd Season / Frieren: Beyond Journey\'s End Season 2 [TV] [10 из 10] [RUS(int), JAP+Sub] [2026, приключения, драма, фэнтези, WEB-DL] [1080p]', 'S02'],
  // written by hand in the style of rutracker, Kinozal and Toloka, not real titles
  ['Провожающая в последний путь Фрирен (ТВ-1) / Sousou no Frieren [TV] [28 из 28] [2023, BDRip] [1080p]', 'S01'],
  ['Провожающая в последний путь Фрирен (ТВ-2) / Sousou no Frieren 2nd Season [TV] [10 из 10] [1080p]', 'S02'],
  ['Фрірен (ТВ-2) / Frieren [05 з 10] (2026) WEB-DL 1080p Ukr/Jap', 'S02 · 1–5/10'],
  ['Frieren TV1 1080p', 'S01'],
  ['Frieren [TV-2] 1080p', 'S02'],
  ['Frieren tv 2 [1-10] 1080p', 'S02'],
  ['Frieren TV-1,2 [BDRip 1080p]', 'FULL'],
  ['Frieren (ТВ-1 + OVA) [28+2 из 28+2] BDRip', 'S01 + OVA'],
  ['Frieren OVA1 [1080p]', 'OVA'],
  ['Frieren OVA-2 1080p', 'OVA'],
  ['Frieren [OVA] [1-2 из 2] BDRip', 'OVA'],
  ['Frieren SP1 [1080p]', 'спешли'],
  ['Frieren The Movie (2028) 1080p', 'фільм'],
];
for (const [t, exp] of titles) eq(t.slice(0, 80), label(t), exp);
eq('a pack has the episode', hasEpisode(parseAnime('Frieren [29-38]', fr)!, { s: 2, e: 5 }), true);
eq('another episode does not', hasEpisode(parseAnime('Frieren S2 - 08 [1080p]', fr)!, { s: 2, e: 5 }), false);

/* ---------- files ---------- */

const file = (path: string, title = '') => {
  const x = animeEpisode(path, title, fr);
  return x ? epName(episodeLabel(x)) : null;
};
const files: [string, string, string | null][] = [
  ['[SubsPlease] Sousou no Frieren - 05 (1080p) [AB].mkv', '', 'S01E05'],
  ['[SubsPlease] Sousou no Frieren - 38 (1080p) [AB].mkv', '', 'S02E10'],
  ['[Greek-Nakama] Sousou no Frieren S2 - 08 [1080p].mkv', '', 'S02E08'],
  ['Pack S1+S2/Frieren S2 - 01 [1080p].mkv', 'Frieren S1+S2', 'S02E01'],
  ['Frieren/TV-2/05. Title.mkv', 'Frieren (ТВ-1, ТВ-2)', 'S02E05'],
  ['Frieren/2nd Season/Frieren - 05.mkv', '', 'S02E05'],
  ['[G][Sousou no Frieren][38][1080p].mkv', '第二季', 'S02E10'],
  ['Sousou_no_Frieren_-_07_[1080p].mkv', '', 'S01E07'],
  ['Sousou no Frieren 12 [1080p].mkv', 'Frieren TV1', 'S01E12'],
  ['Frieren.S01E30.1080p.mkv', '', 'S02E02'],
  ['Frieren.S00E03.mkv', '', 'Спешл 3'],
  ['Frieren/OVA/Frieren OVA 2 [1080p].mkv', 'Frieren TV-1 + OVA', 'OVA 2'],
  ['Frieren TV-1 + OVA/Frieren - 02.mkv', 'Frieren TV-1 + OVA', 'S01E02'],
  ['Frieren/OVA/01.mkv', 'Frieren TV-1 + OVA', 'OVA 1'],
  ['Frieren OVA1.mkv', '', 'OVA 1'],
  ['Frieren/Specials/Frieren - SP03.mkv', '', 'Спешл 3'],
  ['Frieren - Marumaru no Mahou - 04.mkv', 'Frieren (Mini Anime) [01-12]', 'ONA 4'],
  ['Frieren Movie.mkv', '', null],
];
for (const [p, t, exp] of files) eq(p, file(p, t), exp);
eq('a number from the name', animeEpisode('Mob Psycho 100 [1080p].mkv', '', { names: ['Mob Psycho 100'], seasons: [], next: null, also: [], last: '', more: false }), null);

const f = (path: string) => ({ path, length: 1 });
eq(
  'openings and trailers are left out',
  withoutClips([f('A/Show - 01.mkv'), f('A/Extras/Show NCOP1.mkv'), f('A/Show NCED.mkv'), f('A/PV/Show PV2.mkv'), f('A/Menu 01.mkv')]).map((x) => x.path),
  ['A/Show - 01.mkv'],
);
eq('extras do not start first', episodeInPack(['S00E101', 'S01E01', 'S01E02'], [], ''), 'S01E01');
eq('only extras', episodeInPack(['S00E102', 'S00E101'], [], ''), 'S00E101');
eq('after an OVA: back to the show', episodeToPlay('S00E101', ['S00E101', 'S01E28'], ['S00E101'], d2).label, 'S02E01');
eq('after an OVA: the next one', episodeToPlay('S00E101', ['S00E101'], ['S00E101', 'S00E102'], d2).label, 'S00E102');

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
