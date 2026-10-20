import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ElectronApplication } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'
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
