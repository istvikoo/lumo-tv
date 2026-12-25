// Runs detached while Lumo quits. Two renames, so a logout in the middle has almost no time to hurt.
// OPEN: '' = stay closed, 'front' = open, 'back' = open behind the other apps.
const SCRIPT =
  'while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done; ' +
  'rm -rf "$OLD"; ' +
  'if mv "$APP" "$OLD"; then if mv "$NEW" "$APP"; then rm -rf "$OLD"; else mv "$OLD" "$APP"; fi; fi; ' +
  'case "$OPEN" in front) open "$APP";; back) open -g "$APP" --args --lumo-background;; esac';

module.exports = (pid, app, fresh, open = '') =>
  require('node:child_process').spawn('/bin/sh', ['-c', SCRIPT], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, PID: String(pid), APP: app, OLD: app + '.old', NEW: fresh, OPEN: open },
  });
