import { settings } from '../../store';
import { toast } from '../../ui/dom';
import { t, tNative, locale } from '../../i18n';
import type { PlayResult } from '../../releases';
import type { Place, PlayerLoading, PlayExternal, RecoverPlayer, PlayerAdapter } from '../../core/playback/types';
import { isDesktop, isWindows } from '..';

/** Desktop players by the id the main process gave them. */
const open = new Map<number, { loading?: PlayerLoading; prepared?: boolean; progress?: (p: Place) => void; done: (r: PlayResult | null) => void }>();
/** An end that came before the opening was answered. */
const early = new Map<number, PlayResult | null>();

function listen() {
  window.lumo!.onPlay?.(({ id, loading, progress, state, result, requestStats }) => {
    const p = open.get(id);
    if (requestStats) p?.loading?.requestStats?.(id);
    if (loading) p?.loading?.update(loading.ready, loading.percent);
    if (progress) p?.progress?.(progress);
    if (p && state) {
      p.loading?.scanEpisodes?.(state.menuOpened, state.playing, episodes => window.lumo!.updateEpisodes?.(id, episodes));
      if (state.prepareNext && !p.prepared) {
        p.prepared = true;
        p.loading?.prepareNext?.();
      }
    }
    if (result === undefined) return;
    if (p) p.done(result);
    else early.set(id, result);
    open.delete(id);
  });
}
if (isDesktop) listen();

export const play: PlayExternal = async (url, title, from, progress, loading, series) => {
  const wanted = settings().desktopPlayer;
  // {0} and {1} stay in the text: the player puts its own numbers there.
  const tracks = wanted === 'lumo' ? {
    heading: loading?.heading, subtitle: loading?.subtitle, episodes: loading?.episodes,
    episodeList: t('Серії'), season: t('Сезон {0}', '{0}'), specials: t('Спецвипуски'),
    searching: t('Пошук інших сезонів…'), episode: t('Серія {0}', '{0}'), episodeLine: t('Сезон {0}, серія {1}', '{0}', '{1}'),
    previous: t('Попередня серія'), next: t('Наступна серія'), nextIn: t('Наступна серія через {0}', '{0}'), watch: t('Дивитись'), cancel: t('Скасувати'),
    buffering: t('Буферизація…'), bufferingPercent: t('Буферизація · {0}%', '{0}'),
    torrentSpeed: t('↓ {0} МБ/с', '{0}'), torrentPeers: t('Пірів · {0}', '{0}'),
    chapters: t('Розділи'), chapter: t('Розділ {0}', '{0}'), skipIntro: t('Пропустити заставку'),
    nextChapter: t('Наступний розділ'), previousChapter: t('Попередній розділ'),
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
    series, trackLanguage: settings().pickLang === 'any' ? '' : settings().pickLang, // the language of releases is the language of their tracks too
    smooth: loading?.smooth, locale: locale(), audio: t('Аудіодоріжки'), subs: t('Субтитри'), off: t('Вимкнено'),
    empty: t('Немає доріжок'), delay: t('Затримка'), ms: t('{0} мс', '').trim(), size: t('Розмір'),
    color: t('Колір'), background: t('Фон'), white: t('Білий'), yellow: t('Жовтий'),
  } : undefined;
  const r = await window.lumo!.openPlayer(url, title, wanted, from, tracks);
  if (!r.ok) {
    toast(tNative(r.error || '') || t('Не вдалося відкрити плеєр'), 6000);
    throw new Error(r.error);
  }
  if (!r.embedded) {
    loading?.update(true, -1, true);
    toast(t('Відкриваю в ') + (r.used || t('плеєрі')) + '…', 2500);
  }
  const id = r.watch;
  if (!id) return null;
  if (early.has(id)) {
    const result = early.get(id)!;
    if (isWindows) early.delete(id);
    return result;
  }
  if (loading && r.embedded) {
    const cancel = () => window.lumo!.cancelPlayer?.(id);
    if (loading.signal.aborted) cancel();
    else loading.signal.addEventListener('abort', cancel, { once: true });
  }
  return new Promise((done) => open.set(id, { progress, done, loading }));
};

export const embedded = () => (window.lumo?.os === 'darwin' || window.lumo?.os === 'win32') && settings().desktopPlayer === 'lumo';
export const rememberEmbedded = () => false;
export const landscape = async (on: boolean) => {
  const moved = await window.lumo?.filmScreen?.(on);
  // A moving window draws no frames, and an animation begun before the first new one would be over at once.
  if (moved) await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return !!moved;
};
export const recover: RecoverPlayer = (p, complete, discard) => {
  if (p.last) complete({ code: -1, ...p.last });
  else discard();
};

export const warmIndex: PlayerAdapter['warmIndex'] = async (...file) => window.lumo?.warmIndex?.(...file);

export const desktopPlayers = () => window.lumo!.players();
export const sendPlayerStats: PlayerAdapter['sendPlayerStats'] = (...stats) =>
  window.lumo?.playerStats?.(...stats);
