// Main-process coordination only. No renderer privileges, persistence format or
// draft consent protocol lives here.
function claimSingleInstance(app, windows) {
  // Call only after configureGuiStorage: Electron keys the process singleton to
  // userData. A secondary must not construct services or register startup/IPC.
  if (!app.requestSingleInstanceLock()) { app.quit(); return null }
  let focusPending = false
  const closing = new WeakMap()
  const focus = () => {
    const win = [...windows].find(win => !win.isDestroyed() && !closing.has(win))
    if (!win) { focusPending = true; return }
    focusPending = false
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  }
  app.on('second-instance', focus)
  return {
    hasPendingFocus: () => focusPending,
    windowCreated(win) {
      const cancelled = attempt => {
        if (closing.get(win) !== attempt) return
        closing.delete(win)
        if (focusPending) focus()
      }
      win.on('close', event => {
        const attempt = {}
        closing.set(win, attempt)
        // Inspect after all close/consent listeners. A veto keeps this window
        // usable; a later close attempt must not inherit its pending focus.
        setImmediate(() => { if (event.defaultPrevented) cancelled(attempt) })
      })
      win.webContents.on('will-prevent-unload', event => {
        const attempt = closing.get(win)
        if (!attempt) return
        // Electron cancels unload by default; preventDefault here instead
        // overrides the renderer veto. Observe that choice without changing it.
        setImmediate(() => { if (!event.defaultPrevented) cancelled(attempt) })
      })
      win.on('closed', () => closing.delete(win))
      if (focusPending) focus()
    },
  }
}

async function settleWriteQueues(writers) {
  let failed = false
  for (;;) {
    const tails = writers.map(writer => writer.queue)
    const results = await Promise.allSettled(tails)
    failed ||= results.some(result => result.status === 'rejected')
    // Already accepted operations can extend a queue while an earlier tail is
    // settling. Check all owners together, not just the first captured promises.
    if (writers.every((writer, index) => writer.queue === tails[index])) {
      if (failed) throw new Error('GUI_SHUTDOWN_FAILED')
      return
    }
  }
}

function registerQuitDrain(app, writers, dispose, resume = () => false) {
  let draining = null, ready = false
  app.on('will-quit', event => {
    if (ready) return
    event.preventDefault()
    if (draining) return
    // will-quit follows normal window close/beforeunload. Until then services
    // stay usable, and independent Characters/draft-consent vetoes still work.
    // Characters uses synchronous localStorage.setItem, not a main write queue.
    draining = settleWriteQueues(writers).then(async () => {
      // Leave the prevented will-quit dispatch before either recreating a
      // window or retrying quit. A second launch while no windows exist still
      // belongs to this primary; do not discard it when the queues settle.
      await new Promise(resolve => setImmediate(resolve))
      if (await resume()) { draining = null; return }
      dispose()
      ready = true
      app.quit()
    }).catch(() => {
      // Unexpected queue failures must not become an unhandled rejection or a
      // successful shutdown. Never log private filesystem/account details.
      console.error('GUI_SHUTDOWN_FAILED')
    })
  })
  // These are the existing settling tails: individual operation errors still
  // belong to the original caller. Drain is not a claim that every save worked,
  // nor a Chromium localStorage fsync guarantee.
  return { isDraining: () => draining !== null }
}

module.exports = { claimSingleInstance, registerQuitDrain }
