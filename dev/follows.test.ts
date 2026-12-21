// Run: npm run test:follows — titles are real (nCore, HunTorrent, RuTracker, RuTor, Toloka…)
import {
  authorsOf, sameShow, stemOf, covers, pick, bindingOf, fits, samePage, bindingLabel,
  showState, rollAired, positionOf, queryName, nextAfter, hasAired, airedAfter, epLabel, notStarted, playedEnough, comingSoon, type Release, type ShowState,
} from '../src/releases';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

/* authors */
const A: [string, string[], string[]][] = [
  ['The.Gilded.Age.S04E04.1080p.AMZN.WEB-DL.DDP5.1.Atmos.H.264.HUN.ENG-PTHD', ['nCore'], ['PTHD']],
  ['The.Gilded.Age.S04E05.AMZN.WEBRiP.x264.AAC2.0.HUN-Jocika', ['nCore'], ['Jocika']],
  ['Tulsa.King.S04E07.1080p.WEB.H264-CAKES', ['HunTorrent'], ['CAKES']],
  ['Show.S01.1080p.WEB-DL', ['nCore'], []],
  ['Fekete tükör S07', ['HunTorrent'], []],
  ['Черное зеркало (3 сезон: 1-6 серии из 6) / Black Mirror / 2016 / ПМ (LostFilm) / WEBRip | LostFilm', ['RuTracker'], ['LostFilm']],
  ['Укрытие / Бункер / Silo [02x01-09 из 10] (2024) WEB-DL 1080p | HDrezka Studio, TVShows, LostFilm', ['RuTor'], ['LostFilm', 'HDRezka', 'TVShows']],
  ['Позолоченный век / The Gilded Age [04x01-04 из 08] (2026) WEB-DL 1080p | P', ['Torrent.by'], []],
  ['Король Талсы (Tulsa King) Сезон 4 Серии 01-07 (HD1080p WEBRip)', ['Rudub'], ['RuDub']],
  ['Король Талси (Сезон 2) / Tulsa King (Season 2) (2024) WEB-DL 1080p Ukr/Eng | sub Ukr/Eng', ['Toloka'], []],
];
for (const [t, tr, exp] of A) eq('author: ' + t.slice(0, 60), authorsOf(t, tr), exp);

/* same show */
const tulsa = ['Tulsa King', 'Король Талси'];
eq('scene', sameShow('Tulsa.King.S04E07.1080p.WEB.H264-CAKES', tulsa), true);
eq('toloka', sameShow('Король Талси (Сезон 4, серії 1-6) / Tulsa King (Season 4) (2026) WEB-DL', tulsa), true);
eq('rudub', sameShow('Король Талсы (Tulsa King) Сезон 4 Серии 01-07 (HD1080p WEBRip)', tulsa), true);
eq('N сезон', sameShow('Укрытие 3 сезон (1-10 из 10) / Silo (2026) WEB-DL | от Ultradox', ['Silo']), true);
eq('year', sameShow('Shetland.2013.S11E02.1080p-GRP', ['Shetland']), true);
eq('colon', sameShow('The.Lord.of.the.Rings.The.Rings.of.Power.S03E01.HUN-X', ['The Lord of the Rings: The Rings of Power']), true);
eq('& / apostrophe', sameShow('Marvels.Law.and.Order.S01E01-X', ["Marvel's Law & Order"]), true);
eq('other show: MythBusters', sameShow('MythBusters.S12.Breaking.Bad.Special.PDTV.x264-LBAS', ['Breaking Bad']), false);
eq('other show: longer name', sameShow('The.Bad.Guys.Breaking.In.S01.720p-No1', ['The Bad Guys']), false);
eq('other show: Silo', sameShow('Silo.Stories.S01E01.1080p-X', ['Silo']), false);
eq('stem', stemOf('Fekete.tukor.S07E01.1080p.HUN-X'), 'fekete tukor');

/* episodes inside */
const show: ShowState = {
  names: tulsa,
  counts: { 1: 9, 2: 10, 3: 10, 4: 10 },
  aired: { s: 4, e: 7, date: '2026-11-27' },
  next: { s: 4, e: 8, date: '2026-12-04' },
  ended: false,
};
const over: ShowState = { ...show, aired: { s: 4, e: 10, date: '2026-12-18' }, next: null };
const at = (d: string) => Date.parse(d);
const cov = (t: string, e: number, st = show, d = '2026-11-28') => covers({ title: t, date: at(d) }, { s: 4, e }, st);
eq('single', cov('Tulsa.King.S04E07.HUN-PTHD', 7), 'yes');
eq('other episode', cov('Tulsa.King.S04E06.HUN-PTHD', 7), 'no');
eq('growing pack before', cov('Tulsa King [04x01-06 из 10] (2026) | LostFilm', 7), 'no');
eq('growing pack after', cov('Tulsa King [04x01-07 из 10] (2026) | LostFilm', 7), 'yes');
eq('+N серия', [7, 6].map((e) => cov('Король Талсы (4 сезон) [+7 серия] [Ultradox]', e)), ['yes', 'maybe']);
eq('Russian-only name: by the bound release', sameShow('Король Талсы (4 сезон) [+7 серия] [Ultradox]', [stemOf('Король Талсы (4 сезон) [+6 серия] [Ultradox]')]), true);
eq('no numbers, airing', cov('Tulsa King (Season 4) (2026) WEB-DL', 7), 'maybe');
eq('no numbers, over, made after', cov('Tulsa.King.S04.1080p-PTHD', 7, over, '2026-12-20'), 'yes');
eq('no numbers, over, made before', cov('Tulsa.King.S04.1080p-PTHD', 10, over, '2026-11-28'), 'maybe');
eq('older season', covers({ title: 'Tulsa.King.S03.1080p-PTHD', date: 0 }, { s: 3, e: 2 }, show), 'yes');
eq('wrong season', cov('Tulsa.King.S03.1080p-PTHD', 7), 'no');
eq('several seasons', cov('Tulsa.King.S01-S04.1080p-PTHD', 7), 'maybe');

/* choosing */
const rel = (title: string, trackers = ['nCore'], quality = '1080p', seeders = 50, page = ''): Release => ({
  title, trackers, quality, seeders, page, link: 'm:' + title, size: 1, date: at('2026-11-28'), source: 'Prowlarr', indexerId: 13,
});
const bind = bindingOf(rel('Tulsa.King.S04E06.1080p.WEB-DL.HUN.ENG-PTHD'));
eq('label', bindingLabel(bind), 'PTHD · nCore · 1080p');
eq('label: own tracker', bindingLabel({ ...bind, authors: ['LostFilm'], trackers: ['LostFilm'] }), 'LostFilm · 1080p');
const choose = (list: Release[], b = bind, e = 7) => {
  const r = pick(list, b, { s: 4, e }, show);
  return [r.ready?.title.slice(-22) || null, r.alt?.title.slice(-22) || null];
};
const P1080 = rel('Tulsa.King.S04E07.1080p.HUN.ENG-PTHD');
const P720 = rel('Tulsa.King.S04E07.720p.HUN.ENG-PTHD', ['nCore'], '720p', 900);
const JOC = rel('Tulsa.King.S04E07.1080p.HUN-Jocika', ['nCore'], '1080p', 999);
const last = (r: Release) => r.title.slice(-22);
eq('same quality wins over seeders', choose([P720, JOC, P1080]), [last(P1080), null]);
eq('other quality, same author', choose([P720, JOC]), [last(P720), null]);
eq('other author is only an alternative', choose([JOC]), [null, last(JOC)]);
const PACK = 'Tulsa.King.S04.1080p.HUN.ENG-PTHD';
eq('own season pack may have it', choose([rel(PACK)]), [null, PACK.slice(-22)]);
eq("someone else's pack is noise", choose([rel('Tulsa.King.S04.1080p.HUN-Jocika'), rel('Tulsa.King.S01-S04.HUN-X')]), [null, null]);
eq('certain episode before own pack', choose([rel(PACK), JOC]), [null, last(JOC)]);
eq('any author', choose([JOC], { ...bind, any: true }), [last(JOC), null]);
eq('same author on another tracker', choose([rel(P1080.title, ['HunTorrent'])]), [null, null]);
eq('CAKES on HunTorrent', choose([rel('Tulsa.King.S04E07.1080p.WEB.H264-CAKES', ['HunTorrent'])]), [null, null]);
eq('nobody is seeding', choose([rel(P1080.title, ['nCore'], '1080p', 0)]), [null, null]);
eq('another show', choose([rel('Tulsa.King.Stories.S04E07.1080p-PTHD')]), [null, null]);
const ru = bindingOf({ ...rel('Tulsa King [04x01-06 из 10] (2026) 1080p | LostFilm, TVShows', ['RuTracker', 'RuTor']), source: 'jac.red' });
eq('one common studio is enough', fits(ru, rel('Tulsa King [04x01-07 из 10] | TVShows', ['RuTor'])), true);
eq('narrowed to one studio', fits({ ...ru, authors: ['LostFilm'] }, rel('Tulsa King [04x01-07 из 10] | TVShows', ['RuTor'])), false);
const tol = bindingOf(rel('Король Талси (Сезон 4, серії 1-6) / Tulsa King (Season 4) (2026) 1080p', ['Toloka', 'Mazepa']));
eq('toloka: any author, only there', [tol.any, tol.trackers], [true, ['Toloka']]);
const unk = bindingOf(rel('Tulsa King [04x01-06 из 10] 1080p | P', ['Torrent.by'], '1080p', 5, 'http://torrent.by/123/x'));
eq('unknown author never matches', fits(unk, rel('Tulsa King [04x01-07 из 10] 1080p | P', ['Torrent.by'])), false);
eq('…unless it is the same page', fits(unk, rel('Tulsa King [04x01-07 из 10] 1080p | P', ['Torrent.by'], '1080p', 5, 'http://torrent.by/123/x')), true);
eq('front page identifies nothing', samePage('http://megapeer.vip/', 'http://megapeer.vip/'), false);

/* order of episodes */
eq('next', epLabel(nextAfter({ s: 4, e: 6 }, show)), 'S04E07');
eq('next season', epLabel(nextAfter({ s: 3, e: 10 }, show)), 'S04E01');
eq('aired', [hasAired({ s: 4, e: 7 }, show), hasAired({ s: 4, e: 8 }, show)], [true, false]);
eq('waiting', [airedAfter({ s: 4, e: 5 }, show), airedAfter({ s: 3, e: 9 }, show), airedAfter({ s: 4, e: 7 }, show)], [2, 8, 0]);
eq('from the start', epLabel(nextAfter({ s: 1, e: 0 }, show)), 'S01E01');
eq('TMDB count is behind', epLabel(nextAfter({ s: 4, e: 6 }, { ...show, counts: { 4: 6 } })), 'S04E07');

/* TMDB → state */
const tm = {
  status: 'Returning Series',
  seasons: [{ season_number: 0, episode_count: 5 }, { season_number: 4, episode_count: 10 }],
  last_episode_to_air: { season_number: 4, episode_number: 7, air_date: '2026-11-27' },
  next_episode_to_air: { season_number: 4, episode_number: 8, air_date: '2026-12-04' },
};
const st = (day: string) => {
  const r = showState(tm, tulsa, day);
  return [r.aired!.e, r.next && r.next.e, Object.keys(r.counts).join()];
};
eq('before the date', st('2026-12-03'), [7, 8, '4']);
eq('the day has come', st('2026-12-04'), [8, null, '4']);
eq('cached state rolls too', rollAired(show, '2026-12-05').aired!.e, 8);
eq('position', epLabel(positionOf({ s: 4, e: 5 }, ['S01E09', 'S04E06', 'S04E02'])), 'S04E06');
eq('old episodes do not move it back', epLabel(positionOf({ s: 4, e: 5 }, ['S01E01'])), 'S04E05');
const qn = (names: string[], stem = '') => queryName({ ...show, names }, stem);
eq('query: original', qn(['Tulsa King', 'Король Талси']), 'Tulsa King');
eq('query: not Latin', qn(['오징어 게임', 'Squid Game', 'Гра в кальмара']), 'Squid Game');
eq('query: accents are Latin', qn(['Les Années', 'The Years']), 'Les Années');
eq('query: as the release spells it', qn(['La casa de papel', 'Money Heist'], 'money heist'), 'Money Heist');
eq('query: punctuation', qn(["Marvel's Show: Part One"]), 'Marvels Show Part One');

/* watched? */
const MIN = 60000;
const play = (r: any, min = 1) => playedEnough(r && { code: -1, ...r }, min * MIN);
eq('no answer at all (Mac)', play(null), true);
eq('a silent player: by time', [play({}, 5), play({}, 25)], [false, true]);
eq('opened by mistake', play({ position: 30000, duration: 50 * MIN }), false);
const atThreshold = (position: number, percent: number) => playedEnough({ code: -1, position, duration: 100 }, MIN, percent);
eq('custom watched threshold', [atThreshold(74, 75), atThreshold(75, 75), atThreshold(85, 95), atThreshold(100, 100)], [false, true, false, true]);
eq('invalid threshold uses 85 %', [atThreshold(84, 0), atThreshold(85, NaN)], [false, true]);
eq('84 % / 85 %', [play({ position: 84, duration: 100 }), play({ position: 85, duration: 100 })], [false, true]);
eq('MX: completed', play({ endBy: 'playback_completion' }), true);
eq('position 0: closed at once / finished', [play({ position: 0, duration: 50 * MIN }, 1), play({ position: 0, duration: 50 * MIN }, 45)], [false, true]);
const vimu = { player: 'net.gtvbox.videoplayer' };
eq('Vimu: end / error / silent', [play({ ...vimu, code: 1 }), play({ ...vimu, code: 4 }), play({ ...vimu, code: 0 })], [true, false, false]);
// real answers of Vimu 12.50 on the XGIMI projector, a clip of 60 s; through the "open with" window
// `player` is a stub
const real = (code: number, position: number, player = 'net.gtvbox.videoplayer') => playedEnough({ code, player, position, duration: 60000 }, 60000);
eq('Vimu, real: early / near the end / to the end', [real(0, 11808), real(0, 58125), real(1, 60002)], [false, true, true]);
const STUB = 'com.google.android.tv.frameworkpackagestubs';
eq('through the chooser: early / 85 %', [real(0, 25040, STUB), real(0, 51000, STUB)], [false, true]);
eq('chooser closed at once', [playedEnough({ code: 0, player: STUB }, 5000), notStarted({ code: 0, player: STUB }, 5000)], [false, true]);
eq('a silent player after a real watch', [playedEnough({ code: 0, player: STUB }, 40 * MIN), notStarted({ code: 0 }, 40 * MIN)], [true, false]);
eq('error through the chooser', [playedEnough({ code: 4, player: STUB }, 40 * MIN), notStarted({ code: 4 }, 40 * MIN)], [false, true]);
const MX = 'com.mxtech.videoplayer.ad';
// real: MX Player chosen in the settings answers only code 0, whether it played or not
eq('MX opened and closed', [notStarted({ code: 0, player: MX }, 10000), playedEnough({ code: 0, player: MX }, 10000)], [false, false]);
eq('MX after 5 / 25 minutes', [playedEnough({ code: 0, player: MX }, 5 * MIN), playedEnough({ code: 0, player: MX }, 25 * MIN)], [false, true]);
eq('MX: an error', notStarted({ code: 4, player: MX }, 10000), true);
const embedded = { player: 'lumo', started: true, duration: 100, position: 85 };
eq('embedded: opening without playback', [notStarted({ code: 0, ...embedded, started: false }, 40 * MIN), play({ ...embedded, started: false }, 40)], [true, false]);
eq('embedded: actual progress / completion', [play({ ...embedded, position: 84 }), play(embedded), play({ ...embedded, duration: 0, endBy: 'playback_completion' })], [false, true, true]);
eq('embedded: error / no duration / reset to zero', [play({ ...embedded, endBy: 'error' }, 40), play({ ...embedded, duration: 0 }, 40), play({ ...embedded, position: 0 }, 40)], [false, false, false]);
eq('started, or no answer at all (Mac)', [notStarted({ code: 0, position: 0, duration: 60000 }, 1000), notStarted(null, 0)], [false, false]);

/* searched a few days before TMDB's date */
{
  const st = { ...show, aired: { s: 2, e: 5, date: '2026-11-27' }, next: { s: 2, e: 6, date: '2026-12-06' } };
  const at = (day: string) => comingSoon({ s: 2, e: 6 }, st, day);
  eq('early: 4 days before / 3 / 1 / the day itself', [at('2026-12-02'), at('2026-12-03'), at('2026-12-05'), at('2026-12-06')], [false, true, true, false]);
  eq('early: only the next episode', comingSoon({ s: 2, e: 7 }, st, '2026-12-05'), false);
  eq('early: no date', comingSoon({ s: 2, e: 6 }, { ...st, next: { s: 2, e: 6, date: '' } }, '2026-12-05'), false);
}

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
if (bad) process.exit(1);
