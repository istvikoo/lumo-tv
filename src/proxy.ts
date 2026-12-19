import { Capacitor, registerPlugin } from '@capacitor/core';
import { t } from './i18n';
import { read, write } from './store';

export type Route = 'catalog' | 'parser';
export interface ProxyConfig {
  enabled: boolean;
  type: 'socks5' | 'socks4' | 'http';
  host: string;
  port: string;
  user: string;
  secret: string;
  catalog: boolean;
  parser: boolean;
}
const key = 'network-proxy';
const defaults: ProxyConfig = {
  enabled: false, type: 'socks5', host: '', port: '1080', user: '', secret: '', catalog: false, parser: false,
};
let config: ProxyConfig | undefined;
export const proxyConfig = () => config ||= { ...defaults, ...read<Partial<ProxyConfig>>(key, {}) };
export function saveProxy(next: ProxyConfig) {
  if (write(key, next)) config = next;
}
export function routeProxy(route?: Route) {
  if (!route) return;
  const p = proxyConfig();
  return p.enabled && p[route] ? p : undefined;
}

export type ProxyRequest = {
  proxy: ProxyConfig; url: string; method: string; headers: Record<string, string>;
  body?: string; timeout: number; image?: boolean; id: number;
};
export interface ProxyBridge {
  seal(input: { password: string; binding: string }): Promise<{ secret: string }>;
  send(input: ProxyRequest): Promise<{ status: number; text: string }>;
  cancel(input: { id: number }): Promise<void>;
}
type ParserGet = Pick<ProxyRequest, 'id' | 'url' | 'headers' | 'timeout'>;
const native = registerPlugin<ProxyBridge & {
  parserGet(input: ParserGet): Promise<{ status: number; text: string }>;
}>('LumoProxy');
const unavailable = () => new Error(t('Проксі недоступний на цьому пристрої'));
function bridge() {
  if (window.lumo?.proxy) return window.lumo.proxy;
  if (Capacitor.getPlatform() === 'android') return native;
  throw unavailable();
}
export async function sealPassword(password: string, p: ProxyConfig) {
  if (!password) return '';
  try {
    return (await bridge().seal({ password, binding: binding(p) })).secret;
  } catch {
    throw new Error(t('Не вдалося захистити пароль проксі'));
  }
}
function binding(p: ProxyConfig) {
  return [p.type, p.host, p.port, p.user].join('\n');
}
export function validateProxy(p: ProxyConfig) {
  if (!['socks4', 'socks5', 'http'].includes(p.type) ||
      !/^[a-z0-9._-]+$/i.test(p.host) || !/^\d{1,5}$/.test(p.port) || +p.port < 1 || +p.port > 65535)
    throw new Error(t('Вкажи адресу проксі без протоколу та порт від 1 до 65535'));
  if (p.secret && !p.user) throw new Error(t('Вкажи логін проксі'));
}

let serial = 0;
// Use the same ID space as proxied calls so cancel always targets one request.
export async function androidParserGet(input: Omit<ParserGet, 'id'>, signal?: AbortSignal) {
  const id = ++serial;
  const abort = () => new DOMException('Cancelled', 'AbortError');
  if (signal?.aborted) throw abort();
  let cancel: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => {
      reject(abort());
      void native.cancel({ id }).catch(() => {});
    };
  });
  signal?.addEventListener('abort', cancel!);
  try {
    return await Promise.race([native.parserGet({ ...input, id }), cancelled]);
  } finally {
    signal?.removeEventListener('abort', cancel!);
  }
}

export async function proxyRequest(input: Omit<ProxyRequest, 'id'>, signal?: AbortSignal) {
  validateProxy(input.proxy);
  const api = bridge();
  const id = ++serial;
  const abort = () => new DOMException('Cancelled', 'AbortError');
  if (signal?.aborted) throw abort();
  const cancel = () => void api.cancel({ id }).catch(() => {});
  signal?.addEventListener('abort', cancel);
  try {
    const response = await api.send({ ...input, id });
    if (signal?.aborted) throw abort();
    if (!response.status || response.status === 407) throw unavailable();
    return response;
  } catch {
    if (signal?.aborted) throw abort();
    throw new Error(t('Не вдалося виконати запит через проксі. Перевір адресу, порт і дані входу.'));
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export async function parseProxyUrl(value: string) {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error(t('Невірна адреса проксі')); }
  const type = url.protocol.slice(0, -1) as ProxyConfig['type'];
  if (url.search || url.hash || (url.pathname && url.pathname !== '/') || (type === 'socks4' && url.password))
    throw new Error(t('Невірна адреса проксі'));
  const next = { ...proxyConfig(), type, host: url.hostname, port: url.port || (type === 'http' ? '80' : '1080'),
    user: decodeURIComponent(url.username), secret: '' };
  validateProxy(next);
  if (url.password && !next.user) throw new Error(t('Вкажи логін проксі'));
  next.secret = await sealPassword(decodeURIComponent(url.password), next);
  return next;
}
