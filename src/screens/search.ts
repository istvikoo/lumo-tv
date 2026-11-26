import { h, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { textField } from '../ui/field';
import { pagedGridEl } from '../ui/card';
import { search } from '../api/tmdb';
import { settings, type Card } from '../store';
import { openTorrents } from './torrents';
import { contentReady, type Screen } from '../router';
import { noKeyBox } from './sections';
import { isDesktop } from '../platform';

let lastQuery = '';

/** A stand-in "title" for a plain torrent search (id 0: nothing is remembered for it). */
function freeCard(q: string): Card {
  return { id: 0, type: 'movie', title: q, original: q, year: '', poster: null, vote: 0 };
}

export function searchScreen(): Screen {
  const results = h('div');
  let runId = 0; // bumps on every search; older responses are ignored
  const content = h('div', { class: 'page' });
  const s: Screen = { el: withMenu('search', content) };
  if (!settings().tmdbKey.trim()) {
    content.appendChild(noKeyBox());
    return s;
  }
  content.appendChild(h('h1', null, 'Пошук'));
  const input = textField({
      label: 'Назва фільму чи серіалу',
      value: () => lastQuery,
      placeholder: isDesktop ? 'Натисни, щоб ввести (⌘F)' : 'Натисни OK, щоб ввести',
      autofocus: true,
      onChange: (v) => {
        lastQuery = v;
        run();
      },
    });
  content.appendChild(input);
  content.appendChild(results);
  // on Mac open the input right away (⌘F / menu → type immediately)
  if (isDesktop && !lastQuery) setTimeout(() => input.click(), 50);
  if (lastQuery) run();

  async function run() {
    const my = ++runId;
    results.innerHTML = '';
    if (!lastQuery) return;
    results.appendChild(loader('Шукаю…'));
    const q = lastQuery;
    try {
      const first = await search(q);
      if (my !== runId) return; // a newer search is running
      results.innerHTML = '';
      // for releases TMDB doesn't know (or a precise query like "Show S02E07 1080p")
      results.appendChild(
        h(
          'div',
          { class: 'buttons search-torrents' },
          h('button', { f: true, class: 'btn', onclick: () => openTorrents(freeCard(q), q) }, `🔍 Шукати торренти: «${q}»`),
        ),
      );
      results.appendChild(
        first.list.length
          ? pagedGridEl(first.list, first.more, (page) => search(q, page), content)
          : h('p', { class: 'muted' }, 'У каталозі TMDB нічого не знайдено — спробуй пошук торрентів вище.'),
      );
    } catch (e) {
      if (my !== runId) return;
      results.innerHTML = '';
      results.appendChild(errorBox(e, run));
    }
    contentReady(s);
  }
  return s;
}
