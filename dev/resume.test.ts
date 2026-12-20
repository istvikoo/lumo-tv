// Run: npm run test:resume — what is remembered after the player is closed, where the next start goes
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

(async () => {
  const { afterPlay, startAt, clock } = await import('../src/resume');
  const { getPosition, isWatched, setPosition, setKeyWatched, moveTitle, filmPart } = await import('../src/store');
  const min = 60000;
  const r = (position: number, duration = 50 * min, more = {}) => ({ code: -1, position, duration, ...more });
  const at = (p: number, d = 3000) => ({ p, d, t: 7 });

  eq('stopped in the middle', afterPlay(r(20 * min), false, undefined, 7), at(1200));
  eq('moved on from the remembered place', afterPlay(r(30 * min), false, 20 * min, 7), at(1800));
  eq('no answer: left as it is', afterPlay(null, true, undefined, 7), undefined);
  eq('closed in the first minute: left as it is', afterPlay(r(5000), false, 20 * min, 7), undefined);
  eq('started over and closed at once: forgotten', afterPlay(r(5000), false, 0, 7), null);
  eq('started over, the player said nothing', afterPlay({ code: 0 }, false, 0, 7), undefined);
  eq('episode watched', afterPlay(r(45 * min), true, undefined, 7), null);
  eq('film at 85 %', afterPlay(r(42.5 * min), true, undefined, 7), null);
  eq('film at 96 %', afterPlay(r(48 * min), true, undefined, 7), null);
  eq('film to the end (VLC answers 0)', afterPlay(r(0), true, undefined, 7), null);
  eq('MX: completed, no position', afterPlay({ code: -1, endBy: 'playback_completion' }, true, undefined, 7), null);
  eq('Vimu: completed', afterPlay({ code: 1, player: 'net.gtvbox.videoplayer' }, true, undefined, 7), null);
  eq('silent player, ticked by time', afterPlay({ code: 0 }, true, undefined, 7), undefined);

  eq('a few seconds earlier', startAt(at(1200), false), 1195000);
  eq('unknown position leaves player default', startAt(null, false), undefined);
  eq('explicit restart overrides position', startAt(at(1200), true), 0);
  eq('clock', [clock(65), clock(2050), clock(5025), clock(3600)], ['1:05', '34:10', '1:23:45', '1:00:00']);

  const ep = 'tv:1:S01E02';
  setPosition(ep, at(1200));
  setPosition('movie:5', at(2640));
  setPosition(null, at(1));
  eq('kept', [getPosition(ep)?.p, getPosition('tv:1:S01E03'), getPosition(null)], [1200, null, null]);
  eq('unfinished film strip', filmPart(5), 0.88);
  setKeyWatched(ep, true);
  setKeyWatched('movie:5', true);
  eq('watched film overrides player resume across releases', startAt(getPosition('movie:5'), isWatched('other', 0, 'movie:5')), 0);
  eq('ticked: both start over', [getPosition(ep), getPosition('movie:5')], [null, null]);
  eq('no strip for watched or unstarted films', [filmPart(5), (setKeyWatched('movie:6', true), filmPart(6)), filmPart(7)], [0, 0, 0]);
  setKeyWatched(ep, false);
  setKeyWatched('movie:5', false);
  const c = (id: number) => ({ id, type: 'tv', title: 'x', year: '', poster: null }) as any;
  moveTitle(c(1), c(-9), (x) => x.replace('S01E02', 'S02E01'));
  eq('moved to AniList', [getPosition(ep), getPosition('tv:-9:S02E01')?.p, getPosition('movie:5')?.p], [null, 1200, 2640]);
  setPosition('movie:5', null);
  eq('forgotten', getPosition('movie:5'), null);
  for (let i = 0; i < 305; i++) setPosition('movie:' + (100 + i), { p: 100, d: 1000, t: 10 + i });
  eq('not more than 300, the oldest go', [Object.keys(JSON.parse(mem.get('positions')!)).length, getPosition('tv:-9:S02E01'), getPosition('movie:404')?.p], [300, null, 100]);

  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
})();
export {};
