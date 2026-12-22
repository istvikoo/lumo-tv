import { tNative } from '../../i18n';
import { desktopProfile } from './profile';

export function desktopUpdater() {
  const bridge = window.lumo;
  return {
    asset: desktopProfile.asset,
    install: bridge?.update ? async (url: string, onProgress: (pct: number) => void) => {
      bridge.onUpdateProgress?.(onProgress);
      const r = await bridge.update!(url);
      if (r.error) throw new Error(tNative(r.error));
    } : undefined,
  };
}
