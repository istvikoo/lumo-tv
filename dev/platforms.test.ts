import assert from 'node:assert/strict';
import { detectPlatform } from '../src/platforms/detect';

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
import { execFileSync } from 'node:child_process';
import type { DesktopBridge } from '../src/platforms/desktop/bridge';

async function session(os: string) {
  const events: string[] = [];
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
  const plugins: Record<string, unknown> = {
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
    document: { documentElement: { classList: { add: (s: string) => events.push(s), toggle() {} } } },
    CapacitorPlatforms: { platforms: new Map(), currentPlatform: {
      name: os, isNativePlatform: () => os === 'android', registerPlugin: (name: string) => plugins[name],
    } },
  });
  const { settings } = await import('../src/store');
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
  assert.equal(player.embedded(), os === 'android' || os === 'darwin');
  if (os === 'web') {
    assert.deepEqual(events, ['p-web']);
    return;
  }
  const reply = await player.play('stream', 'title', 0, p => events.push(String(p.position)));
  assert.deepEqual(reply, result);
  assert.deepEqual(events, os === 'android' ? ['p-android', '2000', 'removed'] : ['p-desktop']);
  if (os !== 'android') {
    const { position, duration } = result;
    player.recover({ at: 1, last: { position, duration } }, r => assert.deepEqual(r, result), () => assert.fail());
  }
}

if (process.argv[2]) session(process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
else for (const os of ['android', 'darwin', 'win32', 'web'])
  execFileSync(process.execPath, [__filename, os], { stdio: 'inherit' });
