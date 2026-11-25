import { defineConfig } from 'vite';
import { mockPlugin } from './dev/mock';

export default defineConfig({
  base: './',
  plugins: [mockPlugin()],
  build: { target: 'es2017', cssTarget: 'chrome61' },
});
