import { registerPlugin } from '@capacitor/core';
import { settings } from './store';
import { toast } from './ui/dom';
import { platform } from './platform';
import type { PlayResult } from './releases';
import { t, tNative } from './i18n';

interface ExternalPlayerPlugin {
  open(opts: { url: string; title: string; package: string; position?: number }): Promise<PlayResult>;
  listPlayers(): Promise<{ players: { pkg: string; name: string }[] }>;
}

const ExternalPlayer = registerPlugin<ExternalPlayerPlugin>('ExternalPlayer');

export interface AndroidPlayer {
  name: string;
  /** '' = Android's own "open with" window */
  pkg: string;
}

/** Shorter names for well-known players; others keep the name Android gives them. */
const KNOWN: Record<string, string> = {
  'org.videolan.vlc': 'VLC',
  'com.mxtech.videoplayer.ad': 'MX Player',
  'com.mxtech.videoplayer.pro': 'MX Player Pro',
  'com.brouken.player': 'Just Player',
  'net.gtvbox.videoplayer': 'Vimu',
  'org.xbmc.kodi': 'Kodi',
};

export const SYSTEM_CHOICE: AndroidPlayer = { name: t('Вибір системи'), pkg: '' };
let installed: AndroidPlayer[] | null = null;

/**
 * Players installed on this Android device (asked once per start; Settings ask again).
 * Only these are offered: the user disliked a list of players that aren't installed.
 */
export async function installedPlayers(again = false): Promise<AndroidPlayer[]> {
  if (platform !== 'android') return [];
  if (installed && !again) return installed;
  try {
    const r = await ExternalPlayer.listPlayers();
    installed = (r.players || [])
      .map((p) => ({ pkg: p.pkg, name: KNOWN[p.pkg] || p.name || p.pkg }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    installed = []; // an older APK without listPlayers
  }
  return installed;
}

/** The player chosen in Settings, if it is still installed ('' = the system's choice). */
export function chosenPlayer(): string {
  const pkg = settings().playerPkg.trim();
  return pkg && installed && !installed.some((p) => p.pkg === pkg) ? '' : pkg;
}

/**
 * Android: resolves when the player is closed, with its answer. `from` = where to start (ms).
 * Mac / browser: resolves at once with null (players there don't answer).
 */
export async function playExternal(url: string, title: string, from?: number): Promise<PlayResult | null> {
  if (platform === 'desktop') {
    const r = await window.lumo!.openPlayer(url, title, settings().desktopPlayer);
    if (!r.ok) {
      toast(tNative(r.error || '') || t('Не вдалося відкрити плеєр'), 6000);
      throw new Error(r.error);
    }
    toast(t('Відкриваю в ') + (r.used || t('плеєрі')) + '…', 2500);
    return null;
  }
  if (platform === 'android') {
    try {
      await installedPlayers();
      return await ExternalPlayer.open({ url, title, package: chosenPlayer(), ...(from === undefined ? {} : { position: from }) });
    } catch (e: any) {
      toast(tNative(e?.message || '') || t('Не вдалося відкрити плеєр'), 5000);
      throw e;
    }
  }
  // dev only: `window.mockPlayer = (url, title, from) => PlayResult` stands in for an Android player
  if (import.meta.env.DEV && (window as any).mockPlayer) return (window as any).mockPlayer(url, title, from);
  // Browser (dev): there is no external player, show the link instead
  console.log('[player]', title, url, from);
  try {
    await navigator.clipboard.writeText(url);
    toast(t('Посилання на потік скопійовано (у браузері немає зовнішнього плеєра)'), 5000);
  } catch {
    toast(url, 8000);
  }
  return null;
}
