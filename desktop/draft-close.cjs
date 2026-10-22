const { randomUUID } = require('node:crypto')

/** Fixed, trusted main-frame consent only. This does not own writers or flush
 * queues. Services stay alive until every window has actually closed, including
 * any independent renderer beforeunload veto. Unknown/unready renderers block. */
function createDraftCloseGuard({ ipcMain, windows, isTrusted, fromSender }) {
  const states = new Map()
  const send = (win, state) => {
    if (state.ready && state.pending && !win.webContents.isDestroyed()) {
      win.webContents.send('fitlab:draft-close-request', state.pending)
    }
  }
  const request = (win, kind) => {
    const state = states.get(win)
    if (!state || state.pending) return
    state.pending = { id: randomUUID(), kind }
    send(win, state)
  }
  ipcMain.on('fitlab:draft-close-ready', event => {
    if (!isTrusted(event)) return
    const win = fromSender(event.sender), state = states.get(win)
    if (!windows.has(win) || !state) return
    if (state.ready) return
    state.ready = true; send(win, state)
  })
  ipcMain.on('fitlab:draft-close-reply', (event, reply) => {
    if (!isTrusted(event)) return
    const win = fromSender(event.sender), state = states.get(win)
    if (!windows.has(win) || !state?.ready || !state.pending || !reply ||
      reply.id !== state.pending.id || typeof reply.approved !== 'boolean') return
    const id = state.pending.id
    state.pending = null
    if (!reply.approved) return
    state.approved = id
    win.close()
  })
  return {
    attach(win) {
      const state = { ready: false, pending: null, approved: null, closing: null }
      states.set(win, state)
      win.on('close', event => {
        if (state.approved) {
          state.closing = state.approved; state.approved = null
          return
        }
        event.preventDefault(); request(win, 'close')
      })
      win.webContents.on('will-prevent-unload', () => {
        // Deliberately do NOT preventDefault: that would bypass Characters.
        const id = state.closing
        state.closing = null
        if (id && !win.webContents.isDestroyed()) win.webContents.send('fitlab:draft-close-cancelled', id)
      })
      win.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
        if (!mainFrame || inPlace) return
        state.ready = false; state.approved = null; state.closing = null
        if (state.pending) state.pending = { id: randomUUID(), kind: state.pending.kind }
      })
      win.on('closed', () => states.delete(win))
    },
    requestQuit() { for (const win of windows) if (!win.isDestroyed()) request(win, 'quit') },
  }
}
module.exports = { createDraftCloseGuard }
