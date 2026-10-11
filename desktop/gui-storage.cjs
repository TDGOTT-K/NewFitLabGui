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

module.exports = { configureGuiStorage }
