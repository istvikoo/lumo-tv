import { h, loader, errorBox, formatSize, toast } from '../ui/dom';
import { rowEl } from '../ui/card';
import { episodesEl, type Loaded, type LoadMode } from '../ui/episodes';
import { showInfo, type ShowInfo } from '../seasons';
import { focusEl, focusFirst } from '../nav';
import { details, img, cards } from '../api/tmdb';
import { isFavorite, toggleFavorite, getProgress, watchedEpisodes, type Card, type Progress } from '../store';
import { push, contentReady, current, type Screen } from '../router';
import { openTorrents } from './torrents';
import { openFiles } from './files';
import { openRelease } from './open';
import { playOffer, readyLabel, openFollowSettings } from './updates';
import { cannotFollow, getFollow, startFollowing, statusOf } from '../follows';
import { bindingLabel, bindingOf, parseEp, type Ep, type Offer } from '../releases';
import { cachedSiblings, findSiblings, siblingBinding, type Sibling } from '../siblings';
import { mainOffer, offerLabel, type Picked } from '../autopick';
import { episodeToPlay, ukDate } from '../next';
import { autoPickOn, findMovie, findSeason, prefs, skipCount, skipPick } from '../picks';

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

  let starting = false;
  const recs = cards(d.recommendations?.results, c.type);
  const prog = getProgress(card);
  // what «Продовжити» starts: the last episode if it is not finished (85 %), else the next one
  const nextInfo = prog && c.type === 'tv' ? episodeToPlay(prog.label, watchedEpisodes(card), prog.eps || [], d) : { label: null };
  const go = nextInfo.label;
  // followed show with a new episode found: one button instead of a search
  const follow = getFollow(card);
  const st = follow ? statusOf(follow) : null;
  const ready = st?.kind === 'ready' ? st : null;
  const autoMovie = c.type === 'movie' && !prog && !!card.id && !!card.year && autoPickOn();
  const pickNote = h('div', { class: 'pick-note muted' });
  // the followed author's new episode is exactly the next one → one button is enough
  const readyBtn = ready && ready.ep !== go ? ready : null;
  const focusAt = readyBtn ? 'ready' : prog ? 'prog' : autoMovie ? 'auto' : 'find';
  const at = (id: string) => ({ class: 'btn' + (focusAt === id ? ' primary' : ''), 'data-autofocus': focusAt === id ? '' : null });
  const followBtn =
    follow || !cannotFollow(card, d)
      ? h(
          'button',
          {
            f: true,
            class: 'btn',
            onclick: async () => {
              if (getFollow(card)) return openFollowSettings(card);
              if (starting) return;
              starting = true;
              try {
                const f = await startFollowing(card, d);
                toast(
                  f.binding
                    ? 'Стежу: ' + bindingLabel(f.binding)
                    : 'Стежу. Увімкни серію з потрібної роздачі — запам’ятаю її автора',
                  5000,
                );
              } finally {
                starting = false;
              }
              followBtn!.textContent = followLabel(card);
            },
          },
          followLabel(card),
        )
      : null;
  const showName = card.original || card.title;
  const tv = c.type === 'tv' ? tvInfo(d, showName, card, prog?.label) : null;
  // back from watching → redraw so "Продовжити" shows the latest episode
  const sig = () => {
    const f = getFollow(card);
    const x = f ? statusOf(f) : null;
    return JSON.stringify([getProgress(card) || null, watchedEpisodes(card), x && [x.kind, x.ep], skipCount()]);
  };
  // showInfo is null for anime: no buttons there
  const info = c.type === 'tv' ? showInfo(d) : null;
  const eps = info ? episodesBlock(s, card, prog, d, info) : null;
  const shown = sig();
  s.onShow = () => {
    if (sig() !== shown) load(s, c);
  };

  const active = document.activeElement;
  const keep = active && s.el.contains(active) ? active.getAttribute('data-ep') : null;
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
            readyBtn
              ? h('button', { f: true, ...at('ready'), onclick: () => playOffer(s, card, readyBtn.ep, readyBtn.offer) }, readyLabel(readyBtn))
              : null,
            prog
              ? h(
                  'button',
                  {
                    f: true,
                    ...at('prog'),
                    onclick: () => (go ? playEpisode(s, card, prog, d, go) : replay(card, prog)),
                  },
                  !prog.label || go ? '▶ Продовжити' + (go || prog.label ? ' · ' + (go || prog.label) : '') : '↺ Ще раз · ' + prog.label,
                )
              : null,
            // elsewhere the episode buttons below do this
            prog && !eps && go && go !== prog.label
              ? h('button', { f: true, class: 'btn', onclick: () => replay(card, prog) }, '↺ Ще раз · ' + prog.label)
              : null,
            autoMovie ? movieButton(s, card, at('auto'), pickNote) : null,
            h(
              'button',
              {
                f: true,
                ...at('find'),
                onclick: () => openTorrents(card),
              },
              prog ? 'Інша роздача' : '▶ Торренти',
            ),
            followBtn,
            favBtn,
          ),
          pickNote,
          nextInfo.note ? h('div', { class: 'next-note' }, nextInfo.note) : null,
          eps,
          tv,
        ),
      ),
      recs.length ? h('div', { class: 'details-rows' }, rowEl('Рекомендації', recs)) : null,
    ),
  );
  contentReady(s);
  // back from an episode → stay on its button
  const same = keep && current() === s ? s.el.querySelector<HTMLElement>(`[data-ep="${keep}"]`) : null;
  if (same) focusEl(same);
}

/** The torrent that was played last; its episode starts right away if there is one. */
function replay(card: Card, prog: Progress) {
  openFiles(card, prog.torrent, prog.hash, prog.link, { rel: prog.rel, ...(prog.label ? { target: prog.label, exact: true } : {}) });
}

/**
 * Start an episode with one press: from the user's own torrent, else what following has found,
 * else by the same author, else the release that suits best; else the list of torrents.
 */
async function playEpisode(s: Screen, card: Card, prog: Progress, d: any, label: string) {
  if (s.busy) return;
  const own = prog.eps || [];
  if (label === prog.label) return replay(card, prog);
  if (own.includes(label)) return openFiles(card, prog.torrent, prog.hash, prog.link, { rel: prog.rel, target: label });

  const start = async (offer: Offer) => {
    await playOffer(s, card, label, offer);
    if (current() === s) s.onShow?.(); // a dead release was skipped: choose again
  };
  const follow = getFollow(card);
  const st = follow ? statusOf(follow) : null;
  if (st?.kind === 'ready' && st.ep === label) return start(st.offer);

  let offer: Offer | null = null;
  // anime is not searched automatically: its releases can't be matched reliably
  if (showInfo(d)) {
    s.busy = true;
    const overlay = h('div', { class: 'overlay' }, loader(`Шукаю ${label}…`));
    s.el.appendChild(overlay);
    try {
      offer = await findEpisode(card, prog, d, label);
    } finally {
      overlay.remove();
      s.busy = false;
    }
    if (current() !== s) return; // Back was pressed
    if (offer) return start(offer);
    toast(`${label}: не знайшов підходящої роздачі`, 4000);
  }
  openTorrents(card, `${card.original || card.title} ${label}`);
}

async function findEpisode(card: Card, prog: Progress, d: any, label: string): Promise<Offer | null> {
  const season = parseEp(label)!.s;
  let other: Offer | null = null; // another author on the same tracker
  const b = siblingBinding(prog);
  if (b && parseEp(prog.label)?.s === season) {
    try {
      const x = (cachedSiblings(prog, b) || (await findSiblings(prog, b, d))).get(label);
      if (x && !x.other) return x.offer;
      other = x ? x.offer : null;
    } catch {
      /* already in the journal */
    }
  }
  if (autoPickOn()) {
    try {
      const x = (await findSeason(card, d, season, false)).found.get(label);
      if (x) return x.offer;
    } catch {
      /* already in the journal */
    }
  }
  return other;
}

/**
 * Automatic searches wait until the page has been open for a moment, so flipping through
 * titles (or going straight to the torrents) doesn't flood the trackers.
 */
function settled(s: Screen): Promise<void> {
  return new Promise((resolve) => {
    const t = setInterval(() => {
      if (!s.el.isConnected) return clearInterval(t); // closed: nobody needs the answer
      if (current() !== s) return;
      clearInterval(t);
      resolve();
    }, 700);
  });
}

const noAnswer = (failed: string[]) => (failed.length ? ' · не відповіло: ' + failed.join(', ') : '');

/** Film: one button that is there from the start, so nothing takes the focus away later. */
function movieButton(s: Screen, card: Card, attrs: Record<string, any>, note: HTMLElement): HTMLElement {
  let state: 'search' | 'found' | 'none' | 'failed' = 'search';
  let offer: Offer | null = null;
  const btn = h('button', { f: true, ...attrs }, 'Шукаю роздачу…');
  const search = async (again: boolean) => {
    state = 'search';
    btn.textContent = 'Шукаю роздачу…';
    note.textContent = '';
    try {
      const r = await findMovie(card, again);
      offer = r.offer;
      state = offer ? 'found' : 'none';
      btn.textContent = offer ? '▶ Дивитися' : 'Підходящої роздачі немає';
      note.textContent = (offer ? `${offerLabel(offer, prefs())} · ${formatSize(offer.size)}` : '') + noAnswer(r.failed);
    } catch {
      state = 'failed'; // already in the journal
      btn.textContent = '⟳ Пошук не вдався';
    }
  };
  btn.onclick = async () => {
    if (state === 'search') return toast('Ще шукаю роздачу…');
    if (state === 'none') return openTorrents(card);
    if (state === 'failed') return search(true);
    const o = offer!;
    if (await openRelease(s, card, o)) return;
    skipPick(o.link); // dead: offer the next best one
    search(false);
  };
  settled(s).then(() => search(false));
  return btn;
}

/** Sibling searches that failed recently: no automatic retry on every redraw. */
const failedAt = new Map<number, number>();

/**
 * Episodes of the user's own torrent. Other seasons are searched for when opened:
 *  - the season watched one torrent per episode: the same author's other episodes (siblings.ts);
 *  - the rest, if the setting is on: the release that suits best (picks.ts).
 */
function episodesBlock(s: Screen, card: Card, prog: Progress | undefined, d: any, show: ShowInfo): HTMLElement | null {
  const auto = autoPickOn();
  const own = Array.from(new Set(prog?.eps || []));
  const ownIn = (season: number) => own.filter((x) => parseEp(x)?.s === season);
  const last = parseEp(prog?.label || '');
  const watched = watchedEpisodes(card);

  const b = prog ? siblingBinding(prog) : null;
  const siblingSeason = own.length === 1 && last && b ? last.s : 0;
  const all = Array.from(show.seasons.keys()).sort((x, y) => x - y);
  // a single-episode torrent does not fill its season
  const seasons = auto ? all.filter((n) => own.length < 2 || !ownIn(n).length) : [];
  if (siblingSeason && !seasons.includes(siblingSeason)) seasons.push(siblingSeason);

  // where to go on: the season being watched, or the next one if that was its last episode
  let at: Ep | null = last;
  if (!at)
    for (const x of watched.map(parseEp)) if (x && (!at || x.s > at.s || (x.s === at.s && x.e > at.e))) at = x;
  const finished =
    !!at && at.e >= (show.seasons.get(at.s) || Infinity) && watched.includes(`S${pad2(at.s)}E${pad2(at.e)}`);
  const start = !at ? all[0] : finished && seasons.includes(at.s + 1) ? at.s + 1 : at.s;

  const found = new Map<string, Picked | Sibling>();
  const loaded = (season: number, list: Map<string, Picked | Sibling>, info: string): Loaded => {
    const mine = ownIn(season);
    const extra = Array.from(list.keys()).filter((x) => !mine.includes(x));
    for (const x of extra) found.set(x, list.get(x)!);
    return { labels: mine.concat(extra), other: extra.filter((x) => list.get(x)!.other), info };
  };

  const best = async (season: number, mode: LoadMode): Promise<Loaded> => {
    if (mode === 'auto') await settled(s);
    const r = await findSeason(card, d, season, mode === 'again');
    const main = mainOffer(r.found);
    return loaded(season, r.found, (main ? offerLabel(main, prefs()) : '') + noAnswer(r.failed));
  };

  const siblings = (season: number, mode: LoadMode): Loaded | Promise<Loaded> => {
    const info = bindingLabel(b!).replace('автор невідомий · ', '');
    const enough = (list: Map<string, Sibling>) => !auto || Array.from(list.keys()).some((x) => !own.includes(x));
    const cached = mode === 'again' ? null : cachedSiblings(prog!, b!);
    if (cached) return enough(cached) ? loaded(season, cached, info) : best(season, mode);
    return (async () => {
      if (mode !== 'again' && Date.now() - (failedAt.get(card.id) || 0) < 10 * 60000) throw new Error('failed recently');
      let list: Map<string, Sibling>;
      try {
        list = await findSiblings(prog!, b!, d);
        failedAt.delete(card.id);
      } catch (e) {
        failedAt.set(card.id, Date.now());
        throw e;
      }
      if (enough(list)) return loaded(season, list, info);
      await new Promise((r) => setTimeout(r, 6000)); // jac.red: no back-to-back searches
      return best(season, mode);
    })();
  };

  return episodesEl({
    labels: own.filter((x) => !seasons.includes(parseEp(x)?.s || 0)),
    watched,
    last: prog?.label || '',
    info: prog?.rel ? bindingLabel({ ...bindingOf(prog.rel), any: false }).replace('автор невідомий · ', '') : '',
    play: async (label) => {
      if (prog && own.includes(label)) {
        return openFiles(card, prog.torrent, prog.hash, prog.link, { rel: prog.rel, target: label });
      }
      const x = found.get(label);
      if (!x) return;
      await playOffer(s, card, label, x.offer);
      if (current() === s) s.onShow?.(); // a dead release was skipped: choose again
    },
    more: {
      seasons,
      start,
      load: (season, mode) => (season === siblingSeason ? siblings(season, mode) : best(season, mode)),
    },
    onFocusLost: () => focusFirst(s.el),
  });
}

function followLabel(c: Card) {
  return getFollow(c) ? '🔔 Стежу' : '🔔 Стежити';
}

function favLabel(c: Card) {
  return isFavorite(c) ? '★ У закладках' : '☆ В закладки';
}

const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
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
