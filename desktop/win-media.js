'use strict';

// mpv plays outside Chromium. A silent media element keeps the Windows transport
// controls active. Chromium ignores muted elements and transient sounds.
function silentAudio() {
  const samples = new Uint8Array(8000).fill(128);
  const header = new Uint8Array([
    82, 73, 70, 70, 100, 31, 0, 0, 87, 65, 86, 69, // RIFF, WAVE
    102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, // PCM, mono
    64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, // 8 kHz, unsigned 8-bit
    100, 97, 116, 97, 64, 31, 0, 0, // data
  ]);
  const audio = new Audio(URL.createObjectURL(new Blob([header, samples], { type: 'audio/wav' })));
  audio.loop = true;
  return audio;
}

function createMediaSession(actions) {
  const session = navigator.mediaSession;
  if (!session) return;
  const audio = silentAudio();
  const handlers = new Map();
  let stopped = false;
  let hasPosition = false;

  function bind(name, handler) {
    if (handlers.get(name) === handler) return;
    try {
      session.setActionHandler(name, handler);
    } catch (error) {
      if (error.name !== 'NotSupportedError') throw error;
    }
    handlers.set(name, handler);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    for (const name of handlers.keys()) bind(name, null);
    session.playbackState = 'none';
    session.metadata = null;
    session.setPositionState();
  }

  window.addEventListener('pagehide', stop, { once: true });
  for (const [name, handler] of Object.entries(actions)) {
    if (name !== 'previoustrack' && name !== 'nexttrack') bind(name, handler);
  }

  function update({ title, artist, playing, duration, position, rate, previous, next }) {
    if (stopped) return;
    if (session.metadata?.title !== title || session.metadata.artist !== artist) {
      session.metadata = new MediaMetadata({ title, artist });
    }
    bind('previoustrack', previous ? actions.previoustrack : null);
    bind('nexttrack', next ? actions.nexttrack : null);
    const playbackState = playing ? 'playing' : 'paused';
    if (session.playbackState !== playbackState) {
      session.playbackState = playbackState;
      if (playing) audio.play().catch(() => {});
      else audio.pause();
    }
    if (Number.isFinite(duration) && duration > 0 && Number.isFinite(position) && Number.isFinite(rate) && rate > 0) {
      session.setPositionState({ duration, position: Math.max(0, Math.min(position, duration)), playbackRate: rate });
      hasPosition = true;
    } else if (hasPosition) {
      session.setPositionState();
      hasPosition = false;
    }
  }
  return { update, stop };
}
