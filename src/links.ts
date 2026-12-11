// Support addresses and project links (0.31.0): docs/links.json on GitHub Pages, so they change without a release.
// Read at most once a day; the last answer is kept; the list below is used before the first answer / offline.
import { request } from './api/http';
import { read, write } from './store';

export interface SupportWay {
  id: string;
  name: string;
  address: string;
  /** wallet URI prefix for the QR: bitcoin: / ethereum: */
  uri: string;
}
export interface Links {
  support: SupportWay[];
  github: string;
  forum: string;
}

const URL_ = 'https://istvikoo.github.io/lumo-tv/links.json';
const KEY = 'links';
const DAY = 24 * 3600 * 1000;

const BUILT_IN: Links = {
  support: [
    { id: 'btc', name: 'Bitcoin', address: 'bc1pkywney5av6fwwg6yeswypk3xkuuaa37ky775ktyy36cmlt0safeqw9n6zr', uri: 'bitcoin:' },
    { id: 'eth', name: 'Ethereum (EVM)', address: '0x01a5538e7da3e1377eb9177a8a4fcab77021686e', uri: 'ethereum:' },
  ],
  github: 'https://github.com/istvikoo/lumo-tv',
  forum: '',
};

const valid = (l: any): l is Links =>
  !!l && Array.isArray(l.support) && l.support.every((s: any) => s && typeof s.address === 'string' && typeof s.name === 'string');

/** What to show now. */
export function links(): Links {
  const c = read<{ at: number; data: Links } | null>(KEY, null);
  return c && valid(c.data) ? c.data : BUILT_IN;
}

/** Ask GitHub Pages for the newest (no more than daily); resolves to what to show. */
export async function refreshLinks(force = false): Promise<Links> {
  const c = read<{ at: number; data: Links } | null>(KEY, null);
  if (!force && c && Date.now() - c.at < DAY) return links();
  try {
    const data = await request<Links>(URL_ + '?t=' + Date.now(), { timeout: 8000 });
    if (valid(data)) write(KEY, { at: Date.now(), data });
  } catch {
    /* offline: the kept or built-in list */
  }
  return links();
}

/** The text a wallet understands in a QR (bitcoin:bc1…, ethereum:0x…). */
export const walletUri = (s: SupportWay) => (s.uri || '') + s.address;

/** Put text on the clipboard; Android WebView may lack the async API, so the old way too. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
