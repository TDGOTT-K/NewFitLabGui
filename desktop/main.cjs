// Electron shell. Frameless window; the renderer draws its own title bar (AppHeader).
// FITLAB_DEV_URL points at the Vite dev server; otherwise dist/index.html is loaded.
const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('node:path')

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
  const dev = process.env.FITLAB_DEV_URL
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (dev) win.loadURL(dev)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

ipcMain.on('window', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  if (action === 'minimize') win.minimize()
  else if (action === 'toggleMaximize') win.isMaximized() ? win.unmaximize() : win.maximize()
  else if (action === 'close') win.close()
})

app.whenReady().then(createWindow)
app.on('window-all-closed', () => app.quit())
