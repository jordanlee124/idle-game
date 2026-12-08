const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('factory', {
  get: () => ipcRenderer.invoke('game:get'),
  onState: (fn) => ipcRenderer.on('state', (_e, snap) => fn(snap)),
  click: () => ipcRenderer.send('game:click'),
  buy: (id, qty) => ipcRenderer.send('game:buy', id, qty),
  upgrade: (id) => ipcRenderer.send('game:upgrade', id),
  buyAllUpgrades: () => ipcRenderer.send('game:buyAllUpgrades'),
  awaySeen: () => ipcRenderer.send('game:awaySeen'),
  reset: () => ipcRenderer.invoke('game:reset'),
  openMain: () => ipcRenderer.send('widget:open'),
  minimize: () => ipcRenderer.send('main:minimize'),
});
