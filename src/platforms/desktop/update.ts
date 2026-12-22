import { tNative } from '../../i18n';
import { desktopProfile } from './profile';

export function desktopUpdater() {
  return {
    asset: desktopProfile.asset,
    install: window.lumo?.update ? async (url: string, onProgress: (pct: number) => void) => {
      window.lumo!.onUpdateProgress?.(onProgress);
      const r = await window.lumo!.update!(url);
      if (r.error) throw new Error(tNative(r.error));
    } : undefined,
  };
}
