// Every wait of one viewing for the Lumo log: start, seeks and stalls. Slow ones say what the
// player read, what the swarm delivered and what TorrServer already had. No addresses or titles.
// The same lines as StreamJournal.java writes.
const LIMIT = 30, SLOW_MS = 4000;

function clock(ms) {
  const s = Math.floor(ms / 1000), two = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

module.exports = function journal() {
  const lines = [];
  let wait = null, waits = 0, stalls = 0, waited = 0;

  function line(now) {
    const ms = now - wait.since;
    const text = `${wait.kind} ${clock(wait.position)} ${(ms / 1000).toFixed(1)}s`;
    if (ms < SLOW_MS || !wait.samples) return text;
    const mbit = bytes => (bytes * 8 / 1e6).toFixed(1);
    return `${text} [read ${mbit(wait.read / wait.samples)}, swarm ${wait.swarmSamples ? mbit(wait.swarm / wait.swarmSamples) : '?'
    } Mbit/s, ready ${wait.ready < 0 ? '?' : Math.floor(wait.ready / 1048576)} MB]`;
  }

  return {
    /** kind: '' = it plays. Speeds in bytes/s and bytes on the server, negative or NaN = unknown. */
    note(kind, now, position, read, swarm, ready) {
      if (!kind) {
        if (!wait) return;
        waits++;
        waited += now - wait.since;
        if (wait.kind === 'stall') stalls++;
        if (lines.length < LIMIT) lines.push(line(now));
        wait = null;
        return;
      }
      // Seeking again before the picture returns is one longer wait.
      wait ??= { since: now, samples: 0, read: 0, swarm: 0, swarmSamples: 0, ready: -1 };
      if (wait.kind !== kind || kind === 'seek') Object.assign(wait, { kind, position });
      wait.samples++;
      if (read > 0) wait.read += read;
      if (swarm >= 0) {
        wait.swarmSamples++;
        wait.swarm += swarm;
      }
      if (ready >= 0) wait.ready = ready;
    },
    /** Includes the wait the viewer did not sit through. */
    text(now) {
      const all = [...lines];
      if (wait) all.push(line(now) + ' unfinished');
      if (waits > lines.length) all.push(`+${waits - lines.length} more`);
      return `waits ${waits}, stalls ${stalls}, ${Math.floor(waited / 1000)}s in all: ${all.join('; ')}`;
    },
  };
};
