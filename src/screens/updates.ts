// «Оновлення»: followed shows, what can be started right now first.
import { h, toast } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { img } from '../api/tmdb';
import { isAni } from '../api/anilist';
import { getProgress, type Card } from '../store';
import { push, back, current, contentReady, type Screen } from '../router';
import { focusEl, focusFirst } from '../nav';
import { bindingLabel, bindingOf, queryName, type Binding, type Offer } from '../releases';
import { ukDate } from '../next';
import {
  checkFollows, getFollow, isChecking, lastCheckAt, markReadySeen, reportBroken, setBinding, sortedFollows, statusOf,
  stopFollowing, undoBinding,
  type Follow, type Status,
} from '../follows';
import { forgetSiblings } from '../siblings';
import { skipPick } from '../picks';
import { openDetails } from './details';
import { openRelease, openTorrent } from './open';
import { openTorrents } from './torrents';

const offerText = (o: Offer) => [o.authors.join(', ') || 'автор невідомий', o.quality].filter(Boolean).join(' · ');

/** Start the found release; it never changes who is followed. */
export async function playOffer(s: Screen, card: Card, ep: string, offer: Offer) {
  if (await openRelease(s, card, offer, { target: ep, exact: offer.sure })) return;
  reportBroken(card, offer.link);
  forgetSiblings(card);
  skipPick(offer.link);
}

/** "▶ S04E07 · 1080p" */
export function readyLabel(st: Status): string {
  return st.kind === 'ready' ? ['▶ ' + st.ep, st.offer.quality].filter(Boolean).join(' · ') : '';
}

function searchEpisode(f: Follow, ep: string) {
  if (isAni(f.card)) openTorrents(f.card, undefined, { episode: ep });
  else openTorrents(f.card, `${queryName(f.show, '')} ${ep}`);
}

/** Keep the focus where it was after the list is redrawn (by `data-k`). */
function redraw(s: Screen, root: HTMLElement, fill: () => void) {
  // focused now, or (coming back from another screen) focused when we left
  const old = [document.activeElement as HTMLElement | null, s.lastFocus].find((e) => e && root.contains(e));
  const key = old ? old.getAttribute('data-k') : null;
  const top = root.scrollTop;
  fill();
  root.scrollTop = top;
  if (key === null || current() !== s) return;
  const all = Array.from(root.querySelectorAll<HTMLElement>('[data-k]'));
  const same =
    all.find((e) => e.getAttribute('data-k') === key) ||
    all.find((e) => e.getAttribute('data-k')!.split(':')[0] === key.split(':')[0]); // another button of that show
  s.lastFocus = same || null;
  if (same) focusEl(same);
  else focusFirst(s.el);
}

/** Redraw when follows change, for as long as the screen is open. */
function live(s: Screen, render: () => void) {
  const on = () => {
    if (current() === s) render();
  };
  document.addEventListener('lumo:follows', on);
  s.onShow = render;
  s.destroy = () => document.removeEventListener('lumo:follows', on);
}

export function updatesScreen(): Screen {
  const content = h('div', { class: 'page updates' });
  const s: Screen = { el: withMenu('updates', content) };
  // seen here: the number on the bell goes to zero (also for what is found while this is open)
  const render = () => {
    redraw(s, content, fill);
    markReadySeen();
  };
  fill();
  markReadySeen();
  live(s, render);
  checkFollows(); // only what is due
  return s;

  function fill() {
    const list = sortedFollows();
    content.innerHTML = '';
    content.appendChild(h('h1', null, 'Оновлення'));
    if (!list.length) {
      content.appendChild(
        h(
          'p',
          { class: 'muted upd-empty' },
          'Тут з’являться нові серії. Увімкни серію серіалу чи аніме, що ще виходить, або натисни «🔔 Стежити» на його сторінці. ' +
            'Те, що вже завершилося, не відстежується.',
        ),
      );
      return;
    }
    const at = lastCheckAt();
    content.appendChild(
      h(
        'div',
        { class: 'upd-head' },
        h(
          'button',
          {
            f: true,
            class: 'btn small',
            'data-k': 'check',
            onclick: async () => {
              if (isChecking()) return;
              await checkFollows(true);
              if (current() === s) toast('Перевірено');
            },
          },
          isChecking() ? '⟳ Перевіряю…' : '⟳ Перевірити зараз',
        ),
        at ? h('span', { class: 'muted' }, 'Остання перевірка: ' + new Date(at).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) : null,
      ),
    );
    list.forEach(({ f, st }, i) => content.appendChild(item(f, st, i === 0 && st.kind === 'ready')));
    contentReady(s);
  }

  function item(f: Follow, st: Status, focus: boolean): HTMLElement {
    const k = (name: string) => `${f.card.id}:${name}`;
    const button = (name: string, label: string, cls: string, onclick: () => void) =>
      h(
        'button',
        { f: true, class: 'btn small ' + cls, 'data-k': k(name), 'data-autofocus': focus && name === 'main' ? '' : null, onclick },
        label,
      );

    let text = '';
    let main: HTMLElement | null = null;
    let extra: HTMLElement | null = null;
    switch (st.kind) {
      case 'ready':
        text = `Нова серія ${st.ep}`;
        if (f.binding!.quality && st.offer.quality && st.offer.quality !== f.binding!.quality)
          text += ` — поки лише ${st.offer.quality}`;
        main = button('main', readyLabel(st), 'primary', () => playOffer(s, f.card, st.ep, st.offer));
        break;
      case 'alt': {
        const known = st.offer.authors.length > 0;
        const other = known && !st.offer.authors.some((a) => f.binding!.authors.includes(a));
        text = st.offer.sure
          ? other || f.binding!.any
            ? `${st.ep} поки є лише від іншого автора`
            : `${st.ep} є, але автор роздачі невідомий`
          : `${st.ep} може бути в цій роздачі — у назві немає точного номера`;
        main = button('main', `▶ ${st.ep} · ${offerText(st.offer)}`, 'dashed', () => playOffer(s, f.card, st.ep, st.offer));
        if (other)
          extra = button('author', 'Стежити за цим автором', '', () => {
            setBinding(f.card, bindingOf(st.offer));
            toast('🔔 Тепер стежу: ' + bindingLabel(bindingOf(st.offer)), 5000);
          });
        break;
      }
      case 'own': {
        text = `${st.ep} є у твоїй роздачі`;
        const p = getProgress(f.card)!;
        main = button('main', '▶ ' + st.ep, '', () =>
          openTorrent(s, f.card, { title: p.torrent, hash: p.hash, link: p.link || '' }, { rel: p.rel, target: st.ep, exact: true }),
        );
        break;
      }
      case 'choose':
        text = `${st.ep} вийшла. Увімкни серію з потрібної роздачі — запам’ятаю автора`;
        main = button('main', 'Знайти роздачу', '', () => searchEpisode(f, st.ep));
        break;
      case 'wait':
        text = !f.searchAt
          ? `${st.ep} вийшла, шукаю роздачу…`
          : f.failed
            ? `${st.ep} вийшла, але джерело не відповіло — спробую ще раз`
            : `${st.ep} вийшла, роздачі ще немає`;
        main = button('main', 'Усі торренти', '', () => searchEpisode(f, st.ep));
        break;
      case 'soon':
        text = `${st.ep} вийде ${ukDate(st.date)}`;
        break;
      default:
        text = 'Чекаю на нові серії';
    }
    return h(
      'div',
      { class: 'upd upd-' + st.kind },
      // the frame opens the title; its buttons are beside it ("right" on the remote)
      h(
        'div',
        { f: true, class: 'upd-card', 'data-k': k('show'), onclick: () => openDetails(f.card) },
        h(
          'div',
          { class: 'upd-poster' },
          f.card.poster ? h('img', { src: img(f.card.poster, 'w185'), alt: '' }) : null,
        ),
        h(
          'div',
          { class: 'upd-main' },
          h('div', { class: 'upd-title' }, f.card.title),
          h('div', { class: 'upd-text' }, h('span', { class: 'dot' }), text),
          f.binding ? h('div', { class: 'upd-bind' }, 'Стежу за: ' + bindingLabel(f.binding)) : null,
        ),
      ),
      h(
        'div',
        { class: 'upd-buttons' },
        main,
        extra,
        button('set', 'Налаштувати', '', () => openFollowSettings(f.card)),
      ),
    );
  }
}

/** Who exactly is followed, undo, stop. */
export function openFollowSettings(card: Card) {
  const el = h('div', { class: 'page follow-set' });
  const s: Screen = { el };
  fill();
  live(s, () => {
    if (getFollow(card)) redraw(s, el, fill);
  });
  push(s);

  function fill() {
    el.innerHTML = '';
    const f = getFollow(card);
    if (!f) return;
    const b = f.binding;
    el.appendChild(h('h1', null, card.title));
    el.appendChild(
      h('p', { class: 'muted subtitle' }, b ? 'Стежу за: ' + bindingLabel(b) : 'Автора ще не вибрано: увімкни серію з потрібної роздачі.'),
    );
    if (b) {
      el.appendChild(h('h2', null, 'Чиї роздачі показувати'));
      // small adjustments of the same binding: "undo" still means the previous author
      const chip = (id: string, label: string, on: boolean, change: Partial<Binding>) =>
        h(
          'div',
          {
            f: true,
            class: 'chip' + (on ? ' active' : ''),
            'data-k': id,
            onclick: () => setBinding(card, { ...b, ...change }, true),
          },
          label,
        );
      const many = b.allAuthors.length > 1;
      const one = !b.any && b.authors.length === 1 ? b.authors[0] : '';
      el.appendChild(
        h(
          'div',
          { class: 'chips' },
          many
            ? chip('all', 'Усі: ' + b.allAuthors.join(', '), !b.any && !one, { any: false, authors: b.allAuthors.slice() })
            : null,
          b.allAuthors.map((a, i) => chip('a' + i, a, one === a, { any: false, authors: [a] })),
          chip('any', 'Будь-який автор · ' + b.trackers.slice(0, 2).join(', '), b.any, { any: true }),
        ),
      );
      if (!b.allAuthors.length)
        el.appendChild(
          h(
            'p',
            { class: 'muted' },
            b.any
              ? 'У назвах цих роздач автора немає.'
              : 'У назві роздачі немає автора, тому нові серії показую лише жовтим. Вибери «Будь-який автор», щоб запускати їх однією кнопкою.',
          ),
        );
    }
    const st = statusOf(f);
    el.appendChild(
      h(
        'div',
        { class: 'buttons' },
        f.prev
          ? h('button', { f: true, class: 'btn', 'data-k': 'undo', onclick: () => undoBinding(card) }, '↺ Повернути: ' + bindingLabel(f.prev))
          : null,
        h(
          'button',
          {
            f: true,
            class: 'btn',
            'data-k': 'other',
            onclick: () => (st.kind === 'soon' || st.kind === 'sleep' ? openTorrents(card) : searchEpisode(f, st.ep)),
          },
          'Вибрати іншу роздачу',
        ),
        h(
          'button',
          {
            f: true,
            class: 'btn',
            'data-k': 'stop',
            onclick: () => {
              stopFollowing(card);
              toast('Більше не стежу: ' + card.title);
              back();
            },
          },
          '🔕 Не стежити',
        ),
      ),
    );
  }
}
