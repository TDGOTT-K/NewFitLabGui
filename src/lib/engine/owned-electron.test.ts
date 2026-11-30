import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ElectronApplication } from '@playwright/test'
import { cleanupActiveOwnedElectron, withOwnedElectron, type TeardownRecord } from '../../../tests/helpers/owned-electron'
import type { OwnedRoot } from '../../../tests/helpers/owned-process'

function synthetic() {
  let resolveExit!: () => void
  const exit = new Promise<void>(resolve => { resolveExit = resolve })
  const root: OwnedRoot = { identity: { pid: 123, startTicks: 'synthetic-creation', executable: 'synthetic-only' }, wrapperPid: 456,
    exited: false, exitCode: null, waitForExit: () => exit,
    terminate: vi.fn(() => end(-1)) }
  function end(code = 0) { root.exitCode = code; root.exited = true; resolveExit() }
  const close = vi.fn(async () => { end() })
  const app = { close } as unknown as ElectronApplication
  const records: TeardownRecord[] = []
  const options = { closeTimeoutMs: 5, exitTimeoutMs: 5, onRecord: (record: TeardownRecord) => records.push(record) }
  return { root, end, close, app, records, options }
}
afterEach(async () => { await cleanupActiveOwnedElectron(); vi.restoreAllMocks() })

describe('owned Electron failure teardown (no child processes)', () => {
  it('returns a successful body only after normal exit0, without force', async () => {
    const f = synthetic()
    expect(await withOwnedElectron(f.app, f.root, async () => 42, f.options)).toBe(42)
    expect(f.root.terminate).not.toHaveBeenCalled()
    expect(f.records[0]).toMatchObject({ bodyFailed: false, forced: false, exitObserved: true, exitCode: 0 })
  })
  it('bounds a vetoed close, keeps the exact original failure, and terminates only the supplied root', async () => {
    const f = synthetic(), unrelated = synthetic(), failure = new Error('original assertion')
    f.close.mockImplementation(() => new Promise(() => {}))
    await expect(withOwnedElectron(f.app, f.root, async () => { throw failure }, f.options)).rejects.toBe(failure)
    expect(f.root.terminate).toHaveBeenCalledTimes(1)
    expect(unrelated.root.terminate).not.toHaveBeenCalled()
    expect(f.records[0]).toMatchObject({ closeOutcome: 'timeout', forced: true, exitObserved: true, cleanupErrors: [] })
  })
  it('retains close rejection separately from the original assertion', async () => {
    const f = synthetic(), failure = new Error('original assertion')
    f.close.mockRejectedValue(new Error('close channel failed'))
    await expect(withOwnedElectron(f.app, f.root, async () => { throw failure }, f.options)).rejects.toBe(failure)
    expect(f.records[0]).toMatchObject({ closeOutcome: 'rejected', closeError: 'close channel failed', forced: true })
  })
  it('cannot count successful force cleanup as a normal product quit', async () => {
    const f = synthetic()
    f.close.mockImplementation(() => new Promise(() => {}))
    await expect(withOwnedElectron(f.app, f.root, async () => {}, f.options)).rejects.toThrow('forced teardown is not successful product quit')
    expect(f.root.exited).toBe(true)
  })
  it('afterEach cleanup also runs when the timed-out test body has not settled', async () => {
    const f = synthetic()
    f.close.mockImplementation(() => new Promise(() => {}))
    let bodyStarted!: () => void
    const started = new Promise<void>(resolve => { bodyStarted = resolve })
    void withOwnedElectron(f.app, f.root, () => { bodyStarted(); return new Promise(() => {}) }, f.options).catch(() => {})
    await started
    await cleanupActiveOwnedElectron()
    expect(f.records[0]).toMatchObject({ bodyPending: true, bodyFailed: true, forced: true, exitObserved: true })
    await cleanupActiveOwnedElectron()
    expect(f.close).toHaveBeenCalledTimes(1)
    expect(f.root.terminate).toHaveBeenCalledTimes(1)
  })
  it('does not turn an abnormal natural exit into a pass', async () => {
    const f = synthetic()
    f.close.mockImplementation(async () => { f.end(17) })
    await expect(withOwnedElectron(f.app, f.root, async () => {}, f.options)).rejects.toThrow('Normal Electron close failed')
    expect(f.records[0]).toMatchObject({ forced: false, exitCode: 17 })
  })
  it('preserves the assertion and secondary fixture cleanup error in an aggregate', async () => {
    const f = synthetic(), failure = new Error('original assertion'), busy = new Error('synthetic EBUSY')
    let caught: unknown
    try { await withOwnedElectron(f.app, f.root, async () => { throw failure }, { ...f.options, afterExit: () => { throw busy } }) }
    catch (error) { caught = error }
    expect(caught).toBeInstanceOf(AggregateError)
    expect((caught as AggregateError).cause).toBe(failure)
    expect((caught as AggregateError).errors[0]).toBe(failure)
    expect(f.records[0]!.cleanupErrors).toEqual(['synthetic EBUSY'])
  })
  it('never deletes a fixture without confirmed root exit', async () => {
    const f = synthetic(), remove = vi.fn(), failure = new Error('original assertion')
    f.close.mockRejectedValue(new Error('veto'))
    // A terminate failure is reported even if the process concurrently exits.
    f.root.terminate = () => { f.end(-1); throw new Error('synthetic stop failure') }
    await expect(withOwnedElectron(f.app, f.root, async () => { throw failure }, { ...f.options, afterExit: remove })).rejects.toBeInstanceOf(AggregateError)
    expect(remove).not.toHaveBeenCalled()
    expect(f.records[0]!.cleanupErrors).toContain('synthetic stop failure')
  })
})

describe('partial initialization ownership (no child processes)', () => {
  async function harness() {
    vi.resetModules()
    return import('../../../tests/helpers/owned-electron')
  }
  it('records launch rejection without replacing its error, running the body or clearing the fail-closed latch', async () => {
    const h = await harness(), failure = new Error('synthetic launch failed before app returned')
    const body = vi.fn(), captureRoot = vi.fn()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    await expect(h.runOwnedElectron(async () => { throw failure }, body, { captureRoot })).rejects.toBe(failure)
    expect(body).not.toHaveBeenCalled()
    expect(captureRoot).not.toHaveBeenCalled()
    const nextLaunch = vi.fn()
    await expect(h.runOwnedElectron(nextLaunch, body)).rejects.toThrow('no further app launched')
    expect(nextLaunch).not.toHaveBeenCalled()
    await h.cleanupActiveOwnedElectron()
    const records = info.mock.calls.filter(call => call[0] === '[owned-electron timing]').map(call => JSON.parse(call[1]))
    expect(records.map(record => record.stage)).toEqual(['launch-requested', 'run-failed', 'run-settled'])
    expect(records[1]).toMatchObject({ appReturned: false, error: failure.message })
    expect(records[2]).toMatchObject({ appReturned: false, mainExitObserved: false, exitCode: null })
  })
  it('still closes and observes the supplied root normally if only the diagnostic sink throws', async () => {
    const h = await harness(), f = synthetic()
    vi.spyOn(console, 'info').mockImplementation(prefix => {
      if (prefix === '[owned-electron timing]') throw new Error('synthetic diagnostic sink failure')
    })
    await expect(h.runOwnedElectron(async () => f.app, async () => 42,
      { ...f.options, captureRoot: async () => f.root })).resolves.toBe(42)
    expect(f.close).toHaveBeenCalledTimes(1)
    expect(f.root.terminate).not.toHaveBeenCalled()
    expect(f.records[0]).toMatchObject({ exitObserved: true, exitCode: 0, forced: false, cleanupErrors: [] })
    await h.cleanupActiveOwnedElectron()
  })
  it('cleans the first owner when the second launch rejects before its body', async () => {
    const h = await harness(), first = synthetic(), foreign = synthetic(), failure = new Error('second launch failed')
    const secondLaunch = vi.fn(async () => { throw failure })
    await expect(h.runOwnedElectron(async () => first.app, async () => {
      await h.runOwnedElectron(secondLaunch, async () => { throw new Error('unreachable') })
    }, { ...first.options, captureRoot: async () => first.root })).rejects.toBe(failure)
    expect(first.root.exited).toBe(true)
    expect(first.records[0]).toMatchObject({ exitObserved: true, exitCode: 0, bodyFailed: true })
    expect(foreign.close).not.toHaveBeenCalled()
    expect(foreign.root.terminate).not.toHaveBeenCalled()
    await h.cleanupActiveOwnedElectron()
  })
  it('retains a failed second capture and closes the first; confirmed held-root cleanup is not normal quit', async () => {
    const h = await harness(), first = synthetic(), second = synthetic(), body = vi.fn()
    const failure = new Error('second holder failed', { cause: { cleanup: { mainExitObserved: true, mainExitCode: -1 } } })
    second.end(-1) // Failed capture's holder already emitted its actual exit row.
    await expect(h.runOwnedElectron(async () => first.app, async () => {
      await h.runOwnedElectron(async () => second.app, body, { captureRoot: async () => { throw failure } })
    }, { ...first.options, captureRoot: async () => first.root })).rejects.toBe(failure)
    expect(first.root.exited).toBe(true)
    expect(second.root.exitCode).toBe(-1)
    expect(body).not.toHaveBeenCalled()
    await h.cleanupActiveOwnedElectron()
  })
  it('records uncertain setup exit, preserves primary/secondary errors, latches further launch, and still closes the first', async () => {
    const h = await harness(), first = synthetic(), second = synthetic(), foreign = synthetic()
    const failure = new Error('identity channel unavailable'), emergency = vi.fn(async () => { throw new Error('CDP unavailable') })
    Object.assign(second.app, { evaluate: emergency })
    let caught: unknown
    try {
      await h.runOwnedElectron(async () => first.app, async () => {
        await h.runOwnedElectron(async () => second.app, async () => {}, { captureRoot: async () => { throw failure } })
      }, { ...first.options, captureRoot: async () => first.root })
    } catch (error) { caught = error }
    expect(caught).toBeInstanceOf(AggregateError)
    expect((caught as AggregateError).cause).toBe(failure)
    expect((caught as AggregateError).errors[1].message).toContain('actual main exit unconfirmed')
    expect(emergency).toHaveBeenCalledTimes(1)
    expect(first.root.exited).toBe(true)
    const nextLaunch = vi.fn(async () => foreign.app)
    await expect(h.runOwnedElectron(nextLaunch, async () => {})).rejects.toThrow('no further app launched')
    expect(nextLaunch).not.toHaveBeenCalled()
    await expect(h.cleanupActiveOwnedElectron()).rejects.toThrow('actual main exit unconfirmed')
    expect(foreign.root.terminate).not.toHaveBeenCalled()
  })
  it('registers cleanup before capture resolves, so timeout cleanup cannot start a late test body', async () => {
    const h = await harness(), f = synthetic(), body = vi.fn()
    let resolveCapture!: (root: OwnedRoot) => void
    const captured = new Promise<OwnedRoot>(resolve => { resolveCapture = resolve })
    const execution = h.runOwnedElectron(async () => f.app, body, { ...f.options, captureRoot: () => captured })
    const rejected = expect(execution).rejects.toThrow('cleanup began during capture')
    await Promise.resolve(); await Promise.resolve()
    const cleanup = h.cleanupActiveOwnedElectron()
    resolveCapture(f.root)
    await cleanup; await rejected
    expect(f.root.exited).toBe(true)
    expect(body).not.toHaveBeenCalled()
  })
  it('owns a pending launch before afterEach, then closes the late app without running its body', async () => {
    const h = await harness(), f = synthetic(), body = vi.fn()
    let returnApp!: (app: ElectronApplication) => void
    const launched = new Promise<ElectronApplication>(resolve => { returnApp = resolve })
    const execution = h.runOwnedElectron(() => launched, body, { ...f.options, captureRoot: async () => f.root })
    const rejected = expect(execution).rejects.toThrow('cleanup began during launch')
    const cleanup = h.cleanupActiveOwnedElectron()
    returnApp(f.app)
    await cleanup; await rejected
    expect(f.root.exited).toBe(true)
    expect(body).not.toHaveBeenCalled()
  })
  it('bounds an unresolved launch, reports unknown rather than absence, and still cleans its eventual app', async () => {
    const h = await harness(), f = synthetic(), body = vi.fn()
    let returnApp!: (app: ElectronApplication) => void
    const launched = new Promise<ElectronApplication>(resolve => { returnApp = resolve })
    const execution = h.runOwnedElectron(() => launched, body, { ...f.options, captureRoot: async () => f.root })
    const rejected = expect(execution).rejects.toThrow('cleanup began during launch')
    await expect(h.cleanupActiveOwnedElectron()).rejects.toThrow('launch still unresolved')
    const next = vi.fn(async () => f.app)
    await expect(h.runOwnedElectron(next, async () => {})).rejects.toThrow('no further app launched')
    expect(next).not.toHaveBeenCalled()
    returnApp(f.app)
    await rejected
    expect(f.root.exited).toBe(true)
    expect(body).not.toHaveBeenCalled()
    await h.cleanupActiveOwnedElectron()
  })
})
