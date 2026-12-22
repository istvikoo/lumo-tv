import { t } from '../i18n';
import { isDesktop, isAndroid } from '../platform';
import { desktopProfile } from '../platforms/desktop/profile';
import { SYSTEM_CHOICE, installedPlayers } from '../platforms/android/player';
import { desktopPlayers } from '../platforms/desktop/player';
import { saveSettings, settings, type Settings } from '../store';
import { h } from './dom';
import { askChoice } from './modal';

type Row = (label: string, value: string, click: () => void, extra: { key: keyof Settings }) => HTMLElement;

export function playerSettings(row: Row, note: (text: string) => HTMLElement, redraw: () => void): HTMLElement[] {
  if (isDesktop) return [desktopPlayerRow(), note(desktopProfile.playerHint())];
  if (isAndroid) return [playerRow()];
  return [];

  /** Mac / Windows: the players this computer has (the main process looks for them), and «Авто». */
  function desktopPlayerRow(): HTMLElement {
    const cur = settings().desktopPlayer.trim();
    const r = row(t('Плеєр'), cur ? '…' : t('Авто'), async () => {
      const list = (await desktopPlayers()).filter((p) => p.installed);
      const now = settings().desktopPlayer.trim();
      const v = await askChoice(t('Плеєр'), [{ id: '', label: t('Авто') }, ...list.map((p) => ({ id: p.id, label: p.name }))], now);
      if (v === null || v === now) return;
      saveSettings({ desktopPlayer: v });
      redraw();
    }, { key: 'desktopPlayer' });
    const val = r.querySelector('.set-val') as HTMLElement;
    if (cur)
      desktopPlayers().then((all) => {
        const p = all.find((x) => x.id === cur);
        val.textContent = p ? (p.installed ? p.name : t('{0} — не встановлено', p.name)) : t('Авто');
      });
    return r;
  }

  /** Android: only the players installed here, and the system's own choice. */
  function playerRow(): HTMLElement {
    const cur = settings().playerPkg.trim();
    const r = row(t('Плеєр'), '…', async () => {
      const list = await installedPlayers(true);
      const now = settings().playerPkg.trim();
      const gone = !!now && !list.some((p) => p.pkg === now);
      const v = await askChoice(t('Плеєр'), [SYSTEM_CHOICE, ...list].map((p) => ({ id: p.pkg, label: p.name })), gone ? '' : now);
      if (v === null || v === now) return;
      saveSettings({ playerPkg: v });
      redraw();
    }, { key: 'playerPkg' });
    const val = r.querySelector('.set-val') as HTMLElement;
    const n = note(t('Вибраний відкривається одразу. Lumo Player і Vimu повідомляють, скільки переглянуто (для ✓ і «Продовжити»), інші можуть мовчати.'));
    installedPlayers(true).then((list) => {
      const p = list.find((x) => x.pkg === cur);
      if (!cur) val.textContent = SYSTEM_CHOICE.name;
      else if (p) val.textContent = p.name;
      else {
        val.textContent = SYSTEM_CHOICE.name;
        n.textContent = t('Вибраного раніше плеєра тут немає, тому Android пропонує вибір. Вибери один зі списку.');
      }
      if (!list.length) n.textContent = t('Android не знайшов жодного відеоплеєра: встанови, наприклад, Vimu або VLC.');
    });
    const box = h('div', null, r, n);
    return box;
  }
}
