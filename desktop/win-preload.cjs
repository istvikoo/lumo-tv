const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('player', {
  onState(callback) {
    ipcRenderer.on('player:state', (_, state) => callback(state));
  },
  send(action, value, completed) {
    ipcRenderer.send('player:action', action, value, completed);
  },
});
