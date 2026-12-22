import { toast } from '../../ui/dom';
import { t } from '../../i18n';
import type { PlayExternal, RecoverPlayer } from '../../core/playback/types';

export const play: PlayExternal = async (url, title, from) => {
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
};

export const embedded = () => false;
export const rememberEmbedded = () => false;
export const recover: RecoverPlayer = () => {};
