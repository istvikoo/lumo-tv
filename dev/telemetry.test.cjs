const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const vm = require('node:vm');

(async () => {
  const code = buildSync({
    entryPoints: ['src/telemetry.ts'], bundle: true, write: false, format: 'iife', globalName: 'stats',
    define: { 'import.meta.env': JSON.stringify({ VITE_STATS_URL: 'https://stats.example.org/stats/report' }),
      __APP_VERSION__: '"0.38.2"' },
  }).outputFiles[0].text;
  const store = new Map();
  const storage = () => ({
    getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k),
  });
  const callbacks = {};
  const reports = [];
  let timer;
  const window = {
    lumo: { os: 'darwin', statsCode: async () => 'AB12CD34' }, addEventListener: (k,fn) => callbacks[k] = fn,
    setTimeout: fn => { timer = fn; }, clearTimeout: () => { timer = undefined; },
    fetch: async (_, opts) => reports.push(JSON.parse(opts.body)),
  };
  const ctx = vm.createContext({ window, localStorage: storage(), sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { onLine: true, language: 'uk-UA' }, screen: { width: 1280, height: 720 },
    crypto, AbortController, document: { documentElement: { classList: { add() {} } }, addEventListener: window.addEventListener } });
  vm.runInContext(code, ctx);
  const stats = ctx.stats;
  stats.installStats();
  assert.equal(stats.statsEnabled(), true);
  await timer();
  assert.equal(reports[0].platform, 'macos');
  assert.equal(reports[0].launches, 1);
  stats.installStats();
  await timer();
  assert.equal(reports[1].id, reports[0].id);
  assert.equal(reports[1].launches, 2);
  assert.ok(reports[1].seq > reports[0].seq);
  stats.setStats(false);
  stats.installStats();
  callbacks.online();
  assert.equal(timer, undefined);
  assert.equal(stats.statsEnabled(), false);
  stats.setStats(true);
  await timer();
  assert.equal(reports[2].id, reports[0].id);
  assert.equal(reports[2].launches, 1);
  console.log('Telemetry OK');
})();
