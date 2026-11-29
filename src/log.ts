// Small in-memory journal (last 300 entries) for the `lumo` debug tool:
// errors, warnings, toasts shown to the user, failed requests, applied links.
// No imports on purpose — anything may log here.

export interface LogEntry {
  t: number; // ms since epoch
  level: 'error' | 'warn' | 'info';
  msg: string;
}

const MAX = 300;
const entries: LogEntry[] = [];

export function log(level: LogEntry['level'], ...parts: unknown[]) {
  const msg = parts
    .map((p) => (p instanceof Error ? p.message : typeof p === 'string' ? p : safeJson(p)))
    .join(' ')
    .slice(0, 2000);
  entries.push({ t: Date.now(), level, msg });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function logEntries(since = 0): LogEntry[] {
  return entries.filter((e) => e.t > since);
}

export function clearLog() {
  entries.length = 0;
}

function safeJson(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/** Capture console errors / warnings and uncaught errors into the journal. */
export function installLogCapture() {
  const wrap = (level: 'error' | 'warn') => {
    const orig = console[level].bind(console);
    console[level] = (...a: unknown[]) => {
      log(level, ...a);
      orig(...a);
    };
  };
  wrap('error');
  wrap('warn');
  window.addEventListener('error', (e) => log('error', 'uncaught:', e.message, e.filename ? `@${e.filename}:${e.lineno}` : ''));
  window.addEventListener('unhandledrejection', (e) => log('error', 'unhandled promise:', (e as PromiseRejectionEvent).reason));
}
