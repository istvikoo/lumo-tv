// Run: npm run test:store — ticks parsed once per change (also when written past store.ts), Home's kept rows
const mem = new Map<string, string>();
let parses = 0;
const parse = JSON.parse;
JSON.parse = ((s: string, r?: any) => {
  if (s === mem.get('watched')) parses++;
  return parse(s, r);
}) as typeof JSON.parse;
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

(globalThis as any).window = { lumo: { os: 'darwin' }, dispatchEvent() {} };

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

(async () => {
  const { watchedEpisodes, isKeyWatched, isWatched, setKeyWatched, markWatched } = await import('../src/store');
  const { layout, lowPower, catalogIds, homeIds } = await import('../src/homeconfig');
  const { settings, saveSettings, unsetSetting } = await import('../src/store');
  const { keepOldPlayer } = await import('../src/store');
  eq('built-in player on a new device', settings().playerPkg, 'lumo');
  eq('built-in player on a new Mac', settings().desktopPlayer, 'lumo');
  const update = (user: object | null, remote: object | null = null) => {
    for (const k of ['player-default', 'desktop-player-default', 'user-settings', 'remote-settings']) mem.delete(k);
    if (user) mem.set('user-settings', JSON.stringify(user));
    if (remote) mem.set('remote-settings', JSON.stringify(remote));
    unsetSetting('src2Key'); // drops the cache
    if (!user) mem.delete('user-settings');
    keepOldPlayer();
    return settings().playerPkg;
  };
  eq('updated device keeps the choice of the system', update({ lang: 'uk-UA' }), '');
  eq('updated Mac keeps «Авто»', settings().desktopPlayer, '');
  eq('updated device keeps its player', update({ playerPkg: 'org.videolan.vlc' }), 'org.videolan.vlc');
  eq('remote config still decides', update(null, { playerPkg: 'org.videolan.vlc' }), 'org.videolan.vlc');
  update({ desktopPlayer: 'iina' });
  eq('updated Mac keeps its player', settings().desktopPlayer, 'iina');
  eq('new device', update(null), 'lumo');
  eq('new Mac', settings().desktopPlayer, 'lumo');
  saveSettings({ lang: 'uk-UA' });
  keepOldPlayer();
  eq('asked only once', settings().playerPkg, 'lumo');
  mem.clear();
  unsetSetting('playerPkg');
  eq('maximum quality by default', settings().performanceMode, 'quality');
  for (const performanceMode of ['auto', 'eco']) {
    saveSettings({ performanceMode });
    eq('explicit ' + performanceMode, settings().performanceMode, performanceMode);
  }
  unsetSetting('performanceMode');
  eq('reset to maximum quality', settings().performanceMode, 'quality');
  const custom = layout('popular,history,popular,missing|cinema');
  eq('stable custom order', custom.ids.slice(0, 2), ['popular', 'history']);
  eq('«Для вас» in an order saved before it: after the history', custom.ids.slice(0, 3), ['popular', 'history', 'forYou']);
  eq('«Для вас» stays where it was put', layout('popular,forYou,history').ids.slice(0, 3), ['popular', 'forYou', 'history']);
  eq('standard order', layout('').ids, homeIds);
  eq('complete unique rows', custom.ids.length, homeIds.length);
  eq('hidden row', custom.off.has('cinema'), true);
  eq('one catalog row always visible', layout('|' + catalogIds.join(',')).off.size, catalogIds.length - 1);
  eq('device profile', [lowPower('auto', 1.5, 8), lowPower('quality', 1, 2), lowPower('eco', 8, 8), lowPower('auto')], [true,false,true,false]);
  eq('device profile edges', [lowPower('auto', 8, 2), lowPower('auto', 3, 3), lowPower('', 1, 8), lowPower('', 8, 8), lowPower('auto', 1.94, 4)], [true,false,true,false,false]);
  const { keepRow, keptRow } = await import('../src/homerows');
  const show = { type: 'tv' as const, id: 1 };

  eq('nothing yet', watchedEpisodes(show), []);
  setKeyWatched('tv:1:S01E02', true);
  setKeyWatched('tv:11:S05E05', true);
  setKeyWatched('tv:-7:S00E101', true);
  setKeyWatched('movie:5', true);
  markWatched('abc', 3);
  eq('one show, not the one whose id begins the same', watchedEpisodes(show), ['S01E02']);
  eq('AniList id', watchedEpisodes({ type: 'tv', id: -7 }), ['S00E101']);
  eq('film and file', [isKeyWatched('movie:5'), isKeyWatched('movie:6'), isWatched('abc', 3), isWatched('abc', 4)], [true, false, true, false]);
  watchedEpisodes(show).push('S09E09');
  eq('the answer can be changed safely', watchedEpisodes(show), ['S01E02']);
  parses = 0;
  for (let i = 0; i < 100; i++) watchedEpisodes(show);
  eq('not parsed again without a change', parses, 0);
  setKeyWatched('tv:1:S01E02', false);
  eq('tick removed', watchedEpisodes(show), []);
  mem.set('watched', '{"ep:tv:1:S02E01":1}'); // as sync does
  eq('written past store.ts', watchedEpisodes(show), ['S02E01']);
  mem.delete('watched');
  eq('signed out', [watchedEpisodes(show), isKeyWatched('tv:1:S02E01')], [[], false]);

  const card = (id: number) => ({ id, type: 'movie' as const, title: 't' + id, year: '2020', poster: null }) as any;
  const ids = (t: string) => keptRow(t)?.map((c) => c.id) ?? null;
  const { write, setWriteHook } = await import('../src/store');
  let calls = 0;
  setWriteHook(() => calls++, ['test']);
  const save = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('quota'); };
  eq('failed write', write('test', 1), false);
  eq('unsaved changes are not sent', calls, 0);
  localStorage.setItem = save;
  keepRow('A', [{ ...card(1), vote: 6 }], ['A']);
  keepRow('A', [{ ...card(1), vote: 8 }], ['A']);
  eq('fresh rating', keptRow('A')?.[0].vote, 8);
  mem.delete('home-rows');
  eq('no kept row', ids('A'), null);
  keepRow('A', [card(1), card(2)], ['A', 'B']);
  keepRow('B', [card(3)], ['A', 'B']);
  eq('kept', [ids('A'), ids('B')], [[1, 2], [3]]);
  keepRow('A', [], ['A', 'B']);
  eq('an empty answer does not wipe it', ids('A'), [1, 2]);
  keepRow('C', [card(4)], ['A', 'C']);
  eq('rows Home no longer has are forgotten', [ids('A'), ids('B'), ids('C')], [[1, 2], null, [4]]);
  mem.set('home-rows', JSON.stringify({ ...parse(mem.get('home-rows')!), lang: 'xx' }));
  eq('another language', ids('A'), null);
  mem.set('home-rows', '{broken');
  eq('broken text', ids('A'), null);

  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
})();
export {};
