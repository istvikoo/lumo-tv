const fs = require('node:fs');
const path = require('node:path');

const globalKeys = ['volume', 'sub-scale', 'sub-color', 'sub-back-color', 'sub-border-style'];
const types = { aid: 'audio', sid: 'sub' };
function language(tag) {
  if (!tag || /^und\b/i.test(tag)) return '';
  try { return new Intl.Locale(tag.replaceAll('_', '-')).language; } catch { return tag.toLowerCase(); }
}

// The same rules as TrackNames.java and Tracks.h. "English" is also what a Matroska track without a language means,
// so a name with another language wins over it. A name with several languages says nothing.
const names = Object.entries({
  uk: 'ukr(?:ainian)?|укр(?:а[їи]нс\\p{L}*)?',
  ru: 'rus(?:sian)?|рус(?:ск\\p{L}*)?|рос(?:ійс\\p{L}*)?',
  hu: 'hun(?:garian)?|magyar',
  en: 'eng(?:lish)?|англ(?:[іи]йс\\p{L}*)?',
}).map(([lang, words]) => [lang, new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu')]);
function spoken(track) {
  const lang = language(track?.lang);
  if (lang && lang !== 'en') return lang;
  const named = names.filter(([, pattern]) => pattern.test(track?.title || ''));
  return named.length === 1 ? named[0][0] : lang;
}
const forced = track => !!track.forced || /forced|форсов|форсир/i.test(track.title || '');
// A choice saved before 2027 does not say whether the subtitles were forced.
const sameKind = (track, saved) => language(track.lang) === language(saved.lang) &&
  (saved.forced == null || saved.forced === forced(track));

module.exports = function preferences(directory, series, wanted = '') {
  const file = path.join(directory, 'win-playback.json');
  function read(name) {
    try { return JSON.parse(fs.readFileSync(name, 'utf8')) || {}; } catch { return {}; }
  }
  const data = read(file);
  const options = { ...data.options };
  const shows = { ...data.shows };
  const show = Number.isSafeInteger(series) && series ? { ...shows[series] } : null;
  if (show && !show.aid) show.aid = read(path.join(directory, 'win-audio.json'))[series];
  const restored = new Set();
  let timer, chosen = false;
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
    if (show) shows[series] = show;
    try { fs.writeFileSync(file, JSON.stringify({ options, shows })); } catch { /* optional */ }
  }
  function remember(key, value, list = []) {
    if (globalKeys.includes(key)) options[key] = value;
    else if (types[key]) {
      restored.add(key); // a film too: nothing may undo what was chosen by hand
      if (!show) return;
      if (value === 'no') show[key] = { off: true };
      else {
        const tracks = list.filter(t => t.type === types[key]);
        const track = tracks.find(t => t.id === Number(value));
        if (!track) return;
        const choice = { lang: language(track.lang), title: track.title, forced: forced(track) };
        show[key] = { ...choice, index: tracks.filter(t => sameKind(t, choice)).indexOf(track) };
      }
    } else return;
    timer ??= setTimeout(flush, 500);
  }
  // IDs change between episodes. Prefer the same studio over its position in the list.
  function saved(key, tracks) {
    const choice = show?.[key];
    if (!choice || choice.off) return;
    const matches = tracks.filter(t => sameKind(t, choice));
    return matches.find(t => t.title && t.title === choice.title) || matches[choice.index];
  }
  // The choice made for this series, then, once per file, the language of Settings, then mpv's own choice.
  // Of the subtitles only forced ones start on their own.
  function restore(list, set) {
    const first = !chosen;
    chosen = true;
    function pick(key, fallback) {
      if (restored.has(key)) return;
      const tracks = list.filter(t => t.type === types[key]);
      let track = saved(key, tracks);
      if (track) restored.add(key);
      else if (first && !show?.[key]?.off) track = fallback(tracks);
      if (track) set(key, track.id);
      return track;
    }
    const active = list.find(t => t.type === 'audio' && t.selected);
    const audio = pick('aid', tracks => wanted && [active, ...tracks].find(t => t && spoken(t) === wanted)) || active;
    const lang = wanted || spoken(audio);
    pick('sid', tracks => lang && tracks.find(t => forced(t) && spoken(t) === lang));
  }
  function apply(set) {
    for (const key of globalKeys) if (options[key] != null) set(key, options[key]);
  }
  return { apply, restore, remember, flush };
};
