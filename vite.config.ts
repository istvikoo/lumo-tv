import { defineConfig } from 'vite';
import { mockPlugin } from './dev/mock';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  base: './',
  plugins: [mockPlugin()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2017', cssTarget: 'chrome61' },
});
