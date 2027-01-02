import { setPoster, backdrop } from '../proxyImages';
import { h, loader, errorBox, formatSize, toast } from '../ui/dom';
import { rowEl } from '../ui/card';
import { episodesEl, type Loaded, type LoadMode } from '../ui/episodes';
import { showInfo, type ShowInfo } from '../seasons';
import { fixLabel, isAnime, withAnime, type Anime } from '../anime';
import { aniIdOf, animeOf, isAni } from '../api/anilist';
import { epName } from '../episodes';
import { focusEl, focusFirst, lowerRows, move, raiseRows, scrollRowTo } from '../nav';
import { img, cards, related as relatedTitles } from '../api/tmdb';
import { details } from '../api/title';
import { isFavorite, toggleFavorite, getPosition, getProgress, moveTitle, plain, watchedEpisodes, watchKey, type Card, type Progress } from '../store';
import { contentReady, current, type Screen } from '../router';
import { pushFlying } from '../ui/fly';
import { openTorrents } from './torrents';
import { playOffer, openRelease, openTorrent, type Torrent } from './open';
import { isTicked, toggleTick } from '../ticks';
import { onHold } from '../input';
import { askChoice } from '../ui/modal';
import { isDesktop } from '../platforms';
import { isRemote, isTouch } from '../platforms/detect';
import { readyLabel, openFollowSettings } from './updates';
import { cannotFollow, getFollow, startFollowing, statusOf } from '../follows';
import { bindingLabel, bindingOf, parseEp, type Ep, type Offer } from '../releases';
import { cachedSiblings, findSiblings, siblingBinding, type Sibling } from '../siblings';
import { mainOffer, offerLabel, type Picked } from '../autopick';
import { afterYear, cinemaCopy } from '../copies';
import { episodeToPlay, longDate, ukDate, type Next } from '../next';
import { autoPickOn, findMovie, findSeason, prefs, skipCount, skipPick, until } from '../picks';
import { clock } from '../resume';
import { canResume } from '../platform';
import { t } from '../i18n';
import { pad } from '../core/pad';

export function openDetails(c: Card, resume = false) {
  const el = h('div', { class: 'details' });
  // from the posters below Back goes up to the page first, the same as "up"
  const s: Screen = { el, onBack: () => !!el.querySelector('.in-rows') && move(el, 'up') };
  el.appendChild(loader());
  load(s, c, resume, pushFlying(s));
}

async function load(s: Screen, c: Card, resume = false, landing?: Promise<string>) {
  if (!s.el.isConnected) return;
  s.destroy?.(); // invalidate an earlier render, including its pending requests
  let closed = false;
  let unsubscribe: (() => void) | undefined;
  s.destroy = () => {
    closed = true;
    unsubscribe?.();
  };
  let d: any;
  let anime: Anime | null = null;
  try {
    d = await details(c.type, c.id);
    if (closed) return;
    const ani = isAnime(d) ? await toAniList(c, d, () => closed) : null;
    if (closed) return;
    if (ani) {
      load(s, ani, resume, landing);
      return;
    }
    // English name and seasons; a slow answer must not hold the page
    anime = await Promise.race([animeOf(c, d), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
    if (closed) return;
    if (!isAni(c)) d = withAnime(d, anime);
  } catch (e) {
    if (closed) return;
    s.el.innerHTML = '';
    s.el.appendChild(errorBox(e, () => load(s, c)));
    contentReady(s);
    return;
  }
  const flown = await landing; // the poster of the card, already in its place
  if (closed) return;
  // refresh card with full data (poster may be missing in some lists)
  const base = plain(c); // the history row's episode note is display-only
  // AniList: whatever season was opened, everything is stored under the whole show
  const card: Card = d.card ? { ...d.card } : { ...base, title: d.title || d.name || c.title, poster: d.poster_path || c.poster, vote: d.vote_average || c.vote };

  const genres = (d.genres || []).map((g: any) => g.name).join(', ');
  const meta: string[] = [];
  if (card.year) meta.push(card.year);
  if (c.type === 'movie' && d.runtime) meta.push(t('{0} год {1} хв', Math.floor(d.runtime / 60), d.runtime % 60));
  if (c.type === 'tv' && d.number_of_seasons) meta.push(t('Сезонів: {0}, серій: {1}', d.number_of_seasons, d.number_of_episodes || '?'));
  if (d.production_countries?.length) meta.push(d.production_countries.map((x: any) => x.iso_3166_1).join(', '));
  const cast = (d.credits?.cast || []).slice(0, 8).map((p: any) => p.name).join(', ');
  const director = (d.credits?.crew || []).find((p: any) => p.job === 'Director')?.name || (d.created_by || [])[0]?.name;

  const favBtn = h('button', { f: true, class: 'btn icon', 'data-b': 'fav' });
  iconLabel(favBtn, favLabel(card), isFavorite(card));
  favBtn.onclick = () => {
    const on = toggleFavorite(card);
    iconLabel(favBtn, favLabel(card), on);
    toast(on ? t('Додано в закладки') : t('Прибрано з закладок'));
  };

  let starting = false;
  const recs: Card[] = d.recs || cards(d.recommendations?.results, c.type);
  // labels saved by TMDB's numbers: "S01E29" is S02E01 on AniList
  const fix = (label: string) => fixLabel(anime, label);
  const stored = getProgress(card);
  const prog = stored && { ...stored, label: fix(stored.label), ...(stored.eps ? { eps: stored.eps.map(fix) } : {}) };
  const seen = () => watchedEpisodes(card).map(fix);
  const film = c.type === 'movie';
  const autoMovie = c.type === 'movie' && !prog && !!card.id && !!card.year && autoPickOn();
  const pickNote = h('div', { class: 'pick-note muted' });
  const followBtn =
    getFollow(card) || !cannotFollow(card, d)
      ? h(
          'button',
          {
            f: true,
            class: 'btn icon',
            'data-b': 'follow',
            onclick: async () => {
              if (getFollow(card)) return openFollowSettings(card);
              if (starting) return;
              starting = true;
              try {
                const f = await startFollowing(card, d);
                toast(
                  f.binding
                    ? t('Стежу: ') + bindingLabel(f.binding)
                    : t('Стежу. Увімкни серію з потрібної роздачі — запам’ятаю її автора'),
                  5000,
                );
              } finally {
                starting = false;
              }
              relabel();
            },
          },
        )
      : null;
  // following may start a moment after the player is closed
  const relabel = () => void (followBtn && iconLabel(followBtn, followLabel(card), !!getFollow(card)));
  relabel();
  if (followBtn) {
    document.addEventListener('lumo:follows', relabel);
    unsubscribe = () => document.removeEventListener('lumo:follows', relabel);
  }
  /** Where an episode (null = the film) was stopped. Positions are kept by the labels of today's numbering. */
  const placeOf = (label: string | null) => (canResume() ? getPosition(watchKey(card, label)) : null);
  // back from watching → redraw so "Продовжити" shows the latest episode
  const sig = () => {
    const f = getFollow(card);
    const x = f ? statusOf(f) : null;
    return JSON.stringify([getProgress(card) || null, watchedEpisodes(card), placeOf(prog?.label || null), x && [x.kind, x.ep], isTicked(card, null), skipCount()]);
  };
  let shown = sig();
  s.onShow = () => {
    const now = sig();
    if (now === shown) return;
    shown = now; // it may be called again before the page is redrawn
    load(s, c);
  };

  /** Holding OK: set or remove the tick of an episode, or of the film (null). */
  const tick = (label: string | null) => {
    const on = toggleTick(card, label);
    if (on === null) return;
    toast((on ? t('✓ Переглянуто') : t('Позначку знято')) + (label ? ': ' + epName(label) : ''));
    shown = sig(); // what has changed is redrawn here, the page stays as it is
    drawButtons();
    eps?.refresh();
  };
  // showInfo is null for anime: only the episodes of the user's own torrent there
  const eps = film ? null : episodesBlock(s, card, prog, d, showInfo(d), tick, seen, () => toEpisode());
  /** A show not started yet: the focus goes to its first episode, unless the user has already moved it. */
  const toEpisode = () => {
    if (prog || !eps || isTouch() || current() !== s || s.touched) return;
    const x = eps.el.querySelector<HTMLElement>('.ep-btn.active') || eps.el.querySelector<HTMLElement>('.ep-btn');
    if (x) focusEl(x);
  };
  // its second list of seasons is needed only for those without episode buttons; else «Інша роздача» opens the season chosen
  const bySeason = !!eps && airedSeasons(d).every((n) => eps.seasons.includes(n));
  const tv = film || bySeason ? null : tvInfo(d, card, anime, prog?.label);
  eps?.el.querySelector('.eps-grid')!.setAttribute('data-enter-active', '');
  const buttons = h('div', { class: 'buttons', 'data-enter-active': '' });
  let offered: Offer | null = null; // found for a film
  /** The button «i»: what is not written on the page itself. */
  const about = () => {
    const rel: Partial<Offer> | null = eps ? eps.release() : prog ? { ...prog.rel, title: prog.torrent } : offered;
    const b = rel?.title && rel.trackers ? bindingOf(rel as Offer) : null; // a title played long ago has only the torrent's name
    const found = (eps ? eps.el.querySelector('.eps-info') : pickNote)!.textContent!;
    const note = film ? found : eps?.el.querySelector('.eps-note')?.firstChild?.textContent;
    const next: Next = prog && !film ? episodeToPlay(prog.label, seen(), prog.eps || [], d) : { label: null };
    const last = d.last_episode_to_air;
    const coming = d.next_episode_to_air;
    const ended = !coming && (d.status === 'Ended' || d.status === 'Canceled');
    const block = (label: string, ...rows: any[]) =>
      rows.some(Boolean) && h('div', { class: 'info-block' }, h('div', { class: 'info-label' }, label), rows);
    const row = (label: string, value?: string) => !!value && h('div', { class: 'info-row' }, h('span', null, label), h('div', null, value));
    const tag = (text?: string | false, cls = '') => !!text && h('span', { class: 'info-tag ' + cls }, text);
    const out = (x: any) => x && [epName(`S${pad(x.season_number)}E${pad(x.episode_number)}`), longDate(x.air_date)].filter(Boolean).join(' · ');
    const seeds = rel?.seeders;
    askChoice(card.title, [{ id: 'ok', label: t('Закрити') }], undefined,
      h('div', { class: 'info-body' },
        next.label
          ? block(t('Дивитися далі'), h('div', { class: 'info-next' }, epName(next.label)))
          : !coming && next.note && block(t('Дивитися далі'), h('div', null, next.note)),
        block(
          eps?.season() ? t('Роздача · сезон {0}', eps.season()) : t('Роздача'),
          rel
            ? h('div', { class: 'info-tags' },
                film && tag(cinemaCopy(afterYear(rel.title || '', card.year))),
                tag(rel.quality),
                tag(formatSize(rel.size || 0)),
                // the colour is a hint of how well it will play: under 3 is «low» on the torrents page too
                tag(seeds !== undefined && t('Сіди') + ': ' + seeds, 'info-seeds' + (seeds! < 3 ? ' low' : seeds! < 10 ? ' some' : '')),
              )
            : h('div', null, note || t('Ще не вибрано')),
          row(t('Автор'), b?.authors.join(', ')),
          row(t('Трекери'), b ? b.trackers.slice(0, 3).join(', ') + (b.trackers.length > 3 ? ` +${b.trackers.length - 3}` : '') : ''),
          rel && row(t('Не відповіло'), found.split(t(' · не відповіло: '))[1]),
        ),
        !film && block(t('Вихід серій'), row(t('Остання'), out(last)), row(t('Наступна'), out(coming)), ended && h('div', { class: 'muted' }, t('Серіал завершено'))),
        film && d.release_date && block(t('Прем’єра'), h('div', null, longDate(d.release_date))),
        rel?.title && h('div', { class: 'info-raw' }, rel.title),
        isTouch() && eps && h('div', { class: 'info-raw' }, t('Утримуй серію — ✓')),
      ));
  };
  const seenMark = h('span', { class: 'seen-mark' });
  const movieBtn = autoMovie
    ? onHold(movieButton(s, card, { class: 'btn primary active', 'data-autofocus': '', 'data-b': 'auto' }, pickNote, (o) => (offered = o)), () => tick(null))
    : null;

  let continuePlay: (() => void) | undefined;
  const drawButtons = () => {
    const active = document.activeElement;
    const focused = active && buttons.contains(active) ? active.getAttribute('data-b') : null;
    // what «Продовжити» starts: the last episode if it is not finished, else the next one
    const next: Next = prog && !film ? episodeToPlay(prog.label, seen(), prog.eps || [], d) : { label: null };
    const go = next.label;
    // followed show with a new episode found: its own button, unless it is exactly the next one
    const follow = getFollow(card);
    const st = follow ? statusOf(follow) : null;
    const ready = st?.kind === 'ready' && st.ep !== go ? st : null;
    const main = ready ? 'ready' : prog ? 'prog' : autoMovie ? 'auto' : 'find';
    /** `hold`: what holding OK ticks (null = the film, undefined = nothing) */
    const watchedFilm = film && isTicked(card, null);
    const place = prog && (film || go) ? placeOf(film ? null : go) : null;
    const start = (fresh: boolean) => (go ? playEpisode(s, card, prog!, d, go, fresh) : replay(s, card, prog!, fresh));
    if (prog) continuePlay = () => start(false);
    const button = (id: string, label: string, onclick: () => void, hold?: string | null) => {
      const el = h(
        'button',
        { f: true, class: 'btn' + (main === id ? ' primary active' : ''), 'data-b': id, 'data-autofocus': main === id ? '' : null, onclick },
        label,
      );
      return hold === undefined ? el : onHold(el, () => tick(hold));
    };
    const info = h('button', { f: true, class: 'btn icon', 'data-b': 'info', 'aria-label': t('Інформація'), title: isDesktop ? t('Інформація') : null, onclick: about, html: INFO_ICON });
    const list = [
      isTouch() ? null : info, // a phone has «Continue» on a line of its own, «i» starts the next one
      ready ? button('ready', isRemote() ? '▶ ' + ready.ep : readyLabel(ready), () => playOffer(s, card, ready.ep, ready.offer), ready.ep) : null,
      prog
        ? button(
            'prog',
            watchedFilm ? t('Спочатку') : !prog.label || go ? t('▶ Продовжити') + (go || prog.label ? ' · ' + epName(go || prog.label) : '') + (place ? ' · ' + clock(place.p) : '') : t('↺ Ще раз · ') + epName(prog.label),
            () => start(false),
            film ? null : go || prog.label || undefined,
          )
        : null,
      place ? button('fresh', t('Спочатку'), () => start(true)) : null,
      // elsewhere the episode buttons below do this
      prog && !eps && go && go !== prog.label
        ? button('again', t('↺ Ще раз · ') + epName(prog.label), () => replay(s, card, prog), prog.label)
        : null,
      movieBtn,
      isTouch() ? info : null,
      button('find', prog ? t('Інша роздача') : t('▶ Торренти'), () => openTorrents(card, undefined, bySeason ? { season: eps!.season() } : {}), film && main === 'find' ? null : undefined),
      followBtn,
      favBtn,
    ];
    buttons.innerHTML = '';
    for (const x of list) if (x) buttons.appendChild(x);
    seenMark.textContent = watchedFilm ? t('✓ Переглянуто') : '';
    if (focused === null) return;
    const same = buttons.querySelector<HTMLElement>(`[data-b="${focused}"]`) || buttons.querySelector<HTMLElement>('.f');
    if (same) focusEl(same);
  };
  drawButtons();

  const subtitle = anime && !isAni(card) ? anime.names[0] : card.original;
  const active = document.activeElement;
  const keep = active && s.el.contains(active) ? active.getAttribute('data-ep') : null;
  const rows = h('div', { class: 'details-rows' });
  const drawRows = (related: Card[]) => {
    const ids = related.map((x) => x.id);
    const rest = recs.filter((x) => !ids.includes(x.id));
    if (!related.length && !rest.length) return;
    const title = [related.length && t('Пов’язане'), rest.length && t('Рекомендації')].filter(Boolean).join(' · ');
    const row = rowEl(title, [...related, ...rest]);
    if (related.length && rest.length) {
      const track = row.querySelector('.row-track')!;
      track.insertBefore(h('div', { class: 'row-split' }), track.children[new Set(ids).size]);
    }
    if (flown) row.classList.add('arriving');
    rows.appendChild(row);
  };
  // after the flight the text comes first: the row is not even built until that is there
  const calm = new Promise<void>((r) => (flown ? setTimeout(r, 750) : r()));
  if (!isAni(c)) {
    // the row appears whole, so nothing moves under the focus; a slow answer must not hold the recommendations
    Promise.race([relatedTitles(d), new Promise<Card[]>((r) => setTimeout(() => r([]), 4000))])
      .catch(() => [])
      .then(async (list) => {
        await calm;
        if (!closed) drawRows(list);
      });
  } else if (flown) calm.then(() => closed || drawRows(d.related || []));
  else drawRows(d.related || []);
  const more = !film && h('div', { class: 'details-more' }, eps?.el, tv);
  s.el.innerHTML = '';
  if (flown) {
    s.el.classList.add('landed'); // the rest of the page appears around it, once
    setTimeout(() => s.el.classList.remove('landed'), 800);
  }
  // The posters rise and hide the rest of the page (nav.ts) for the keys and for a mouse on them; a mouse above
  // them or the wheel brings it back. Below them nothing happens: the pointer may be there when they rise.
  // `resting`: the poster that was already under the mouse when the page came (back): only the next one counts.
  let resting: Element | null | undefined;
  // They wait a moment: a mouse that only passes by raises nothing.
  let over: { card: HTMLElement; x: number } | null = null;
  let rising = 0;
  const stay = () => {
    clearTimeout(rising);
    rising = 0;
    over = null;
  };
  // In the middle of the window the posters have left the pointer: what is done below them is meant for them.
  const below = (e: MouseEvent) => !!(e.currentTarget as HTMLElement).closest('.in-rows') && !rows.contains(e.target as Node) && e.clientY > rows.getBoundingClientRect().top;
  const onPress = (e: MouseEvent) => {
    stay();
    if (below(e)) e.preventDefault(); // the poster keeps the focus: Back returns to it
  };
  const onClick = (e: MouseEvent) => {
    const card = below(e) && rows.querySelector<HTMLElement>('.card.focused');
    const box = card && card.getBoundingClientRect();
    if (box && e.clientX >= box.left && e.clientX <= box.right) card.click();
  };
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
      const row = below(e) && rows.querySelector<HTMLElement>('.row-scroll');
      if (row) scrollRowTo(row, row.scrollLeft + e.deltaX, false);
      return;
    }
    stay();
    lowerRows(e.currentTarget as HTMLElement);
    resting = undefined;
  };
  const onMouse = (e: MouseEvent) => {
    if (e.buttons) return stay(); // a row being dragged
    if (!e.movementX && !e.movementY) return; // a page moving under the mouse
    const page = e.currentTarget as HTMLElement;
    if (page.classList.contains('in-rows')) {
      resting = undefined;
      if (e.clientY >= rows.getBoundingClientRect().top) return;
      lowerRows(page);
    }
    const poster = (e.target as HTMLElement).closest<HTMLElement>('.details-rows .card');
    if (resting === undefined) resting = poster;
    if (!poster || poster === resting) stay();
    if (poster === resting) return;
    resting = null;
    if (!poster || !isDesktop) return;
    over = { card: poster, x: e.clientX };
    rising ||= window.setTimeout(() => {
      if (over?.card.isConnected && current() === s && !page.classList.contains('in-rows')) raiseRows(page, rows, over);
      stay();
    }, 120);
  };
  s.el.appendChild(
    h(
      'div',
      { class: 'details-scroll', onwheel: onWheel, onmousemove: onMouse, onmousedown: onPress, onclick: onClick },
      backdrop(img(d.backdrop_path, 'w1280')),
      h(
        'div',
        { class: 'details-head wide' + (film ? ' film' : '') },
        h(
          'div',
          { class: 'details-poster', style: flown ? `background: center / cover url("${flown}")` : null },
          card.poster ? setPoster(h('img', { alt: '' }), img(card.poster, 'w500')) : h('div', { class: 'noposter' }, card.title),
        ),
        h(
          'div',
          { class: 'details-info' },
          h('h1', null, card.title),
          subtitle && subtitle !== card.title ? h('div', { class: 'original' }, subtitle) : null,
          h(
            'div',
            { class: 'meta' },
            card.vote ? h('span', { class: 'vote-big' }, '★ ' + card.vote.toFixed(1)) : null,
            meta.join(' · '),
            seenMark,
          ),
          genres ? h('div', { class: 'genres' }, genres) : null,
          h('p', { class: 'overview' }, d.overview || t('Опису немає.')),
          d.studio ? h('div', { class: 'credits' }, h('b', null, t('Студія: ')), d.studio) : null,
          director ? h('div', { class: 'credits' }, h('b', null, t('Режисер: ')), director) : null,
          cast ? h('div', { class: 'credits' }, h('b', null, t('У ролях: ')), cast) : null,
          buttons,
          isTouch() && more, // under the buttons; elsewhere across the whole screen, under the poster and the text
        ),
        !isTouch() && more,
      ),
      rows,
    ),
  );
  eps?.reveal();
  contentReady(s);
  toEpisode();
  // back from an episode → stay on its button
  const same = keep && current() === s ? s.el.querySelector<HTMLElement>(`[data-ep="${keep}"]`) : null;
  if (same) focusEl(same);
  if (resume && current() === s && !s.touched) continuePlay?.();
}

/** An anime from TMDB (an old bookmark…) → its AniList card, with everything stored for it. */
async function toAniList(c: Card, d: any, closed: () => boolean): Promise<Card | null> {
  const id = await aniIdOf(c, d);
  if (!id || closed()) return null;
  try {
    const x = await details(c.type, id);
    if (closed()) return null;
    const card: Card = x.card;
    if (card.type !== c.type) return null;
    // "S01E29" by TMDB → S02E01; and a TMDB title may begin with a later season
    const tmdb = (d.seasons || [])
      .filter((y: any) => y.season_number > 0 && y.episode_count > 0)
      .map((y: any): [number, number] => [y.season_number, y.episode_count]);
    const a: Anime = { ...x.anime, ...(tmdb.length > x.anime.seasons.length ? { tmdb } : {}) };
    const shift = Math.max(0, (x.entry || 1) - 1);
    moveTitle(c, card, (label) => {
      const ep = parseEp(label);
      return ep && ep.s && shift ? fixLabel(a, `S${pad(ep.s + shift)}E${pad(ep.e)}`) : fixLabel(a, label);
    });
    return card;
  } catch {
    return null; // AniList doesn't answer: TMDB's page
  }
}

const torrentOf = (p: Progress): Torrent => ({ title: p.torrent, hash: p.hash, link: p.link || '' });

/** What was played last, once more. */
function replay(s: Screen, card: Card, prog: Progress, fresh = false) {
  const what = prog.label ? { target: prog.label, exact: true } : card.type === 'movie' ? { file: prog.file } : {};
  return openTorrent(s, card, torrentOf(prog), { rel: prog.rel, fresh, ...what });
}

/**
 * Start an episode with one press: from the user's own torrent, else what following has found,
 * else by the same author, else the release that suits best; else the list of torrents.
 */
async function playEpisode(s: Screen, card: Card, prog: Progress, d: any, label: string, fresh = false) {
  if (s.busy) return;
  const own = prog.eps || [];
  if (label === prog.label) return replay(s, card, prog, fresh);
  if (own.includes(label)) return openTorrent(s, card, torrentOf(prog), { rel: prog.rel, target: label, fresh });

  const start = async (offer: Offer) => {
    await playOffer(s, card, label, offer, fresh);
    if (current() === s) s.onShow?.(); // a dead release was skipped: choose again
  };
  const follow = getFollow(card);
  const st = follow ? statusOf(follow) : null;
  if (st?.kind === 'ready' && st.ep === label) return start(st.offer);

  let offer: Offer | null = null;
  // showInfo is null only for anime that AniList couldn't be asked about
  if (showInfo(d)) {
    s.busy = true;
    const overlay = h('div', { class: 'overlay' }, loader(t('Шукаю {0}…', label)));
    s.el.appendChild(overlay);
    try {
      offer = await findEpisode(card, prog, d, label);
    } finally {
      overlay.remove();
      s.busy = false;
    }
    if (current() !== s) return; // Back was pressed
    if (offer) return start(offer);
    toast(t('{0}: не знайшов підходящої роздачі', label), 4000);
  }
  if (isAni(card) || isAnime(d)) openTorrents(card, undefined, { episode: label });
  else openTorrents(card, `${card.original || card.title} ${label}`);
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
function settled(s: Screen, ready = () => true): Promise<void> {
  return until(() => current() === s && ready(), () => !s.el.isConnected, 700);
}

const noAnswer = (failed: string[]) => (failed.length ? t(' · не відповіло: ') + failed.join(', ') : '');

/** Film: one button that is there from the start, so nothing takes the focus away later. */
function movieButton(s: Screen, card: Card, attrs: Record<string, any>, note: HTMLElement, onOffer: (o: Offer | null) => void): HTMLElement {
  let state: 'search' | 'found' | 'none' | 'failed' = 'search';
  let offer: Offer | null = null;
  const btn = h('button', { f: true, ...attrs }, t('Шукаю роздачу…'));
  const search = async (again: boolean) => {
    state = 'search';
    btn.textContent = t('Шукаю роздачу…');
    note.textContent = '';
    onOffer(null);
    try {
      const r = await findMovie(card, again, again ? undefined : (ready) => settled(s, ready));
      offer = r.offer;
      state = offer ? 'found' : 'none';
      onOffer(offer);
      btn.textContent = offer ? [t('▶ Дивитися'), cinemaCopy(afterYear(offer.title, card.year))].filter(Boolean).join(' · ') : t('Підходящої роздачі немає');
      note.textContent = (offer ? `${offerLabel(offer, prefs())} · ${formatSize(offer.size)}` : '') + noAnswer(r.failed);
    } catch (e) {
      state = 'failed'; // already in the journal
      btn.textContent = t('⟳ Пошук не вдався');
      note.textContent = (e as Error).message;
    }
  };
  btn.onclick = async () => {
    if (state === 'search') return toast(t('Ще шукаю роздачу…'));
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
function episodesBlock(
  s: Screen,
  card: Card,
  prog: Progress | undefined,
  d: any,
  /** null (anime): only what is in the user's own torrent */
  show: ShowInfo | null,
  tick: (label: string) => void,
  seen: () => string[],
  onFound: () => void,
) {
  const auto = !!show && autoPickOn();
  const own = Array.from(new Set(prog?.eps || []));
  const ownIn = (season: number) => own.filter((x) => parseEp(x)?.s === season);
  const last = parseEp(prog?.label || '');
  const watched = seen();

  const b = prog ? siblingBinding(prog) : null;
  const siblingSeason = show && own.length === 1 && last && b ? last.s : 0;
  const all = Array.from(show ? show.seasons.keys() : []).sort((x, y) => x - y);
  // a single-episode torrent does not fill its season
  const seasons = auto ? all.filter((n) => own.length < 2 || !ownIn(n).length) : [];
  if (siblingSeason && !seasons.includes(siblingSeason)) seasons.push(siblingSeason);

  // where to go on: the season being watched, or the next one if that was its last episode
  let at: Ep | null = last;
  if (!at)
    for (const x of watched.map(parseEp)) if (x && (!at || x.s > at.s || (x.s === at.s && x.e > at.e))) at = x;
  const finished =
    !!at && at.e >= (show?.seasons.get(at.s) || Infinity) && watched.includes(`S${pad(at.s)}E${pad(at.e)}`);
  const start = !at ? (all.includes(d.entry) ? d.entry : all[0]) : finished && seasons.includes(at.s + 1) ? at.s + 1 : at.s;

  const found = new Map<string, Picked | Sibling>();
  const loaded = (season: number, list: Map<string, Picked | Sibling>, info: string): Loaded => {
    const mine = ownIn(season);
    const extra = Array.from(list.keys()).filter((x) => !mine.includes(x));
    for (const x of extra) found.set(x, list.get(x)!);
    return { labels: mine.concat(extra), other: extra.filter((x) => list.get(x)!.other), info };
  };

  const best = async (season: number, mode: LoadMode): Promise<Loaded> => {
    if (mode === 'auto') await settled(s);
    const r = await findSeason(card, d, season, mode === 'again', mode === 'auto' ? (ready) => settled(s, ready) : undefined);
    const main = mainOffer(r.found);
    return loaded(season, r.found, (main ? offerLabel(main, prefs()) : '') + noAnswer(r.failed));
  };

  const siblings = (season: number, mode: LoadMode): Loaded | Promise<Loaded> => {
    const info = bindingLabel(b!).replace(t('автор невідомий · '), '');
    const enough = (list: Map<string, Sibling>) => !auto || Array.from(list.keys()).some((x) => !own.includes(x));
    const cached = mode === 'again' ? null : cachedSiblings(prog!, b!);
    if (cached) return enough(cached) ? loaded(season, cached, info) : best(season, mode);
    return (async () => {
      if (mode !== 'again' && Date.now() - (failedAt.get(card.id) || 0) < 10 * 60000) throw new Error(); // the reason was shown then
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

  const block = episodesEl({
    onFound,
    labels: own.filter((x) => !seasons.includes(parseEp(x)?.s || 0)),
    watched: seen,
    part: (label) => {
      const x = canResume() ? getPosition(watchKey(card, label)) : null;
      return x && x.d ? Math.min(1, x.p / x.d) : 0;
    },
    tick,
    last: prog?.label || '',
    info: prog?.rel ? bindingLabel({ ...bindingOf(prog.rel), any: false }).replace(t('автор невідомий · '), '') : '',
    play: async (label) => {
      if (prog && own.includes(label)) {
        return openTorrent(s, card, torrentOf(prog), { rel: prog.rel, target: label });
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
  return block && {
    ...block,
    /** what the open season is played from: by the episode to watch, else by its first one */
    release: (): Partial<Offer> | null => {
      const label = (block.el.querySelector('.ep-btn.now') || block.el.querySelector('.ep-btn'))?.getAttribute('data-ep');
      if (!label) return null;
      return prog && own.includes(label) ? { ...prog.rel, title: prog.torrent } : found.get(label)?.offer || null;
    },
  };
}

function followLabel(c: Card) {
  return getFollow(c) ? t('🔔 Стежу') : t('🔔 Стежити');
}

function favLabel(c: Card) {
  return isFavorite(c) ? t('★ У закладках') : t('☆ В закладки');
}

const INFO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7v.01"/></svg>';

/** «☆ В закладки»: only the icon is shown; a mouse gets the words as a tooltip. */
function iconLabel(btn: HTMLElement, label: string, on: boolean) {
  const [icon, ...words] = label.split(' ');
  btn.innerHTML = '';
  btn.appendChild(document.createTextNode(icon));
  btn.appendChild(h('span', { class: 'words' }, ' ' + words.join(' ')));
  btn.setAttribute('aria-label', words.join(' '));
  if (isDesktop) btn.title = words.join(' ');
  btn.classList.toggle('on', on);
}

const realSeasons = (d: any): any[] => (d.seasons || []).filter((x: any) => x.season_number > 0 && x.episode_count > 0);

/** Without those only announced: there is nothing to search for yet. */
const airedSeasons = (d: any): number[] =>
  realSeasons(d).map((x) => x.season_number).filter((n) => n <= (d.last_episode_to_air?.season_number ?? Infinity));

/** One chip per season → torrent search "Show S03". */
function tvInfo(d: any, card: Card, anime: Anime | null, watchingLabel: string | undefined): HTMLElement | null {
  const seasons = realSeasons(d);
  if (!seasons.length) return null;
  const current = watchingLabel ? +(/^S(\d+)/.exec(watchingLabel)?.[1] || 0) : 0;
  return h(
    'div',
    { class: 'tv-info' },
    h('div', { class: 'field-label' }, t('Сезони — пошук роздачі сезону')),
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
            onclick: () => openTorrents(card, anime ? undefined : `${card.original || card.title} S${pad(x.season_number)}`, { season: x.season_number }),
          },
          t('Сезон {0} · {1} сер.', x.season_number, x.episode_count),
        ),
      ),
    ),
  );
}
