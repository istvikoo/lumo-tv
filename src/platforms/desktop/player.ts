import { settings } from '../../store';
import { toast } from '../../ui/dom';
import { t, tNative, locale } from '../../i18n';
import type { PlayResult } from '../../releases';
import type { Place, PlayerLoading, PlayExternal, RecoverPlayer } from '../../core/playback/types';
import { isDesktop } from '..';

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
if (isDesktop) listen();

export const play: PlayExternal = async (url, title, from, progress, loading, series) => {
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
};

export const embedded = () => window.lumo?.os === 'darwin' && settings().desktopPlayer === 'lumo';
export const rememberEmbedded = () => false;
export const recover: RecoverPlayer = (p, complete, discard) => {
  if (p.last) complete({ code: -1, ...p.last });
  else discard();
};

export const desktopPlayers = () => window.lumo!.players();
export const sendPlayerStats = (...stats: Parameters<NonNullable<import('./bridge').DesktopBridge['playerStats']>>) =>
  window.lumo?.playerStats?.(...stats);
