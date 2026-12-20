// Sign only the merged app. Signing each architecture first creates conflicting CodeResources.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin' || ctx.arch !== require('electron-builder').Arch.universal) return;
  const appPath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
};
