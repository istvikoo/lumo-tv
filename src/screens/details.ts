import { h, loader, errorBox, toast } from '../ui/dom';
import { rowEl } from '../ui/card';
import { details, img, cards } from '../api/tmdb';
import { addHistory, isFavorite, toggleFavorite, getProgress, wantsNextEpisode, type Card } from '../store';
import { push, contentReady, type Screen } from '../router';
import { openTorrents } from './torrents';
import { openFiles } from './files';

export function openDetails(c: Card) {
  const el = h('div', { class: 'details' });
  const s: Screen = { el };
  el.appendChild(loader());
  push(s);
  load(s, c);
}

async function load(s: Screen, c: Card) {
  let d: any;
  try {
    d = await details(c.type, c.id);
  } catch (e) {
    s.el.innerHTML = '';
    s.el.appendChild(errorBox(e, () => load(s, c)));
    contentReady(s);
    return;
  }
  // refresh card with full data (poster may be missing in some lists)
  const { note, ...base } = c; // the history row's episode note is display-only
  void note;
  const card: Card = { ...base, poster: d.poster_path || c.poster, vote: d.vote_average || c.vote };
  addHistory(card);

  const genres = (d.genres || []).map((g: any) => g.name).join(', ');
  const meta: string[] = [];
  if (card.year) meta.push(card.year);
  if (c.type === 'movie' && d.runtime) meta.push(`${Math.floor(d.runtime / 60)} год ${d.runtime % 60} хв`);
  if (c.type === 'tv' && d.number_of_seasons) meta.push(`Сезонів: ${d.number_of_seasons}, серій: ${d.number_of_episodes || '?'}`);
  if (d.production_countries?.length) meta.push(d.production_countries.map((x: any) => x.iso_3166_1).join(', '));
  const cast = (d.credits?.cast || []).slice(0, 8).map((p: any) => p.name).join(', ');
  const director = (d.credits?.crew || []).find((p: any) => p.job === 'Director')?.name || (d.created_by || [])[0]?.name;

  const favBtn = h('button', { f: true, class: 'btn' }, favLabel(card));
  favBtn.onclick = () => {
    const on = toggleFavorite(card);
    favBtn.textContent = favLabel(card);
    toast(on ? 'Додано в закладки' : 'Прибрано з закладок');
  };

  const recs = cards(d.recommendations?.results, c.type);
  const prog = getProgress(card);
  // e.g. "S02E07" when every episode is its own torrent; checked against what has aired
  const oneEpisodeTorrent = wantsNextEpisode(prog); // watched a single-episode torrent
  const nextInfo = resolveNext(oneEpisodeTorrent, d);
  const next = nextInfo.label;
  const showName = card.original || card.title;
  const tv = c.type === 'tv' ? tvInfo(d, showName, card, prog?.label) : null;
  // back from watching → redraw so "Продовжити" shows the latest episode
  const progSig = JSON.stringify(prog || null);
  s.onShow = () => {
    if (JSON.stringify(getProgress(card) || null) !== progSig) load(s, c);
  };

  s.el.innerHTML = '';
  s.el.appendChild(
    h(
      'div',
      { class: 'details-scroll' },
      h('div', {
        class: 'backdrop',
        style: d.backdrop_path ? `background-image:url('${img(d.backdrop_path, 'w1280')}')` : '',
      }),
      h(
        'div',
        { class: 'details-head' },
        h(
          'div',
          { class: 'details-poster' },
          card.poster ? h('img', { src: img(card.poster, 'w500'), alt: '' }) : h('div', { class: 'noposter' }, card.title),
        ),
        h(
          'div',
          { class: 'details-info' },
          h('h1', null, card.title),
          card.original && card.original !== card.title ? h('div', { class: 'original' }, card.original) : null,
          h(
            'div',
            { class: 'meta' },
            card.vote ? h('span', { class: 'vote-big' }, '★ ' + card.vote.toFixed(1)) : null,
            meta.join(' · '),
          ),
          genres ? h('div', { class: 'genres' }, genres) : null,
          h('p', { class: 'overview' }, d.overview || 'Опису немає.'),
          director ? h('div', { class: 'credits' }, h('b', null, 'Режисер: '), director) : null,
          cast ? h('div', { class: 'credits' }, h('b', null, 'У ролях: '), cast) : null,
          h(
            'div',
            { class: 'buttons' },
            next
              ? h(
                  'button',
                  {
                    f: true,
                    class: 'btn primary',
                    'data-autofocus': '',
                    onclick: () => openTorrents(card, `${showName} ${next}`),
                  },
                  '▶ Наступна серія · ' + next,
                )
              : null,
            prog
              ? h(
                  'button',
                  {
                    f: true,
                    class: 'btn' + (next ? '' : ' primary'),
                    'data-autofocus': next ? null : '',
                    onclick: () => openFiles(card, prog.torrent, prog.hash, prog.link),
                  },
                  (oneEpisodeTorrent ? '↺ Ще раз' : '▶ Продовжити') + (prog.label ? ' · ' + prog.label : ''),
                )
              : null,
            h(
              'button',
              {
                f: true,
                class: 'btn' + (prog ? '' : ' primary'),
                'data-autofocus': prog ? null : '',
                onclick: () => openTorrents(card),
              },
              prog ? 'Інша роздача' : '▶ Торренти',
            ),
            favBtn,
          ),
          nextInfo.note ? h('div', { class: 'next-note' }, nextInfo.note) : null,
          tv,
        ),
      ),
      recs.length ? h('div', { class: 'details-rows' }, rowEl('Рекомендації', recs)) : null,
    ),
  );
  contentReady(s);
}

function favLabel(c: Card) {
  return isFavorite(c) ? '★ У закладках' : '☆ В закладки';
}

const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
const ukDate = (iso?: string) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('uk-UA') : '');

/**
 * "S07E07" after the last episode of season 7 → "S08E01"; and nothing at all
 * if that episode has not aired yet (then a note with the date, if known).
 */
function resolveNext(label: string | null, d: any): { label: string | null; note?: string } {
  const m = label && /^S(\d+)E(\d+)$/.exec(label);
  if (!m) return { label };
  let s = +m[1];
  let e = +m[2];
  const count = (n: number) => (d.seasons || []).find((x: any) => x.season_number === n)?.episode_count || 0;
  if (count(s) && e > count(s) && count(s + 1)) {
    s += 1;
    e = 1;
  }
  const last = d.last_episode_to_air;
  if (last && (s > last.season_number || (s === last.season_number && e > last.episode_number))) {
    const nx = d.next_episode_to_air;
    const note = nx
      ? `Наступна серія S${pad2(nx.season_number)}E${pad2(nx.episode_number)} вийде ${ukDate(nx.air_date)}`
      : 'Ти переглянув усі серії, що вийшли';
    return { label: null, note };
  }
  return { label: `S${pad2(s)}E${pad2(e)}` };
}

/** Series block: last / next episode and one chip per season → torrent search "Show S03". */
function tvInfo(d: any, base: string, card: Card, watchingLabel?: string): HTMLElement | null {
  const seasons = (d.seasons || []).filter((x: any) => x.season_number > 0 && x.episode_count > 0);
  if (!seasons.length) return null;
  const last = d.last_episode_to_air;
  const nx = d.next_episode_to_air;
  const facts: string[] = [];
  if (last) facts.push(`Остання серія: S${pad2(last.season_number)}E${pad2(last.episode_number)} · ${ukDate(last.air_date)}`);
  if (nx) facts.push(`Нова: S${pad2(nx.season_number)}E${pad2(nx.episode_number)} · ${ukDate(nx.air_date)}`);
  else if (d.status === 'Ended' || d.status === 'Canceled') facts.push('Серіал завершено');
  const current = watchingLabel ? +(/^S(\d+)/.exec(watchingLabel)?.[1] || 0) : 0;
  return h(
    'div',
    { class: 'tv-info' },
    facts.length ? h('div', { class: 'tv-facts' }, facts.join('   ·   ')) : null,
    h('div', { class: 'field-label' }, 'Сезони — пошук роздачі сезону'),
    h(
      'div',
      { class: 'chips seasons' },
      seasons.map((x: any) =>
        h(
          'div',
          {
            f: true,
            class: 'chip ghost' + (x.season_number === current ? ' current' : ''),
            title: x.air_date ? ukDate(x.air_date) : '',
            onclick: () => openTorrents(card, `${base} S${pad2(x.season_number)}`, x.season_number),
          },
          `Сезон ${x.season_number} · ${x.episode_count} сер.`,
        ),
      ),
    ),
  );
}
