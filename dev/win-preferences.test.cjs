// The Windows player's choice of tracks: no mpv and no Electron, so it runs on a Mac too.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const preferences = require('../desktop/win-preferences.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-tracks-'));
const A = (id, lang, title, more) => ({ id, type: 'audio', lang, title, ...more });
const S = (id, lang, title, more) => ({ id, type: 'sub', lang, title, ...more });
const list = [
  A(1, 'eng', 'Original'), A(2, 'rus', 'LostFilm'), A(3, 'ukr', 'Studio', { selected: true }), A(4, undefined, 'Magyar szinkron'),
  S(1, 'ukr', 'Повні'), S(2, 'rus', '', { forced: true }), S(3, 'ukr', '', { forced: true }), S(4, 'hun', 'Forced'), S(5, 'eng', 'Full'),
];
/** What is set when the file opens; `p` goes on living for what the user does next. */
function open(series, wanted, tracks = list) {
  const p = preferences(dir, series, wanted);
  const set = {};
  p.restore(tracks, (k, v) => { set[k] = v; });
  return { p, set };
}

try {
  assert.deepEqual(open(0, 'hu').set, { aid: 4, sid: 4 }, 'hu: the language and "forced" by the names');
  assert.deepEqual(open(0, 'en').set, { aid: 1 }, 'en: no forced subtitles');
  assert.deepEqual(open(0, '').set, { sid: 3 }, 'any: mpv keeps its audio, forced subtitles follow it');
  assert.deepEqual(open(0, 'uk', [A(1, 'ukr', 'A'), A(2, 'uk-UA', 'B', { selected: true })]).set, { aid: 2 }, 'mpv already has it');
  assert.deepEqual(open(0, 'uk', [A(1, 'und', 'Ukr / Eng'), A(2, 'eng', 'Українська')]).set, { aid: 2 }, 'two languages say nothing');
  assert.deepEqual(open(0, '', [A(1, undefined, '', { selected: true }), S(1, undefined, 'Forced')]).set, {}, 'unknown language');

  // A film: what was chosen by hand stays when mpv reports the tracks again.
  const film = open(0, 'uk');
  film.p.remember('aid', 1, list);
  film.p.remember('sid', 'no', list);
  film.p.restore(list, () => assert.fail('the choice was undone'));
  // Any language: a new audio track does not turn forced subtitles on in the middle of a film.
  const any = open(0, '', [A(1, 'eng', '', { selected: true }), A(2, 'ukr', ''), S(1, 'ukr', '', { forced: true })]);
  any.p.remember('aid', 2, list);
  any.p.restore(list, () => assert.fail('subtitles came on their own'));

  // A series: its own choice comes before Settings, «off» too.
  const series = open(7, 'uk');
  series.p.remember('aid', 2, list);
  series.p.remember('sid', 1, list);
  series.p.flush();
  assert.deepEqual(open(7, 'uk').set, { aid: 2, sid: 1 });
  const off = open(7, 'uk');
  off.p.remember('sid', 'no', list);
  off.p.flush();
  assert.deepEqual(open(7, 'uk').set, { aid: 2 });
  assert.deepEqual(open(8, 'uk').set, { aid: 3, sid: 3 }, 'another series');

  // Saved before 2027: no word about forced; and the older file with the audio alone.
  fs.writeFileSync(path.join(dir, 'win-playback.json'), JSON.stringify({ shows: { 9: { sid: { lang: 'uk', title: '', index: 1 } } } }));
  fs.writeFileSync(path.join(dir, 'win-audio.json'), JSON.stringify({ 9: { lang: 'ru', title: 'LostFilm', index: 0 } }));
  assert.deepEqual(open(9, 'uk').set, { aid: 2, sid: 3 });
  console.log('OK win-preferences');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
