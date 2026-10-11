// The renderer selects a public destination, never a URL/protocol or shell command.
const DESTINATIONS = Object.freeze({
  website: 'https://imfishman.com/',
  email: 'mailto:wzx2377951590@gmail.com',
})

async function openExternalDestination(shell, destination) {
  if (typeof destination !== 'string' || !Object.hasOwn(DESTINATIONS, destination)) return false
  try { await shell.openExternal(DESTINATIONS[destination]); return true }
  catch { return false }
}

function registerExternalLinks(ipcMain, shell, isTrusted) {
  ipcMain.handle('fitlab:external', (event, destination) => {
    if (!isTrusted(event)) return false
    return openExternalDestination(shell, destination)
  })
}

function handleExternalPopup(shell, url) {
  const destination = Object.keys(DESTINATIONS).find(key => DESTINATIONS[key] === url)
  if (destination) void openExternalDestination(shell, destination)
  return { action: 'deny' }
}

module.exports = { registerExternalLinks, handleExternalPopup }
