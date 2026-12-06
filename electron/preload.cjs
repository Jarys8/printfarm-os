'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('printfarm', {
  platform: 'desktop',
  bridge: {
    status: () => ipcRenderer.invoke('printfarm:bridge:status'),
    reveal: () => ipcRenderer.invoke('printfarm:bridge:reveal'),
    onJob: (callback) => {
      const handler = (_event, job) => callback(job);
      ipcRenderer.on('printfarm:bridge:job', handler);
      return () => ipcRenderer.removeListener('printfarm:bridge:job', handler);
    },
  },
  net: {
    scan: () => ipcRenderer.invoke('printfarm:net:scan'),
    probe: (input) => ipcRenderer.invoke('printfarm:net:probe', input),
  },
});
