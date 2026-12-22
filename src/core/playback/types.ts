import type { PlayResult } from '../../releases';

/** ms */
export interface Place {
  position: number;
  duration: number;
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

/** A session ends when the player replies, or immediately for players without feedback. */
export type PlayExternal = (
  url: string, title: string, from?: number, progress?: (p: Place) => void,
  loading?: PlayerLoading, series?: number,
) => Promise<PlayResult | null>;
