import { t } from '../i18n';
import { isWindows } from '../platforms';
import { scrollRowTo, stopRowGlide } from '../nav';
import { h } from './dom';

/** Arrows, dragging and Shift+wheel for a row on Windows and macOS. */
export function installDesktopRow(section: HTMLElement, scroller: HTMLElement, track: HTMLElement) {
  section.classList.add('win-row');
  let drag: { id: number; x: number; left: number; last: number; time: number; speed: number } | undefined;
  let moved = false;
  const max = () => Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const stride = () => {
    const first = track.firstElementChild;
    if (!first) return scroller.clientWidth;
    // Fractional rem widths accumulate over long rows. Ignore the focus transform.
    const style = getComputedStyle(first);
    return parseFloat(style.width) + parseFloat(style.marginRight);
  };
  function snap(left: number) {
    const step = stride();
    if (!step) return;
    const end = max();
    const aligned = Math.max(0, Math.round(left / step) * step);
    const target = Math.abs(left - end) < Math.abs(left - aligned) ? end : Math.min(end, aligned);
    scrollRowTo(scroller, target, true);
  }
  function arrow(direction: -1 | 1) {
    return h('button', {
      class: 'win-row-arrow ' + (direction < 0 ? 'win-row-prev' : 'win-row-next'),
      'aria-label': direction < 0 ? t('Прокрутити ліворуч') : t('Прокрутити праворуч'),
      tabIndex: -1,
      hidden: true,
      onmousedown: (e: MouseEvent) => e.preventDefault(),
      onclick: () => {
        const step = stride();
        const available = scroller.clientWidth - parseFloat(getComputedStyle(scroller).paddingLeft);
        const count = Math.max(1, Math.floor(available / step) - 1);
        snap(scroller.scrollLeft + direction * count * step);
      },
    });
  }
  const prev = arrow(-1);
  const next = arrow(1);
  section.append(prev, next);
  function edges() {
    prev.hidden = scroller.scrollLeft <= 1;
    next.hidden = scroller.scrollLeft >= max() - 1;
  }
  function layout() {
    const poster = track.querySelector<HTMLElement>('.poster');
    if (poster) {
      const top = scroller.offsetTop + track.offsetTop + poster.offsetTop;
      prev.style.top = next.style.top = top + 'px';
      prev.style.height = next.style.height = poster.offsetHeight + 'px';
    }
    edges();
  }
  new ResizeObserver(layout).observe(section);
  new MutationObserver(layout).observe(track, { childList: true });
  scroller.addEventListener('scroll', edges, { passive: true });

  function windowsWheel(e: WheelEvent) {
    // Chromium can already translate Shift+wheel into a horizontal delta.
    if (!e.shiftKey || e.ctrlKey || !max()) return;
    const delta = e.deltaX || e.deltaY;
    if (!delta) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientWidth : 1;
    scrollRowTo(scroller, scroller.scrollLeft + delta * unit, false);
  }

  /**
   * macOS scrolls the row itself for a trackpad, a Magic Mouse and Shift+wheel (the system turns
   * it into deltaX), with its own inertia and direction. Step in only where it would not.
   */
  function macWheel(e: WheelEvent) {
    if (e.ctrlKey) return; // pinch
    if (drag && moved) {
      // a finger sliding over the Magic Mouse while its button is held
      if (e.cancelable) e.preventDefault();
      return;
    }
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (sideways) stopRowGlide(scroller);
    // Not cancelable: this gesture is already being scrolled natively.
    if (!e.cancelable || !max()) return;
    let delta = 0;
    // The arrows lie over the scroller, not in it: nothing scrolls sideways under the pointer there.
    if (sideways) delta = (e.target as Element).closest('.win-row-arrow') ? e.deltaX : 0;
    // Some mouse drivers send Shift+wheel as a plain vertical one.
    else if (e.shiftKey) delta = e.deltaY;
    if (!delta) return;
    e.preventDefault();
    scrollRowTo(scroller, scroller.scrollLeft + delta, false);
  }
  section.addEventListener('wheel', isWindows ? windowsWheel : macWheel, { passive: false });
  scroller.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    moved = false;
    // Control+click is the right button on a Mac.
    if (!max() || (!isWindows && e.ctrlKey)) return;
    scrollRowTo(scroller, scroller.scrollLeft, false);
    // Keep ordinary clicks on the card even if its lazy poster gets replaced.
    const target = (e.target as Element).closest('.card') ?? scroller;
    target.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, left: scroller.scrollLeft, last: e.clientX, time: e.timeStamp, speed: 0 };
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = drag.x - e.clientX;
    if (!moved && Math.abs(dx) <= 6) return;
    moved = true;
    scroller.classList.add('dragging');
    const dt = Math.max(8, e.timeStamp - drag.time);
    drag.speed = (drag.last - e.clientX) / dt;
    drag.last = e.clientX;
    drag.time = e.timeStamp;
    scrollRowTo(scroller, drag.left + dx, false);
  });
  function finish(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return;
    if (moved && e.type === 'pointerup') {
      const speed = e.timeStamp - drag.time < 80 ? drag.speed : 0;
      const limit = scroller.clientWidth * .8;
      snap(scroller.scrollLeft + Math.max(-limit, Math.min(limit, speed * 140)));
    }
    scroller.classList.remove('dragging');
    drag = undefined;
  }
  scroller.addEventListener('pointerup', finish);
  scroller.addEventListener('pointercancel', finish);
  scroller.addEventListener('lostpointercapture', finish);
  scroller.addEventListener('click', (e) => {
    if (!moved || !e.detail) return;
    e.preventDefault();
    e.stopPropagation();
    moved = false;
  }, true);
}
