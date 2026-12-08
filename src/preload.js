const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tribe', {
  get: () => ipcRenderer.invoke('game:get'),
  onState: (fn) => ipcRenderer.on('state', (_e, snap) => fn(snap)),
  onCatchup: (fn) => ipcRenderer.on('catchup', (_e, c) => fn(c)),
  upgrade: (id) => ipcRenderer.invoke('game:upgrade', id),
  newPair: () => ipcRenderer.invoke('game:newPair'),
  person: (id) => ipcRenderer.invoke('game:person', id),
  awaySeen: () => ipcRenderer.send('game:awaySeen'),
  reset: () => ipcRenderer.invoke('game:reset'),
  speed: (v) => ipcRenderer.invoke('game:speed', v),
  openMain: () => ipcRenderer.send('widget:open'),
  minimize: () => ipcRenderer.send('main:minimize'),
});
