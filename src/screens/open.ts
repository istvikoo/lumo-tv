import { h, loader, toast } from '../ui/dom';
import * as ts from '../api/torrserver';
import { img } from '../api/tmdb';
import { current, type Screen } from '../router';
import type { Card } from '../store';
import { trimRelease, type Release } from '../releases';
import { openFiles, type OpenOptions } from './files';

/** Add a found release to TorrServer and open its files. false = it could not be added. */
export async function openRelease(s: Screen, card: Card, r: Release, opts: OpenOptions = {}): Promise<boolean> {
  if (s.busy) return true;
  s.busy = true;
  const overlay = h('div', { class: 'overlay' }, loader('Додаю в TorrServer…'));
  s.el.appendChild(overlay);
  try {
    const t = await ts.add(r.link, card.title, img(card.poster, 'w342'));
    // user may have pressed Back
    if (current() === s) openFiles(card, r.title, t.hash, r.link, { rel: trimRelease(r), ...opts });
    return true;
  } catch (e: any) {
    if (current() === s) toast(e?.message || String(e), 5000);
    return false;
  } finally {
    overlay.remove();
    s.busy = false;
  }
}
