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
// Dedicated fixed close-consent protocol; never exposes arbitrary channels.
contextBridge.exposeInMainWorld('fitlabDraftClose', {
  subscribe: (request, cancelled) => {
    const onRequest = (_event, value) => request(value)
    const onCancelled = (_event, id) => cancelled(id)
    ipcRenderer.on('fitlab:draft-close-request', onRequest)
    ipcRenderer.on('fitlab:draft-close-cancelled', onCancelled)
    return () => {
      ipcRenderer.removeListener('fitlab:draft-close-request', onRequest)
      ipcRenderer.removeListener('fitlab:draft-close-cancelled', onCancelled)
    }
  },
  ready: () => ipcRenderer.send('fitlab:draft-close-ready'),
  reply: (id, approved) => ipcRenderer.send('fitlab:draft-close-reply', { id, approved }),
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

// Combat authority stays in main: revisions/opIds, Host identity and native file dialogs.
contextBridge.exposeInMainWorld('fitlabCombat', {
  open: input => ipcRenderer.invoke('fitlab:combat', 'open', { input }),
  step: (sourceId, options) => ipcRenderer.invoke('fitlab:combat', 'step', { sourceId, options }),
  apply: (sourceId, input) => ipcRenderer.invoke('fitlab:combat', 'apply', { sourceId, input }),
  retry: sourceId => ipcRenderer.invoke('fitlab:combat', 'retry', { sourceId }),
  observe: (sourceId, owner) => ipcRenderer.invoke('fitlab:combat', 'observe', { sourceId, owner }),
  frames: (sourceId, fromTick, toTick) => ipcRenderer.invoke('fitlab:combat', 'frames', { sourceId, fromTick, toTick }),
  cancel: sourceId => ipcRenderer.invoke('fitlab:combat', 'cancel', { sourceId }),
  export: sourceId => ipcRenderer.invoke('fitlab:combat', 'export', { sourceId }),
  close: sourceId => ipcRenderer.invoke('fitlab:combat', 'close', { sourceId }),
  openReplay: () => ipcRenderer.invoke('fitlab:combat', 'openReplay', {}),
  status: sourceId => ipcRenderer.invoke('fitlab:combat', 'status', { sourceId }),
  manifest: sourceId => ipcRenderer.invoke('fitlab:combat', 'manifest', { sourceId }),
  frame: (sourceId, tick) => ipcRenderer.invoke('fitlab:combat', 'frame', { sourceId, tick }),
  record: (sourceId, tick) => ipcRenderer.invoke('fitlab:combat', 'record', { sourceId, tick }),
  entity: (sourceId, id, tick) => ipcRenderer.invoke('fitlab:combat', 'entity', { sourceId, id, tick }),
})
