const path = require('node:path')
const { mkdirSync } = require('node:fs')

function configureGuiStorage(app, root) {
  // Deliberately independent from legacy FitLab. No probing, copying or migration.
  const base = root ?? app.getPath('appData')
  if (!path.isAbsolute(base)) throw new Error('GUI data root must be absolute.')
  const directory = path.join(base, 'NewFitLabGui')
  mkdirSync(path.join(directory, 'Chromium'), { recursive: true })
  app.setPath('userData', directory)
  app.setPath('sessionData', path.join(directory, 'Chromium'))
}

module.exports = { configureGuiStorage }
