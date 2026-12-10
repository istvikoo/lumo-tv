import { log } from '../log';
import { t } from '../i18n';
// On Android, CapacitorHttp patches window.fetch to go through native code;
// on macOS requests go through Electron's main process. Either way CORS does
// not apply to Prowlarr / Jackett / TorrServer.

/** HTTP error that keeps the status code (e.g. 404 from TorrServer). */
export class HttpError extends Error {
  /** `body`: the answer's text (Firebase puts its error code there) */
  constructor(message: string, public status: number, public body = '') {
    super(message);
  }
}

export async function request<T = any>(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number } = {},
): Promise<T> {
  const timeout = opts.timeout ?? 20000;
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  if (window.lumo) {
    const r = await window.lumo.fetch(url, { method: opts.method || 'GET', headers, body, timeout });
    if (r.error) log('warn', r.error === 'timeout' ? 'timeout' : 'network error', redact(url));
    if (r.error === 'timeout') throw new Error(t('Час очікування вичерпано: ') + host(url));
    if (r.error) throw new Error(t('Немає з’єднання з ') + host(url));
    return handle<T>(url, r.status, r.text);
  }
  // Own timer around the whole request incl. body: Capacitor's native POST
  // ignores AbortSignal, so abort alone could leave a request hanging forever.
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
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
      res = await fetch(url, { method: opts.method || 'GET', headers, body, signal: ctrl?.signal });
    } catch (e: any) {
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
