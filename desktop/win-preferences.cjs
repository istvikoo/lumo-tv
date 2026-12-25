const fs = require('node:fs');
const path = require('node:path');

const globalKeys = ['volume', 'sub-scale', 'sub-color', 'sub-back-color', 'sub-border-style'];
const types = { aid: 'audio', sid: 'sub' };
function language(value) {
  const tag = value?.toLowerCase() || '';
  return ({ ukr: 'uk', eng: 'en', rus: 'ru' })[tag] || tag;
}

module.exports = function preferences(directory, series) {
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
  let timer;
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
    if (show) shows[series] = show;
    try { fs.writeFileSync(file, JSON.stringify({ options, shows })); } catch { /* optional */ }
  }
  function remember(key, value, list = []) {
    if (globalKeys.includes(key)) options[key] = value;
    else if (show && types[key]) {
      restored.add(key);
      if (value === 'no') delete show[key];
      else {
        const tracks = list.filter(t => t.type === types[key]);
        const track = tracks.find(t => t.id === Number(value));
        if (!track) return;
        const lang = language(track.lang);
        show[key] = { lang, title: track.title, index: tracks.filter(t => language(t.lang) === lang).indexOf(track) };
      }
    } else return;
    timer ??= setTimeout(flush, 500);
  }
  // IDs change between episodes. Prefer the same studio over its position in the list.
  function restore(list, set) {
    for (const [key, type] of Object.entries(types)) {
      const saved = show?.[key];
      if (!saved || restored.has(key)) continue;
      const matches = list.filter(t => t.type === type && language(t.lang) === language(saved.lang));
      const track = matches.find(t => t.title && t.title === saved.title) || matches[saved.index];
      if (track) {
        restored.add(key);
        set(key, track.id);
      }
    }
  }
  function apply(set) {
    for (const key of globalKeys) if (options[key] != null) set(key, options[key]);
  }
  return { apply, restore, remember, flush };
};
