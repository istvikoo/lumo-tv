import { registerPlugin } from '@capacitor/core';
import { settings } from './store';
import { toast } from './ui/dom';
import { platform } from './platform';

interface ExternalPlayerPlugin {
  open(opts: { url: string; title: string; package: string }): Promise<void>;
}

const ExternalPlayer = registerPlugin<ExternalPlayerPlugin>('ExternalPlayer');

/** Android TV players (package names). */
export const PLAYERS: { name: string; pkg: string }[] = [
  { name: 'Вибір системи', pkg: '' },
  { name: 'VLC', pkg: 'org.videolan.vlc' },
  { name: 'MX Player', pkg: 'com.mxtech.videoplayer.ad' },
  { name: 'MX Player Pro', pkg: 'com.mxtech.videoplayer.pro' },
  { name: 'Just Player', pkg: 'com.brouken.player' },
  { name: 'Vimu', pkg: 'net.gtvbox.videoplayer' },
  { name: 'Kodi', pkg: 'org.xbmc.kodi' },
];

/** macOS players (ids understood by the Electron main process). */
export const MAC_PLAYERS: { name: string; id: string }[] = [
  { name: 'Авто', id: '' },
  { name: 'IINA', id: 'iina' },
  { name: 'VLC', id: 'vlc' },
  { name: 'Infuse', id: 'infuse' },
  { name: 'mpv', id: 'mpv' },
];

export async function playExternal(url: string, title: string) {
  if (platform === 'desktop') {
    const r = await window.lumo!.openPlayer(url, title, settings().desktopPlayer);
    if (!r.ok) {
      toast(r.error || 'Не вдалося відкрити плеєр', 6000);
      throw new Error(r.error);
    }
    toast('Відкриваю в ' + (r.used || 'плеєрі') + '…', 2500);
    return;
  }
  if (platform === 'android') {
    try {
      await ExternalPlayer.open({ url, title, package: settings().playerPkg });
    } catch (e: any) {
      toast(e?.message || 'Не вдалося відкрити плеєр', 5000);
      throw e;
    }
    return;
  }
  // Browser (dev): there is no external player, show the link instead
  console.log('[player]', title, url);
  try {
    await navigator.clipboard.writeText(url);
    toast('Посилання на потік скопійовано (у браузері немає зовнішнього плеєра)', 5000);
  } catch {
    toast(url, 8000);
  }
}
