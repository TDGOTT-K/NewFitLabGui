const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('fitlabWindow', {
  minimize: () => ipcRenderer.send('window', 'minimize'),
  toggleMaximize: () => ipcRenderer.send('window', 'toggleMaximize'),
  close: () => ipcRenderer.send('window', 'close'),
})
