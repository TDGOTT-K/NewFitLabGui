import { EventEmitter } from 'node:events'
import type { Page } from '@playwright/test'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { observePlanLibrarySetup } from '../../tests/helpers/plan-library-setup'

const origin = 'http://127.0.0.1:5310'
const documentState = {
  readyState: 'complete', hash: '#library', appMounted: true, viteErrorOverlay: false,
  libraryPresent: true, libraryVisible: true, rowCount: 0, fixtureInit: true,
}

function fakePage() {
  const events = new EventEmitter()
  const evaluate = vi.fn().mockResolvedValue(documentState)
  const page = Object.assign(events, { evaluate }) as unknown as Page
  const request = (url: string, resourceType = 'script', errorText = 'net::ERR_ABORTED') => ({
    url: () => url, resourceType: () => resourceType, failure: () => ({ errorText }),
  })
  const response = (status: number, url: string, kind?: string) =>
    events.emit('response', { status: () => status, request: () => request(url, kind) })
  return { page, events, evaluate, request, response }
}

describe('plan naming Library setup failure evidence', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('retains bounded sanitized evidence after a synthetic failure before the row', async () => {
    const { page, events, request, response } = fakePage()
    const setup = observePlanLibrarySetup(page, origin)
    const write = vi.fn<(path: string, data: string, options: { flag: string; signal: AbortSignal }) => Promise<void>>()
    setup.startNavigation()
    response(200, origin + '/?synthetic-secret=redact', 'document')
    for (let i = 0; i < 80; i++) response(200, origin + '/src/start.ts?synthetic-secret=redact')
    response(503, origin + '/src/main.ts?synthetic-secret=redact')
    response(404, origin + '/@fs/D:/personal-path')
    response(500, 'https://example.invalid/synthetic-secret')
    events.emit('requestfailed', request(origin + '/src/lazy.ts'))
    events.emit('requestfailed', request(origin + '/src/broken.ts', 'script', 'synthetic-secret'))
    events.emit('pageerror', new Error('Failed to fetch dynamically imported module: synthetic-secret'))
    events.emit('console', {
      type: () => 'error', text: () => 'QuotaExceededError: synthetic-secret',
      location: () => ({ url: origin + '/src/storage.ts?synthetic-secret=redact' }),
    })
    setup.waitForFirstRow(200)

    await setup.retain(true, () => 'case-output/plan-naming-library-setup.json', write)

    expect(write).toHaveBeenCalledOnce()
    const [path, contents, flags] = write.mock.calls[0]!
    expect(path).toBe('case-output/plan-naming-library-setup.json')
    expect(flags.flag).toBe('wx')
    expect(contents).not.toMatch(/synthetic-secret|personal-path|example\.invalid/)
    const capture = JSON.parse(contents)
    expect(capture).toMatchObject({
      phase: 'first-row', navigationStatus: 200, document: { state: 'captured', ...documentState },
      totals: { responses: 81, httpErrors: 2, requestFailures: 2, renderer: 2 },
      httpErrors: [{ kind: 'script', path: '/src/main.ts', status: 503 },
        { kind: 'script', path: '[same-origin path redacted]', status: 404 }],
      requestFailures: [{ path: '/src/lazy.ts', code: 'net::ERR_ABORTED' }, { path: '/src/broken.ts', code: '[redacted]' }],
      renderer: [{ event: 'pageerror', kind: 'module-load' },
        { event: 'console-error', kind: 'storage-quota', path: '/src/storage.ts' }],
    })
    expect(capture.responses).toHaveLength(24)
    expect(capture.responses[0]).toEqual({ kind: 'document', path: '/', status: 200 })
    expect(events.eventNames()).toEqual([])
  })

  it('never snapshots the page or allocates a retained path on success', async () => {
    const { page, events, evaluate } = fakePage()
    const setup = observePlanLibrarySetup(page, origin)
    const path = vi.fn(() => 'never-written')
    const write = vi.fn()
    await setup.retain(false, path, write)
    expect(evaluate).not.toHaveBeenCalled()
    expect(path).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(events.eventNames()).toEqual([])
  })

  it('records an unmounted document without exposing an unexpected hash or missing fixture data', async () => {
    vi.stubGlobal('document', { readyState: 'complete', querySelector: () => null, getElementById: () => null })
    vi.stubGlobal('location', { hash: '#synthetic-secret' })
    vi.stubGlobal('window', {})
    const { page, evaluate } = fakePage()
    evaluate.mockImplementation(async (read: () => unknown) => read())
    const setup = observePlanLibrarySetup(page, origin)
    const write = vi.fn<(path: string, data: string) => Promise<void>>()
    await setup.retain(true, () => 'failure.json', write)
    const contents = write.mock.calls[0]![1]
    expect(contents).not.toContain('synthetic-secret')
    expect(JSON.parse(contents).document).toEqual({
      state: 'captured', readyState: 'complete', hash: '[other]', appMounted: false,
      viteErrorOverlay: false, libraryPresent: false, libraryVisible: null, rowCount: null, fixtureInit: false,
    })
  })

  it('preserves the failure stage and observations if the page cannot be captured', async () => {
    const { page, events, evaluate, response } = fakePage()
    evaluate.mockRejectedValue(new Error('synthetic-secret'))
    const setup = observePlanLibrarySetup(page, origin)
    setup.startNavigation()
    response(500, origin + '/', 'document')
    events.emit('crash')
    const write = vi.fn<(path: string, data: string) => Promise<void>>()
    await setup.retain(true, () => 'failure.json', write)
    const contents = write.mock.calls[0]![1]
    expect(contents).not.toContain('synthetic-secret')
    expect(JSON.parse(contents)).toMatchObject({
      phase: 'navigate', navigationStatus: null, document: { state: 'capture-unavailable' },
      httpErrors: [{ kind: 'document', path: '/', status: 500 }],
      renderer: [{ event: 'crash', kind: 'page-crash' }],
    })
  })
})
