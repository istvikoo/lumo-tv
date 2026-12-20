import { proxyRequest, routeProxy, type ProxyConfig } from './proxy';

// Only renderers consume these URLs. TorrServer still receives the original URL.
let cachedFor: ProxyConfig | undefined;
const images = new Map<string, Promise<string>>();
let active = 0;
const queue: (() => void)[] = [];
async function download(url: string, proxy: ProxyConfig) {
  if (active >= 4) await new Promise<void>(resolve => queue.push(resolve));
  active++;
  try {
    if (routeProxy('catalog') !== proxy) throw new Error('Route changed');
    const r = await proxyRequest({ url, proxy, image: true, method: 'GET', headers: { Accept: 'image/*' }, timeout: 20000 });
    if (r.status !== 200 || !r.text.startsWith('data:image/')) throw new Error('Image failed');
    return r.text;
  } finally {
    active--;
    queue.shift()?.();
  }
}

export function imageUrl(url: string) {
  const proxy = routeProxy('catalog');
  if (!proxy) return Promise.resolve(url);
  if (proxy !== cachedFor) {
    images.clear();
    cachedFor = proxy;
  }
  const hit = images.get(url);
  if (hit) return hit;
  const job = download(url, proxy).catch(error => {
    if (images.get(url) === job) images.delete(url);
    throw error;
  });
  if (images.size >= 24) images.delete(images.keys().next().value!);
  images.set(url, job);
  return job;
}

let observer: IntersectionObserver | undefined;
const waiting = new Map<HTMLImageElement, string>();
let removals: MutationObserver;

function stopWaiting(image: HTMLImageElement) {
  observer!.unobserve(image);
  waiting.delete(image);
  if (!waiting.size) removals.disconnect();
}

function load(el: HTMLImageElement, url: string) {
  imageUrl(url).then(src => el.src = src, () => el.dispatchEvent(new Event('error')));
}

export function setPoster(el: HTMLImageElement, url: string) {
  if (!routeProxy('catalog')) {
    el.src = url;
  } else if (el.loading === 'lazy' && typeof IntersectionObserver !== 'undefined') {
    if (!observer) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const image = entry.target as HTMLImageElement;
          const source = waiting.get(image);
          if (!source || (!entry.isIntersecting && image.isConnected)) continue;
          stopWaiting(image);
          if (image.isConnected) load(image, source);
        }
      }, { rootMargin: '350px' });
      // Search results and refreshed rows can disappear without navigation.
      removals = new MutationObserver(records => {
        if (!records.some(r => Array.from(r.removedNodes).some(node => node.nodeType === Node.ELEMENT_NODE))) return;
        for (const image of waiting.keys()) {
          if (!image.isConnected) stopWaiting(image);
        }
      });
    }
    if (!waiting.size) removals.observe(document, { childList: true, subtree: true });
    waiting.set(el, url);
    observer.observe(el);
  } else load(el, url);
  return el;
}

export function backdrop(url: string) {
  const el = document.createElement('div');
  el.className = 'backdrop';
  if (url) imageUrl(url).then(src => el.style.backgroundImage = 'url(' + JSON.stringify(src) + ')', () => {});
  return el;
}
