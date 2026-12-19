import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { routeProxy, proxyRequest, type Route } from '../proxy';
import { log } from '../log';
import { t } from '../i18n';

/** HTTP error that keeps the status code (e.g. 404 from TorrServer). */
export class HttpError extends Error {
  /** `body`: the answer's text (Firebase puts its error code there) */
  constructor(message: string, public status: number, public body = '') {
    super(message);
  }
}

let requestId = 0;

export async function request<T = any>(
  url: string,
  opts: { route?: Route; method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number; signal?: AbortSignal } = {},
): Promise<T> {
  if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const timeout = opts.timeout ?? 20000;
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const proxy = routeProxy(opts.route);
  if (proxy) {
    const r = await proxyRequest({ url, proxy, headers, body, method: opts.method || 'GET', timeout }, opts.signal);
    return handle<T>(url, r.status, r.text);
  }
  if (window.lumo) {
    const bridge = window.lumo;
    const id = opts.signal ? ++requestId : undefined;
    const cancel = () => bridge.cancelFetch?.(id!);
    opts.signal?.addEventListener('abort', cancel);
    const r = await bridge.fetch(url, { method: opts.method || 'GET', headers, body, timeout, id })
      .finally(() => opts.signal?.removeEventListener('abort', cancel));
    if (opts.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (r.error) log('warn', r.error === 'timeout' ? 'timeout' : 'network error', redact(url));
    if (r.error === 'timeout') throw new Error(t('Час очікування вичерпано: ') + host(url));
    if (r.error) throw new Error(t('Немає з’єднання з ') + host(url));
    return handle<T>(url, r.status, r.text);
  }
  // Own timer around the whole request incl. body: Capacitor's native POST
  // ignores AbortSignal, so abort alone could leave a request hanging forever.
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const cancel = () => ctrl?.abort();
  opts.signal?.addEventListener('abort', cancel);
  let timer = 0;
  const timedOut = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      ctrl?.abort();
      log('warn', 'timeout', redact(url));
      reject(new Error(t('Час очікування вичерпано: ') + host(url)));
    }, timeout);
  });
  const doFetch = async () => {
    let res: Response;
    try {
      // Capacitor 6 can leave GET requests in WebView, subject to CORS.
      if (opts.route === 'parser' && (opts.method ?? 'GET') === 'GET' &&
          body === undefined && Capacitor.getPlatform() === 'android') {
        const r = await CapacitorHttp.get({
          url, headers, connectTimeout: timeout, readTimeout: timeout,
        });
        if (ctrl?.signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        return { status: r.status, text: typeof r.data === 'string' ? r.data : JSON.stringify(r.data) };
      }
      res = await fetch(url, { method: opts.method || 'GET', headers, body, signal: ctrl?.signal });
    } catch (e: any) {
      if (opts.signal?.aborted) throw e;
      log('warn', e?.name === 'AbortError' ? 'timeout' : 'network error', redact(url));
      if (e?.name === 'AbortError') throw new Error(t('Час очікування вичерпано: ') + host(url));
      throw new Error(t('Немає з’єднання з ') + host(url));
    }
    return { status: res.status, text: await res.text() };
  };
  try {
    const pending = doFetch();
    pending.catch(() => {}); // may reject after the timeout already won
    const r = await Promise.race([pending, timedOut]);
    return handle<T>(url, r.status, r.text);
  } finally {
    opts.signal?.removeEventListener('abort', cancel);
    clearTimeout(timer);
  }
}

function handle<T>(url: string, status: number, text: string): T {
  if (status < 200 || status >= 300) {
    log('warn', `HTTP ${status}`, redact(url));
    if (status === 401 || status === 403)
      throw new HttpError(t('Доступ заборонено (перевір ключ / пароль): ') + host(url), status, text);
    throw new HttpError(t('Помилка {0}: {1}', status, host(url)), status, text);
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

/** URL for the journal without keys / passwords. */
function redact(url: string) {
  return url.replace(/\/\/[^/@]+@/, '//***@').replace(/([?&](?:api_?key|apikey|token|key))=[^&]+/gi, '$1=***');
}

function host(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function trimSlash(u: string) {
  return u.trim().replace(/\/+$/, '');
}

/** Accepts "192.168.1.5:8090" as well as "http://..." */
export function normalizeUrl(u: string) {
  u = trimSlash(u);
  if (u && !/^https?:\/\//i.test(u)) u = 'http://' + u;
  return u;
}
