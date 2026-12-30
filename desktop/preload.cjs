const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumo', {
  proxy: {
    seal: input => ipcRenderer.invoke('proxy:seal', input),
    send: input => ipcRenderer.invoke('proxy:send', input),
    cancel: async input => ipcRenderer.send('proxy:cancel', input),
  },
  statsCode: () => ipcRenderer.invoke('lumo:statsCode'),
  os: process.platform, // darwin / win32
  cancelFetch: (id) => ipcRenderer.send('lumo:cancelFetch', id),
  fetch: (url, init) => ipcRenderer.invoke('lumo:fetch', url, init),
  playerStats: (id, ...values) => ipcRenderer.send('lumo:playerStats', id, ...values),
  updateEpisodes: (id, episodes) => ipcRenderer.send('lumo:playerEpisodes', id, episodes),
  warmIndex: (url, fileBytes, start) => ipcRenderer.invoke('lumo:warmIndex', url, fileBytes, start),
  cancelPlayer: id => ipcRenderer.send('lumo:cancelPlayer', id),
  filmScreen: on => ipcRenderer.invoke('lumo:filmScreen', on),
  openPlayer: (url, title, player, from, tracks) => ipcRenderer.invoke('lumo:openPlayer', url, title, player, from, tracks),
  onPlay: (cb) => {
    ipcRenderer.removeAllListeners('lumo:play');
    ipcRenderer.on('lumo:play', (_e, msg) => cb(msg));
  },
  players: () => ipcRenderer.invoke('lumo:players'),
  tsLocal: (action, opts) => ipcRenderer.invoke('lumo:tsLocal', action, opts),
  update: (url, quiet) => ipcRenderer.invoke('lumo:update', url, quiet),
  updateIdle: () => ipcRenderer.send('lumo:updateIdle'),
  onUpdateProgress: (cb) => {
    ipcRenderer.removeAllListeners('lumo:update-progress');
    ipcRenderer.on('lumo:update-progress', (_e, pct) => cb(pct));
  },
  onUrl: (cb) => {
    ipcRenderer.on('lumo:url', (_e, url) => cb(url));
    ipcRenderer.send('lumo:url-ready'); // deliver links that arrived before the UI
  },
});
