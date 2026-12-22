import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { tNative } from '../../i18n';

interface UpdaterPlugin {
  install(o: { url: string }): Promise<void>;
  addListener(ev: 'progress', cb: (p: { pct: number }) => void): Promise<PluginListenerHandle>;
}

export function androidUpdater() {
  const updater = registerPlugin<UpdaterPlugin>('Updater');
  return {
    asset: 'Lumo.apk',
    async install(url: string, onProgress: (pct: number) => void) {
      const sub = await updater.addListener('progress', (p) => onProgress(p.pct));
      try {
        await updater.install({ url });
      } catch (e: any) {
        if (e?.message) e.message = tNative(e.message);
        throw e;
      } finally {
        sub.remove();
      }
    },
  };
}
