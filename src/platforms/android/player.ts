import { App } from '@capacitor/app';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { settings } from '../../store';
import { toast } from '../../ui/dom';
import { t, tNative, locale } from '../../i18n';
import type { PlayResult } from '../../releases';
import type { Place, PlayerLoading, EpisodeMenu, PlayExternal, RecoverPlayer } from '../../core/playback/types';
import { isAndroid } from '..';

interface ExternalPlayerPlugin {
  open(opts: { url: string; title: string; package: string; position?: number; series?: number; locale?: string; trackLanguage?: string; session?: string; artwork?: string; fileBytes?: number; heading?: string; subtitle?: string; loadingStats?: string; episodes?: PlayerLoading['episodes'] }): Promise<PlayResult>;
  prepareArtwork(opts: { url: string }): Promise<void>;
  landscape(opts: { on: boolean }): Promise<void>;
  warmIndex(opts: { url: string; fileBytes: number; start?: boolean }): Promise<void>;
  updateEpisodes(opts: { session: string; episodes: EpisodeMenu }): Promise<void>;
  addListener(event: 'progress', callback: (p: Place & { session: string; menuOpened?: boolean; playing?: boolean; prepareNext?: boolean }) => void): Promise<PluginListenerHandle>;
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

export const EMBEDDED_PLAYER = 'lumo';
let androidSession = 0;
export const SYSTEM_CHOICE: AndroidPlayer = { name: t('Вибір системи'), pkg: '' };
let installed: AndroidPlayer[] | null = null;

/**
 * Players installed on this Android device (asked once per start; Settings ask again).
 * Only these are offered: the user disliked a list of players that aren't installed.
 */
export async function installedPlayers(again = false): Promise<AndroidPlayer[]> {
  if (!isAndroid) return [];
  if (installed && !again) return installed;
  try {
    const r = await ExternalPlayer.listPlayers();
    installed = (r.players || [])
      .map((p) => ({ pkg: p.pkg, name: p.pkg === EMBEDDED_PLAYER ? t('Lumo Player (бета)') : KNOWN[p.pkg] || p.name || p.pkg }))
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

export const play: PlayExternal = async (url, title, from, progress, loading, series) => {
  try {
    await installedPlayers();
    const pkg = chosenPlayer();
    const opts = { url, title, package: pkg, ...(from === undefined ? {} : { position: from }) };
    if (pkg !== EMBEDDED_PLAYER) return await ExternalPlayer.open(opts);
    const session = String(++androidSession);
    const scan = loading?.scanEpisodes;
    let prepareNext = loading?.prepareNext;
    const listener = await ExternalPlayer.addListener('progress', (p) => {
      if (p.session !== session) return;
      scan?.(!!p.menuOpened, !!p.playing, episodes => {
        void ExternalPlayer.updateEpisodes({ session, episodes }).catch(() => {});
      });
      if (p.prepareNext) {
        prepareNext?.();
        prepareNext = undefined;
      }
      if (loading) {
        loading.update(true, -1);
        loading = undefined;
      }
      if (Number.isFinite(p.position) && Number.isFinite(p.duration))
        progress?.({ position: Math.max(0, p.position), duration: Math.max(0, p.duration) });
    });
    const { pickLang } = settings(); // the language of releases is the language of their tracks too
    try {
      if (loading?.signal.aborted) return { player: pkg, started: false, code: 0 };
      return await ExternalPlayer.open({ ...opts, series, locale: locale(), session,
        trackLanguage: pickLang === 'any' ? '' : pickLang,
        episodes: loading?.episodes, artwork: loading?.artwork?.(), fileBytes: loading?.fileBytes,
        heading: loading?.heading, subtitle: loading?.subtitle, loadingStats: loading?.stats?.() });
    } finally {
      await listener.remove();
    }
  } catch (e: any) {
    toast(tNative(e?.message || '') || t('Не вдалося відкрити плеєр'), 5000);
    throw e;
  }
};

export const landscape = (on: boolean) => void ExternalPlayer.landscape({ on }).catch(() => {});
export const prepareArtwork = (url: string) => ExternalPlayer.prepareArtwork({ url }).catch(() => {});

/** Let TorrServer fetch the MKV index (and the start of the file) before the player asks. */
export const warmIndex = (url: string, fileBytes: number, start = false) => ExternalPlayer.warmIndex({ url, fileBytes, start }).catch(() => {});

export const embedded = () => settings().playerPkg === EMBEDDED_PLAYER;
export const rememberEmbedded = () => settings().playerPkg.trim() === EMBEDDED_PLAYER;

export const recover: RecoverPlayer = (p, complete) => {
  const saved = p.embedded ? { code: 0, player: EMBEDDED_PLAYER, started: !!p.last, ...p.last } : null;
  let handled = false;
  function end(result: PlayResult | null, elapsedFallback = false) {
    if (handled) return;
    handled = true;
    complete(result, elapsedFallback);
  }
  App.addListener('appRestoredResult', (r) => {
    if (r.pluginId !== 'ExternalPlayer') return;
    const result = r.success ? (r.data as PlayResult) : null;
    end(result ?? saved);
  });
  setTimeout(() => end(saved, !saved && Date.now() - p.at > 20 * 60000), 4000);
};
