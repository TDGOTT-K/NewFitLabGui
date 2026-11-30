import type { ElectronApplication } from '@playwright/test'
import type { OwnedRoot } from './owned-process'
import { captureOwnedRoot } from './owned-process'
import { ownedTiming } from './owned-timing'

export interface TeardownRecord {
  pid: number | undefined
  capturedAt: string
  startTicks: string
  executable: string
  wrapperPid: number | undefined
  holderPid: number | undefined
  bodyFailed: boolean
  bodyPending: boolean
  closeOutcome: 'fulfilled' | 'rejected' | 'timeout'
  closeError: string | null
  forced: boolean
  terminationRequested: boolean
  exitObserved: boolean
  exitCode: number | null
  signalCode: string | null
  cleanupErrors: string[]
}

export interface Options {
  closeTimeoutMs?: number
  exitTimeoutMs?: number
  afterExit?: () => void
  onRecord?: (record: TeardownRecord) => void
  captureRoot?: typeof captureOwnedRoot
}

type Outcome<T> = { status: 'fulfilled'; value: T } | { status: 'rejected'; error: unknown } | { status: 'timeout' }
async function bounded<T>(work: Promise<T>, milliseconds: number): Promise<Outcome<T>> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    work.then(value => ({ status: 'fulfilled', value }) as const, error => ({ status: 'rejected', error }) as const),
    new Promise<{ status: 'timeout' }>(resolve => { timer = setTimeout(() => resolve({ status: 'timeout' }), milliseconds) }),
  ]).finally(() => clearTimeout(timer))
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const active = new Set<{ cleanup: () => Promise<{ cleanupErrors: string[] }> }>()
let unsafeSetup: unknown

/** Capture the actual main before body execution. Windows Playwright's process() is cmd. */
export async function runOwnedElectron<T>(launch: () => Promise<ElectronApplication>,
  body: (app: ElectronApplication, root: OwnedRoot) => Promise<T>, options: Options = {}): Promise<T> {
  if (unsafeSetup) throw new Error('Earlier owned-process setup/cleanup failed; no further app launched', { cause: unsafeSetup })
  const timing = ownedTiming('launch')
  let cancelled = false, appReturned = false, root: OwnedRoot | undefined
  let finished!: (record: { cleanupErrors: string[] }) => void
  const completion = new Promise<{ cleanupErrors: string[] }>(resolve => { finished = resolve })
  const pending = { cleanup: async () => {
    cancelled = true
    const result = await bounded(completion, options.exitTimeoutMs ?? 3000)
    if (result.status === 'fulfilled') return result.value
    const error = new Error('Electron launch still unresolved at cleanup deadline; actual main identity/exit unknown')
    unsafeSetup = error
    console.error('[owned-electron pending launch]', error.message)
    return { cleanupErrors: [error.message] }
  } }
  // Register even the pending launch. If afterEach runs before Playwright
  // returns, a late app is captured/closed, never allowed into the test body.
  active.add(pending)
  try {
    timing('launch-requested')
    const app = await launch()
    appReturned = true
    timing('launch-returned')
    const captured = Promise.resolve().then(() => (options.captureRoot ?? captureOwnedRoot)(app)).then(value => {
      root = value
      timing('capture-ready', { identity: root.identity, wrapperPid: root.wrapperPid, holderPid: root.holderPid })
      return value
    })
    const work = withOwnedElectron(app, captured, async (ownedApp, ownedRoot) => {
      if (cancelled) throw new Error('Test cleanup began during launch; body not started')
      return body(ownedApp, ownedRoot)
    }, options)
    // withOwnedElectron synchronously registered capture before its first await.
    active.delete(pending)
    return await work
  } catch (error) {
    timing('run-failed', { appReturned, error: message(error) })
    if (!appReturned) {
      unsafeSetup = error
      console.error('[owned-electron launch failure]', { error: message(error), actualMainIdentity: 'unavailable', actualMainExit: 'unknown' })
    }
    throw error
  } finally {
    active.delete(pending)
    finished({ cleanupErrors: root?.exited ? [] : ['Launch/setup did not establish actual main exit evidence'] })
    timing('run-settled', { appReturned, mainExitObserved: root?.exited ?? false, exitCode: root?.exitCode ?? null })
  }
}

/** Also called from afterEach: a Vitest test timeout does not settle the body promise. */
export async function cleanupActiveOwnedElectron(): Promise<void> {
  const records = await Promise.all([...active].map(owned => owned.cleanup()))
  const errors = records.flatMap(record => record.cleanupErrors)
  if (errors.length) throw new Error(`Owned Electron afterEach cleanup: ${errors.join('; ')}`)
}

export async function withOwnedElectron<T>(app: ElectronApplication, rootInput: OwnedRoot | Promise<OwnedRoot>,
  body: (app: ElectronApplication, root: OwnedRoot) => Promise<T>, options: Options = {}): Promise<T> {
  const capturedAt = new Date().toISOString()
  let bodyFailed = true, bodyPending = true, result!: T, failure: unknown
  let root: OwnedRoot | undefined, setupFailure: unknown
  const setupErrors: string[] = []
  const capture = Promise.resolve(rootInput).then(value => { root = value }, async error => {
    setupFailure = error
    unsafeSetup = error
    const evidence = error instanceof Error && error.cause && typeof error.cause === 'object' && 'cleanup' in error.cause
      ? error.cause.cleanup as { mainExitObserved?: boolean; mainExitCode?: number | null } : undefined
    // A channel request is a bounded rescue, NOT actual-main exit evidence.
    // The failed capture has already EOF/reaped its own holder. Never PID-kill.
    const emergency = evidence?.mainExitObserved ? null : await bounded(Promise.resolve().then(() => app.evaluate(({ app }) => app.exit(1))), 1000)
    if (!evidence?.mainExitObserved) setupErrors.push('Capture failed; actual main exit unconfirmed; fixture preserved')
    console.error('[owned-electron setup failure]', { error: message(error), emergency: emergency?.status ?? 'not-needed',
      emergencyError: emergency?.status === 'rejected' ? message(emergency.error) : null,
      actualMainExit: evidence?.mainExitObserved ? 'observed' : 'unconfirmed',
      actualMainExitCode: evidence?.mainExitCode ?? null, fixturePreserved: true })
  })
  let cleanupPromise: Promise<{ cleanupErrors: string[] }> | undefined
  const owner = { cleanup: () => cleanupPromise ??= cleanup() }
  async function cleanup(): Promise<{ cleanupErrors: string[] }> {
    await capture
    if (!root) {
      if (!setupErrors.length) active.delete(owner)
      return { cleanupErrors: setupErrors }
    }
    const record: TeardownRecord = { pid: root.identity.pid, startTicks: root.identity.startTicks, executable: root.identity.executable,
      wrapperPid: root.wrapperPid, holderPid: root.holderPid, capturedAt, bodyFailed, bodyPending,
      closeOutcome: 'fulfilled', closeError: null, forced: false, terminationRequested: false,
      exitObserved: false, exitCode: null, signalCode: null, cleanupErrors: [] }
    try {
      if (!root.exited) {
        const close = await bounded(Promise.resolve().then(() => app.close()), options.closeTimeoutMs ?? 2000)
        record.closeOutcome = close.status
        if (close.status === 'rejected') record.closeError = message(close.error)
        if (close.status === 'fulfilled') {
          const exit = await bounded(root.waitForExit(), options.exitTimeoutMs ?? 3000)
          if (exit.status === 'rejected') record.cleanupErrors.push(message(exit.error))
        }
        if (!root.exited) {
          record.forced = true
          root.terminate() // Held actual-main handle only. Never the cmd wrapper/tree.
          record.terminationRequested = true // Pipe request, not a native Kill acknowledgement.
        }
      }
      const exit = await bounded(root.waitForExit(), options.exitTimeoutMs ?? 3000)
      if (exit.status !== 'fulfilled') record.cleanupErrors.push(exit.status === 'rejected' ? message(exit.error) : 'Owned main exit deadline')
      record.exitObserved = root.exited
      record.exitCode = root.exitCode
      if (root.exited) options.afterExit?.()
      else record.cleanupErrors.push('Owned main still unconfirmed; fixture preserved')
    } catch (error) { record.cleanupErrors.push(message(error)) }
    finally {
      console.info('[owned-electron teardown]', JSON.stringify(record))
      try { options.onRecord?.(record) }
      catch (error) { record.cleanupErrors.push(`Record callback: ${message(error)}`) }
      if (root.exited) active.delete(owner)
      if (record.cleanupErrors.length) unsafeSetup = new Error(record.cleanupErrors.join('; '))
    }
    return record
  }
  active.add(owner)
  try {
    await capture
    if (!root) throw setupFailure
    if (cleanupPromise) throw new Error('Test cleanup began during capture; body not started')
    result = await body(app, root); bodyFailed = false
  }
  catch (error) { failure = error }
  finally { bodyPending = false }
  const record = await owner.cleanup()
  if (record.cleanupErrors.length) {
    const cleanupError = new Error(`Owned Electron cleanup: ${record.cleanupErrors.join('; ')}`)
    if (bodyFailed) throw new AggregateError([failure, cleanupError], 'Test failed and teardown had secondary errors', { cause: failure })
    throw cleanupError
  }
  if (bodyFailed) throw failure // Preserve the exact original assertion/timeout, not close errors.
  const teardown = record as TeardownRecord
  if (teardown.forced || teardown.closeOutcome !== 'fulfilled' || teardown.exitCode !== 0) {
    throw new Error('Normal Electron close failed; forced teardown is not successful product quit')
  }
  return result
}
