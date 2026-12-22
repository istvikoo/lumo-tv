import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ProxyBridge, ProxyRequest } from '../proxy';
import type { DesktopBridge } from './desktop/bridge';

export type ParserGet = Pick<ProxyRequest, 'id' | 'url' | 'headers' | 'timeout'>;
export const nativeProxy = registerPlugin<ProxyBridge & {
  parserGet(input: ParserGet): Promise<{ status: number; text: string }>;
}>('LumoProxy');

export const androidNetwork = () => Capacitor.getPlatform() === 'android';

export function proxyBridge(): ProxyBridge | undefined {
  return window.lumo?.proxy ?? (androidNetwork() ? nativeProxy : undefined);
}

let requestId = 0;

/** Electron uses IPC cancellation rather than the browser's AbortController. */
export function desktopRequest(
  url: string, init: Parameters<DesktopBridge['fetch']>[1], signal?: AbortSignal,
) {
  const bridge = window.lumo;
  if (!bridge) return;
  const id = signal ? ++requestId : undefined;
  const cancel = () => bridge.cancelFetch?.(id!);
  signal?.addEventListener('abort', cancel);
  return bridge.fetch(url, { ...init, id })
    .finally(() => signal?.removeEventListener('abort', cancel));
}
