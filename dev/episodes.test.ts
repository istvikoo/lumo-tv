// Run: npm run test:episodes
import { episodeOf, episodeLabel } from '../src/episodes';
import { episodeLine, realName } from '../src/episodeTitle';
import { playerSeasons } from '../src/playerSeasons';
import { settings } from '../src/store';
type C = [string, boolean, string, string | null];
// [path, series?, torrentTitle, expected]
const cases: C[] = [
  ['Black.Mirror.S06.1080p.WEB-DL.H264/Black.Mirror.S06E02.1080p.WEB-DL.H264.mkv', true, '', 'S06E02'],
  ['[Anime Time] Black Clover - S02E06 [1080p][HEVC 10bit x265][AAC][Dual-Audio].mkv', false, '', 'S02E06'],
  ['Friends.s1.e5.mkv', true, '', 'S01E05'],
  ['Show 2x07 Title.avi', true, '', 'S02E07'],
  ['[SubsPlease] Frieren - 05 (1080p) [ABCD1234].mkv', true, '', 'S01E05'],
  ['[SubsPlease] Frieren - 12v2 (1080p).mkv', true, '[SubsPlease] Frieren S2', 'S02E12'],
  ['Season 2/03. The Return.mkv', true, '', 'S02E03'],
  ['Сезон 3/Серія 07.mkv', true, '', 'S03E07'],
  ['Чорне дзеркало/05 серія.mkv', true, 'Черное зеркало (6 сезон: 1-5 серии из 5)', 'S06E05'],
  ['Show.S03.1080p/Show.E04.1080p.mkv', true, '', 'S03E04'],
  ['Show/Episode 10.mp4', true, '', 'S01E10'],
  ['Show/EP08.mkv', true, '', 'S01E08'],
  ['01.mkv', true, '', 'S01E01'],
  ['07. Title.mkv', true, 'Король Талсы / Tulsa King [04x01-07 из 10] (2026) WEB-DL 1080p', 'S04E07'],
  ['07.mkv', true, 'Show 1920x1080', 'S01E07'],
  // films / things that must NOT become episodes
  ['21.Jump.Street.2012.1080p.BluRay.mkv', false, '', null],
  ['1917.2019.2160p.UHD.mkv', false, '', null],
  ['The.Shawshank.Redemption.1994.ReAD.NfO.480p.BluRay.DD5.1.x264.2XHuN-BaKeR.mkv', false, '', null],
  ['Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX.mkv', false, '', null],
  ['Movie.2024.1080p.E-AC3.x264.mkv', false, '', null],
  ['Oppenheimer.2023.IMAX.2160p.HEVC.HDR10.mkv', true, '', null],
  ['Show.S01.1080p/Sample/sample.mkv', true, '', null],
  ['WALL-E.2008.1080p.BluRay.mkv', false, '', null],
  ['Sleepy.Hollow.1999.1080p.mkv', false, '', null],
  ['Deep.Impact.1998.mkv', false, '', null],
  ['[Erai-raws] One Piece - 1100 [1080p].mkv', true, '', 'S01E1100'],
  ['One.Piece.E1101.1080p.mkv', true, '', 'S01E1101'],
];
let bad = 0;
for (const [p, series, title, exp] of cases) {
  const r = episodeOf(p, { series, torrentTitle: title });
  const got = r ? episodeLabel(r) : null;
  const ok = got === exp;
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', String(got).padEnd(7), '←', p.slice(-70));
}
// the second line of the Android player
for (const [got, exp] of [
  [episodeLine('S01E02', 'Пілот'), 'Сезон 1, серія 2 · Пілот'],
  [episodeLine('S01E02', ''), 'Сезон 1, серія 2'],
  [episodeLine('S00E101', ''), 'OVA 1'],
  [realName('Серія 2'), ''],
  [realName('Episode 12'), ''],
  [realName('Episode of Bardock'), 'Episode of Bardock'],
]) {
  if (got !== exp) bad++;
  console.log(got === exp ? 'ok ' : 'BAD', got);
}
// the episode list of the Android player: names arrive after the list is made
async function menuNames() {
  settings().tmdbKey = 'test';
  Object.assign(globalThis, { window: globalThis });
  globalThis.fetch = (async (url: string) => {
    const body = /\/season\/1\?/.test(String(url))
      ? { episodes: [{ episode_number: 1, name: 'Пілот' }, { episode_number: 2, name: 'Серія 2' }] }
      : { genres: [], original_language: 'en', seasons: [] };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const items = ['S01E01', 'S01E02'].map((label, id) => ({ label, file: { id, path: label + '.mkv', length: 1 } }));
  const queue = playerSeasons({ id: 5, type: 'tv', title: 'Show' } as any, items as any, items[0] as any, 'link',
    undefined, new AbortController().signal)!;
  const before = queue.episodes.names.join('|');
  await new Promise((done) => setTimeout(done, 100));
  const got = JSON.stringify([before, queue.episodes.names, queue.episodes.watched]);
  const ok = got === JSON.stringify(['|', ['Пілот', ''], [false, false]]);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', got);
  const after = (i: number) => (playerSeasons({ id: 5, type: 'tv', title: 'Show' } as any, items as any, items[i] as any, 'link',
    undefined, new AbortController().signal)!.next() as any)?.label;
  const next = [after(0), after(1)].join('|');
  if (next !== 'S01E02|') bad++;
  console.log(next === 'S01E02|' ? 'ok ' : 'BAD', 'next to prepare:', next);
}
menuNames().then(() => {
console.log(bad ? `${bad} FAILED` : "ALL PASSED");
process.exit(bad ? 1 : 0);
});
