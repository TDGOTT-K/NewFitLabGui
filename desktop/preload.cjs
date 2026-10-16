const { contextBridge, ipcRenderer } = require('electron')

// Fixed controls and sanitized metadata only. No credential, URL or file API.
contextBridge.exposeInMainWorld('fitlabAccounts', {
  status: () => ipcRenderer.invoke('fitlab:accounts', 'status'),
  login: () => ipcRenderer.invoke('fitlab:accounts', 'login'),
  sync: characterId => ipcRenderer.invoke('fitlab:accounts', 'sync', { characterId }),
  forget: characterId => ipcRenderer.invoke('fitlab:accounts', 'forget', { characterId }),
  startup: (characterId, enabled) => ipcRenderer.invoke('fitlab:accounts', 'startup', { characterId, enabled }),
  market: enabled => ipcRenderer.invoke('fitlab:accounts', 'market', { enabled }),
})

contextBridge.exposeInMainWorld('fitlabWindow', {
  minimize: () => ipcRenderer.send('window', 'minimize'),
  toggleMaximize: () => ipcRenderer.send('window', 'toggleMaximize'),
  close: () => ipcRenderer.send('window', 'close'),
})
contextBridge.exposeInMainWorld('fitlabPersonalFits', {
  list: () => ipcRenderer.invoke('fitlab:personal-fits', 'list'),
  save: fit => ipcRenderer.invoke('fitlab:personal-fits', 'save', fit),
  delete: id => ipcRenderer.invoke('fitlab:personal-fits', 'delete', id),
  select: id => ipcRenderer.invoke('fitlab:personal-fits', 'select', id),
})

contextBridge.exposeInMainWorld('fitlabExternal', {
  open: destination => ipcRenderer.invoke('fitlab:external', destination),
})

// Status and public quotes only; no login URL, token, credentials or storage API.
contextBridge.exposeInMainWorld('fitlabProviders', {
  ssoStatus: () => ipcRenderer.invoke('fitlab:providers', 'ssoStatus'),
  marketQuote: typeId => ipcRenderer.invoke('fitlab:providers', 'marketQuote', { typeId }),
})

// Fixed operations only. No arbitrary IPC channels, commands, paths or process access.
contextBridge.exposeInMainWorld('fitlabEngine', {
  evaluateFit: params => ipcRenderer.invoke('fitlab:engine', 'evaluateFit', params),
  searchCatalog: params => ipcRenderer.invoke('fitlab:engine', 'searchCatalog', params),
  catalogType: params => ipcRenderer.invoke('fitlab:engine', 'catalogType', params),
  catalogCharges: params => ipcRenderer.invoke('fitlab:engine', 'catalogCharges', params),
  engineInfo: () => ipcRenderer.invoke('fitlab:engine', 'engineInfo', {}),
})
