// Electron shell. Frameless window; the renderer draws its own title bar (AppHeader).
// FITLAB_DEV_URL points at the Vite dev server; otherwise dist/index.html is loaded.
const { app, BrowserWindow, ipcMain, shell, safeStorage } = require('electron')
const path = require('node:path')
const { HostTransport, hostOptions } = require('./host-transport.cjs')
const { registerHostIpc } = require('./host-ipc.cjs')
const { registerExternalLinks, handleExternalPopup } = require('./external-links.cjs')
const { MarketProvider } = require('./providers.cjs')
const { registerProviderIpc } = require('./provider-ipc.cjs')
const { configureGuiStorage } = require('./gui-storage.cjs')
const { PersonalFitLibrary, registerPersonalFitIpc } = require('./personal-fits.cjs')
const { Accounts, registerAccountIpc } = require('./accounts.cjs')
const { EveOAuth } = require('./eve-oauth.cjs')
const { createDraftCloseGuard } = require('./draft-close.cjs')
configureGuiStorage(app, process.env.FITLAB_GUI_DATA_ROOT)
const engine = new HostTransport(hostOptions())
const market = new MarketProvider({ consent: process.env.FITLAB_MARKET_CONSENT })
const accounts = new Accounts(app.getPath('userData'), safeStorage,
  new EveOAuth({ openExternal: url => shell.openExternal(url) }), market)
const windows = new Set()

const isTrusted = event => {
  const win = BrowserWindow.fromWebContents(event.sender)
  return windows.has(win) && event.senderFrame === event.sender.mainFrame
}
const draftClose = createDraftCloseGuard({ ipcMain, windows, isTrusted,
  fromSender: sender => BrowserWindow.fromWebContents(sender) })
registerHostIpc(ipcMain, engine, isTrusted)
registerExternalLinks(ipcMain, shell, isTrusted)
registerProviderIpc(ipcMain, market, isTrusted)
registerAccountIpc(ipcMain, accounts, isTrusted)
registerPersonalFitIpc(ipcMain, new PersonalFitLibrary(app.getPath('userData')), isTrusted)

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    frame: false,
    backgroundColor: '#090e13',
    icon: path.join(__dirname, '..', 'public', 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  windows.add(win)
  draftClose.attach(win)
  win.on('closed', () => windows.delete(win))
  const dev = process.env.FITLAB_DEV_URL
  win.webContents.setWindowOpenHandler(({ url }) => handleExternalPopup(shell, url))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (dev) win.loadURL(dev)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

ipcMain.on('window', (event, action) => {
  if (!isTrusted(event)) return
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  if (action === 'minimize') win.minimize()
  else if (action === 'toggleMaximize') win.isMaximized() ? win.unmaximize() : win.maximize()
  else if (action === 'close') win.close()
})

app.whenReady().then(async () => { await accounts.run('status'); engine.start(); createWindow() })
let quitting = false
app.on('before-quit', event => {
  if (quitting) return
  event.preventDefault()
  // Consent and all existing beforeunload vetoes run BEFORE disposal. Queue
  // flushing/single-writer ownership remains a separate issue, not this guard.
  if (windows.size) { draftClose.requestQuit(); return }
  accounts.dispose(); market.enabled = false; engine.dispose()
  // Let an already-started atomic write finish; no new operations can begin.
  accounts.queue.finally(() => { quitting = true; app.quit() })
})
app.on('window-all-closed', () => app.quit())
