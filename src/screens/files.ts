import { h, loader, errorBox, formatSize } from '../ui/dom';
import * as ts from '../api/torrserver';
import { isWatched, markWatched, setProgress, getProgress, watchKey, type Card } from '../store';
import { episodeOf, episodeLabel, type Episode } from '../episodes';
import { push, contentReady, current, type Screen } from '../router';
import { playExternal } from '../player';
import { focusEl } from '../nav';
import { img } from '../api/tmdb';

/**
 * Release "sample" clips (nCore and many others add them): "sample" as a word in
 * the file name or a folder, and small compared with the main video.
 */
function isSample(f: ts.TsFile, biggest: number): boolean {
  if (!/(^|[^a-z])sample([^a-z]|$)/i.test(f.path)) return false;
  return f.length < 500 * 1024 * 1024 || f.length < biggest * 0.1;
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('uk', { numeric: true, sensitivity: 'base' }) : null;

export function openFiles(card: Card, torrentTitle: string, hash: string, link = '') {
  const listEl = h('div', { class: 'tlist' });
  listEl.appendChild(loader('Отримую список файлів…'));
  const el = h(
    'div',
    { class: 'page files' },
    h('h1', null, card.title),
    h('div', { class: 'muted subtitle' }, torrentTitle),
    listEl,
  );
  let cancelled = false;
  let autoPlayed = false; // single file → start it once, on first successful load
  let videoIds: number[] = [];
  let epOf = new Map<number, Episode | null>(); // file id → parsed episode
  const wkey = (id: number) => {
    const ep = epOf.get(id);
    if (!ep && videoIds.length > 1) return null; // film split in parts / extras: per file only
    return watchKey(card, ep ? episodeLabel(ep) : null);
  };
  const watched = (id: number) => isWatched(hash, id, wkey(id));
  const s: Screen = { el, destroy: () => (cancelled = true) };
  push(s);
  load();

  async function load() {
    let files: ts.TsFile[];
    try {
      const readd = link
        ? async () => (await ts.add(link, card.title, img(card.poster, 'w342'))).hash
        : undefined;
      const r = await ts.waitFiles(hash, () => cancelled, readd);
      files = r.files;
      if (r.hash !== hash) {
        // torrent was re-added after a TorrServer restart: remember the new hash
        const p = getProgress(card);
        if (p && p.hash === hash) setProgress({ ...p, hash: r.hash });
        hash = r.hash;
      }
    } catch (e) {
      listEl.innerHTML = '';
      listEl.appendChild(errorBox(e, load));
      contentReady(s);
      return;
    }
    if (cancelled) return;
    const allVideos = files.filter((f) => ts.VIDEO_EXT.test(f.path));
    const biggest = Math.max(0, ...allVideos.map((f) => f.length));
    const real = allVideos.filter((f) => !isSample(f, biggest));
    const videos = real.length ? real : allVideos; // never hide everything
    const hiddenSamples = allVideos.length - videos.length;
    const shown = videos.length ? videos : files;
    // bare numbers ("- 05", "05.mkv") count as episodes only for a series-like torrent
    const ctx = { series: card.type === 'tv' || videos.length > 1, torrentTitle };
    epOf = new Map(shown.map((f) => [f.id, episodeOf(f.path, ctx)]));
    const list = shown.slice().sort((a, b) => {
      const ea = epOf.get(a.id);
      const eb = epOf.get(b.id);
      if (ea && eb && (ea.s !== eb.s || ea.e !== eb.e)) return ea.s - eb.s || ea.e - eb.e;
      return collator ? collator.compare(a.path, b.path) : a.path < b.path ? -1 : 1;
    });

    videoIds = shown.map((f) => f.id);
    listEl.innerHTML = '';
    if (!videos.length) listEl.appendChild(h('p', { class: 'muted' }, 'Відеофайлів не знайдено, показую всі файли.'));
    if (hiddenSamples) listEl.appendChild(h('p', { class: 'muted' }, `Приховано зразків (sample): ${hiddenSamples}`));

    // focus the first not-yet-watched file (continue series)
    let target: HTMLElement | null = null;
    for (const f of list) {
      const row = fileRow(f);
      if (!target && !watched(f.id)) target = row;
      listEl.appendChild(row);
    }
    contentReady(s);
    if (target) focusEl(target);

    // only one video (a film, or nCore film + hidden sample): play it right away
    if (videos.length === 1 && !autoPlayed && current() === s) {
      autoPlayed = true;
      const only = listEl.querySelector<HTMLElement>('.file');
      if (only) {
        focusEl(only);
        only.click();
      }
    }
  }

  function fileRow(f: ts.TsFile) {
    const name = f.path.split('/').pop() || f.path;
    const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const ep = epOf.get(f.id) || null;
    const label = ep ? episodeLabel(ep) : '';
    const row = h(
      'div',
      {
        f: true,
        class: 'titem file' + (watched(f.id) ? ' watched' : ''),
        onclick: async () => {
          const title = label ? `${card.title} — ${label}` : card.title;
          try {
            await playExternal(ts.streamUrl(hash, f), title);
          } catch {
            return;
          }
          markWatched(hash, f.id, wkey(f.id));
          row.classList.add('watched');
          setProgress({
            card,
            hash,
            link,
            torrent: torrentTitle,
            label,
            watched: videoIds.filter((id) => watched(id)).length,
            total: videoIds.length,
            at: Date.now(),
          });
        },
      },
      h(
        'div',
        { class: 'file-main' },
        h('div', { class: 'ttitle' }, name),
        h(
          'div',
          { class: 'tmeta' },
          h('span', null, formatSize(f.length)),
          folder ? h('span', { class: 'muted' }, folder) : null,
          h('span', { class: 'watched-mark' }, '✓ переглянуто'),
        ),
      ),
      // big season / episode badge on the right: "S06" over "E02"
      ep
        ? h('div', { class: 'ep-badge' }, h('span', { class: 'ep-s' }, `S${pad(ep.s)}`), h('span', { class: 'ep-e' }, `E${pad(ep.e)}`))
        : null,
    );
    return row;
  }
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));
