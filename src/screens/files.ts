// The list of files in a torrent: only for torrents where Lumo can't tell which file is
// meant (see open.ts). It closes as soon as one is chosen.

import { h, formatSize } from '../ui/dom';
import type { TsFile } from '../api/torrserver';
import type { Card } from '../store';
import { back, push, contentReady, type Screen } from '../router';
import { epCompare, parseEp } from '../releases';
import { epName } from '../episodes';
import { focusEl } from '../nav';
import { t } from '../i18n';

export interface FileItem {
  file: TsFile;
  /** "S04E07" or '' */
  label: string;
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('uk', { numeric: true, sensitivity: 'base' }) : null;

function compare(a: FileItem, b: FileItem): number {
  const x = parseEp(a.label);
  const y = parseEp(b.label);
  if (x && y && epCompare(x, y)) return epCompare(x, y);
  if (collator) return collator.compare(a.file.path, b.file.path);
  return a.file.path < b.file.path ? -1 : 1;
}

export function chooseFile(
  card: Card,
  torrentTitle: string,
  items: FileItem[],
  watched: (x: FileItem) => boolean,
  pick: (x: FileItem) => void,
) {
  const list = items.slice().sort(compare);
  const rows = list.map((x) => {
    const path = x.file.path.split('/');
    const name = path.pop()!;
    const extra = epName(x.label) !== x.label; // "OVA 1"
    const [season, episode] = extra ? epName(x.label).split(' ') : x.label ? x.label.split('E') : [];
    return h(
      'div',
      {
        f: true,
        class: 'titem file' + (watched(x) ? ' watched' : ''),
        onclick: () => {
          back();
          pick(x);
        },
      },
      h(
        'div',
        { class: 'file-main' },
        h('div', { class: 'ttitle' }, name),
        h(
          'div',
          { class: 'tmeta' },
          h('span', null, formatSize(x.file.length)),
          path.length ? h('span', { class: 'muted' }, path.join('/')) : null,
          h('span', { class: 'watched-mark' }, t('✓ переглянуто')),
        ),
      ),
      // big season / episode badge on the right: "S06" over "E02"
      season ? h('div', { class: 'ep-badge' }, h('span', { class: 'ep-s' }, season), h('span', { class: 'ep-e' }, (extra ? '' : 'E') + episode)) : null,
    );
  });
  const s: Screen = {
    el: h(
      'div',
      { class: 'page files' },
      h('h1', null, card.title),
      h('div', { class: 'muted subtitle' }, t('У роздачі кілька відео. Вибери, що увімкнути: ') + torrentTitle),
      h('div', { class: 'tlist' }, rows),
    ),
  };
  push(s);
  contentReady(s);
  const next = rows[list.findIndex((x) => !watched(x))] || rows[0];
  if (next) focusEl(next);
}
