// Minimal synthetic application: no Host, account, saved fit, preload or user profile.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
if (!process.env.GUI_TEARDOWN_FIXTURE_ROOT) throw new Error('Synthetic profile required')
app.setPath('userData', path.resolve(process.env.GUI_TEARDOWN_FIXTURE_ROOT))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 320, height: 240,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } })
  await window.loadURL('data:text/html,<title>GUI owned teardown fixture</title><p>Synthetic fixture only</p>')
})
app.on('window-all-closed', () => app.quit())
