import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { settings } from './store';
import { toast } from './ui/dom';
import { platform, type Place } from './platform';
import type { PlayResult } from './releases';
import { t, tNative, locale } from './i18n';

interface ExternalPlayerPlugin {
  open(opts: { url: string; title: string; package: string; position?: number; series?: number; locale?: string; session?: string; artwork?: string; fileBytes?: number; episodes?: PlayerLoading['episodes'] }): Promise<PlayResult>;
  updateEpisodes(opts: { session: string; episodes: EpisodeMenu }): Promise<void>;
  addListener(event: 'progress', callback: (p: Place & { session: string; menuOpened?: boolean; playing?: boolean }) => void): Promise<PluginListenerHandle>;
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
  if (platform !== 'android') return [];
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

export interface EpisodeMenu {
  labels: string[];
  seasons: number[];
  index: number;
  autoNext: boolean;
  searching: boolean;
}

export interface PlayerLoading {
  signal: AbortSignal;
  artwork?(): string;
  fileBytes?: number;
  episodes?: EpisodeMenu;
  scanEpisodes?(menuOpened: boolean, playing: boolean, send: (menu: EpisodeMenu) => void): void;
  requestStats?(id: number): void;
  update(ready: boolean, percent: number): void;
}
/** Desktop players by the id the main process gave them. */
const open = new Map<number, { loading?: PlayerLoading; progress?: (p: Place) => void; done: (r: PlayResult | null) => void }>();
/** An end that came before the opening was answered. */
const early = new Map<number, PlayResult | null>();

function listen() {
  window.lumo!.onPlay?.(({ id, loading, progress, result, requestStats }) => {
    const p = open.get(id);
    if (requestStats) p?.loading?.requestStats?.(id);
    if (loading) p?.loading?.update(loading.ready, loading.percent);
    if (progress) p?.progress?.(progress);
    if (result === undefined) return;
    if (p) p.done(result);
    else early.set(id, result);
    open.delete(id);
  });
}
if (platform === 'desktop') listen();

/**
 * Android: resolves when the player is closed, with its answer. `from` = where to start (ms).
 * Mac / Windows: the same with IINA, VLC and mpv (`progress` is called once a second meanwhile); the
 * others don't answer: resolves at once with null. Browser: null.
 */
export async function playExternal(url: string, title: string, from?: number, progress?: (p: Place) => void, loading?: PlayerLoading, series?: number): Promise<PlayResult | null> {
  if (platform === 'desktop') {
    const wanted = settings().desktopPlayer;
    const tracks = wanted === 'lumo' ? {
      playbackRate: t('Швидкість відтворення'),
      source: t('Джерело відео'), output: t('Вивід відео'), autoMode: t('Авто'),
      info: t('Статистика потоку'), fps: t('Частота кадрів'), decoder: t('Декодер'),
      drops: t('Пропущені кадри'), bitrate: t('Бітрейт відео'), stream: t('Відео й аудіо'),
      read: t('Читання плеєра'), buffer: t('Буфер наперед'), cache: t('Кеш наперед'),
      peers: t('Активні піри'), first: t('Перший кадр'), stalls: t('Зупинки · разом'),
      download: t('Завантаження'), upload: t('Віддача'), seeds: t('Сіди / активні піри'), loaded: t('Завантажено'),
      local: t('Локальний плеєр'), ratio: t('Читання / потік'), video: t('Відео'), display: t('Дисплей'),
      session: t('Сеанс'), format: t('Формат'), hz: t('Макс. частота дисплея'), hzUnit: t('Гц'), edr: t('Запас EDR'),
      history: t('Останні 60 с'), stable: t('Стабільно'), low: t('Мало даних у буфері'), falling: t('Буфер зменшується'),
      waiting: t('Буферизація'), dropping: t('Пропуски кадрів'), paused: t('Пауза'), seeking: t('Перемотування'),
      mode: t('Режим буфера'), adaptive: t('Адаптивний'), expanded: t('Збільшений'), mib: t('МіБ'), mibps: t('МіБ/с'), gib: t('ГіБ'),
      slowTorrent: t('Повільна роздача'), slowRead: t('Повільне читання'),
      seeks: t('Перемотки · остання'), seconds: t('с'), speedUnit: t('МБ/с'),
      rateUnit: t('Мбіт/с'), mb: t('МБ'),
      series, locale: locale(), audio: t('Аудіодоріжки'), subs: t('Субтитри'), off: t('Вимкнено'),
      empty: t('Немає доріжок'), delay: t('Затримка'), ms: t('{0} мс', '').trim(), size: t('Розмір'),
      color: t('Колір'), background: t('Фон'), white: t('Білий'), yellow: t('Жовтий'),
    } : undefined;
    const r = await window.lumo!.openPlayer(url, title, wanted, from, tracks);
    if (!r.ok) {
      toast(tNative(r.error || '') || t('Не вдалося відкрити плеєр'), 6000);
      throw new Error(r.error);
    }
    if (!r.embedded) {
      loading?.update(true, -1);
      toast(t('Відкриваю в ') + (r.used || t('плеєрі')) + '…', 2500);
    }
    const id = r.watch;
    if (!id) return null;
    if (early.has(id)) return early.get(id)!;
    if (loading && r.embedded) {
      const cancel = () => window.lumo!.cancelPlayer?.(id);
      if (loading.signal.aborted) cancel();
      else loading.signal.addEventListener('abort', cancel, { once: true });
    }
    return new Promise((done) => open.set(id, { progress, done, loading }));
  }
  if (platform === 'android') {
    try {
      await installedPlayers();
      const pkg = chosenPlayer();
      const opts = { url, title, package: pkg, ...(from === undefined ? {} : { position: from }) };
      if (pkg !== EMBEDDED_PLAYER) return await ExternalPlayer.open(opts);
      const session = String(++androidSession);
      const scan = loading?.scanEpisodes;
      const listener = await ExternalPlayer.addListener('progress', (p) => {
        if (p.session !== session) return;
        scan?.(!!p.menuOpened, !!p.playing, episodes => {
          void ExternalPlayer.updateEpisodes({ session, episodes }).catch(() => {});
        });
        if (loading) {
          loading.update(true, -1);
          loading = undefined;
        }
        if (Number.isFinite(p.position) && Number.isFinite(p.duration))
          progress?.({ position: Math.max(0, p.position), duration: Math.max(0, p.duration) });
      });
      try {
        if (loading?.signal.aborted) return { player: pkg, started: false, code: 0 };
        return await ExternalPlayer.open({ ...opts, series, locale: locale(), session,
          episodes: loading?.episodes, artwork: loading?.artwork?.(), fileBytes: loading?.fileBytes });
      } finally {
        await listener.remove();
      }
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
