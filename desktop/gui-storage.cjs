const path = require('node:path')
const { mkdirSync } = require('node:fs')

function configureGuiStorage(app, root) {
  // Preserve this GUI's existing Electron default (package name), including
  // Chromium's session path. Independent from legacy FitLab; no migration.
  const base = root ?? app.getPath('appData')
  if (!path.isAbsolute(base)) throw new Error('GUI data root must be absolute.')
  const directory = path.join(base, 'newfitlab-gui')
  mkdirSync(directory, { recursive: true })
  app.setPath('userData', directory)
  app.setPath('sessionData', directory)
}

function registerGuiStorageIpc(ipc, app, shell, isTrusted) {
  function location() {
    try {
      const directory = app.getPath('userData')
      return typeof directory === 'string' && path.isAbsolute(directory) ? directory : null
    } catch { return null }
  }
  ipc.handle('fitlab:gui-storage-location', (event, ...args) =>
    isTrusted(event) && args.length === 0 ? location() : null)
  ipc.handle('fitlab:open-gui-storage-folder', async (event, ...args) => {
    if (!isTrusted(event) || args.length !== 0) return false
    const directory = location()
    if (directory === null) return false
    // Electron resolves to an empty string on success, or an OS error string.
    try { return await shell.openPath(directory) === '' }
    catch { return false }
  })
}

module.exports = { configureGuiStorage, registerGuiStorageIpc }
