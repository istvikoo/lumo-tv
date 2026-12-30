// Run: npm run test:quality — titles are real (jac.red)
import { afterYear, cinemaCopy } from '../src/copies';
import { bestBadge, betterBadge, stillValid } from '../src/quality';
import { pickMovie } from '../src/autopick';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

/* copies from a cinema */
const C: [string, string][] = [
  ['TSRip [H.264] [AD]', 'TS'],
  ['TeleSynch', 'TS'],
  ['TELESYNC 1080p', 'TS'],
  ['1080p.HDTS.x264-GRP', 'TS'],
  ['TeleCine', 'TC'],
  ['(Дубляж) [Telecine]', 'TC'],
  ['HDTC 1080p', 'TC'],
  ['CAMRip', 'CAM'],
  ['HDCAM.x264', 'CAM'],
  ['HQ-CAM', 'CAM'],
  ['Экранка', 'CAM'],
  ['TC 1080p | звук TS', 'TS'],
  ['1080p.BluRay.DTS-HD.MA.5.1.x264-GRP', ''],
  ['WEB-DL 1080p | DTS', ''],
  ['BDRip-AVC', ''],
  ['1080p.WEB-DL-CAMELOT', ''],
  ['WEB-DL 4K 2160p HDR10 Dolby Vision P8 H.265 2xUkr/Eng', ''],
];
for (const [t, exp] of C) eq('copy: ' + t, cinemaCopy(t), exp);
eq('the film is called "Cam"', cinemaCopy(afterYear('Cam (2018) WEB-DL 1080p', '2018')), '');

/* the badge */
const films: Record<string, [string[], string]> = {
  hunger: [['The Hunger Games: Sunrise on the Reaping', 'Голодні ігри: Світанок перед Жнивами'], '2026'],
  odyssey: [['The Odyssey', 'Одіссея'], '2026'],
  iron: [['Iron Man', 'Залізна людина'], '2008'],
};
const best = (film: string, titles: string[], seeders = 5) => bestBadge(titles.map((title) => ({ title, seeders })), films[film][0], films[film][1]);
const ts = 'Голодные игры: Рассвет Жатвы / The Hunger Games: Sunrise on the Reaping (2026) TSRip [H.264] [AD]';
const tc = 'Голодные игры: Рассвет Жатвы / The Hunger Games: Sunrise on the Reaping (2026) TeleCine';
const cam = 'The.Hunger.Games.Sunrise.on.the.Reaping.2026.1080p.HDCAM.x264-GRP';
eq('in cinemas: the best of the copies', [best('hunger', [cam, ts, tc]), best('hunger', [cam, ts]), best('hunger', [cam])], ['TC', 'TS', 'CAM']);
eq('a real release beats a 1080p copy', best('hunger', [cam, ts.replace('TSRip [H.264] [AD]', 'WEB-DLRip')]), 'SD');
const od = 'Одиссея / The Odyssey (2026) UHD BDRip 2160p | 4K | HDR10 | P, D | Jaskier, HDRezka Studio';
eq('4K', best('odyssey', ['Одіссея / The Odyssey (2026) WEB-DL 1080p Eng', od]), '4K');
eq('FHD', best('odyssey', ['Одиссея / The Odyssey (IMAX) / 2026 / ПМ, СТ / BDRip (1080p)']), 'FHD');
eq('HD', best('odyssey', ['The.Odyssey.2026.720p.WEB-DL-GRP']), 'HD');
eq('upscaled is not 4K', best('odyssey', ['The Odyssey (2026) BDRip 2160p AI Upscale', 'The.Odyssey.2026.Upscaled.2160p-GRP']), 'FHD');
eq('square brackets', best('iron', ['Железный человек / Iron Man (Джон Фавро / Jon Favreau) [2008, США, фантастика, боевик, BDRip 1080p] [Open Matte]']), 'FHD');
eq('nobody is seeding', best('odyssey', [od], 0), '');
eq('another film or year', best('iron', ['Iron Man 2 (2008) BDRip 1080p', 'Iron Man (2010) BDRip 1080p', 'Iron Man Trilogy (2008-2013) 2160p']), '');
eq('nothing at all', best('iron', []), '');

/* together with what is known */
eq('the better one', [betterBadge('TS', 'FHD'), betterBadge('4K', 'FHD'), betterBadge('', 'CAM'), betterBadge('HD', ''), betterBadge('', '')], ['FHD', '4K', 'CAM', 'HD', '']);
const DAY = 86400000;
const now = Date.now();
eq('4K and FHD stay, the rest is dropped after a week',
  [stillValid('4K', 0, now), stillValid('FHD', 0, now), stillValid('TS', now - 6 * DAY, now), stillValid('TS', now - 8 * DAY, now), stillValid('HD', now - 8 * DAY, now)],
  [true, true, true, false, false]);

/* the automatic choice uses the same rule: "TeleSynch" used to get through */
const rel = (title: string) => ({
  title, trackers: ['RuTor'], seeders: 9, link: 'magnet:x', size: 1, quality: '1080p', date: 0, source: 'jac.red', page: '',
});
const P = { quality: '1080p', tracker: 'any', codec: 'any' };
eq('autopick: cinema copies when there is nothing else, never 3D',
  ['TeleSynch 1080p', 'HDTS 1080p', 'CAMRip 1080p', '3D 1080p'].map((x) => !!pickMovie([rel('The Odyssey (2026) ' + x)], films.odyssey[0], '2026', P)),
  [true, true, true, false]);
eq('autopick: an ordinary release', !!pickMovie([rel('The Odyssey (2026) WEB-DL 1080p')], films.odyssey[0], '2026', P), true);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
