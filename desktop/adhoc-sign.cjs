// electron-builder afterPack hook: ad-hoc sign the app so Apple Silicon runs it
// (no Apple Developer certificate needed for personal use).
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  const appPath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
};
