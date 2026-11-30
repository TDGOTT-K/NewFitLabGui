import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { ElectronApplication } from '@playwright/test'
import { ownedTiming } from './owned-timing'

export interface OwnedRoot {
  identity: { pid: number; startTicks: string; executable: string }
  wrapperPid: number | undefined
  holderPid?: number
  exitCode: number | null
  exited: boolean
  waitForExit: () => Promise<void>
  terminate: () => void
}

interface CaptureOptions {
  startHolder?: (pid: number, executable: string, creationMilliseconds: number) => ChildProcessWithoutNullStreams
  readyTimeoutMs?: number
  cleanupTimeoutMs?: number
}

export async function captureOwnedRoot(app: ElectronApplication, options: CaptureOptions = {}): Promise<OwnedRoot> {
  const wrapper = app.process() // Windows Playwright owns a cmd wrapper, not Electron itself.
  const timing = ownedTiming('capture', { wrapperPid: wrapper.pid })
  timing('channel-identity-requested')
  let identityTimer: ReturnType<typeof setTimeout>
  const { pid, executable, creationMilliseconds: channelCreation } = await Promise.race([
    app.evaluate(() => ({ pid: process.pid, executable: process.execPath,
      creationMilliseconds: (process as typeof process & { getCreationTime(): number | null }).getCreationTime() })),
    new Promise<never>((_resolve, reject) => {
      identityTimer = setTimeout(() => reject(new Error('Actual main channel identity timed out')), options.readyTimeoutMs ?? 3000)
    }),
  ]).finally(() => clearTimeout(identityTimer))
  timing('channel-identity-returned', { requestedPid: pid, executable, creationMilliseconds: channelCreation })
  if (channelCreation === null || !Number.isFinite(channelCreation)) throw new Error('Actual main creation time unavailable')
  const creationMilliseconds = Math.trunc(channelCreation)
  timing('holder-spawn-requested', { requestedPid: pid, readyTimeoutMs: options.readyTimeoutMs ?? 3000 })
  const supervisor = options.startHolder?.(pid, executable, creationMilliseconds) ?? spawn('pwsh', ['-NoProfile', '-NonInteractive', '-File',
    resolve('tests/helpers/owned-process.ps1'), '-OwnedProcessId', String(pid), '-ExpectedExecutable', executable,
    '-ExpectedCreationMilliseconds', String(creationMilliseconds)],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = '', readyResolve!: (value: OwnedRoot) => void, readyReject!: (error: Error) => void
  let closing = false, armed = false, holderExited = false
  let holderExitResolve!: () => void
  const holderExit = new Promise<void>(resolve => { holderExitResolve = resolve })
  let exitResolve!: () => void, exitReject!: (error: Error) => void
  const exit = new Promise<void>((resolve, reject) => { exitResolve = resolve; exitReject = reject })
  // The exit can precede the next wait; keep failures handled without discarding them.
  void exit.catch(() => {})
  const ready = new Promise<OwnedRoot>((resolve, reject) => { readyResolve = resolve; readyReject = reject })
  const root: OwnedRoot = { identity: { pid, startTicks: '', executable }, wrapperPid: wrapper.pid,
    holderPid: supervisor.pid, exitCode: null, exited: false,
    waitForExit: () => exit,
    terminate: () => { if (!root.exited) supervisor.stdin.write('terminate\n') } }
  const fail = (error: Error) => { readyReject(error); exitReject(error) }
  supervisor.once('spawn', () => timing('holder-spawned', { holderPid: supervisor.pid }))
  supervisor.on('error', fail)
  supervisor.stdin.on('error', fail)
  supervisor.stderr.on('data', chunk => {
    stderr += String(chunk)
    // Preserve the original bytes and receipt time, including split stage lines.
    // Stderr never enters the ownership protocol parser below.
    timing('holder-stderr', { holderPid: supervisor.pid, chunk: String(chunk) })
  })
  const lines = createInterface({ input: supervisor.stdout })
  lines.on('line', line => {
    try {
      const record = JSON.parse(line)
      timing('holder-record-received', { holderPid: supervisor.pid, event: record?.event, closing })
      if (record.identity?.pid !== pid || typeof record.identity.startTicks !== 'string' ||
        record.identity.creationMilliseconds !== creationMilliseconds ||
        typeof record.identity.executable !== 'string' || record.identity.executable.toLowerCase() !== executable.toLowerCase()) throw new Error('Owned main identity mismatch')
      if (record.event === 'owned') {
        if (root.identity.startTicks) throw new Error('Duplicate owned-process identity')
        root.identity = record.identity
        console.info('[owned-electron main]', JSON.stringify({ ...record, wrapperPid: wrapper.pid, late: closing }))
        if (!closing) {
          timing('arm-requested', { holderPid: supervisor.pid, requestedPid: pid, startTicks: root.identity.startTicks })
          supervisor.stdin.write(`arm:${pid}:${root.identity.startTicks}\n`)
        }
      }
      else if (record.event === 'armed' && record.identity.startTicks === root.identity.startTicks) {
        armed = true
        timing('arm-acknowledged', { holderPid: supervisor.pid, closing })
        if (!closing) readyResolve(root)
      }
      else if (record.event === 'released-unarmed' && closing) {
        // No ownership acknowledgement was sent for a late record.
        console.info('[owned-electron unarmed release]', JSON.stringify(record))
      }
      else if (record.event === 'exit' && record.identity.startTicks === root.identity.startTicks && Number.isInteger(record.code)) {
        root.exitCode = record.code; root.exited = true
        timing('main-exit-recorded', { holderPid: supervisor.pid, exitCode: root.exitCode })
        console.info('[owned-electron main]', JSON.stringify(record))
      } else throw new Error('Invalid owned-process record')
    } catch (error) {
      timing('holder-record-rejected', { holderPid: supervisor.pid, error: String(error) })
      fail(error instanceof Error ? error : new Error(String(error)))
    }
  })
  supervisor.once('close', code => {
    holderExited = true; holderExitResolve()
    timing('holder-closed', { holderPid: supervisor.pid, code, mainExitObserved: root.exited })
    lines.close()
    if (code === 0 && root.exited) exitResolve()
    else fail(new Error(`Owned-process supervisor exited ${code}: ${stderr}`))
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([ready, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Owned-process handle capture timed out')), options.readyTimeoutMs ?? 3000)
    })])
  } catch (error) {
    closing = true
    timing('capture-failed', { holderPid: supervisor.pid, armed, error: String(error) })
    let eofSent = false, holderStopError: string | null = null
    try { supervisor.stdin.end(); eofSent = true } // Armed EOF cleans its root; unarmed late holder only releases.
    catch (secondary) { holderStopError = String(secondary) }
    timing('holder-eof', { holderPid: supervisor.pid, eofSent, holderStopError })
    let cleanupTimer: ReturnType<typeof setTimeout>
    await Promise.race([holderExit, new Promise<void>(resolve => {
      cleanupTimer = setTimeout(resolve, options.cleanupTimeoutMs ?? 3000)
    })]).finally(() => clearTimeout(cleanupTimer))
    let holderStopRequested = false
    if (!holderExited) {
      try { holderStopRequested = supervisor.kill('SIGKILL') } // Exact spawned holder handle, never main PID/tree.
      catch (secondary) { holderStopError = String(secondary) }
      let stopTimer: ReturnType<typeof setTimeout>
      await Promise.race([holderExit, new Promise<void>(resolve => {
        stopTimer = setTimeout(resolve, options.cleanupTimeoutMs ?? 3000)
      })]).finally(() => clearTimeout(stopTimer))
    }
    const cleanup = { requestedPid: pid, executable, capturedIdentity: root.identity, armed,
      holderPid: supervisor.pid, eofSent, holderExited, holderStopRequested, holderStopError,
      mainExitObserved: root.exited, mainExitCode: root.exitCode }
    console.error('[owned-electron capture failure]', JSON.stringify(cleanup))
    timing('capture-cleanup-settled', cleanup)
    throw new Error(`Owned-process capture failed: ${error instanceof Error ? error.message : String(error)}`, { cause: { error, cleanup } })
  } finally { clearTimeout(timer) }
}
