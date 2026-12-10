import { log } from '../log';
import { t } from '../i18n';
type Child = Node | string | number | null | undefined | false;
type Props = Record<string, any> | null;

/**
 * Tiny element factory. Special props:
 *  - `f: true`  → element is focusable by remote (class "f" + tabindex)
 *  - `on*`      → event listeners
 *  - `class`, `style`, `html`
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'f') {
        el.classList.add('f');
        el.tabIndex = 0;
      } else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'style') el.setAttribute('style', v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') (el as any)[k] = v;
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: HTMLElement, children: (Child | Child[])[]) {
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

let toastTimer = 0;
export function toast(text: string, ms = 3000) {
  log('info', 'toast:', text);
  const t = document.getElementById('toast')!;
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), ms);
}

export function loader(text = t('Завантаження…')) {
  return h('div', { class: 'loader' }, h('div', { class: 'spinner' }), h('div', null, text));
}

export function errorBox(e: unknown, retry?: () => void) {
  const msg = e instanceof Error ? e.message : String(e);
  return h(
    'div',
    { class: 'error' },
    h('div', null, msg),
    retry && h('button', { f: true, class: 'btn', onclick: retry }, t('Спробувати ще')),
  );
}

export function formatSize(bytes: number) {
  if (!bytes) return '';
  const u = [t('Б'), t('КБ'), t('МБ'), t('ГБ'), t('ТБ')];
  let i = 0;
  while (bytes >= 1024 && i < u.length - 1) {
    bytes /= 1024;
    i++;
  }
  return bytes.toFixed(i >= 3 ? 2 : 0) + ' ' + u[i];
}
