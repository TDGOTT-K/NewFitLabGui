import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const mainEntry = new URL('../../../desktop/main.cjs', import.meta.url)
const requireFromMain = createRequire(mainEntry)
const main = readFileSync(mainEntry, 'utf8')
const { PersonalFitLibrary } = require('../../../desktop/personal-fits.cjs')
const { Accounts } = require('../../../desktop/accounts.cjs')
const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true }))) })

function deferred() {
  let resolve!: () => void, reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const turn = async () => {
  // Allow queue settlement and the next-turn native quit retry, not just the
  // microtasks within the original prevented quit dispatch.
  await new Promise<void>(resolve => setImmediate(resolve))
  await new Promise<void>(resolve => setImmediate(resolve))
}
const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })

// Synthetic Electron ordering, not a native single-instance/beforeunload proof.
// Run the real main entry, so the old entry fails assertions, not a missing helper import.
function shell(options: { roots?: Set<string>; root?: string; accounts?: any; library?: any; market?: any; closeDelay?: Promise<void>; holdConsent?: boolean; rendererReady?: boolean } = {}) {
  const roots = options.roots ?? new Set<string>(), ready = deferred(), constructions: string[] = []
  const windows = new Set<TestWindow>(), handlers = new Map<string, (...args: any[]) => void>()
  const engine = { start: vi.fn(), dispose: vi.fn() }, market = options.market ?? { enabled: false }
  const accounts: any = options.accounts ?? { queue: Promise.resolve(), run: vi.fn(() => accounts.queue), dispose: vi.fn() }
  const library = options.library ?? { queue: Promise.resolve() }
  const errors = vi.fn()
  class TestApp extends EventEmitter {
    paths: Record<string, string> = { appData: '/synthetic/default' }
    quitting = false
    exited = false
    lockHeld = false
    lockPath: string | undefined
    getPath(name: string) { return this.paths[name]! }
    setPath(name: string, value: string) { this.paths[name] = value }
    requestSingleInstanceLock = vi.fn(() => {
      this.lockPath = this.getPath('userData')
      if (roots.has(this.lockPath)) return false
      roots.add(this.lockPath); this.lockHeld = true; return true
    })
    whenReady = vi.fn(() => ready.promise)
    quit = vi.fn(() => {
      if (this.quitting || this.exited) return
      this.quitting = true
      const before = event(); this.emit('before-quit', before)
      if (before.defaultPrevented) { this.quitting = false; return }
      for (const win of windows) win.close()
      if (windows.size) { this.quitting = false; return }
      const will = event(); this.emit('will-quit', will)
      this.quitting = false
      if (will.defaultPrevented) return
      this.exited = true
      if (this.lockHeld && this.lockPath) roots.delete(this.lockPath)
      this.emit('quit')
    })
  }
  const app = new TestApp()
  class TestWindow extends EventEmitter {
    static fromWebContents(sender: unknown) { return [...windows].find(win => win.webContents === sender) }
    requests: { id: string; kind: string }[] = []
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {}, setWindowOpenHandler: vi.fn(), isDestroyed: () => this.destroyed,
      send: vi.fn((channel: string, request: { id: string; kind: string }) => {
        if (channel !== 'fitlab:draft-close-request') return
        this.requests.push(request)
        // Exercise the real consent guard with asynchronous renderer replies,
        // not a stub that removes its close listener or grants native bypass.
        if (!options.holdConsent) queueMicrotask(() => this.reply(true, request.id))
      }),
    })
    destroyed = false
    dirty = false
    minimized = false
    visible = true
    closePending = false
    ipcEvent() { return { sender: this.webContents, senderFrame: this.webContents.mainFrame } }
    rendererReady() { handlers.get('fitlab:draft-close-ready')!(this.ipcEvent()) }
    reply(approved: boolean, id = this.requests.at(-1)?.id) {
      handlers.get('fitlab:draft-close-reply')!(this.ipcEvent(), { id, approved })
    }
    loadURL = vi.fn(() => { if (options.rendererReady !== false) this.rendererReady() })
    loadFile = vi.fn(() => { if (options.rendererReady !== false) this.rendererReady() })
    isDestroyed() { return this.destroyed }
    isMinimized() { return this.minimized }
    isVisible() { return this.visible }
    restore = vi.fn(() => { this.minimized = false })
    show = vi.fn(() => { this.visible = true })
    focus = vi.fn()
    settings: any
    constructor(settings: any) { super(); this.settings = settings; windows.add(this) }
    close() {
      if (this.closePending) return
      const closing = event(); this.emit('close', closing)
      if (closing.defaultPrevented) return
      this.closePending = true
      const finish = () => {
        this.closePending = false
        if (this.dirty) {
          const unload = event(); this.webContents.emit('will-prevent-unload', unload)
          if (!unload.defaultPrevented) return
        }
        this.destroyed = true; windows.delete(this); this.emit('closed')
        if (!windows.size && !app.quitting) app.emit('window-all-closed')
      }
      if (options.closeDelay) void options.closeDelay.then(finish)
      else finish()
    }
  }
  const register = vi.fn()
  const modules: Record<string, unknown> = {
    electron: { app, BrowserWindow: TestWindow, ipcMain: {
      on: vi.fn((name: string, handler: (...args: any[]) => void) => handlers.set(name, handler)),
    }, shell: {}, safeStorage: {} },
    './gui-storage.cjs': { registerGuiStorageIpc: register, configureGuiStorage: (target: TestApp, root: string | undefined) => {
      const directory = join(root ?? target.getPath('appData'), 'newfitlab-gui')
      target.setPath('userData', directory); target.setPath('sessionData', directory)
    } },
    './host-transport.cjs': { HostTransport: function () { constructions.push('engine'); return engine }, hostOptions: () => ({}) },
    './providers.cjs': { MarketProvider: function () { constructions.push('market'); return market } },
    './accounts.cjs': { Accounts: function () { constructions.push('accounts'); return accounts }, registerAccountIpc: register },
    './personal-fits.cjs': { PersonalFitLibrary: function () { constructions.push('fits'); return library }, registerPersonalFitIpc: register },
    './eve-oauth.cjs': { EveOAuth: function () { constructions.push('oauth') } },
    './host-ipc.cjs': { registerHostIpc: register },
    './external-links.cjs': { registerExternalLinks: register, handleExternalPopup: vi.fn() },
    './provider-ipc.cjs': { registerProviderIpc: register },
    './announcements.cjs': { createAnnouncements: vi.fn(), registerAnnouncementIpc: register },
  }
  runInNewContext(main, {
    require: (name: string) => {
      if (name === './lifecycle.cjs') {
        const module = { exports: {} }
        runInNewContext(readFileSync(new URL('../../../desktop/lifecycle.cjs', import.meta.url), 'utf8'), { module, console: { error: errors }, setImmediate })
        return module.exports
      }
      return modules[name] ?? requireFromMain(name)
    },
    __dirname: '/synthetic/desktop', process: { env: { FITLAB_GUI_DATA_ROOT: options.root ?? '/synthetic/one' } },
    console: { error: errors },
  })
  return { app, windows, accounts, library, engine, market, constructions, register, handlers, errors,
    async boot() { ready.resolve(); await turn(); return [...windows][0]! } }
}

describe('main ownership and orderly persistence shutdown', () => {
  it('locks the configured data directory before constructing writers, IPC or startup in a second instance', () => {
    const roots = new Set<string>(), first = shell({ roots }), second = shell({ roots })
    expect(first.app.lockPath).toBe(join('/synthetic/one', 'newfitlab-gui'))
    expect(second.app.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(second.constructions).toEqual([])
    expect(second.register).not.toHaveBeenCalled()
    expect(second.handlers.size).toBe(0)
    expect(second.app.whenReady).not.toHaveBeenCalled()
    expect(second.app.exited).toBe(true)
    expect(roots.size).toBe(1)
  })

  it('allows separate configured data directories and restores/shows/focuses the existing primary window', async () => {
    const roots = new Set<string>(), first = shell({ roots }), other = shell({ roots, root: '/synthetic/two' })
    const win = await first.boot(); await other.boot()
    expect(roots.size).toBe(2)
    win.minimized = true; win.visible = false
    first.app.emit('second-instance')
    expect(win.restore).toHaveBeenCalledOnce(); expect(win.show).toHaveBeenCalledOnce(); expect(win.focus).toHaveBeenCalledOnce()
    expect(first.windows.size).toBe(1)
    expect(other.constructions).toContain('fits')
  })

  it('retains an early second-instance focus request until the primary window exists', async () => {
    const h = shell()
    h.app.emit('second-instance')
    const win = await h.boot()
    expect(win.focus).toHaveBeenCalledOnce()
    expect(h.windows.size).toBe(1)
    expect(win.settings.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true, nodeIntegration: false })
  })

  it('does not dispose services or bypass a renderer beforeunload veto, and a later quit still works', async () => {
    const h = shell(), win = await h.boot()
    win.dirty = true
    h.app.quit(); await turn()
    expect(h.app.exited).toBe(false); expect(win.destroyed).toBe(false)
    expect(h.accounts.dispose).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    await h.accounts.run('status')
    win.dirty = false
    h.app.quit(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('leaves independent close/consent cancellation intact without starting a writer drain', async () => {
    const h = shell(), win = await h.boot(), cancel = (e: ReturnType<typeof event>) => e.preventDefault()
    win.on('close', cancel)
    h.app.quit(); h.app.emit('second-instance'); await turn()
    expect(win.destroyed).toBe(false); expect(h.accounts.dispose).not.toHaveBeenCalled()
    expect(win.focus).toHaveBeenCalledOnce()
    win.removeListener('close', cancel)
    h.handlers.get('window')!(win.ipcEvent(), 'close'); await turn()
    expect(h.app.exited).toBe(true)
  })

  it('keeps services live through pending/Cancelled quit consent and a second launch, then drains only after approval', async () => {
    const h = shell({ holdConsent: true }), win = await h.boot(), saving = deferred()
    h.library.queue = saving.promise
    h.app.quit(); h.app.quit(); await turn()
    expect(win.destroyed).toBe(false); expect(h.app.exited).toBe(false)
    expect(h.accounts.dispose).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    expect(win.requests).toHaveLength(1)
    const first = win.requests[0]!
    expect(first.kind).toBe('quit')
    h.app.emit('second-instance'); await turn()
    expect(win.focus).toHaveBeenCalledOnce()
    win.reply(false, first.id); await turn()
    await h.accounts.run('status')
    expect(h.windows.size).toBe(1); expect(h.app.exited).toBe(false)
    expect(h.accounts.dispose).not.toHaveBeenCalled()
    h.app.quit(); await turn()
    const next = win.requests.at(-1)!
    expect(next.id).not.toBe(first.id); expect(next.kind).toBe('quit')
    win.reply(true, first.id); await turn()
    expect(win.destroyed).toBe(false)
    win.reply(true, next.id); await turn()
    expect(win.destroyed).toBe(true); expect(h.windows.size).toBe(0)
    expect(h.app.exited).toBe(false); expect(h.accounts.dispose).not.toHaveBeenCalled()
    saving.resolve(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
    expect(h.engine.dispose).toHaveBeenCalledOnce()
    // Focusing the retained window during consent must not become a phantom
    // reopen after the later approved quit and writer drain.
    expect(h.windows.size).toBe(0)
  })

  it('blocks unready and foreign-frame close requests without starting the drain', async () => {
    const h = shell({ holdConsent: true, rendererReady: false }), win = await h.boot()
    h.handlers.get('window')!({ sender: win.webContents, senderFrame: {} }, 'close')
    expect(win.requests).toHaveLength(0)
    h.app.quit(); await turn()
    expect(win.requests).toHaveLength(0); expect(win.destroyed).toBe(false)
    expect(h.accounts.dispose).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    win.rendererReady(); expect(win.requests).toHaveLength(1)
    const request = win.requests[0]!
    expect(request.kind).toBe('quit')
    h.handlers.get('fitlab:draft-close-reply')!({ sender: win.webContents, senderFrame: {} }, { id: request.id, approved: true })
    await turn(); expect(win.destroyed).toBe(false); expect(h.app.exited).toBe(false)
    win.reply(true); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('still lets a late dirty edit veto a delayed close instead of freezing writers behind stale consent', async () => {
    const h = shell(), win = await h.boot(), saving = deferred()
    const waitForConsent = (e: ReturnType<typeof event>) => e.preventDefault()
    win.on('close', waitForConsent)
    h.app.quit()
    h.library.queue = saving.promise
    // An independent consent owner eventually retries normal close. A newer
    // dirty renderer state must still get beforeunload, with services intact.
    win.dirty = true; win.removeListener('close', waitForConsent); win.close()
    saving.resolve(); await turn()
    expect(win.destroyed).toBe(false); expect(h.app.exited).toBe(false)
    expect(h.accounts.dispose).not.toHaveBeenCalled()
    win.dirty = false; win.close(); await turn()
    expect(h.app.exited).toBe(true)
  })

  it('waits both existing queue tails and only then disposes accounts, market and engine exactly once', async () => {
    const h = shell(); await h.boot()
    const fits = deferred(), accounts = deferred()
    h.library.queue = fits.promise; h.accounts.queue = accounts.promise; h.market.enabled = true
    h.app.quit(); h.app.quit(); await turn()
    expect(h.app.exited).toBe(false); expect(h.accounts.dispose).not.toHaveBeenCalled()
    fits.resolve(); await turn()
    expect(h.app.exited).toBe(false); expect(h.engine.dispose).not.toHaveBeenCalled()
    accounts.resolve(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
    expect(h.engine.dispose).toHaveBeenCalledOnce(); expect(h.market.enabled).toBe(false)
  })

  it('rechecks a queue tail extended by already accepted work during drain', async () => {
    const h = shell(); await h.boot()
    const current = deferred(), late = deferred()
    h.library.queue = current.promise.then(() => { h.library.queue = late.promise })
    h.app.quit(); current.resolve(); await turn()
    expect(h.app.exited).toBe(false); expect(h.accounts.dispose).not.toHaveBeenCalled()
    late.resolve(); await turn()
    expect(h.app.exited).toBe(true)
  })

  it('preserves a second launch during a windowless drain, then allows a later normal quit', async () => {
    const h = shell(); const old = await h.boot(), saving = deferred()
    h.library.queue = saving.promise
    h.app.quit(); await turn()
    expect(old.destroyed).toBe(true); expect(h.windows.size).toBe(0)
    h.app.emit('second-instance')
    saving.resolve(); await turn()
    expect(h.app.exited).toBe(false); expect(h.windows.size).toBe(1)
    expect(h.accounts.dispose).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    expect([...h.windows][0]!.focus).toHaveBeenCalledOnce()
    expect(h.app.requestSingleInstanceLock).toHaveBeenCalledOnce()
    h.app.quit(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('retains a second launch while the old window is closing, before the drain even starts', async () => {
    const closing = deferred(), h = shell({ closeDelay: closing.promise }), old = await h.boot()
    old.close(); await turn(); h.app.emit('second-instance')
    expect(old.destroyed).toBe(false)
    closing.resolve(); await turn()
    expect(old.destroyed).toBe(true); expect(h.app.exited).toBe(false)
    expect(h.windows.size).toBe(1); expect([...h.windows][0]!.focus).toHaveBeenCalledOnce()
    expect(h.accounts.dispose).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    h.app.quit(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('consumes pending focus on a beforeunload veto without resurrecting a window on a later quit', async () => {
    const closing = deferred(), h = shell({ closeDelay: closing.promise }), win = await h.boot()
    win.dirty = true; win.close(); await turn(); h.app.emit('second-instance')
    closing.resolve(); await turn()
    expect(win.destroyed).toBe(false); expect(h.app.exited).toBe(false)
    expect(h.windows.size).toBe(1); expect(win.focus).toHaveBeenCalledOnce()
    expect(h.accounts.dispose).not.toHaveBeenCalled()
    win.dirty = false; h.app.quit(); await turn()
    expect(h.windows.size).toBe(0); expect(h.app.exited).toBe(true)
    expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('guards startup against creating a window or starting the engine while an early quit is draining', async () => {
    const h = shell(), startup = deferred()
    h.accounts.queue = startup.promise
    h.app.quit(); await h.boot()
    startup.resolve(); await turn()
    expect(h.windows.size).toBe(0); expect(h.engine.start).not.toHaveBeenCalled()
    expect(h.app.exited).toBe(true)
  })

  it('initializes a pending second launch even when an early quit interrupted startup', async () => {
    const h = shell(), startup = deferred()
    h.accounts.queue = startup.promise
    h.app.quit(); h.app.emit('second-instance'); await h.boot()
    expect(h.windows.size).toBe(0); expect(h.engine.start).not.toHaveBeenCalled()
    startup.resolve(); await turn()
    expect(h.app.exited).toBe(false); expect(h.windows.size).toBe(1)
    expect(h.accounts.run).toHaveBeenCalledWith('status')
    expect(h.engine.start).toHaveBeenCalledOnce()
    expect([...h.windows][0]!.focus).toHaveBeenCalledOnce()
    h.app.quit(); await turn()
    expect(h.app.exited).toBe(true); expect(h.accounts.dispose).toHaveBeenCalledOnce()
  })

  it('fails closed on an unexpected rejecting queue after waiting the other queue, without raw error details', async () => {
    const h = shell(); await h.boot()
    const bad = deferred(), slow = deferred()
    h.library.queue = bad.promise; h.accounts.queue = slow.promise
    h.app.quit(); bad.reject(new Error('private filesystem detail')); await turn()
    expect(h.errors).not.toHaveBeenCalled(); expect(h.engine.dispose).not.toHaveBeenCalled()
    slow.resolve(); await turn()
    expect(h.app.exited).toBe(false); expect(h.accounts.dispose).not.toHaveBeenCalled()
    expect(h.errors).toHaveBeenCalledWith('GUI_SHUTDOWN_FAILED')
    expect(JSON.stringify(h.errors.mock.calls)).not.toContain('private')
  })

  it('waits real fit and account-preference atomic renames before shutdown; synthetic restart sees both writes', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'gui-shutdown-synthetic-')); directories.push(directory)
    const fitRename = deferred(), accountRename = deferred(), fitsStarted = deferred(), accountsStarted = deferred()
    const io = { ...fs, rename: async (from: string, to: string) => {
      if (to.endsWith('personal-fits.v1.json')) { fitsStarted.resolve(); await fitRename.promise }
      else { accountsStarted.resolve(); await accountRename.promise }
      return fs.rename(from, to)
    } }
    const market = { enabled: false }, oauth = { dispose: vi.fn() }, safeStorage = { isEncryptionAvailable: () => false }
    const library = new PersonalFitLibrary(directory, io), accounts = new Accounts(directory, safeStorage, oauth, market, io)
    const h = shell({ library, accounts, market }); await h.boot()
    const fit = { id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic', notes: '', tags: [], characterName: '',
      request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], implants: [], boosters: [],
        skills: { defaultLevel: 0, levels: {} } } }
    const saving = library.save(fit), settings = accounts.run('market', { enabled: true })
    try {
      await Promise.all([fitsStarted.promise, accountsStarted.promise])
      h.app.quit(); await turn()
      expect(h.app.exited).toBe(false); expect(oauth.dispose).not.toHaveBeenCalled()
      fitRename.resolve(); await saving; await turn()
      expect(h.app.exited).toBe(false)
      accountRename.resolve(); await settings; await turn()
      expect(h.app.exited).toBe(true)
      expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([fit])
      expect(await new Accounts(directory, safeStorage, { dispose() {} }, { enabled: false }).run('status')).toMatchObject({ marketEnabled: true })
      expect((await fs.readdir(directory)).filter(name => name.endsWith('.tmp'))).toEqual([])
    } finally {
      fitRename.resolve(); accountRename.resolve(); await Promise.allSettled([saving, settings])
    }
  })

  it('waits failed fit cleanup without changing a rejected save into a successful durable write', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'gui-shutdown-failed-synthetic-')); directories.push(directory)
    const started = deferred(), finish = deferred()
    const library = new PersonalFitLibrary(directory, { ...fs, rename: async () => {
      started.resolve(); await finish.promise; throw Object.assign(new Error('synthetic denied'), { code: 'EACCES' })
    } })
    const h = shell({ library }); await h.boot()
    const saving = library.mutate(() => {})
    const rejected = expect(saving).rejects.toMatchObject({ code: 'EACCES' })
    try {
      await started.promise; h.app.quit(); await turn()
      expect(h.app.exited).toBe(false)
      finish.resolve(); await rejected; await turn()
      // The existing store tail intentionally settles even on write failure; it
      // keeps its original rejection and never claims that an empty file was saved.
      expect(h.app.exited).toBe(true)
      expect(await fs.readdir(directory)).toEqual([])
    } finally { finish.resolve(); await saving.catch(() => {}) }
  })
})
