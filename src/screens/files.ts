import { h, loader, errorBox, formatSize, toast } from '../ui/dom';
import * as ts from '../api/torrserver';
import { isWatched, markWatched, unmarkWatched, setProgress, getProgress, watchKey, type Card } from '../store';
import { episodeOf, episodeLabel, type Episode } from '../episodes';
import { push, contentReady, current, type Screen } from '../router';
import { play, type Play } from '../playback';
import { watchedChanged, reportMissing } from '../follows';
import { skipPick } from '../picks';
import { parseEp, type Release } from '../releases';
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

export interface OpenOptions {
  /** the search result this torrent came from */
  rel?: Release;
  /** picked in the torrent list: playing it changes who is followed */
  rebind?: boolean;
  /** start this episode right away ("S04E07") */
  target?: string;
  /** the release is known to have `target`: its only file is that episode even without a number */
  exact?: boolean;
}

export function openFiles(card: Card, torrentTitle: string, hash: string, link = '', opts: OpenOptions = {}) {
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
  let autoPlayed = false; // single file / wanted episode → start it once, on first successful load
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
    if (opts.target && opts.exact && videos.length === 1 && !epOf.get(videos[0].id)) epOf.set(videos[0].id, parseEp(opts.target));
    const list = shown.slice().sort((a, b) => {
      const ea = epOf.get(a.id);
      const eb = epOf.get(b.id);
      if (ea && eb && (ea.s !== eb.s || ea.e !== eb.e)) return ea.s - eb.s || ea.e - eb.e;
      return collator ? collator.compare(a.path, b.path) : a.path < b.path ? -1 : 1;
    });

    videoIds = shown.map((f) => f.id);
    // the series page shows buttons for these (also fills in torrents started before v0.13)
    const eps = videoIds.map((id) => epOf.get(id)).filter((x): x is Episode => !!x).map(episodeLabel);
    const prog = getProgress(card);
    if (prog && prog.hash === hash && eps.length && JSON.stringify(prog.eps) !== JSON.stringify(eps)) setProgress({ ...prog, eps });
    listEl.innerHTML = '';
    if (!videos.length) listEl.appendChild(h('p', { class: 'muted' }, 'Відеофайлів не знайдено, показую всі файли.'));
    if (hiddenSamples) listEl.appendChild(h('p', { class: 'muted' }, `Приховано зразків (sample): ${hiddenSamples}`));

    // focus the first not-yet-watched file (continue series)
    const labelOf = (f: ts.TsFile) => {
      const ep = epOf.get(f.id);
      return ep ? episodeLabel(ep) : '';
    };
    let target: HTMLElement | null = null;
    let wanted: HTMLElement | null = null; // the episode we were opened for
    for (const f of list) {
      const { line, row } = fileRow(f);
      if (!target && !watched(f.id)) target = row;
      if (!wanted && opts.target && labelOf(f) === opts.target) wanted = row;
      listEl.appendChild(line);
    }
    contentReady(s);
    if (wanted || target) focusEl((wanted || target)!);

    if (autoPlayed || current() !== s) return;
    autoPlayed = true;
    if (wanted) return wanted.click();
    if (opts.target) {
      toast(`У цій роздачі ще немає ${opts.target}`, 5000);
      skipPick(link, opts.target);
      return reportMissing(card, opts.target, link);
    }
    // only one video (a film, or nCore film + hidden sample): play it right away
    const only = videos.length === 1 ? listEl.querySelector<HTMLElement>('.file') : null;
    if (only) {
      focusEl(only);
      only.click();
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
        class: 'titem file',
        onclick: async () => {
          const title = label ? `${card.title} — ${label}` : card.title;
          const p: Play = {
            card,
            hash,
            link,
            torrent: torrentTitle,
            label,
            file: f.id,
            wkey: wkey(f.id),
            videos: videoIds.map((id): [number, string | null] => [id, wkey(id)]),
            labels: videoIds.map((id) => epOf.get(id)).filter((x): x is Episode => !!x).map(episodeLabel),
            ...(opts.rel ? { rel: opts.rel } : {}),
            ...(opts.rebind ? { rebind: true } : {}),
            at: Date.now(),
          };
          try {
            await play(p, ts.streamUrl(hash, f), title);
          } catch {
            return; // no player: already told
          }
          paint();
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
    // remote: "right" from the file; sets or removes the tick by hand
    const tick = h('div', {
      f: true,
      class: 'tick',
      onclick: () => {
        if (watched(f.id)) unmarkWatched(hash, f.id, wkey(f.id));
        else markWatched(hash, f.id, wkey(f.id));
        const p = getProgress(card);
        if (p && p.hash === hash) setProgress({ ...p, watched: videoIds.filter((id) => watched(id)).length });
        watchedChanged(card);
        paint();
      },
    });
    const paint = () => {
      const on = watched(f.id);
      row.classList.toggle('watched', on);
      tick.classList.toggle('on', on);
      tick.textContent = on ? '✓' : '○';
      tick.title = on ? 'Прибрати позначку «переглянуто»' : 'Позначити як переглянуте';
    };
    paint();
    return { row, line: h('div', { class: 'file-line' }, row, tick) };
  }
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));
