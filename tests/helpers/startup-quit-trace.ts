const prefix = 'startup-quit-observed:'
const allowed = new Set([
  'draft-ready-ipc', 'draft-reply-approved-ipc', 'draft-reply-denied-ipc', 'draft-reply-invalid-ipc',
  'before-quit-blocked', 'before-quit-allowed', 'window-close-blocked', 'window-close-allowed',
  'unload-veto', 'window-closed', 'will-quit-blocked', 'will-quit-allowed', 'app-quit',
  'renderer-load-finished', 'renderer-load-failed', 'shutdown-error',
])

export function startupQuitTrace(now = () => performance.now()) {
  const started = now()
  const events: { elapsedMs: number; phase: string }[] = []
  let omitted = 0
  function mark(phase: string) {
    if (events.length === 32) { omitted++; return }
    events.push({ elapsedMs: Math.round(now() - started), phase })
  }
  return {
    mark,
    mainMessage(message: string) {
      if (message === 'GUI_SHUTDOWN_FAILED') { mark('shutdown-error'); return }
      if (!message.startsWith(prefix)) return
      const phase = message.slice(prefix.length)
      if (allowed.has(phase)) mark(phase)
    },
    diagnostic(process: { exitCode: number | null; signalCode: string | null } | undefined) {
      return JSON.stringify({ events, omitted, exitCode: process?.exitCode ?? null, signalCode: process?.signalCode ?? null })
    },
  }
}
