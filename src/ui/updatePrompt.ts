import { t } from '../i18n';
import { grabKeys, keysTaken } from '../input';
import { focusEl, restEl, focusFirst } from '../nav';
import { isDesktop } from '../platform';
import { isPlaying } from '../playback';
import { current } from '../router';
import { autoCheck, canUpdate, installUpdate, lastCheck, prepareUpdate, silent, UPDATE_INTERVAL, type Release } from '../update';
import { h } from './dom';

let started = false;
let lastShown = 0;
const reminder = 3 * 60 * 60 * 1000;

export function startUpdates() {
  if (!canUpdate || started) return;
  started = true;
  if (silent) setInterval(() => { if (ready && !occupied()) silent!.installIdle(); }, 60 * 1000);
  void remindUpdate();
}

const occupied = () => isPlaying() || current()?.busy || keysTaken() || !!document.querySelector('.modal-overlay, input:focus, textarea:focus');

/** Mac: the update is downloaded and waits for Lumo to quit. */
let ready = false;
let timer: ReturnType<typeof setTimeout> | undefined;

async function refresh() {
  const rel = await autoCheck();
  clearTimeout(timer);
  const remaining = lastCheck() + UPDATE_INTERVAL - Date.now();
  timer = setTimeout(() => {
    if (silent || !document.hidden) void refresh();
  }, remaining > 0 ? Math.min(remaining, UPDATE_INTERVAL) : UPDATE_INTERVAL);
  // the download would compete with a film
  if (rel && silent && !isPlaying()) ready = await prepareUpdate(rel);
  return rel;
}

export async function remindUpdate() {
  if (!started) return;
  const rel = await refresh();
  if (!rel || ready || document.hidden || Date.now() - lastShown < reminder) return;
  if (occupied()) return;
  lastShown = Date.now();
  showPrompt(rel);
}

function showPrompt(rel: Release) {
  const prev = document.activeElement as HTMLElement | null;
  const app = document.getElementById('app')!;
  let busy = false;
  function close() {
    grabKeys(null);
    overlay.remove();
    app.removeAttribute('inert');
    if (prev?.isConnected && prev !== document.body) restEl(prev);
    else if (current()) focusFirst(current()!.el);
  }

  const status = h('div', { role: 'status' });
  const install = h('button', { f: true, class: 'btn primary', onclick: async () => {
    if (busy) return;
    busy = true;
    buttons.hidden = true;
    status.textContent = t('Завантажую…');
    try {
      await installUpdate(rel, (pct) => { status.textContent = t('Завантажую… {0}%', pct); });
      if (isDesktop) status.textContent = t('Перезапускаю…');
      else close();
    } catch (e: any) {
      status.textContent = '✗ ' + (e?.message || e);
      busy = false;
      buttons.hidden = false;
      focusEl(install);
    }
  } }, t('Оновити зараз'));
  const later = h('button', { f: true, class: 'btn', onclick: close }, t('Пізніше'));
  const buttons = h('div', { class: 'modal-buttons' }, install, later);
  const notes = h('div', { class: 'update-notes' }, rel.notes.replace(/^[-*]\s+/gm, '• '));
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'update-title' },
    h('div', { class: 'modal-title', id: 'update-title' }, t('Доступна версія {0}', rel.version)),
    h('div', { class: 'modal-label' }, 'Lumo ' + __APP_VERSION__ + ' → ' + rel.version),
    rel.notes && h('strong', null, t('Що нового')), notes, status, buttons);
  const overlay = h('div', { class: 'modal-overlay update-prompt' }, box);
  app.setAttribute('inert', '');
  document.body.appendChild(overlay);
  grabKeys((key) => {
    if (busy) return;
    if (key === 'back') close();
    else if (key === 'ok') {
      if (buttons.contains(document.activeElement)) (document.activeElement as HTMLElement).click();
    } else if (key === 'up' || key === 'down') {
      notes.scrollTop += (key === 'up' ? -1 : 1) * notes.clientHeight * 0.8;
    } else focusEl(key === 'left' ? install : later);
  });
  focusEl(install);
}
