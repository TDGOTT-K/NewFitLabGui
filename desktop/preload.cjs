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
  rename: (id, name) => ipcRenderer.invoke('fitlab:personal-fits', 'rename', { id, name }),
  notes: (id, notes) => ipcRenderer.invoke('fitlab:personal-fits', 'notes', { id, notes }),
  delete: id => ipcRenderer.invoke('fitlab:personal-fits', 'delete', id),
  select: id => ipcRenderer.invoke('fitlab:personal-fits', 'select', id),
})

contextBridge.exposeInMainWorld('fitlabExternal', {
  open: destination => ipcRenderer.invoke('fitlab:external', destination),
})

// Only the already configured GUI folder; the renderer cannot choose a path.
contextBridge.exposeInMainWorld('fitlabGuiStorage', {
  location: () => ipcRenderer.invoke('fitlab:gui-storage-location'),
  openFolder: () => ipcRenderer.invoke('fitlab:open-gui-storage-folder'),
})

// Status and public quotes only; no login URL, token, credentials or storage API.
contextBridge.exposeInMainWorld('fitlabProviders', {
  ssoStatus: () => ipcRenderer.invoke('fitlab:providers', 'ssoStatus'),
  marketQuote: typeId => ipcRenderer.invoke('fitlab:providers', 'marketQuote', { typeId }),
})

contextBridge.exposeInMainWorld('fitlabAnnouncements', {
  refresh: () => ipcRenderer.invoke('fitlab:announcements'),
})

// Fixed operations only. No arbitrary IPC channels, commands, paths or process access.
contextBridge.exposeInMainWorld('fitlabEngine', {
  evaluateFit: params => ipcRenderer.invoke('fitlab:engine', 'evaluateFit', params),
  searchCatalog: params => ipcRenderer.invoke('fitlab:engine', 'searchCatalog', params),
  catalogType: params => ipcRenderer.invoke('fitlab:engine', 'catalogType', params),
  catalogCharges: params => ipcRenderer.invoke('fitlab:engine', 'catalogCharges', params),
  engineInfo: () => ipcRenderer.invoke('fitlab:engine', 'engineInfo', {}),
  capacitorUsage: params => ipcRenderer.invoke('fitlab:engine', 'capacitorUsage', params),
  capacitorAverage: params => ipcRenderer.invoke('fitlab:engine', 'capacitorAverage', params),
  capacitorDiscrete: params => ipcRenderer.invoke('fitlab:engine', 'capacitorDiscrete', params),
  turretApplication: params => ipcRenderer.invoke('fitlab:engine', 'turretApplication', params),
  missileApplication: params => ipcRenderer.invoke('fitlab:engine', 'missileApplication', params),
  catalogDescription: params => ipcRenderer.invoke('fitlab:engine', 'catalogDescription', params),
  catalogTraits: params => ipcRenderer.invoke('fitlab:engine', 'catalogTraits', params),
  catalogEffects: params => ipcRenderer.invoke('fitlab:engine', 'catalogEffects', params),
  projectSkillPoints: params => ipcRenderer.invoke('fitlab:engine', 'projectSkillPoints', params),
  adjustSkillPrerequisites: params => ipcRenderer.invoke('fitlab:engine', 'adjustSkillPrerequisites', params),
  analyzePlan: params => ipcRenderer.invoke('fitlab:engine', 'analyzePlan', params),
  rollBoosters: params => ipcRenderer.invoke('fitlab:engine', 'rollBoosters', params),
  verifyBoosterReceipt: params => ipcRenderer.invoke('fitlab:engine', 'verifyBoosterReceipt', params),
})
