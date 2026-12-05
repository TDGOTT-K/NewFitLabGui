import { writeFile } from 'node:fs/promises'
import type { ConsoleMessage, Page, Request, Response } from '@playwright/test'

type Resource = { kind: 'document' | 'script'; path: string }
type ResponseSample = Resource & { status: number }
type DiagnosticWriter = (path: string, contents: string, options: { flag: 'wx'; signal: AbortSignal }) => Promise<void>
type FixtureInitFlag = 'planNameInitComplete' | 'officialCatalogInitComplete' | 'planLibraryCountsInitComplete'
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
function readDocument(fixtureInitFlag: FixtureInitFlag) {
  const library = document.querySelector<HTMLElement>('#library-page')
  const firstRow = library?.querySelector<HTMLButtonElement>('.library-row')
  const rowVisible = firstRow?.checkVisibility({ checkVisibilityCSS: true }) ?? null
  let hitTest: 'offscreen' | 'hit' | 'miss' | null = null
  if (firstRow && rowVisible) {
    const rect = firstRow.getBoundingClientRect()
    const left = Math.max(0, rect.left), right = Math.min(window.innerWidth, rect.right)
    const top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom)
    // Sample only: Playwright can scroll and retry, and this snapshot cannot
    // establish stability or what intercepted the original click.
    if (right <= left || bottom <= top) hitTest = 'offscreen'
    else {
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      hitTest = firstRow.contains(hit) ? 'hit' : 'miss'
    }
  }
  const hash = location.hash
  return {
    readyState: document.readyState,
    hash: ['', '#library', '#characters', '#fitting', '#sandbox'].includes(hash) ? hash : '[other]',
    appMounted: (document.getElementById('app')?.childElementCount ?? 0) > 0,
    viteErrorOverlay: !!document.querySelector('vite-error-overlay'),
    libraryPresent: library !== null,
    libraryVisible: library?.checkVisibility({ checkVisibilityCSS: true }) ?? null,
    rowCount: library?.querySelectorAll('.library-row').length ?? null,
    fixtureRowPresent: library ? !!library.querySelector('.library-row[data-fit-id="visual-rifter"]') : null,
    firstRow: firstRow ? {
      visible: rowVisible, disabled: firstRow.matches(':disabled') || !!firstRow.closest('[aria-disabled="true"]'),
      hitTest,
    } : null,
    fixtureInit: (window as Window & Partial<Record<FixtureInitFlag, boolean>>)[fixtureInitFlag] === true,
  }
}

async function captureDocument(page: Page, fixtureInitFlag: FixtureInitFlag) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const expired = new Promise<{ state: 'capture-timeout' }>(resolve => {
      timer = setTimeout(() => resolve({ state: 'capture-timeout' }), CAPTURE_MS)
    })
    return await Promise.race([page.evaluate(readDocument, fixtureInitFlag).then(value => ({ state: 'captured', ...value })), expired])
  } catch { return { state: 'capture-unavailable' } }
  finally { clearTimeout(timer) }
}

/** Observe only the synthetic test's first Library navigation/click. Attach
 * after failure, in an afterEach, so test timeout cannot skip observation. */
export function observeLibrarySetup(page: Page, baseURL: string | undefined, fixtureInitFlag: FixtureInitFlag = 'planNameInitComplete') {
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
  let navigationStarted: number | null = null
  let navigationElapsedMs: number | null = null
  return {
    startNavigation() { phase = 'navigate'; navigationStarted = performance.now() },
    waitForFirstRow(status: number | null) {
      phase = 'first-row'
      navigationStatus = status
      if (navigationStarted !== null) navigationElapsedMs = Math.round(performance.now() - navigationStarted)
    },
    stop,
    async retain(failed: boolean, outputPath: () => string, write: DiagnosticWriter = writeFile) {
      stop()
      if (!failed) return
      const document = await captureDocument(page, fixtureInitFlag)
      await write(outputPath(), JSON.stringify({ phase, navigationStatus, navigationElapsedMs, document, totals,
        responses, httpErrors, requestFailures, renderer }, null, 2) + '\n',
      { flag: 'wx', signal: AbortSignal.timeout(CAPTURE_MS) })
    },
  }
}

export { observeLibrarySetup as observePlanLibrarySetup }
