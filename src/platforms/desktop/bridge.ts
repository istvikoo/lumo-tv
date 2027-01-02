import type { EpisodeMenu, Place, PlayerAdapter } from '../../core/playback/types';

/** What the built-in player tells along with the place. */
export interface PlayerState {
  menuOpened: boolean;
  playing: boolean;
  prepareNext: boolean;
}

/** Bridge exposed by the Electron preload script. */
export interface DesktopBridge {
  statsCode(): Promise<string>;
  proxy?: import('../../proxy').ProxyBridge;
  /** darwin / win32 (0.30.0) */
  os?: string;
  cancelFetch?(id: number): void;
  fetch(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string; timeout: number; id?: number },
  ): Promise<{ status: number; text: string; error?: string }>;
  /** `from` = where to start, ms. `watch` = the player will tell where it was stopped: see onPlay */
  playerStats?: PlayerAdapter['sendPlayerStats'];
  cancelPlayer?(id: number): void;
  /** a film is being loaded or played: fullscreen on desktop */
  /** Resolves when the window has stopped: true = it was moving. */
  filmScreen?(on: boolean): Promise<boolean>;
  updateEpisodes?(id: number, episodes: EpisodeMenu): void;
  warmIndex?: PlayerAdapter['warmIndex'];
  openPlayer(url: string, title: string, player: string, from?: number, tracks?: Record<string, string | number | boolean | EpisodeMenu | undefined>): Promise<{ ok: boolean; error?: string; used?: string; embedded?: boolean; watch?: number }>;
  /** what the players tell: the place while they play, one result at the end (null = it can't be known) */
  onPlay?(cb: (msg: { id: number; requestStats?: boolean; loading?: { ready: boolean; percent: number }; progress?: Place; state?: PlayerState; result?: (Partial<Place> & { code: number; endBy?: string; episodeName?: string; journal?: string }) | null }) => void): void;
  players(): Promise<{ id: string; name: string; installed: boolean }[]>;
  /** built-in TorrServer (child process bound to 127.0.0.1) */
  tsLocal(action: 'start' | 'stop' | 'restart' | 'status', opts?: { cacheMB?: number }): Promise<LocalTsStatus>;
  /** lumo:// links opened on desktop */
  onUrl?(cb: (url: string) => void): void;
  /** Install the asset selected for this OS (src/update.ts). */
  update?(url: string, quiet?: boolean): Promise<{ ok?: boolean; error?: string }>;
  /** Mac: restart into the update that is ready, if nobody is at the computer. */
  updateIdle?(): void;
  onUpdateProgress?(cb: (pct: number) => void): void;
}

export interface LocalTsStatus {
  running: boolean;
  starting: boolean;
  url: string;
  port: number;
  version: string;
  error: string;
}

declare global {
  interface Window {
    lumo?: DesktopBridge;
  }
}
