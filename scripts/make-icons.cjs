// Rasterizes the icon SVGs (build/icon.svg, build/icons/*.svg) into the PNGs the builds use.
//   npx electron scripts/make-icons.cjs
// Electron draws them exactly like a browser would (ImageMagick's own SVG renderer doesn't do text well).
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const res = path.join(root, 'android/app/src/main/res');
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const jobs = [{ svg: 'build/icon.svg', out: 'build/icon.png', w: 1024, h: 1024 }];
for (const [d, k] of Object.entries(dens)) {
  jobs.push({ svg: 'build/icons/foreground.svg', out: `${res}/mipmap-${d}/ic_launcher_foreground.png`, w: 108 * k, h: 108 * k });
  jobs.push({ svg: 'build/icons/legacy.svg', out: `${res}/mipmap-${d}/ic_launcher.png`, w: 48 * k, h: 48 * k });
  jobs.push({ svg: 'build/icons/round.svg', out: `${res}/mipmap-${d}/ic_launcher_round.png`, w: 48 * k, h: 48 * k });
}
jobs.push({ svg: 'build/icons/banner.svg', out: `${res}/drawable-xhdpi/banner.png`, w: 640, h: 360 });
// splash screens (Capacitor's launch theme shows @drawable/splash): the mark in the middle, same sizes as Capacitor's
const splash = { '': [480, 320], 'land-mdpi': [480, 320], 'land-hdpi': [800, 480], 'land-xhdpi': [1280, 720], 'land-xxhdpi': [1600, 960], 'land-xxxhdpi': [1920, 1280],
  'port-mdpi': [320, 480], 'port-hdpi': [480, 800], 'port-xhdpi': [720, 1280], 'port-xxhdpi': [960, 1600], 'port-xxxhdpi': [1280, 1920] };
for (const [q, [w, h]] of Object.entries(splash))
  jobs.push({ svg: 'build/icons/splash-mark.svg', out: `${res}/drawable${q ? '-' + q : ''}/splash.png`, w, h, mark: Math.round(Math.min(w, h) * 0.36), bg: '#12151c' });

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  for (const j of jobs) {
    const svg = fs.readFileSync(path.join(root, j.svg), 'utf8');
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    const html = j.mark
      ? `<html><body style="margin:0;width:${j.w}px;height:${j.h}px;background:${j.bg};display:flex;align-items:center;justify-content:center"><img src="${src}" style="width:${j.mark}px;height:${j.mark}px"></body></html>`
      : `<html><body style="margin:0;background:transparent"><img src="${src}" style="width:${j.w}px;height:${j.h}px;display:block"></body></html>`;
    win.setContentSize(j.w, j.h);
    await win.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
    await new Promise((r) => setTimeout(r, 150));
    const img = (await win.webContents.capturePage({ x: 0, y: 0, width: j.w, height: j.h })).resize({ width: j.w, height: j.h, quality: 'best' });
    const out = path.isAbsolute(j.out) ? j.out : path.join(root, j.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, img.toPNG());
    console.log('✓', path.relative(root, out), `${j.w}×${j.h}`);
  }
  app.quit();
});
