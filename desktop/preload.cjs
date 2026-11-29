const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumo', {
  fetch: (url, init) => ipcRenderer.invoke('lumo:fetch', url, init),
  openPlayer: (url, title, player) => ipcRenderer.invoke('lumo:openPlayer', url, title, player),
  players: () => ipcRenderer.invoke('lumo:players'),
  tsLocal: (action, opts) => ipcRenderer.invoke('lumo:tsLocal', action, opts),
  onUrl: (cb) => {
    ipcRenderer.on('lumo:url', (_e, url) => cb(url));
    ipcRenderer.send('lumo:url-ready'); // deliver links that arrived before the UI
  },
});
