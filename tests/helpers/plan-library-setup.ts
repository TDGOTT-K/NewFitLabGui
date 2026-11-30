import { writeFile } from 'node:fs/promises'
import type { ConsoleMessage, Page, Request, Response } from '@playwright/test'

type Resource = { kind: 'document' | 'script'; path: string }
type ResponseSample = Resource & { status: number }
type DiagnosticWriter = (path: string, contents: string, options: { flag: 'wx'; signal: AbortSignal }) => Promise<void>
const LIMIT = 24
const CAPTURE_MS = 1_000

function localPath(raw: string, origin: string): string | null {
  try {
    const url = new URL(raw)
    if (url.origin !== origin) return null
    // No credentials, query, arbitrary SPA route, or Vite /@fs machine path.
    return /^(?:\/|\/@vite\/client|\/(?:src|node_modules\/\.vite\/deps)\/[\w./@-]{1,160})$/.test(url.pathname)
      ? url.pathname : '[same-origin path redacted]'
  } catch { return null }
}

function rendererKind(message: string) {
  if (/quota(?:exceeded| exceeded)/i.test(message)) return 'storage-quota'
  if (/storage|access is denied/i.test(message)) return 'storage-or-access'
  if (/dynamically imported module|module script|failed to fetch/i.test(message)) return 'module-load'
  if (/syntaxerror|unexpected token|does not provide an export/i.test(message)) return 'module-syntax-or-export'
  return 'other'
}

// Serialized into the isolated browser. Never capture DOM text, saved data, or a raw URL.
function readDocument() {
  const library = document.querySelector<HTMLElement>('#library-page')
  const hash = location.hash
  return {
    readyState: document.readyState,
    hash: ['', '#library', '#characters', '#fitting', '#sandbox'].includes(hash) ? hash : '[other]',
    appMounted: (document.getElementById('app')?.childElementCount ?? 0) > 0,
    viteErrorOverlay: !!document.querySelector('vite-error-overlay'),
    libraryPresent: library !== null,
    libraryVisible: library?.checkVisibility({ checkVisibilityCSS: true }) ?? null,
    rowCount: library?.querySelectorAll('.library-row').length ?? null,
    fixtureInit: (window as Window & { planNameInitComplete?: boolean }).planNameInitComplete === true,
  }
}

async function captureDocument(page: Page) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const expired = new Promise<{ state: 'capture-timeout' }>(resolve => {
      timer = setTimeout(() => resolve({ state: 'capture-timeout' }), CAPTURE_MS)
    })
    return await Promise.race([page.evaluate(readDocument).then(value => ({ state: 'captured', ...value })), expired])
  } catch { return { state: 'capture-unavailable' } }
  finally { clearTimeout(timer) }
}

/** Observe only the synthetic test's first Library navigation/click. Attach
 * after failure, in an afterEach, so test timeout cannot skip observation. */
export function observePlanLibrarySetup(page: Page, baseURL: string | undefined) {
  const origin = baseURL && URL.canParse(baseURL) ? new URL(baseURL).origin : ''
  const responses: ResponseSample[] = []
  const httpErrors: ResponseSample[] = []
  const requestFailures: (Resource & { code: string })[] = []
  const renderer: { event: 'pageerror' | 'console-error' | 'crash'; kind: string; path?: string }[] = []
  const totals = { responses: 0, httpErrors: 0, requestFailures: 0, renderer: 0 }
  const keep = <T>(key: keyof typeof totals, list: T[], value: T) => {
    totals[key]++
    if (list.length < LIMIT) list.push(value)
  }
  const resource = (request: Request): Resource | null => {
    const kind = request.resourceType()
    if (kind !== 'document' && kind !== 'script') return null
    const path = localPath(request.url(), origin)
    return path === null ? null : { kind, path }
  }
  const onResponse = (response: Response) => {
    const observed = resource(response.request())
    if (!observed) return
    const status = response.status()
    const responseSample = { ...observed, status }
    if (status >= 400) keep('httpErrors', httpErrors, responseSample)
    else keep('responses', responses, responseSample)
  }
  const onFailure = (request: Request) => {
    const observed = resource(request)
    if (!observed) return
    const code = /^net::ERR_[A-Z0-9_]{1,60}$/.exec(request.failure()?.errorText ?? '')?.[0] ?? '[redacted]'
    keep('requestFailures', requestFailures, { ...observed, code })
  }
  const onPageError = (error: Error) => keep('renderer', renderer, { event: 'pageerror', kind: rendererKind(error.message) })
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() !== 'error') return
    const path = localPath(message.location().url, origin)
    keep('renderer', renderer, { event: 'console-error', kind: rendererKind(message.text()), ...(path ? { path } : {}) })
  }
  const onCrash = () => keep('renderer', renderer, { event: 'crash', kind: 'page-crash' })
  page.on('response', onResponse)
  page.on('requestfailed', onFailure)
  page.on('pageerror', onPageError)
  page.on('console', onConsole)
  page.on('crash', onCrash)
  const stop = () => {
    page.off('response', onResponse)
    page.off('requestfailed', onFailure)
    page.off('pageerror', onPageError)
    page.off('console', onConsole)
    page.off('crash', onCrash)
  }
  let phase: 'fixture-init' | 'navigate' | 'first-row' = 'fixture-init'
  let navigationStatus: number | null = null
  return {
    startNavigation() { phase = 'navigate' },
    waitForFirstRow(status: number | null) { phase = 'first-row'; navigationStatus = status },
    stop,
    async retain(failed: boolean, outputPath: () => string, write: DiagnosticWriter = writeFile) {
      stop()
      if (!failed) return
      const document = await captureDocument(page)
      await write(outputPath(), JSON.stringify({ phase, navigationStatus, document, totals,
        responses, httpErrors, requestFailures, renderer }, null, 2) + '\n',
      { flag: 'wx', signal: AbortSignal.timeout(CAPTURE_MS) })
    },
  }
}
