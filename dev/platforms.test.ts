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
