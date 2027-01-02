'use strict';

const $ = id => document.getElementById(id);
const send = (...args) => window.player.send(...args);
const set = (key, value) => send('set', [key, value]);
const clamp = (value, limit) => Math.max(0, Math.min(limit, value));
const fill = (text, ...values) => text.replace(/\{(\d+)\}/g, (_, i) => values[i]);
const percent = value => clamp(value * 100, 100) + '%';
const now = () => performance.now();
const icons = {
  close: 'M21 12H3m8-8-8 8 8 8',
  minimize: 'M5 15h14',
  mute: 'M3 9h4l5-4v14l-5-4H3z M16 9q3 3 0 6M19 6q6 6 0 12',
  silent: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  pause: 'M6 4h4v16H6z M14 4h4v16h-4z',
  play: 'M6 4l14 8-14 8z',
  backward: 'M4 5v5h5M4 10a9 9 0 1 1 0 6 M9 12l1-1v5M14 11q2 0 2 2.5T14 16t-2-2.5 2-2.5',
  previousChapter: 'M6 5v14M18 5l-7 7 7 7',
  previous: 'M5 5v14M19 5L9 12l10 7z',
  chapters: 'M6 3h12v18l-6-4-6 4z',
  episodes: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  audio: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  subs: 'M3 5h18v14H3z M6 12h3m3 0h6M6 15h7m3 0h2',
  stats: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6M12 7h.1',
  fullscreen: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  shrink: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
};
function icon(id, key = id) {
  const button = $(id);
  if (button.dataset.icon === key) return;
  button.dataset.icon = key;
  const mirror = ['forward', 'next', 'nextChapter'].includes(id);
  const path = mirror ? icons[id === 'forward' ? 'backward' : id === 'next' ? 'previous' : 'previousChapter'] : icons[key];
  const solid = ['play', 'pause', 'next', 'previous'].includes(key);
  button.innerHTML = '<svg viewBox="0 0 24 24" fill="' + (solid ? 'currentColor' : 'none') +
    '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="' + path + '" transform="' + (mirror ? 'translate(24) scale(-1 1)' : '') + '"/></svg>';
}

let state = {}, t = {}, p = {}, episodes = {}, chapters = [];
let panel = '', season, preview, pointer, key, repeats = 0, wheelTimer;
let duration = 0, position = 0, rate = 1, volume = 100, paused = false;
let deadline = 0, noticeUntil = 0, waitStart = 0, lastSubPos;
let card, dismissed = false, skipUntil = 0, skipped = false, prepared = false, ending = false;
let history = [], sampleAt = 0, lastDrops, lastSeek;
const panels = { episodes: 'episodeList', chapters: 'chapters', stats: 'info', audio: 'audio', subs: 'subs', rate: 'playbackRate' };
const shortcuts = { episodes: 'E', chapters: 'C', stats: 'I', audio: 'A', subs: 'S', previous: 'P', next: 'N' };
function timestamp(seconds) {
  const value = Math.max(0, Math.floor(seconds));
  const pad = number => String(number).padStart(2, '0');
  const hours = Math.floor(value / 3600);
  return (hours ? hours + ':' : '') + pad(Math.floor(value / 60) % 60) + ':' + pad(value % 60);
}
const hasNext = () => episodes.autoNext && episodes.index + 1 < episodes.labels.length;
const chapterIndex = time => chapters.findLastIndex(chapter => chapter.time <= time);
function parseChapters(list) {
  const result = [];
  for (const { time, title } of list) {
    if (!Number.isFinite(time) || time < 0 || time <= result.at(-1)?.time) continue;
    const name = title?.trim() || '';
    const intro = /^(?:(?:the )?(?:opening|intro)(?: (?:credits?|titles?|theme|sequence|song))?|(?:main|opening) titles?|title sequence|op ?\d*|заставка|інтро|интро|оп[еэ]н[іи]нг|(?:вступні|початкові|вступительные|начальные) титр[иы]|főcím)$/i.test(name);
    const credits = /^(?:(?:the )?end|(?:(?:end(?:ing)?|closing) )?(?:credits?|titles|theme)|ending|closing|outro|ed ?\d*|(?:(?:фінальні|кінцеві|финальные|конечные) )?титр[иы]|[еэ]ндинг|stáblista)$/i.test(name);
    const numbered = /^(?:(?:chapter|chap|розділ|глава|fejezet)?[ ._#-]*\d*|\d+:\d+[\d:.,]*)$/i.test(name);
    result.push({ time, intro, credits, title: numbered ? fill(t.chapter, result.length + 1) : name });
  }
  return result.length > 1 ? result : [];
}

function drawMarks() {
  const marks = $('marks');
  marks.replaceChildren();
  $('seekHint').hidden = true;
  if (!(duration > 0)) return;
  for (const { time } of chapters) {
    if (time <= 0 || time >= duration) continue;
    const mark = document.createElement('span');
    mark.style.left = percent(time / duration);
    marks.append(mark);
  }
}

$('seek').addEventListener('pointermove', event => {
  if (!duration || pointer) return;
  const box = $('seek').getBoundingClientRect();
  const x = clamp(event.clientX - box.left, box.width);
  const time = duration * x / box.width;
  const hint = $('seekHint');
  hint.textContent = [timestamp(time), chapters[chapterIndex(time)]?.title].filter(Boolean).join('  ·  ');
  hint.hidden = false;
  const half = hint.offsetWidth / 2;
  hint.style.left = Math.max(half, Math.min(x, box.width - half)) + 'px';
});
$('seek').addEventListener('pointerleave', () => { $('seekHint').hidden = true; });

function wake() {
  deadline = now() + 3000;
  document.body.classList.remove('idle');
}
function notice(text) {
  wake();
  $('notice').textContent = text;
  noticeUntil = now() + 900;
}
function seek(time) {
  if (duration && !p['eof-reached']) send('seek', clamp(time, duration));
  preview = key = undefined;
  clearTimeout(wheelTimer);
  wake();
}
function adjustVolume(value) {
  volume = clamp(value, 100);
  if (p.mute) set('mute', false);
  set('volume', volume);
  notice(Math.round(volume) + '%');
}
function episode(index, completed = false) {
  if (ending || !episodes.labels?.[index]) return;
  if (index === episodes.index) return showPanel('');
  ending = true;
  media?.stop();
  send('episode', episodes.labels[index], completed);
}
function close() {
  if (ending) return;
  ending = true;
  media?.stop();
  send(p['eof-reached'] ? 'complete' : 'close');
}
function hdr() {
  send('hdr', state.hdr === 'sdr' ? 'auto' : 'sdr');
}
function episodeTitle(index, full) {
  const label = episodes.labels[index];
  const number = Number(/^S\d+E(\d+)/i.exec(label)?.[1]);
  const name = !number ? label : full ? fill(t.episodeLine, episodes.seasons[index], number) : fill(t.episode, number);
  return [name, episodes.names?.[index]].filter(Boolean).join(' · ');
}

function offers() {
  const end = p['eof-reached'] && !state.waiting;
  const hidden = document.body.classList.contains('idle');
  const current = chapterIndex(position);
  const chapter = chapters[current];
  const target = chapters[current + 1]?.time;
  const intro = chapter?.intro && target - chapter.time <= 180;
  if (!intro) {
    skipped = false;
    skipUntil = 0;
  }
  if (intro && !skipped && hidden && !paused && !state.waiting && target - position > 5) {
    skipped = true;
    skipUntil = now() + 10000;
  }
  const credits = chapters.findLast(item => item.credits)?.time;
  const start = Math.max(duration / 2, credits > 0 && credits >= duration - 300 ? Math.min(credits, duration - 10) : duration - 75);
  if (!end && position < start) {
    card = undefined;
    dismissed = false;
  }
  if (end && (!hasNext() || dismissed)) return close();
  const onCredits = duration && position >= start && hidden && !paused && !state.waiting && duration - position >= 5;
  if (hasNext() && !dismissed && !card && (end || onCredits)) {
    card = { deadline: end ? now() + 10000 : 0, total: end ? 10 : (duration - position) / rate };
    $('nextTitle').textContent = episodeTitle(episodes.index + 1, true);
    $('nextTitle').title = $('nextTitle').textContent;
    skipUntil = 0;
  }
  $('skip').hidden = now() >= skipUntil || !!card;
  $('card').hidden = !card;
  if (!card) return;
  if (!prepared && !end && position + (p['demuxer-cache-duration'] || 0) >= duration - 2) {
    prepared = true;
    send('prepare');
  }
  const left = card.deadline ? (card.deadline - now()) / 1000 : (duration - position) / rate;
  $('countdown').textContent = fill(t.nextIn, timestamp(Math.ceil(left)));
  $('remaining').style.width = percent(1 - left / card.total);
  if (end && (!card.deadline || left <= 0)) episode(episodes.index + 1, true);
}
function cancel() {
  card = undefined;
  dismissed = true;
  $('card').hidden = true;
  if (p['eof-reached']) close();
}
function skip() {
  const index = chapterIndex(position);
  const target = chapters[index + 1]?.time;
  const active = now() < skipUntil && chapters[index]?.intro && target - chapters[index].time <= 180;
  skipUntil = 0;
  $('skip').hidden = true;
  if (active) seek(target);
}

function button(label, action, className = '') {
  const item = document.createElement('button');
  item.textContent = label;
  item.className = className;
  item.onclick = action;
  return item;
}
function row(list, name, selected, action) {
  const item = button(name, action, selected ? 'row active' : 'row');
  item.title = name;
  list.append(item);
}
function setting(label, value, change) {
  const line = document.createElement('div');
  line.className = 'setting';
  const title = document.createElement('span');
  title.textContent = t[label];
  line.append(title);
  if (change.length) line.append(button('−', () => change(-1)));
  line.append(button(value, () => change(0), 'value'));
  if (change.length) line.append(button('+', () => change(1)));
  $('panel').append(line);
}
// Match native/mac/Tracks.h when mpv gives a language without a country.
const trackCountries = {
  uk: 'UA', en: 'GB', ru: 'RU', hu: 'HU', pl: 'PL', de: 'DE', fr: 'FR', es: 'ES',
  it: 'IT', pt: 'PT', cs: 'CZ', sk: 'SK', ro: 'RO', bg: 'BG', hr: 'HR', sr: 'RS',
  sl: 'SI', bs: 'BA', mk: 'MK', sq: 'AL', el: 'GR', tr: 'TR', nl: 'NL', da: 'DK',
  sv: 'SE', no: 'NO', nb: 'NO', nn: 'NO', fi: 'FI', is: 'IS', et: 'EE', lv: 'LV',
  lt: 'LT', be: 'BY', ka: 'GE', hy: 'AM', az: 'AZ', kk: 'KZ', uz: 'UZ', he: 'IL',
  ar: 'SA', fa: 'IR', hi: 'IN', ta: 'IN', te: 'IN', ml: 'IN', kn: 'IN', bn: 'BD',
  ja: 'JP', ko: 'KR', zh: 'CN', vi: 'VN', th: 'TH', id: 'ID', ms: 'MY', fil: 'PH',
};
function trackFlag(lang) {
  if (!lang || lang === 'und') return '';
  try {
    const { language, region } = new Intl.Locale(lang.replaceAll('_', '-'));
    const country = region?.length === 2 ? region : trackCountries[language];
    if (!country) return '';
    return String.fromCodePoint(...[...country].map(letter => 0x1F1E6 + letter.charCodeAt(0) - 65));
  } catch { return ''; }
}
function tracks(list) {
  const subs = panel === 'subs';
  const key = subs ? 'sid' : 'aid';
  const tracks = (p['track-list'] || []).filter(track => track.type === (subs ? 'sub' : 'audio'));
  const names = new Intl.DisplayNames([t.locale || 'uk'], { type: 'language' });
  if (subs) row(list, t.off, !tracks.some(track => track.selected), () => set(key, 'no'));
  for (const track of tracks) {
    let lang = track.lang;
    if (lang && lang !== 'und') {
      try { lang = names.of(lang); } catch { /* Keep nonstandard language tags. */ }
    } else lang = '';
    const title = [lang, track.title, track.codec?.toUpperCase(), track['demux-channels']].filter(Boolean).join(' · ');
    const flag = trackFlag(track.lang);
    row(list, (flag ? flag + '  ' : '') + (title || track.id), track.selected, () => set(key, track.id));
  }
  if (!tracks.length) row(list, t.empty, false, () => {});
  if (subs) {
    const size = p['sub-scale'] ?? 1;
    setting('size', Math.round(size * 100) + '%', step => set('sub-scale', step ? Math.max(.5, clamp(size + step * .05, 3)) : 1));
    const yellow = /ffdc40$/i.test(p['sub-color']);
    setting('color', t[yellow ? 'yellow' : 'white'], () => set('sub-color', yellow ? '#FFFFFF' : '#FFDC40'));
    const on = /a6000000$/i.test(p['sub-back-color']);
    setting('background', on ? '✓' : t.off, () => {
      set('sub-back-color', on ? '#00000000' : '#A6000000');
      set('sub-border-style', on ? 'outline-and-shadow' : 'background-box');
    });
  }
  const delay = subs ? 'sub-delay' : 'audio-delay';
  const ms = Math.round((p[delay] || 0) * 1000);
  setting('delay', (ms > 0 ? '+' : '') + ms + ' ' + t.ms, step => set(delay, step ? (ms + step * 100) / 1000 : 0));
}

function showPanel(name) {
  wake();
  if (panel === name) name = '';
  if (name && $(name).hidden) return;
  if (panel === 'episodes' || name === 'episodes') send('menu', name === 'episodes');
  if (panel === 'stats' || name === 'stats') {
    send('stats', name === 'stats');
    history = [];
    sampleAt = 0;
    lastDrops = undefined;
  }
  panel = name;
  season = episodes.seasons?.[episodes.index];
  $('panel').hidden = !panel;
  $('panel').className = panel;
  for (const id of Object.keys(panels)) $(id).classList.toggle('active', id === panel);
  if (panel) renderPanel();
}
function renderPanel(keepScroll = false) {
  const box = $('panel');
  const scroll = box.querySelector('.list')?.scrollTop;
  const title = document.createElement('strong');
  title.textContent = t[panels[panel]];
  const head = document.createElement('div');
  head.className = 'panelTitle';
  head.append(title, button('×', () => showPanel('')));
  box.replaceChildren(head);
  if (panel === 'stats') return sample();
  const list = document.createElement('div');
  list.className = 'list';
  box.append(list);
  if (panel === 'rate') {
    list.className = 'rates';
    for (const value of [.5, .75, 1, 1.1, 1.25, 1.5, 1.75, 2]) {
      list.append(button(value + '×', () => {
        set('speed', value);
        showPanel('');
      }, value === rate ? 'active' : ''));
    }
  } else if (panel === 'episodes') {
    const seasons = [...new Set(episodes.seasons)];
    const index = seasons.indexOf(season);
    title.textContent = season ? fill(t.season, season) : t.specials;
    if (seasons.length > 1) {
      for (const step of [-1, 1]) {
        const arrow = button(step < 0 ? '‹' : '›', () => {
          season = seasons[index + step];
          renderPanel();
        });
        arrow.disabled = seasons[index + step] === undefined;
        head.insertBefore(arrow, head.lastChild);
      }
    }
    episodes.labels.forEach((label, i) => {
      if (episodes.seasons[i] === season) {
        row(list, (episodes.watched?.[i] ? '✓  ' : '') + episodeTitle(i, false), i === episodes.index, () => episode(i));
      }
    });
    if (episodes.searching) box.append(t.searching);
  } else if (panel === 'chapters') {
    chapters.forEach((item, i) => row(list, timestamp(item.time) + '  ·  ' + item.title, i === chapterIndex(position), () => {
      seek(item.time);
      showPanel('');
    }));
  } else tracks(list);
  if (keepScroll) list.scrollTop = scroll || 0;
  else list.querySelector('.active')?.scrollIntoView({ block: 'center' });
}

function videoInfo() {
  const params = p['video-params'] || {};
  const width = params.w || 0, height = params.h || 0;
  const resolution = width >= 3200 || height >= 2000 ? '4K' : width >= 1800 || height >= 1000 ? '1080p' :
    width >= 1200 || height >= 700 ? '720p' : height ? height + 'p' : '';
  const codec = p['video-format'] || p['video-codec'] || '';
  const format = ({ h264: 'H.264', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1' })[codec] || codec.toUpperCase();
  const source = params.gamma === 'hlg' ? 'HLG' : params.gamma !== 'pq' ? 'SDR' :
    params['scene-max-r'] > 0 ? 'HDR10+' : params.primaries === 'bt.2020' ? 'HDR10' : 'HDR';
  const output = state.output || (state.hdr === 'sdr' ? 'SDR' : state.hdr === 'hdr' ? 'HDR' : t.autoMode);
  const channels = p['track-list']?.find(track => track.type === 'audio' && track.selected)?.['demux-channel-count'];
  const audio = channels > 2 ? ({ 6: '5.1', 8: '7.1' })[channels] || channels + ' ch' : '';
  return { width, height, resolution, format, source, output, audio };
}
function badges() {
  const { resolution, format, source, output, audio } = videoInfo();
  const fps = p['container-fps'] ? Math.round(p['container-fps']) + ' fps' : '';
  const range = source === 'SDR' ? '' : source + (output === 'SDR' ? ' → SDR' : '');
  const labels = [resolution, format, fps, range, audio].filter(Boolean);
  if ($('badges').dataset.labels === labels.join('|')) return;
  $('badges').dataset.labels = labels.join('|');
  $('badges').replaceChildren(...labels.map(label => {
    const badge = label === range ? button(label, hdr) : document.createElement('span');
    badge.textContent = label;
    if (label === range) badge.title = 'H';
    return badge;
  }));
}
function graph(parent, index, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 680;
  canvas.height = 40;
  parent.append(canvas);
  const ctx = canvas.getContext('2d');
  const max = Math.max(.001, ...history.map(item => item[index] || 0));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  let active = false;
  for (const point of history) {
    if (!(point[index] >= 0)) {
      active = false;
      continue;
    }
    const x = canvas.width * (1 - (now() - point[0]) / 60000);
    const y = 38 - 36 * point[index] / max;
    if (active) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    active = true;
  }
  ctx.stroke();
}
function sample() {
  const box = $('panel');
  const [download, peers, upload, seeds, loaded, total] = state.metrics || [];
  const { format, width, height, source, output } = videoInfo();
  const read = p['cache-speed'], buffer = p['demuxer-cache-duration'];
  const stream = (p['video-bitrate'] + (p['audio-bitrate'] || 0)) * rate / 8;
  const drops = p['frame-drop-count'];
  const measure = (value, precision, unit = '') => Number.isFinite(value) && value >= 0 ? value.toFixed(precision) + ' ' + unit : '—';
  const speed = value => measure(value / 1048576, 2, t.mibps);
  const seconds = ms => measure(ms / 1000, 2, t.seconds);
  const title = box.querySelector('.panelTitle');
  const scroll = box.scrollTop;
  const columns = document.createElement('div');
  columns.className = 'columns';
  box.replaceChildren(title, columns);
  if (state.seeks !== lastSeek) {
    history = [];
    lastSeek = state.seeks;
  }
  history.push([now(), download, read, buffer]);
  history = history.filter(point => now() - point[0] <= 60000);
  const falling = history.length >= 4 && buffer < history.at(-4)[3] - 1;
  let status = 'stable';
  if (p.seeking) status = 'seeking';
  else if (paused) status = 'paused';
  else if (state.waiting) status = 'waiting';
  else if (drops > lastDrops) status = 'dropping';
  else if (duration - position > buffer + 1 && (buffer < 3 || falling)) {
    status = buffer < 3 ? 'low' : 'falling';
    if (falling && read < stream) status = download >= 0 && download < stream ? 'slowTorrent' : 'slowRead';
  }
  lastDrops = drops;
  title.querySelector('strong').textContent = t.info + ' · ' + t[status];
  function section(heading, values) {
    const group = document.createElement('div');
    const name = document.createElement('h3');
    name.textContent = t[heading] || heading;
    group.append(name);
    columns.append(group);
    for (const [key, value] of Object.entries(values)) {
      const row = document.createElement('div');
      row.className = 'stat';
      const text = document.createElement('b');
      text.textContent = value;
      row.append(t[key], text);
      group.append(row);
    }
  }
  section('TorrServer', {
    download: speed(download), upload: speed(upload),
    seeds: measure(seeds, 0) + '/ ' + measure(peers, 0),
    loaded: measure(loaded / 1073741824, 2) + '/ ' + measure(total / 1073741824, 2, t.gib),
  });
  section('video', {
    format: [format, width && height ? width + '×' + height : ''].filter(Boolean).join(' · '),
    source, output, decoder: p['hwdec-current'] === 'no' ? 'CPU' : p['hwdec-current'] || '—',
    fps: measure(p['container-fps'], 3, 'fps'), drops: measure(drops, 0),
    bitrate: measure(p['video-bitrate'] / 1e6, 2, t.rateUnit),
  });
  section('local', {
    read: speed(read), stream: speed(stream), ratio: measure(read / stream, 2, '×'),
    buffer: measure(buffer, 1, t.seconds), cache: measure(p['demuxer-cache-state']?.['fw-bytes'] / 1048576, 1, t.mib),
    mode: t[state.expanded ? 'expanded' : 'adaptive'],
  });
  section('session', {
    first: seconds(state.firstMs), stalls: state.stalls + ' · ' + seconds(state.stallMs),
    seeks: state.seeks + ' · ' + seconds(state.lastSeekMs),
  });
  const group = document.createElement('div');
  const heading = document.createElement('h3');
  heading.textContent = t.history;
  group.append(heading);
  box.append(group);
  for (const [index, label, color] of [[1, 'download', '#51de92'], [2, 'read', '#5caaff'], [3, 'buffer', '#ffb400']]) {
    const name = document.createElement('span');
    name.textContent = t[label];
    name.style.color = color;
    group.append(name);
    graph(group, index, color);
  }
  box.scrollTop = scroll;
  sampleAt = now() + 1000;
}

function tick() {
  if (!state.tracks || ending) return;
  const idle = !paused && !pointer && !panel && preview === undefined && now() > deadline;
  document.body.classList.toggle('idle', idle);
  const subPos = idle ? 100 : Math.max(70, 100 - 12000 / innerHeight);
  if (subPos !== lastSubPos) {
    lastSubPos = subPos;
    set('sub-pos', subPos);
  }
  $('notice').hidden = now() > noticeUntil && preview === undefined;
  $('waiting').hidden = !waitStart || now() - waitStart < 300;
  if (!$('waiting').hidden) {
    const progress = p['cache-buffering-state'];
    const parts = [progress >= 0 && progress < 100 ? fill(t.bufferingPercent, Math.round(progress)) : t.buffering];
    const [download, peers] = state.metrics || [];
    if (download >= 0 && t.torrentSpeed) {
      const speed = (download / 1048576).toLocaleString(t.locale || 'uk', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      parts.push(fill(t.torrentSpeed, speed));
    }
    if (peers >= 0 && t.torrentPeers) parts.push(fill(t.torrentPeers, peers));
    $('waiting').textContent = parts.join('  ·  ');
  }
  const current = timestamp(preview ?? position);
  const total = timestamp(duration);
  if ($('position').textContent !== current) $('position').textContent = current;
  if ($('duration').textContent !== total) $('duration').textContent = total;
  $('played').style.width = percent((preview ?? position) / duration || 0);
  $('buffer').style.width = percent((position + (p['demuxer-cache-duration'] || 0)) / duration || 0);
  $('volume').style.width = percent(p.mute ? 0 : volume / 100);
  if (panel === 'stats' && now() >= sampleAt) sample();
  offers();
}

function update(next) {
  if (ending || !next.props || (!next.tracks && !state.tracks)) return;
  const previous = p;
  const oldEpisodes = episodes;
  if (next.tracks) {
    t = next.tracks;
    episodes = t.episodes || {};
  }
  p = { ...previous, ...next.props };
  state = { ...next, tracks: t, props: p };
  if (!state.waiting) waitStart = 0;
  else if (!waitStart) waitStart = now();
  if (paused !== !!p.pause || !deadline) wake();
  paused = !!p.pause;
  position = p['time-pos'] || 0;
  duration = p.duration || 0;
  rate = p.speed || 1;
  volume = p.volume ?? 100;
  const chaptersChanged = previous['chapter-list'] !== p['chapter-list'];
  if (chaptersChanged) chapters = parseChapters(p['chapter-list'] || []);
  if (chaptersChanged || previous.duration !== p.duration) drawMarks();
  const heading = t.heading || state.title || p['media-title'] || '';
  if ($('heading').textContent !== heading) $('heading').textContent = heading;
  if ($('rate').textContent !== rate + '×') $('rate').textContent = rate + '×';
  $('rate').classList.toggle('active', rate !== 1 || panel === 'rate');
  $('minimize').hidden = state.fullscreen;
  $('previous').hidden = !episodes.previous || episodes.index <= 0;
  $('next').hidden = !hasNext();
  media?.update({
    title: heading || 'Lumo', artist: t.subtitle || '',
    playing: !paused && !state.waiting && !p['eof-reached'],
    duration, position, rate,
    previous: !$('previous').hidden, next: !$('next').hidden,
  });
  $('episodes').hidden = !(episodes.labels?.length > 1 || episodes.searching);
  for (const id of ['chapters', 'previousChapter', 'nextChapter']) $(id).hidden = !chapters.length;
  $('previousChapter').disabled = chapterIndex(position) < 0;
  $('nextChapter').disabled = chapterIndex(position + 3) === chapters.length - 1;
  icon('mute', p.mute || !volume ? 'silent' : 'mute');
  icon('fullscreen', state.fullscreen ? 'shrink' : 'fullscreen');
  icon('pause', paused ? 'play' : 'pause');
  badges();
  if (panel && $(panel).hidden) showPanel('');
  else if (panel === 'episodes' && oldEpisodes !== episodes) renderPanel(true);
  else if (panel === 'audio' || panel === 'subs') {
    const changed = ['audio-delay', 'sub-delay', 'sub-scale', 'sub-color', 'sub-back-color'].some(k => previous[k] !== p[k]);
    if (changed || previous['track-list'] !== p['track-list']) renderPanel(true);
  }
  tick();
}

function toggle() {
  if (!p['eof-reached']) set('pause', !paused);
}
function mute() {
  set('mute', !p.mute);
  notice(Math.round(p.mute ? volume : 0) + '%');
}
function escape() {
  if (preview !== undefined) {
    clearTimeout(wheelTimer);
    preview = key = undefined;
    noticeUntil = 0;
  } else if (card) cancel();
  else if (!$('skip').hidden) skipUntil = 0;
  else if (panel) showPanel('');
  else close();
}
const actions = {
  close, minimize: () => send('minimize'), fullscreen: () => send('fullscreen'),
  pause: toggle, mute, cancel, skip, watch: () => episode(episodes.index + 1, true),
  backward: () => seek(position - 10), forward: () => seek(position + 10),
  previous: () => episode(episodes.index - 1), next: () => episode(episodes.index + 1),
  previousChapter: () => {
    const index = chapterIndex(position);
    const item = chapters[index];
    if (item) seek(index > 0 && position - item.time < 5 ? chapters[index - 1].time : item.time);
  },
  nextChapter: () => {
    const item = chapters[chapterIndex(position + 3) + 1];
    if (item) seek(item.time);
  },
};
const media = createMediaSession({
  play: () => { if (!ending && !p['eof-reached']) set('pause', false); },
  pause: () => { if (!ending && !p['eof-reached']) set('pause', true); },
  stop: close,
  seekbackward: ({ seekOffset = 10 }) => seek(position - seekOffset),
  seekforward: ({ seekOffset = 10 }) => seek(position + seekOffset),
  seekto: ({ seekTime }) => seek(seekTime),
  previoustrack: actions.previous, nexttrack: actions.next,
});
for (const id of Object.keys(panels)) actions[id] = () => showPanel(id);
for (const [id, action] of Object.entries(actions)) {
  $(id).onclick = action;
  if (!['skip', 'watch', 'cancel', 'rate'].includes(id)) icon(id);
}
document.addEventListener('keydown', event => {
  if (!state.tracks || event.altKey || event.metaKey || event.ctrlKey) return;
  const code = event.code;
  if (code === 'Tab') return wake();
  event.preventDefault();
  const focused = document.activeElement;
  const activate = code === 'Enter' || code === 'NumpadEnter' || code === 'Space';
  const activateFocused = activate && focused.matches('button:enabled:focus-visible') && focused.getClientRects().length &&
    !focused.closest('.idle #controls');
  wake();
  if (event.repeat && !code.startsWith('Arrow')) return;
  if (activateFocused) return focused.click();
  if (code === 'ArrowLeft' || code === 'ArrowRight') {
    if (!duration || pointer) return;
    clearTimeout(wheelTimer);
    repeats = event.repeat && key === code ? repeats + 1 : 0;
    key = code;
    const step = event.shiftKey || repeats >= 8 ? 60 : repeats >= 4 ? 30 : 10;
    preview = clamp((preview ?? position) + (code === 'ArrowLeft' ? -step : step), duration);
    notice(timestamp(preview));
  } else if (code === 'ArrowUp' || code === 'ArrowDown') adjustVolume(volume + (code === 'ArrowUp' ? 5 : -5));
  else if (code === 'Escape') escape();
  else if (code === 'Enter' || code === 'NumpadEnter') {
    if (card) actions.watch();
    else if (!$('skip').hidden) skip();
  } else if (code === 'Space') toggle();
  else if (code === 'KeyF' || code === 'F11') actions.fullscreen();
  else if (code === 'KeyM') mute();
  else if (code === 'KeyH') hdr();
  else {
    const id = Object.keys(shortcuts).find(name => code === 'Key' + shortcuts[name]);
    if (id && !$(id).hidden) actions[id]();
  }
});
document.addEventListener('keyup', event => {
  if (event.code === key) seek(preview);
});
document.addEventListener('wheel', event => {
  if (event.target.closest('section') || pointer || key || !state.tracks) return;
  wake();
  const scale = event.deltaMode ? 5 : .15;
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    if (!duration) return;
    preview = clamp((preview ?? position) + event.deltaX * scale, duration);
    notice(timestamp(preview));
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => seek(preview), 140);
  } else if (event.deltaY) adjustVolume(volume - event.deltaY * scale);
}, { passive: true });

function slide(event) {
  const box = $(pointer.id).getBoundingClientRect();
  const ratio = clamp((event.clientX - box.left) / box.width, 1);
  if (pointer.id === 'seek') {
    preview = ratio * duration;
    notice(timestamp(preview));
  } else adjustVolume(ratio * 100);
}
document.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !state.tracks || pointer) return;
  wake();
  const target = event.target;
  if (target.closest('button, section')) return;
  const slider = target.closest('.slider');
  if (slider) {
    $('seekHint').hidden = true;
    clearTimeout(wheelTimer);
    key = preview = undefined;
    pointer = { id: slider.id };
    slide(event);
  } else {
    if (panel) return showPanel('');
    if (target.closest('footer')) return;
    pointer = { x: event.screenX, y: event.screenY, header: !!target.closest('header') };
  }
  document.body.setPointerCapture(event.pointerId);
});
document.addEventListener('pointermove', event => {
  if (event.movementX || event.movementY) wake();
  if (!pointer) return;
  if (pointer.id) return slide(event);
  const dx = event.screenX - pointer.x, dy = event.screenY - pointer.y;
  if (!pointer.dragging && Math.hypot(dx, dy) < 5) return;
  pointer.dragging = true;
  if (!state.fullscreen) send('drag', [dx, dy]);
});
let clickTimer;
function release(event) {
  if (!pointer) return;
  const pressed = pointer;
  pointer = undefined;
  if (pressed.dragging) send('dragEnd');
  if (event?.type !== 'pointerup') {
    preview = undefined;
    return;
  }
  if (pressed.id === 'seek') seek(preview);
  if (pressed.id || pressed.dragging) return;
  if (clickTimer) {
    clearTimeout(clickTimer);
    clickTimer = undefined;
    actions.fullscreen();
  } else {
    clickTimer = setTimeout(() => {
      clickTimer = undefined;
      if (!pressed.header) toggle();
    }, 260);
  }
}
document.addEventListener('pointerup', release);
document.addEventListener('pointercancel', release);
window.addEventListener('blur', () => {
  release();
  clearTimeout(wheelTimer);
  key = preview = undefined;
});
document.addEventListener('contextmenu', event => {
  event.preventDefault();
  showPanel('stats');
});
window.player.onState(next => {
  const init = !state.tracks;
  update(next);
  if (init && state.tracks) {
    $('subtitle').textContent = t.subtitle || '';
    $('subtitle').hidden = !t.subtitle;
    $('watch').textContent = t.watch;
    $('cancel').textContent = t.cancel;
    $('skip').textContent = t.skipIntro;
    for (const id of [...Object.keys(panels), 'previous', 'next', 'previousChapter', 'nextChapter']) {
      const title = t[panels[id] || id] + (shortcuts[id] ? ' (' + shortcuts[id] + ')' : '');
      $(id).title = title;
      $(id).setAttribute('aria-label', title);
    }
    document.documentElement.lang = t.locale;
    document.body.classList.add(t.smooth ? 'appearing' : 'on');
  }
});
setInterval(tick, 100);
