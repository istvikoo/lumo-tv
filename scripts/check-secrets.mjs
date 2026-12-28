import { spawnSync } from 'node:child_process';

// Scan committed history only. Local builds and .env.local are intentionally private.
const args = ['git', '--log-opts=--all', '--redact=100', '--no-banner', '.'];
const run = (cmd, argv) => spawnSync(cmd, argv, { stdio: 'inherit' });
let result = run('gitleaks', args);
if (result.error?.code === 'ENOENT') {
  result = run('go', ['run', 'github.com/zricethezav/gitleaks/v8@v8.30.1', ...args]);
}
if (result.error) {
  console.error('Не вдалося запустити Gitleaks. Встановіть Gitleaks 8 або Go.', result.error.message);
}
process.exitCode = result.status ?? 1;
