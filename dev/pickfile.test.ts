// Run: npm run test:pickfile
import { episodeInPack, mainFilm, withoutSamples } from '../src/pickfile';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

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
