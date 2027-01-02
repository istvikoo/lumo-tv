import type { PlayResult } from '../../releases';

/** ms */
export interface Place {
  position: number;
  duration: number;
}

export interface EpisodeMenu {
  labels: string[];
  seasons: number[];
  /** '' = unknown */
  names: string[];
  watched: boolean[];
  index: number;
  autoNext: boolean;
  /** the one before `index` is really the previous episode */
  previous: boolean;
  searching: boolean;
}

export interface PlayerLoading {
  signal: AbortSignal;
  artwork?(): string;
  /** speed and peers as the web screen shows them */
  stats?(): string;
  fileBytes?: number;
  /** two lines for the panel of the built-in player */
  heading?: string;
  subtitle?: string;
  episodes?: EpisodeMenu;
  scanEpisodes?(menuOpened: boolean, playing: boolean, send: (menu: EpisodeMenu) => void): void;
  requestStats?(id: number): void;
  /** The next episode is on offer and this one is fully buffered: the network is free. */
  prepareNext?(): void;
  /** the loading screen fades away before the first picture of the video (Windows) */
  smooth?: boolean;
  /** other: the built-in player is missing and another opened in a window of its own, so the page stays in use */
  update(ready: boolean, percent: number, other?: boolean): void;
}

/** A session ends when the player replies, or immediately for players without feedback. */
export type PlayExternal = (
  url: string, title: string, from?: number, progress?: (p: Place) => void,
  loading?: PlayerLoading, series?: number,
) => Promise<PlayResult | null>;

/** A desktop session without a last position is only discarded. */
export type RecoverPlayer = (
  session: { last?: Place; embedded?: boolean; at: number },
  complete: (result: PlayResult | null, elapsedFallback?: boolean) => void,
  discard: () => void,
) => void;

export interface PlayerAdapter {
  play: PlayExternal;
  recover: RecoverPlayer;
  /** Show the in-app loading overlay until the first frame. */
  embedded(): boolean;
  /** Only Android restores embedded playback after the OS kills the app. */
  rememberEmbedded(): boolean;
  /** From the loading screen until the player is closed. Phones turn the way the player is, desktop players go fullscreen. */
  landscape?(on: boolean): void | Promise<boolean>;
  /** Load the picture before the player opens on it. */
  prepareArtwork?(url: string): Promise<void>;
  /** The file is known: let TorrServer fetch its index (and its start) before the player asks. */
  warmIndex?(url: string, fileBytes: number, start?: boolean): Promise<void>;
  sendPlayerStats?(id: number, speed?: number, peers?: number, upload?: number,
    seeders?: number, loaded?: number, total?: number,
    /** bytes the server holds past the piece being read; all the useful bytes it has received */
    ahead?: number, received?: number): void;
}
