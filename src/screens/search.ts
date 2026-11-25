import { h, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { textField } from '../ui/field';
import { gridEl } from '../ui/card';
import { search } from '../api/tmdb';
import { settings } from '../store';
import { contentReady, type Screen } from '../router';
import { noKeyBox } from './sections';
import { isDesktop } from '../platform';

let lastQuery = '';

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
    try {
      const list = await search(lastQuery);
      if (my !== runId) return; // a newer search is running
      results.innerHTML = '';
      results.appendChild(list.length ? gridEl(list) : h('p', { class: 'muted' }, 'Нічого не знайдено.'));
    } catch (e) {
      if (my !== runId) return;
      results.innerHTML = '';
      results.appendChild(errorBox(e, run));
    }
    contentReady(s);
  }
  return s;
}
