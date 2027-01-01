import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { DesktopBridge } from '../src/platforms/desktop/bridge';
import { detectPlatform, inputLayout } from '../src/platforms/detect';

assert.equal(inputLayout('auto', true), 'touch');
assert.equal(inputLayout('auto', false), 'remote');
assert.equal(inputLayout('touch', false), 'touch');
assert.equal(inputLayout('remote', true), 'remote');

const native = () => true;
assert.deepEqual(detectPlatform(undefined, native), {
  platform: 'android', isDesktop: false, isWindows: false, isAndroid: true,
});
assert.equal(detectPlatform(undefined, () => false).platform, 'web');
for (const os of ['win32', 'darwin', undefined]) {
  assert.deepEqual(detectPlatform({ os }, () => assert.fail('Electron must take precedence')), {
    platform: 'desktop', isDesktop: true, isWindows: os === 'win32', isAndroid: false,
  });
}

// Module initialization binds the native listeners once per app process.
async function session(os: string) {
  const events: string[] = [];
  const toggles: string[] = [];
  let onPlay!: Parameters<NonNullable<DesktopBridge['onPlay']>>[0];
  const result = { code: -1, position: 2000, duration: 5000 };
  const bridge: Partial<DesktopBridge> = {
    os, onPlay(cb) { onPlay = cb; },
    async openPlayer(url, title, player, from) {
      assert.deepEqual([url, title, player, from], ['stream', 'title', 'lumo', 0]);
      onPlay({ id: 1, result });
      return { ok: true, embedded: true, watch: 1 };
    },
  };
  let progress: (event: object) => void;
  let restored!: (event: object) => void;
  const plugins: Record<string, unknown> = {
    App: {
      addListener(name: string, cb: typeof restored) {
        assert.equal(name, 'appRestoredResult');
        restored = cb;
      },
    },
    Updater: {
      async addListener(name: string, cb: (v: { pct: number }) => void) {
        assert.equal(name, 'progress');
        cb({ pct: 42 });
        return { remove() { events.push('unsubscribe'); } };
      },
      async install({ url }: { url: string }) { events.push(url); },
    },
    ExternalPlayer: {
      listPlayers: async () => ({ players: [{ pkg: 'lumo', name: 'Lumo' }] }),
      async addListener(name: string, cb: typeof progress) {
        assert.equal(name, 'progress');
        progress = cb;
        return { remove() { events.push('removed'); } };
      },
      async open(opts: Record<string, unknown>) {
        assert.equal(opts.package, 'lumo');
        assert.equal(opts.position, 0);
        progress({ ...result, session: 'stale' });
        progress({ ...result, session: opts.session });
        return result;
      },
    },
  };
  Object.assign(globalThis, {
    window: { lumo: os === 'web' || os === 'android' ? undefined : bridge },
    document: { documentElement: { classList: { add: (s: string) => events.push(s), toggle(name: string) { toggles.push(name); } } } },
    CapacitorPlatforms: { platforms: new Map(), currentPlatform: {
      name: os, isNativePlatform: () => os === 'android', registerPlugin: (name: string) => plugins[name],
    } },
  });
  const { settings, settingsChanged } = await import('../src/store');
  const storage = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => storage.get(key) ?? null } });
  function profile(values: Record<string, string>) {
    storage.set('user-settings', JSON.stringify(values));
    settingsChanged();
    return settings().tmdbApi;
  }
  const direct = 'https://api.themoviedb.org/3';
  assert.equal(profile({ tmdbApi: direct, tmdbKey: 'own' }), direct);
  assert.equal(profile({ tmdbApi: 'https://example.org/3' }), 'https://example.org/3');
  assert.equal(profile({ tmdbApi: direct }), os === 'win32' ? 'https://lumo-tmdb.lumo-appapi.workers.dev/3' : direct);
  profile({});
  assert.equal(settings().tmdbApi, os === 'win32' ? 'https://lumo-tmdb.lumo-appapi.workers.dev/3' : 'https://api.themoviedb.org/3');
  Object.assign(settings(), { desktopPlayer: 'lumo', playerPkg: 'lumo' });
  bridge.onUpdateProgress = cb => cb(42);
  bridge.update = async url => { events.push(url); return { ok: true }; };
  const { updater } = await import('../src/platforms/update');
  assert.equal(updater.asset, os === 'android' ? 'Lumo.apk' : os === 'win32' ? 'Lumo-Setup.exe' : 'Lumo-mac.zip');
  if (os === 'web') assert.equal(updater.install, undefined);
  else {
    await updater.install!('asset-url', pct => events.push(String(pct)));
    assert.deepEqual(events.splice(0), os === 'android' ? ['42', 'asset-url', 'unsubscribe'] : ['42', 'asset-url']);
  }
  const { desktopRequest } = await import('../src/platforms/network');
  const controller = new AbortController();
  bridge.fetch = async (_, { id }) => {
    assert.equal(id, 1);
    controller.abort();
    return { status: 200, text: 'ok' };
  };
  bridge.cancelFetch = id => events.push('cancel-' + id);
  const request = desktopRequest('url', { method: 'GET', headers: {}, timeout: 1 }, controller.signal);
  if (os === 'android' || os === 'web') assert.equal(request, undefined);
  else {
    assert.equal((await request)?.status, 200);
    assert.deepEqual(events.splice(0), ['cancel-1']);
  }
  const { player } = await import('../src/player');
  assert.deepEqual(toggles, os === 'darwin' || os === 'win32' ? [] : ['m-touch', 'm-remote']);
  assert.equal(player.embedded(), os === 'android' || os === 'darwin' || os === 'win32');
  if (os === 'web') {
    assert.deepEqual(events, ['p-web']);
    return;
  }
  const reply = await player.play('stream', 'title', 0, p => events.push(String(p.position)));
  assert.deepEqual(reply, result);
  assert.deepEqual(events, os === 'android' ? ['p-android', '2000', 'removed']
    : os === 'darwin' ? ['p-desktop', 'p-macos'] : ['p-desktop', 'p-windows']);
  if (os === 'android') {
    const received: unknown[] = [];
    let timeout!: () => void;
    const original = globalThis.setTimeout;
    try {
      Object.assign(globalThis, { setTimeout(cb: () => void, ms: number) {
        assert.equal(ms, 4000);
        timeout = cb;
      } });
      const recover = () => player.recover({ at: 1, embedded: true }, r => received.push(r), () => assert.fail());
      recover();
      restored({ pluginId: 'other', success: false });
      restored({ pluginId: 'ExternalPlayer', success: true, data: result });
      timeout();
      assert.deepEqual(received, [result]);
      recover();
      timeout();
      restored({ pluginId: 'ExternalPlayer', success: true, data: result });
      assert.deepEqual(received, [result, { code: 0, player: 'lumo', started: false }]);
    } finally {
      globalThis.setTimeout = original;
    }
  } else {
    if (os === 'win32') {
      // Reusing the mock watch ID must not return the previous early result.
      bridge.openPlayer = async () => {
        setTimeout(() => onPlay({ id: 1, result: null }));
        return { ok: true, embedded: true, watch: 1 };
      };
      assert.equal(await player.play('stream', 'title', 0), null);
    }
    // The menu and the head start of the next episode go through the desktop bridge.
    const menu = { labels: ['S01E01'], seasons: [1], names: [''], watched: [false], index: 0, autoNext: false, previous: false, searching: false };
    const calls: unknown[] = [];
    bridge.updateEpisodes = (id, episodes) => calls.push([id, episodes]);
    bridge.openPlayer = async (_url, _title, _player, _from, tracks) => {
      assert.equal(tracks?.episodes, menu);
      assert.equal(tracks?.trackLanguage, 'hu'); // the language of Settings reaches the player
      setTimeout(() => {
        const state = { menuOpened: true, playing: false, prepareNext: true };
        onPlay({ id: 2, progress: { position: 1, duration: 2 }, state });
        onPlay({ id: 2, progress: { position: 1, duration: 2 }, state });
        onPlay({ id: 2, result: { ...result, episodeName: 'S01E02' } });
      });
      return { ok: true, embedded: true, watch: 2 };
    };
    settings().pickLang = 'hu';
    const picked = await player.play('stream', 'title', 0, undefined, {
      signal: new AbortController().signal, episodes: menu, update() {},
      scanEpisodes(opened, playing, send) { calls.push([opened, playing]); send(menu); },
      prepareNext() { calls.push('next'); },
    });
    assert.equal(picked?.episodeName, 'S01E02');
    assert.deepEqual(calls, [[true, false], [2, menu], 'next', [true, false], [2, menu]]);
    const { cachedAhead } = await import('../src/api/torrserver');
    const Pieces = { a: { Completed: true }, b: { Id: 3, Completed: true }, c: { Id: 4, Completed: true }, d: { Id: 5 }, e: { Id: 6, Completed: true } };
    assert.equal(cachedAhead({ PiecesLength: 10, Pieces, Readers: [{ Reader: 2 }] }), 20);
    assert.equal(cachedAhead({ PiecesLength: 10, Pieces, Readers: [{ Reader: 2 }, { Reader: 9 }] }), -1);
    const { position, duration } = result;
    player.recover({ at: 1, last: { position, duration } }, r => assert.deepEqual(r, result), () => assert.fail());
  }
}

if (process.argv[2]) session(process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
else for (const os of ['android', 'darwin', 'win32', 'web'])
  execFileSync(process.execPath, [__filename, os], { stdio: 'inherit' });
