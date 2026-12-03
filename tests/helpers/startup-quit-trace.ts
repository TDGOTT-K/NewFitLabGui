import type { Page, Request, Response } from '@playwright/test'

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

// A continued route only authorizes the fetch. Observe the actual transfer
// separately without waiting for it or logging a URL, response body or error.
export function observeStartupModule(page: Page, baseURL: string, mark: (phase: string) => void) {
  const origin = new URL(baseURL).origin
  const isModule = (request: Request) => {
    const url = new URL(request.url())
    return url.origin === origin && url.pathname === '/src/App.svelte'
  }
  const response = (value: Response) => {
    if (!isModule(value.request())) return
    mark(value.ok() || value.status() === 304 ? 'app-module-response-ok' : 'app-module-response-not-ok')
  }
  const finished = (request: Request) => { if (isModule(request)) mark('app-module-transfer-finished') }
  const failed = (request: Request) => { if (isModule(request)) mark('app-module-transfer-failed') }
  const pageError = () => mark('renderer-page-error')
  const crash = () => mark('renderer-crashed')
  page.on('response', response)
  page.on('requestfinished', finished)
  page.on('requestfailed', failed)
  page.on('pageerror', pageError)
  page.on('crash', crash)
  return () => {
    page.off('response', response)
    page.off('requestfinished', finished)
    page.off('requestfailed', failed)
    page.off('pageerror', pageError)
    page.off('crash', crash)
  }
}
