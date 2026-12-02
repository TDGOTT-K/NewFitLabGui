import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ElectronApplication } from '@playwright/test'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureOwnedRoot } from '../../../tests/helpers/owned-process'

const identity = { pid: 123, startTicks: '123456789', executable: 'synthetic-executable', creationMilliseconds: 12345 }
function fakeHolder() {
  const holder = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => { holder.emit('close', -1); return true }),
  })
  const writes: string[] = []
  holder.stdin.on('data', chunk => writes.push(String(chunk)))
  const app = { process: () => ({ pid: 456 }), evaluate: async () => identity } as unknown as ElectronApplication
  const startHolder = () => holder as unknown as ChildProcessWithoutNullStreams
  const send = (event: string) => holder.stdout.write(JSON.stringify({ event, identity }) + '\n')
  return { holder, writes, app, startHolder, send }
}
async function captureFailure(f: ReturnType<typeof fakeHolder>) {
  try { await captureOwnedRoot(f.app, { startHolder: f.startHolder, readyTimeoutMs: 5, cleanupTimeoutMs: 10 }) }
  catch (error) { return error as Error & { cause: { cleanup: Record<string, unknown> } } }
  throw new Error('Expected capture failure')
}

describe('capture failure cleanup (fake pipes, no processes)', () => {
  it('ends input and waits for the exact holder on ready timeout; main absence remains unknown', async () => {
    const f = fakeHolder()
    f.holder.stdin.on('finish', () => f.holder.emit('close', 0))
    const error = await captureFailure(f)
    expect(f.holder.stdin.writableEnded).toBe(true)
    expect(error.cause.cleanup).toMatchObject({ eofSent: true, holderExited: true, armed: false, mainExitObserved: false })
    expect(f.writes).toEqual([])
    expect(f.holder.kill).not.toHaveBeenCalled()
  })
  it('does not acknowledge or terminate a late unarmed identity after timeout', async () => {
    const f = fakeHolder()
    f.holder.stdin.on('finish', () => {
      f.send('owned'); f.send('released-unarmed'); f.holder.emit('close', 0)
    })
    const error = await captureFailure(f)
    expect(error.cause.cleanup).toMatchObject({ armed: false, holderExited: true, mainExitObserved: false })
    expect(f.writes).toEqual([]) // Neither arm nor terminate for a late identity.
  })
  it('closes the holder input after malformed metadata without masking the parse failure', async () => {
    const f = fakeHolder()
    setTimeout(() => f.holder.stdout.write('not-json\n'), 0)
    f.holder.stdin.on('finish', () => f.holder.emit('close', 0))
    const error = await captureFailure(f)
    expect(error.message).toContain('Owned-process capture failed')
    expect(error.cause.cleanup).toMatchObject({ eofSent: true, holderExited: true, mainExitObserved: false })
  })
  it('retains a holder startup error and bounds its own child-handle cleanup', async () => {
    const f = fakeHolder()
    setTimeout(() => f.holder.emit('error', new Error('synthetic start denied')), 0)
    f.holder.stdin.on('finish', () => f.holder.emit('close', 1))
    const error = await captureFailure(f)
    expect(error.message).toContain('synthetic start denied')
    expect(error.cause.cleanup).toMatchObject({ holderExited: true, armed: false })
    expect(f.writes).toEqual([])
  })
  it('stops only its known holder handle if EOF does not close it', async () => {
    const f = fakeHolder()
    const error = await captureFailure(f)
    expect(f.holder.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    expect(error.cause.cleanup).toMatchObject({ holderStopRequested: true, holderExited: true, mainExitObserved: false })
  })
  it('requires the exact creation acknowledgement before returning an armed root', async () => {
    const f = fakeHolder()
    f.holder.stdin.on('data', chunk => {
      if (String(chunk) === `arm:123:${identity.startTicks}\n`) f.send('armed')
      if (String(chunk) === 'terminate\n') {
        f.holder.stdout.write(JSON.stringify({ event: 'exit', identity, code: -1 }) + '\n')
        f.holder.emit('close', 0)
      }
    })
    setTimeout(() => f.send('owned'), 0)
    const root = await captureOwnedRoot(f.app, { startHolder: f.startHolder, readyTimeoutMs: 20 })
    expect(root.identity).toEqual(identity)
    root.terminate(); await root.waitForExit()
    expect(root.exited).toBe(true)
    expect(root.exitCode).toBe(-1)
    expect(f.writes).toEqual([`arm:123:${identity.startTicks}\n`, 'terminate\n'])
  })
  it('never arms a reused PID with the same executable but a different creation time', async () => {
    const f = fakeHolder()
    setTimeout(() => f.holder.stdout.write(JSON.stringify({ event: 'owned', identity: { ...identity, creationMilliseconds: 99999 } }) + '\n'), 0)
    f.holder.stdin.on('finish', () => f.holder.emit('close', 0))
    const error = await captureFailure(f)
    expect(error.message).toContain('identity mismatch')
    expect(f.writes).toEqual([])
    expect(error.cause.cleanup).toMatchObject({ armed: false, mainExitObserved: false, holderExited: true })
  })
  it('retains actual held-main exit after EOF even when the arm acknowledgement never arrives', async () => {
    const f = fakeHolder()
    setTimeout(() => f.send('owned'), 0)
    f.holder.stdin.on('finish', () => {
      f.holder.stdout.write(JSON.stringify({ event: 'exit', identity, code: -1 }) + '\n')
      f.holder.emit('close', 1)
    })
    const error = await captureFailure(f)
    expect(f.writes).toEqual([`arm:123:${identity.startTicks}\n`])
    expect(error.cause.cleanup).toMatchObject({ eofSent: true, armed: false, holderExited: true, mainExitObserved: true, mainExitCode: -1 })
  })
})

describe('startup diagnostics remain outside the ownership protocol (fake pipes)', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('keeps the default deadline and late unarmed release with split stderr stage records', async () => {
    vi.useFakeTimers()
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const f = fakeHolder()
    f.holder.stdin.on('finish', () => {
      f.send('owned'); f.send('released-unarmed'); f.holder.emit('close', 0)
    })
    let settled = false
    const pending = captureOwnedRoot(f.app, { startHolder: f.startHolder }).catch(error => {
      settled = true
      return error as Error & { cause: { cleanup: Record<string, unknown> } }
    })
    await vi.advanceTimersByTimeAsync(0)
    const chunks = ['{"source":"owned-process-stage","stage":"holder-', 'entry"}\n']
    for (const chunk of chunks) f.holder.stderr.write(chunk)
    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).toBe(false)
    expect(f.writes).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    const error = await pending as Error & { cause: { cleanup: Record<string, unknown> } }
    expect(error.message).toContain('handle capture timed out')
    expect(error.cause.cleanup).toMatchObject({ eofSent: true, armed: false, holderExited: true, mainExitObserved: false })
    expect(f.writes).toEqual([])
    expect(f.holder.kill).not.toHaveBeenCalled()
    const records = info.mock.calls.filter(call => call[0] === '[owned-electron timing]').map(call => JSON.parse(call[1]))
    expect(records.filter(record => record.stage === 'holder-stderr').map(record => record.chunk)).toEqual(chunks)
    expect(records.map(record => record.stage)).toEqual(expect.arrayContaining([
      'channel-identity-requested', 'channel-identity-returned', 'holder-spawn-requested',
      'capture-failed', 'holder-eof', 'holder-closed', 'capture-cleanup-settled',
    ]))
    expect(records.every(record => record.traceId === records[0].traceId && record.wrapperPid === 456 &&
      Number.isFinite(record.elapsedMs) && record.elapsedMs >= 0 &&
      Number.isInteger(record.cpuUserMicros) && Number.isInteger(record.cpuSystemMicros))).toBe(true)
  })

  it('keeps holder and main exits unconfirmed when a silent holder accepts a stop request but never closes', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const f = fakeHolder()
    f.holder.kill.mockImplementation(() => true) // A stop request is not a close event (run 41147286160).
    const pending = captureOwnedRoot(f.app, { startHolder: f.startHolder })
    const rejected = expect(pending).rejects.toMatchObject({
      message: 'Owned-process capture failed: Owned-process handle capture timed out',
      cause: { cleanup: { capturedIdentity: { startTicks: '' }, armed: false, eofSent: true,
        holderStopRequested: true, holderStopError: null, holderExited: false,
        mainExitObserved: false, mainExitCode: null } },
    })
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(3000)
    expect(f.holder.stdin.writableEnded).toBe(true)
    expect(f.holder.kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000)
    expect(f.holder.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    await vi.advanceTimersByTimeAsync(3000)
    await rejected
    expect(f.writes).toEqual([])
  })

  it('never treats diagnostic stderr as an arm acknowledgement or actual-main exit evidence', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const f = fakeHolder()
    f.holder.stdin.on('finish', () => f.holder.emit('close', 1))
    const pending = captureFailure(f)
    await vi.advanceTimersByTimeAsync(0)
    f.send('owned')
    f.holder.stderr.write(JSON.stringify({ event: 'armed', identity }) + '\n')
    f.holder.stderr.write(JSON.stringify({ event: 'exit', identity, code: 0 }) + '\n')
    await vi.advanceTimersByTimeAsync(5)
    const error = await pending
    expect(error.cause.cleanup).toMatchObject({ armed: false, mainExitObserved: false, mainExitCode: null, holderExited: true })
    expect(f.writes).toEqual([`arm:123:${identity.startTicks}\n`])
  })

  it('preserves the exact channel failure without spawning a holder when diagnostic output fails', async () => {
    const f = fakeHolder(), failure = new Error('synthetic identity channel failure')
    const startHolder = vi.fn(f.startHolder)
    Object.assign(f.app, { evaluate: async () => { throw failure } })
    vi.spyOn(console, 'info').mockImplementation(() => { throw new Error('synthetic diagnostic sink failure') })
    await expect(captureOwnedRoot(f.app, { startHolder })).rejects.toBe(failure)
    expect(startHolder).not.toHaveBeenCalled()
    expect(f.writes).toEqual([])
    expect(f.holder.kill).not.toHaveBeenCalled()
  })

  it('retains original holder stderr in a failed close rather than replacing it with timing output', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const f = fakeHolder()
    const pending = captureFailure(f)
    await vi.advanceTimersByTimeAsync(0)
    f.holder.stderr.write('original holder diagnostic\n')
    f.holder.emit('close', 1)
    await vi.advanceTimersByTimeAsync(0)
    const error = await pending
    expect(error.message).toContain('Owned-process supervisor exited 1: original holder diagnostic\n')
    expect(error.cause.cleanup).toMatchObject({ armed: false, eofSent: true, holderExited: true, mainExitObserved: false })
    expect(f.writes).toEqual([])
    expect(f.holder.kill).not.toHaveBeenCalled()
  })
})
