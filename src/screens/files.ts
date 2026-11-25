import { h, loader, errorBox, formatSize } from '../ui/dom';
import * as ts from '../api/torrserver';
import { isWatched, markWatched, setProgress, getProgress, type Card } from '../store';
import { push, contentReady, type Screen } from '../router';
import { playExternal } from '../player';
import { focusEl } from '../nav';
import { img } from '../api/tmdb';

function episodeOf(path: string): { s: number; e: number } | null {
  const name = path.split('/').pop() || path;
  const m = name.match(/s(\d{1,2})[ ._-]?e(\d{1,3})/i) || name.match(/\b(\d{1,2})x(\d{2,3})\b/);
  return m ? { s: +m[1], e: +m[2] } : null;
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
  let videoIds: number[] = [];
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
    const videos = files.filter((f) => ts.VIDEO_EXT.test(f.path));
    const list = (videos.length ? videos : files).slice().sort((a, b) => {
      const ea = episodeOf(a.path);
      const eb = episodeOf(b.path);
      if (ea && eb && (ea.s !== eb.s || ea.e !== eb.e)) return ea.s - eb.s || ea.e - eb.e;
      return collator ? collator.compare(a.path, b.path) : a.path < b.path ? -1 : 1;
    });

    videoIds = (videos.length ? videos : files).map((f) => f.id);
    listEl.innerHTML = '';
    if (!videos.length) listEl.appendChild(h('p', { class: 'muted' }, 'Відеофайлів не знайдено, показую всі файли.'));

    // focus the first not-yet-watched file (continue series)
    let target: HTMLElement | null = null;
    for (const f of list) {
      const row = fileRow(f);
      if (!target && !isWatched(hash, f.id)) target = row;
      listEl.appendChild(row);
    }
    contentReady(s);
    if (target) focusEl(target);
  }

  function fileRow(f: ts.TsFile) {
    const name = f.path.split('/').pop() || f.path;
    const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const ep = episodeOf(f.path);
    const watched = isWatched(hash, f.id);
    const row = h(
      'div',
      {
        f: true,
        class: 'titem file' + (watched ? ' watched' : ''),
        onclick: async () => {
          const title = ep ? `${card.title} — S${pad(ep.s)}E${pad(ep.e)}` : card.title;
          try {
            await playExternal(ts.streamUrl(hash, f), title);
          } catch {
            return;
          }
          markWatched(hash, f.id);
          row.classList.add('watched');
          setProgress({
            card,
            hash,
            link,
            torrent: torrentTitle,
            label: ep ? `S${pad(ep.s)}E${pad(ep.e)}` : '',
            watched: videoIds.filter((id) => isWatched(hash, id)).length,
            total: videoIds.length,
            at: Date.now(),
          });
        },
      },
      h('div', { class: 'ttitle' }, ep ? h('span', { class: 'tag hot' }, `S${pad(ep.s)}E${pad(ep.e)}`) : null, ' ', name),
      h(
        'div',
        { class: 'tmeta' },
        h('span', null, formatSize(f.length)),
        folder ? h('span', { class: 'muted' }, folder) : null,
        h('span', { class: 'watched-mark' }, '✓ переглянуто'),
      ),
    );
    return row;
  }
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));
