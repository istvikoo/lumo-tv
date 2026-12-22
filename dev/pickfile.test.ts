// Run: npm run test:pickfile
import { seasonsToSearch, episodeQueue, episodeInPack, mainFilm, withoutSamples } from '../src/pickfile';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

const episodePack = ['S01E100', '', 'S01E99', 'S01E99', 'S02E01', 'S01E97'].map((label, id) => ({ label, id }));
const queue = episodeQueue(episodePack, episodePack[3])!;
eq('ordered episodes, current encode retained', queue.list.map(x => x.id), [5, 3, 0, 4]);
eq('current episode', queue.index, 1);
eq('autoplay consecutive episode', queue.autoNext, true);
eq('previous episode', episodeQueue(episodePack, episodePack[0])?.previous, true);
eq('no previous across a gap', queue.previous, false);
eq('no previous for the first', episodeQueue(episodePack, episodePack[5])?.previous, false);
eq('previous season needs its real finale', episodeQueue(episodePack, episodePack[4])?.previous, false);
eq('stop at gap', episodeQueue(episodePack, episodePack[5])?.autoNext, false);
eq('stop at season boundary', episodeQueue(episodePack, episodePack[0])?.autoNext, false);
eq('stop at end', episodeQueue(episodePack, episodePack[4])?.autoNext, false);
eq('no menu for extras without labels', episodeQueue(episodePack, episodePack[1]), undefined);
eq('no menu for duplicate encodes alone', episodeQueue(episodePack.slice(2, 4), episodePack[2]), undefined);

const show = { names: [], counts: { 1: 100, 2: 2, 3: 4, 4: 6 },
  aired: { s: 3, e: 1, date: '2026-01-01' }, next: null, ended: false };
eq('confirmed season finale', episodeQueue(episodePack, episodePack[0], true, show)?.autoNext, true);
eq('previous season finale', episodeQueue(episodePack, episodePack[4], true, show)?.previous, true);
eq('incomplete pack', episodeQueue(episodePack, episodePack[0], true, { ...show, counts: { 1: 101 } })?.autoNext, false);
eq('unaired season', episodeQueue(episodePack, episodePack[0], true, { ...show, aired: null })?.autoNext, false);
eq('finale prioritizes the next season, not unreleased or covered episodes',
  seasonsToSearch(show, { s: 1, e: 100 }, ['S01E100', 'S03E01']), [2, 1]);
eq('defer older seasons', seasonsToSearch(show, { s: 2, e: 1 }, ['S02E01']), [2, 3, 1]);
eq('nothing to scan without air dates', seasonsToSearch({ ...show, aired: null }, { s: 2, e: 1 }, []), []);

const GB = 1024 ** 3;
const f = (path: string, gb: number) => ({ path, length: gb * GB });
const paths = (list: { path: string }[]) => list.map((x) => x.path);

eq('sample is dropped', paths(withoutSamples([f('Film.mkv', 10), f('Sample/film-sample.mkv', 0.05)])), ['Film.mkv']);
eq('a film called Sampler is not', paths(withoutSamples([f('The.Sampler.mkv', 0.4)])), ['The.Sampler.mkv']);
eq('never hides everything', paths(withoutSamples([f('sample.mkv', 0.05)])), ['sample.mkv']);

eq('film + extras', mainFilm([f('Extras/making.of.mkv', 1), f('Film.mkv', 10), f('Extras/trailer.mkv', 0.1)])?.path, 'Film.mkv');
eq('one file', mainFilm([f('Film.mkv', 10)])?.path, 'Film.mkv');
eq('two parts: ask', mainFilm([f('CD1.avi', 0.7), f('CD2.avi', 0.7)]), null);
eq('a trilogy: ask', mainFilm([f('1.mkv', 8), f('2.mkv', 9), f('3.mkv', 11)]), null);
eq('nothing', mainFilm([]), null);

const pack = ['S01E03', 'S01E01', 'S01E02', 'S01E10'];
eq('new show: the first one', episodeInPack(pack, [], ''), 'S01E01');
eq('the last one is not finished', episodeInPack(pack, ['S01E01'], 'S01E02'), 'S01E02');
eq('the last one is finished', episodeInPack(pack, ['S01E01', 'S01E02'], 'S01E02'), 'S01E03');
eq('numbers, not letters', episodeInPack(pack, ['S01E03'], 'S01E03'), 'S01E10');
eq('a later season', episodeInPack(['S03E01', 'S03E02'], ['S01E05'], 'S01E05'), 'S03E01');
eq('an earlier season: its first unwatched', episodeInPack(['S01E01', 'S01E02'], ['S01E01'], 'S05E01'), 'S01E02');
eq('everything is watched', episodeInPack(['S01E01', 'S01E02'], ['S01E01', 'S01E02'], 'S01E02'), 'S01E01');
eq('no numbers: ask', episodeInPack(['', ''], [], ''), null);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
