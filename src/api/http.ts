// On Android, CapacitorHttp patches window.fetch to go through native code;
// on macOS requests go through Electron's main process. Either way CORS does
// not apply to Prowlarr / Jackett / TorrServer.

export async function request<T = any>(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number } = {},
): Promise<T> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeout ?? 20000) : 0;
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  let body: string | undefined;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  if (window.lumo) {
    clearTimeout(timer);
    const r = await window.lumo.fetch(url, { method: opts.method || 'GET', headers, body, timeout: opts.timeout ?? 20000 });
    if (r.error === 'timeout') throw new Error('Час очікування вичерпано: ' + host(url));
    if (r.error) throw new Error('Немає з’єднання з ' + host(url));
    return handle<T>(url, r.status, r.text);
  }
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method || 'GET', headers, body, signal: ctrl?.signal });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Час очікування вичерпано: ' + host(url));
    throw new Error('Немає з’єднання з ' + host(url));
  } finally {
    clearTimeout(timer);
  }
  return handle<T>(url, res.status, await res.text());
}

function handle<T>(url: string, status: number, text: string): T {
  if (status < 200 || status >= 300) {
    if (status === 401 || status === 403) throw new Error('Доступ заборонено (перевір ключ / пароль): ' + host(url));
    throw new Error(`Помилка ${status}: ${host(url)}`);
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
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
