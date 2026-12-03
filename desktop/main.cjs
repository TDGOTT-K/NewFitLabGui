// Electron shell. Frameless window; the renderer draws its own title bar (AppHeader).
// FITLAB_DEV_URL points at the Vite dev server; otherwise dist/desktop.html is loaded.
const { app, BrowserWindow, ipcMain, shell, safeStorage } = require('electron')
const path = require('node:path')
const { HostTransport, hostOptions } = require('./host-transport.cjs')
const { registerHostIpc } = require('./host-ipc.cjs')
const { registerExternalLinks, handleExternalPopup } = require('./external-links.cjs')
const { MarketProvider } = require('./providers.cjs')
const { registerProviderIpc } = require('./provider-ipc.cjs')
const { createAnnouncements, registerAnnouncementIpc } = require('./announcements.cjs')
const { version } = require('../package.json')
const { configureGuiStorage, registerGuiStorageIpc } = require('./gui-storage.cjs')
const { PersonalFitLibrary, registerPersonalFitIpc } = require('./personal-fits.cjs')
const { Accounts, registerAccountIpc } = require('./accounts.cjs')
const { EveOAuth } = require('./eve-oauth.cjs')
const { createDraftCloseGuard } = require('./draft-close.cjs')
const { claimSingleInstance, registerQuitDrain } = require('./lifecycle.cjs')
configureGuiStorage(app, process.env.FITLAB_GUI_DATA_ROOT)
const windows = new Set()
const instance = claimSingleInstance(app, windows)
if (instance) start()

function start() {
  const engine = new HostTransport(hostOptions())
  const market = new MarketProvider({ consent: process.env.FITLAB_MARKET_CONSENT })
  const accounts = new Accounts(app.getPath('userData'), safeStorage,
    new EveOAuth({ openExternal: url => shell.openExternal(url) }), market)
  const library = new PersonalFitLibrary(app.getPath('userData'))
  const shutdown = registerQuitDrain(app, [library, accounts], () => {
    accounts.dispose(); market.enabled = false; engine.dispose()
  }, async () => {
    if (!instance.hasPendingFocus()) return false
    // Startup may itself have been interrupted by an early quit. Restore its
    // existing provider initialization before honoring the pending launch.
    await app.whenReady()
    await accounts.run('status')
    engine.start(); createWindow()
    return true
  })

  const isTrusted = event => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return windows.has(win) && event.senderFrame === event.sender.mainFrame
  }
  const draftClose = createDraftCloseGuard({ ipcMain, windows, isTrusted,
    fromSender: sender => BrowserWindow.fromWebContents(sender) })
  registerHostIpc(ipcMain, engine, isTrusted)
  registerExternalLinks(ipcMain, shell, isTrusted)
  registerGuiStorageIpc(ipcMain, app, shell, isTrusted)
  registerProviderIpc(ipcMain, market, isTrusted)
  const readAnnouncements = process.env.FITLAB_TEST_OFFLINE_ANNOUNCEMENTS === '1'
    ? () => ({ status: 'unavailable' }) : createAnnouncements({ version })
  registerAnnouncementIpc(ipcMain, readAnnouncements, isTrusted)
  registerAccountIpc(ipcMain, accounts, isTrusted)
  registerPersonalFitIpc(ipcMain, library, isTrusted)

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
    if (dev) {
      const url = new URL(dev)
      url.pathname = new URL('desktop.html', url).pathname
      win.loadURL(url.href)
    } else win.loadFile(path.join(__dirname, '..', 'dist', 'desktop.html'))
    instance.windowCreated(win)
  }

  ipcMain.on('window', (event, action) => {
    if (!isTrusted(event)) return
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (action === 'minimize') win.minimize()
    else if (action === 'toggleMaximize') win.isMaximized() ? win.unmaximize() : win.maximize()
    else if (action === 'close') win.close()
  })

  app.whenReady().then(async () => {
    if (shutdown.isDraining()) return
    await accounts.run('status')
    if (shutdown.isDraining()) return
    engine.start(); createWindow()
  })
  app.on('before-quit', event => {
    if (!windows.size) return
    // Consent/beforeunload must finish before will-quit can drain or dispose.
    event.preventDefault()
    draftClose.requestQuit()
  })
  app.on('window-all-closed', () => app.quit())
}
