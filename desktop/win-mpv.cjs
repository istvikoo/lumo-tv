// Private IPC per viewing. The stream (including any credentials) never appears
// in the process command line. Ignore the user's standalone mpv configuration.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const { app } = require('electron');
const { createInterface } = require('node:readline');

const bin = path.join(app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '../vendor'), 'win-player', 'mpv.exe');
const properties = ('time-pos duration pause volume mute speed track-list chapter-list aid sid audio-delay sub-delay sub-scale sub-pos sub-color sub-back-color ' +
  'demuxer-cache-duration demuxer-cache-time demuxer-cache-state video-params video-codec hwdec-current container-fps frame-drop-count video-bitrate ' +
  'audio-bitrate seeking eof-reached cache-buffering-state paused-for-cache file-size media-title cache-speed video-format video-target-params').split(' ');

function start(host, onReady, onEvent, onFailure) {
  const pipe = '\\\\.\\pipe\\lumo-' + randomUUID();
  const hwnd = host.getNativeWindowHandle().readBigUInt64LE();
  const child = spawn(bin, [
    '--no-config', '--load-scripts=no', '--ytdl=no', '--osc=no', '--osd-level=0', '--no-input-default-bindings',
    '--input-vo-keyboard=no', '--window-dragging=no', '--no-terminal', '--idle=yes', '--keep-open=yes', '--keep-open-pause=no',
    '--wid=' + hwnd, '--input-ipc-server=' + pipe, '--d3d11-output-mode=window', '--vo=gpu-next', '--gpu-api=d3d11', '--hwdec=auto-safe',
    '--cache=yes', '--stream-buffer-size=4MiB', '--demuxer-max-bytes=32MiB', '--alang=ukr,uk', '--sid=no',
    '--sub-auto=no', '--audio-file-auto=no', '--autoload-files=no',
  ], { windowsHide: true, stdio: 'ignore' });
  let socket, retry, closed = false, connected = false;
  const deadline = Date.now() + 10000;
  child.once('error', fail);
  child.once('exit', fail);
  function fail() {
    if (!closed) onFailure();
  }
  function command(...command) {
    if (connected && !closed) socket.write(JSON.stringify({ command }) + '\n');
  }
  function connect() {
    socket = net.createConnection(pipe);
    socket.on('error', () => {}); // close also fires on failed connection
    socket.once('close', () => {
      if (closed) return;
      if (connected || Date.now() >= deadline) return fail();
      retry = setTimeout(connect, 40);
    });
    socket.once('connect', () => {
      if (closed) return;
      connected = true;
      createInterface({ input: socket }).on('line', line => {
        if (closed) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.event) onEvent(msg);
      }).on('error', fail);
      properties.forEach((name, i) => command('observe_property', i + 1, name));
      onReady();
    });
  }
  child.once('spawn', connect);
  return {
    command,
    close() {
      closed = true;
      clearTimeout(retry);
      socket?.destroy();
      child.kill();
    },
  };
}

module.exports = { bin, start };
