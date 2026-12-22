const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tribe', {
  get: () => ipcRenderer.invoke('game:get'),
  onState: (fn) => ipcRenderer.on('state', (_e, snap) => fn(snap)),
  onCatchup: (fn) => ipcRenderer.on('catchup', (_e, c) => fn(c)),
  upgrade: (id) => ipcRenderer.invoke('game:upgrade', id),
  gift: (id, gift) => ipcRenderer.invoke('game:gift', id, gift),
  newPair: () => ipcRenderer.invoke('game:newPair'),
  person: (id) => ipcRenderer.invoke('game:person', id),
  pickLife: (after) => ipcRenderer.invoke('game:pickLife', after),
  economy: (clan) => ipcRenderer.invoke('game:economy', clan),
  history: () => ipcRenderer.invoke('game:history'),
  culture: (clan) => ipcRenderer.invoke('game:culture', clan),
  landMap: (clan) => ipcRenderer.invoke('game:landMap', clan),
  awaySeen: () => ipcRenderer.send('game:awaySeen'),
  start: {
    info: () => ipcRenderer.invoke('start:info'),
    preview: (seed) => ipcRenderer.invoke('start:preview', seed),
    newWorld: (seed) => ipcRenderer.invoke('start:newWorld', seed),
    quit: () => ipcRenderer.send('start:quit'),
  },
  speed: (v) => ipcRenderer.invoke('game:speed', v),
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.send('update:install'),
    on: (fn) => ipcRenderer.on('update', (_e, u) => fn(u)),
  },
  openMain: () => ipcRenderer.send('widget:open'),
  minimize: () => ipcRenderer.send('main:minimize'),
});
