import { player } from '../player';
import { h } from './dom';
import { t } from '../i18n';
import { img } from '../api/tmdb';
import { details } from '../api/title';
import { routeProxy } from '../proxy';
import { imageUrl } from '../proxyImages';
import { get, type TsTorrent } from '../api/torrserver';
import { type Card } from '../store';
import type { Screen } from '../router';

export const embeddedPlayer = player.embedded;

export function buffering(s: Screen, card: Card, text: string, cancel: () => void) {
  const art = h('div', { class: 'buffer-art' });
  const existing = s.el.querySelector<HTMLElement>('.backdrop')?.style.backgroundImage;
  if (existing) art.style.backgroundImage = existing;
  else {
    const load = async () => {
      let path = null;
      if (card.id) path = (await details(card.type, card.id).catch(() => null))?.backdrop_path;
      const url = img(path || card.poster, path ? 'w1280' : 'w500');
      if (url && art.isConnected) art.style.backgroundImage = 'url(' + JSON.stringify(await imageUrl(url)) + ')';
    };
    queueMicrotask(() => void load().catch(() => {}));
  }
  const status = h('div', { role: 'status', class: 'buffer-status' }, text);
  const line = h('div', { class: 'buffer-line' });
  const fill = h('i', null);
  const stats = h('div', { class: 'buffer-stats' });
  const el = h('div', { class: 'overlay buffer-screen' }, art,
    h('button', { class: 'buffer-back', title: t('Назад (Esc)'), onclick: cancel }, '←'),
    h('div', { class: 'buffer-copy' },
      h('div', { class: 'buffer-title' }, card.title), line,
      h('div', { class: 'buffer-track' }, fill), status, stats));
  let timer: number | undefined;
  let generation = 0;
  function showStats(tor: TsTorrent) {
    const speed = tor.download_speed;
    const peers = tor.active_peers;
    stats.textContent = [
      typeof speed === 'number' && speed >= 0 ? t('↓ {0} МБ/с', (speed / 1048576).toFixed(1)) : '',
      typeof peers === 'number' && peers >= 0 ? t('Пірів · {0}', peers) : '',
    ].filter(Boolean).join('     ');
  }
  return {
    el, showStats,
    artwork() {
      const css = art.style.backgroundImage;
      // A quick resume can reach the player before the title details arrive.
      if (!css && !routeProxy('catalog')) return img(card.poster, 'w500');
      return css.match(/^url\(["']?(.+?)["']?\)$/)?.[1] || '';
    },
    /** under the title: which episode it is */
    subtitle(label: string) { line.textContent = label; },
    say(label: string) { status.textContent = label; },
    watch(hash: string) {
      const current = ++generation;
      const refresh = async () => {
        if (!el.isConnected) return;
        const tor = await get(hash).catch(() => null);
        if (generation !== current || !el.isConnected) return;
        if (tor) showStats(tor);
        else stats.textContent = '';
        timer = window.setTimeout(refresh, 2000);
      };
      timer = window.setTimeout(refresh, 1000);
    },
    percent(n: number) {
      const known = n >= 0 && n < 100;
      fill.style.width = known ? n + '%' : '';
      fill.classList.toggle('measured', known);
      status.textContent = known ? t('Буферизація · {0}%', n) : t('Буферизація…');
    },
    remove() { generation++; clearTimeout(timer); el.remove(); },
  };
}
