import { expect, test } from '@playwright/test'
import { fixtureElectron as _electron, fixtureElectronEnvironment } from '../helpers/fixture-electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { holdStartupModule, waitForDesktopApplication } from '../helpers/desktop-startup'
import { startupQuitTrace } from '../helpers/startup-quit-trace'

const require = createRequire(import.meta.url)
const electron: string = require('electron')
const fit = {
  id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic shutdown fit',
  notes: '', tags: [], characterName: '', request: {
    schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], cargo: null,
    implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} },
  },
}
type WriteGate = { arrived: string[]; release(name: string): void; restore(): void }
type DesktopApp = Awaited<ReturnType<typeof _electron.launch>>

async function cleanup(app: DesktopApp | undefined) {
  // Cleanup is not the shutdown assertion: failed tests can leave a dirty
  // synthetic renderer or a gated write. Never hang teardown behind that veto.
  if (!app) return
  await app.evaluate(({ app }) => { app.exit() }).catch(() => {})
  await app.close().catch(() => {})
}

function environment(directory: string, baseURL: string) {
  const env = fixtureElectronEnvironment()
  delete env.ELECTRON_RUN_AS_NODE; delete env.FITLAB_ENGINE_DLL; delete env.FITLAB_MARKET_CONSENT
  env.FITLAB_DEV_URL = baseURL; env.FITLAB_GUI_DATA_ROOT = directory
  env.FITLAB_ENGINE_EXECUTABLE = '__unavailable_lifecycle_synthetic_engine__'
  return env
}

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'Real GUI lifecycle boundary') })

test('real Electron locks each data directory, restores the primary, and allows an independent directory', async ({ baseURL }) => {
  const directory = await mkdtemp(join(tmpdir(), 'gui-single-writer-synthetic-'))
  const independent = await mkdtemp(join(tmpdir(), 'gui-independent-writer-synthetic-'))
  const env = environment(directory, baseURL!)
  const primary = await _electron.launch({ args: ['.'], env })
  let secondary: ChildProcess | undefined
  let other: DesktopApp | undefined
  let releasePrimary: (() => void) | undefined, releaseOther: (() => void) | undefined
  let stopObserving: (() => void) | undefined
  let quitTrace: ReturnType<typeof startupQuitTrace> | undefined
  let otherProcess: ChildProcess | undefined
  let startupQuitVerified = false
  try {
    const page = await primary.firstWindow()
    await expect(page.locator('#library-page')).toBeVisible()
    const startup = await holdStartupModule(page)
    releasePrimary = startup.release
    // Gate the real dev module before recreating the renderer document. This
    // uses the native window and preload; no launch flag or app readiness mock.
    await page.reload({ waitUntil: 'commit' })
    await expect(page.locator('#desktop-startup').getByRole('status')).toBeVisible()
    const nativeWindow = await primary.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.id)
    expect(await page.evaluate(() => {
      const fitlabEngine: unknown = Reflect.get(window, 'fitlabEngine')
      if (!fitlabEngine || typeof fitlabEngine !== 'object' ||
          !('engineInfo' in fitlabEngine) || typeof fitlabEngine.engineInfo !== 'function') {
        throw new Error('Desktop Host preload probe is missing')
      }
      return fitlabEngine.engineInfo()
    })).toMatchObject({ ok: false, error: { code: 'ENGINE_START' } })
    await expect(page.locator('#desktop-startup').getByRole('status')).toBeVisible()
    await primary.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      win.minimize(); win.hide()
    })
    // A raw second application exits before a Playwright debugger handshake;
    // retain the actual process handle rather than treating launch rejection as proof.
    secondary = spawn(electron, ['.'], { env, windowsHide: true, stdio: 'ignore' })
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      secondary!.once('error', reject)
      secondary!.once('exit', (code, signal) => resolve({ code, signal }))
    })
    await test.step('secondary exits without constructing a writer', async () => {
      await expect(exited).resolves.toEqual({ code: 0, signal: null })
    })
    await expect.poll(() => primary.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows()
      return { count: windows.length, minimized: windows[0]!.isMinimized(), visible: windows[0]!.isVisible(), focused: windows[0]!.isFocused() }
    })).toEqual({ count: 1, minimized: false, visible: true, focused: true })
    await expect(page.locator('#desktop-startup').getByRole('status')).toBeVisible()
    startup.release()
    await expect(page.locator('#library-page')).toBeVisible()
    await expect(page.locator('#desktop-startup')).toHaveCount(0)
    expect(await primary.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => win.id))).toEqual([nativeWindow])
    other = await _electron.launch({ args: ['.'], env: environment(independent, baseURL!) })
    const otherPage = await other.firstWindow()
    await expect(otherPage.locator('#library-page')).toBeVisible()
    const trace = quitTrace = startupQuitTrace()
    const process = otherProcess = other.process()
    const exitedOther = () => trace.mark('owned-process-exit')
    const consoleMessage = (message: { text(): string }) => trace.mainMessage(message.text())
    process.once('exit', exitedOther)
    other.on('console', consoleMessage)
    const observedApp = other
    stopObserving = () => { observedApp.off('console', consoleMessage); process.off('exit', exitedOther) }
    // Only observe the independent synthetic app; do not answer IPC or cancel native events.
    await other.evaluate(({ app, BrowserWindow, ipcMain }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      const contents = win.webContents
      const mark = (phase: string) => console.log('startup-quit-observed:' + phase)
      // Report observed IPC, not whether the guard accepted the pending ID.
      ipcMain.prependListener('fitlab:draft-close-ready', event => {
        if (event.sender === contents && event.senderFrame === contents.mainFrame) mark('draft-ready-ipc')
      })
      ipcMain.prependListener('fitlab:draft-close-reply', (event, reply) => {
        if (event.sender !== contents || event.senderFrame !== contents.mainFrame) return
        mark(reply?.approved === true ? 'draft-reply-approved-ipc'
          : reply?.approved === false ? 'draft-reply-denied-ipc' : 'draft-reply-invalid-ipc')
      })
      app.on('before-quit', event => mark(event.defaultPrevented ? 'before-quit-blocked' : 'before-quit-allowed'))
      win.on('close', event => mark(event.defaultPrevented ? 'window-close-blocked' : 'window-close-allowed'))
      contents.on('will-prevent-unload', () => mark('unload-veto'))
      win.once('closed', () => mark('window-closed'))
      contents.on('did-finish-load', () => mark('renderer-load-finished'))
      contents.on('did-fail-load', (_event, _code, _reason, _url, mainFrame) => {
        if (mainFrame) mark('renderer-load-failed')
      })
      app.on('will-quit', event => mark(event.defaultPrevented ? 'will-quit-blocked' : 'will-quit-allowed'))
      app.once('quit', () => mark('app-quit'))
    })
    const otherStartup = await holdStartupModule(otherPage, 'continue', trace.mark)
    releaseOther = otherStartup.release
    await otherPage.reload({ waitUntil: 'commit' })
    await expect(otherPage.locator('#desktop-startup').getByRole('status')).toBeVisible()
    trace.mark('startup-visible')
    expect(other.process().pid).not.toBe(primary.process().pid)
    expect(primary.process().exitCode).toBeNull()
    await test.step('native quit queued during startup uses existing consent, and idle quit still works', async () => {
      // Playwright disposes its application channel on close; retain the real
      // process handles before it so exit assertions do not use a dead channel.
      const primaryProcess = primary.process()
      trace.mark('quit-requested')
      await other!.evaluate(({ app }) => app.quit())
      expect(process.exitCode).toBeNull()
      await expect(otherPage.locator('#desktop-startup')).toBeVisible()
      otherStartup.release()
      await expect.poll(() => process.exitCode).toBe(0)
      startupQuitVerified = true
      expect(primaryProcess.exitCode).toBeNull()
      await primary.close()
      await expect.poll(() => primaryProcess.exitCode).toBe(0)
    })
  } finally {
    if (quitTrace && !startupQuitVerified) console.log('native-startup-quit', quitTrace.diagnostic(otherProcess))
    stopObserving?.()
    releasePrimary?.(); releaseOther?.()
    if (secondary && secondary.exitCode === null && secondary.signalCode === null) secondary.kill()
    await cleanup(other); await cleanup(primary)
    await Promise.all([directory, independent].map(path => rm(path, { recursive: true, force: true })))
  }
})

test('real quit respects dirty Characters and waits both actual atomic write tails before restart', async ({ baseURL }) => {
  const directory = await mkdtemp(join(tmpdir(), 'gui-write-drain-synthetic-'))
  const env = environment(directory, baseURL!)
  let app = await _electron.launch({ args: ['.'], env })
  let gated = false
  try {
    let page = await app.firstWindow()
    // Electron itself cancels will-prevent-unload. Do not ask CDP to dismiss a
    // Chrome dialog that Electron has not displayed (nor accept/bypass the veto).
    page.on('dialog', () => {})
    await waitForDesktopApplication(page, baseURL!)
    await page.evaluate(() => { location.hash = '#characters' })
    await page.getByRole('button', { name: '新增角色或文件夹' }).click()
    await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
    await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('Synthetic shutdown character')
    await page.getByRole('button', { name: '创建', exact: true }).click()
    await app.evaluate(({ app, BrowserWindow }) => {
      ;(globalThis as unknown as { gui83Veto: boolean }).gui83Veto = false
      BrowserWindow.getAllWindows()[0]!.webContents.once('will-prevent-unload', () => {
        ;(globalThis as unknown as { gui83Veto: boolean }).gui83Veto = true
      })
      app.quit()
    })
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { gui83Veto: boolean }).gui83Veto)).toBe(true)
    await expect(page.locator('#characters-page')).toBeVisible()
    expect(app.process().exitCode).toBeNull()
    await page.getByRole('button', { name: '保存修改', exact: true }).click()
    await expect(page.locator('#character-status')).toContainText('角色已保存')
    const characters = await page.evaluate(() => localStorage.getItem('newfitlab.gui.characters.v1'))
    expect(characters).toContain('Synthetic shutdown character')

    // Gate only the two synthetic destination renames inside this application.
    // Both operations still enter the real IPC-owned library/account queues.
    await app.evaluate(({ app }) => {
      const fs: typeof import('node:fs/promises') = process.mainModule!.require('node:fs/promises')
      const path: typeof import('node:path') = process.mainModule!.require('node:path')
      const rename = fs.rename, releases = new Map<string, () => void>()
      const gate: WriteGate = { arrived: [], release: name => releases.get(name)?.(), restore: () => {
        fs.rename = rename; for (const release of releases.values()) release()
      } }
      ;(globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes = gate
      fs.rename = async (from, to) => {
        const target = String(to)
        const name = target === path.join(app.getPath('userData'), 'personal-fits.v1.json') ? 'fit'
          : target === path.join(app.getPath('userData'), 'provider-settings.v1.json') ? 'account' : null
        if (name) {
          const waiting = new Promise<void>(resolve => releases.set(name, resolve))
          gate.arrived.push(name); await waiting
        }
        await rename(from, to)
      }
    })
    gated = true
    await page.evaluate(fit => {
      const api = window as unknown as {
        fitlabPersonalFits: { save(value: typeof fit): Promise<unknown> }
        fitlabAccounts: { market(value: boolean): Promise<unknown> }
      }
      void api.fitlabPersonalFits.save(fit)
      void api.fitlabAccounts.market(false)
    }, fit)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.arrived.slice().sort()))
      .toEqual(['account', 'fit'])
    await app.evaluate(({ app }) => { app.quit() })
    await expect.poll(() => app.windows().length).toBe(0)
    expect(app.process().exitCode).toBeNull()
    // Let accounts settle first: the old implementation exited with the fit rename pending.
    await app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.release('account'))
    const providerSettings = join(directory, 'newfitlab-gui', 'provider-settings.v1.json')
    await expect.poll(async () => {
      // Releasing the gate permits the rename; its destination may not exist on the first read.
      try { return JSON.parse(await readFile(providerSettings, 'utf8')) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    }).toEqual({ version: 1, marketEnabled: false })
    expect(app.process().exitCode).toBeNull()
    const closed = app.waitForEvent('close')
    await app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.release('fit'))
    await closed; gated = false
    expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8')).fits).toEqual([fit])

    app = await _electron.launch({ args: ['.'], env }); page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL!)
    await expect(page.locator('#app')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('newfitlab.gui.characters.v1'))).toBe(characters)
    expect(await page.evaluate(() => (window as unknown as { fitlabPersonalFits: { list(): Promise<unknown> } }).fitlabPersonalFits.list()))
      .toMatchObject({ ok: true, library: { fits: [fit] } })
  } finally {
    if (gated) await app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.restore()).catch(() => {})
    await cleanup(app); await rm(directory, { recursive: true, force: true })
  }
})

test('a real second launch during write drain reopens the primary after persistence, then quits normally', async ({ baseURL }) => {
  const directory = await mkdtemp(join(tmpdir(), 'gui-reopen-drain-synthetic-'))
  const env = environment(directory, baseURL!)
  const app = await _electron.launch({ args: ['.'], env }), rootProcess = app.process()
  let secondary: ChildProcess | undefined
  try {
    let page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL!)
    await app.evaluate(({ app }) => {
      const fs: typeof import('node:fs/promises') = process.mainModule!.require('node:fs/promises')
      const path: typeof import('node:path') = process.mainModule!.require('node:path')
      const rename = fs.rename
      let release = () => {}
      const gate: WriteGate = { arrived: [], release: () => release(), restore: () => { fs.rename = rename; release() } }
      ;(globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes = gate
      fs.rename = async (from, to) => {
        if (String(to) === path.join(app.getPath('userData'), 'personal-fits.v1.json')) {
          const waiting = new Promise<void>(resolve => { release = resolve })
          gate.arrived.push('fit'); await waiting
        }
        await rename(from, to)
      }
    })
    await page.evaluate(fit => {
      void (window as unknown as { fitlabPersonalFits: { save(value: typeof fit): Promise<unknown> } }).fitlabPersonalFits.save(fit)
    }, fit)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.arrived)).toEqual(['fit'])
    await app.evaluate(({ app }) => { app.quit() })
    await expect.poll(() => app.windows().length).toBe(0)
    expect(rootProcess.exitCode).toBeNull()
    secondary = spawn(electron, ['.'], { env, windowsHide: true, stdio: 'ignore' })
    const exited = new Promise<number | null>((resolve, reject) => {
      secondary!.once('error', reject); secondary!.once('exit', resolve)
    })
    await expect(exited).resolves.toBe(0)
    await app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.release('fit'))
    await expect.poll(() => app.windows().length).toBe(1)
    expect(rootProcess.exitCode).toBeNull()
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFocused())).toBe(true)
    page = await app.firstWindow()
    await waitForDesktopApplication(page, baseURL!)
    await expect(page.locator('#app')).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { fitlabPersonalFits: { list(): Promise<unknown> } }).fitlabPersonalFits.list()))
      .toMatchObject({ ok: true, library: { fits: [fit] } })
    expect(JSON.parse(await readFile(join(directory, 'newfitlab-gui', 'personal-fits.v1.json'), 'utf8')).fits).toEqual([fit])
    await app.close()
    await expect.poll(() => rootProcess.exitCode).toBe(0)
  } finally {
    if (secondary && secondary.exitCode === null && secondary.signalCode === null) secondary.kill()
    await app.evaluate(() => (globalThis as unknown as { gui83Writes: WriteGate }).gui83Writes.restore()).catch(() => {})
    await cleanup(app); await rm(directory, { recursive: true, force: true })
  }
})

for (const veto of [false, true]) test(veto
  ? 'a second launch during vetoed renderer unload focuses the retained window without phantom reopen'
  : 'a second launch during real renderer unload survives the closing window', async ({ baseURL }) => {
  const directory = await mkdtemp(join(tmpdir(), 'gui-closing-relaunch-synthetic-'))
  const env = environment(directory, baseURL!)
  const app = await _electron.launch({ args: ['.'], env }), rootProcess = app.process()
  let secondary: ChildProcess | undefined
  try {
    const old = await app.firstWindow()
    // Electron cancels the veto itself, without a Chrome dialog to dismiss.
    old.on('dialog', () => {})
    await waitForDesktopApplication(old, baseURL!)
    // Pause at the actual renderer beforeunload, after native close begins.
    // Main remains responsive, so no sleep/startup-speed race or product IPC
    // hook is needed to deliver a real secondary during this interval.
    await app.evaluate(async ({ BrowserWindow }) => {
      const debug = BrowserWindow.getAllWindows()[0]!.webContents.debugger
      ;(globalThis as unknown as { gui83Closing: boolean }).gui83Closing = false
      debug.attach('1.3')
      debug.on('message', (_event, method) => {
        if (method === 'Debugger.paused') (globalThis as unknown as { gui83Closing: boolean }).gui83Closing = true
      })
      BrowserWindow.getAllWindows()[0]!.webContents.once('will-prevent-unload', () => {
        ;(globalThis as unknown as { gui83Veto: boolean }).gui83Veto = true
      })
      await debug.sendCommand('Debugger.enable')
    })
    await old.evaluate(veto => {
      const handler = (event: BeforeUnloadEvent) => { debugger; if (veto) { event.preventDefault(); event.returnValue = '' } }
      ;(globalThis as unknown as { gui83Unload: typeof handler }).gui83Unload = handler
      window.addEventListener('beforeunload', handler)
    }, veto)
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.close() })
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { gui83Closing: boolean }).gui83Closing)).toBe(true)
    expect(old.isClosed()).toBe(false)
    secondary = spawn(electron, ['.'], { env, windowsHide: true, stdio: 'ignore' })
    const exited = new Promise<number | null>((resolve, reject) => {
      secondary!.once('error', reject); secondary!.once('exit', resolve)
    })
    await expect(exited).resolves.toBe(0)
    await app.evaluate(({ BrowserWindow }) => { void BrowserWindow.getAllWindows()[0]!.webContents.debugger.sendCommand('Debugger.resume') })
    if (veto) {
      await expect.poll(() => app.evaluate(() => (globalThis as unknown as { gui83Veto: boolean }).gui83Veto)).toBe(true)
      expect(old.isClosed()).toBe(false)
      await old.evaluate(() => window.removeEventListener('beforeunload',
        (globalThis as unknown as { gui83Unload: (event: BeforeUnloadEvent) => void }).gui83Unload))
      await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.webContents.debugger.detach() })
    } else await expect.poll(() => old.isClosed()).toBe(true)
    await expect.poll(() => app.windows().length).toBe(1)
    expect(rootProcess.exitCode).toBeNull()
    const reopened = await app.firstWindow()
    if (veto) expect(reopened).toBe(old)
    else expect(reopened).not.toBe(old)
    await waitForDesktopApplication(reopened, baseURL!)
    await expect(reopened.locator('#app')).toBeVisible()
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFocused())).toBe(true)
    await app.close()
    await expect.poll(() => rootProcess.exitCode).toBe(0)
  } finally {
    if (secondary && secondary.exitCode === null && secondary.signalCode === null) secondary.kill()
    await cleanup(app); await rm(directory, { recursive: true, force: true })
  }
})
