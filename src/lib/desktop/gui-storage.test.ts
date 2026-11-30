import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { registerGuiStorageIpc } = require('../../../desktop/gui-storage.cjs')
const directory = join(process.platform === 'win32' ? 'D:\\' : resolve('/'), 'SyntheticFixture', 'newfitlab-gui')

function fixture() {
  const ipc = { handle: vi.fn() }
  const app = { getPath: vi.fn(() => directory) }
  const shell = { openPath: vi.fn(async (_path: string) => '') }
  registerGuiStorageIpc(ipc, app, shell, (event: { trusted: boolean }) => event.trusted)
  expect(ipc.handle.mock.calls.map(([name]) => name)).toEqual(['fitlab:gui-storage-location', 'fitlab:open-gui-storage-folder'])
  return { app, shell, location: ipc.handle.mock.calls[0]![1], open: ipc.handle.mock.calls[1]![1] }
}

describe('fixed GUI storage location and folder IPC', () => {
  const trusted = { trusted: true }, untrusted = { trusted: false }
  it('denies untrusted senders and all request arguments without resolving or opening any path', async () => {
    const { app, shell, location, open } = fixture()
    expect(await location(untrusted)).toBeNull()
    expect(await open(untrusted)).toBe(false)
    for (const input of [undefined, null, 'D:/SyntheticOther', { path: directory }, [directory]]) {
      expect(await location(trusted, input)).toBeNull()
      expect(await open(trusted, input)).toBe(false)
    }
    expect(app.getPath).not.toHaveBeenCalled()
    expect(shell.openPath).not.toHaveBeenCalled()
  })

  it('uses the configured GUI directory; reports only actual acknowledgement and no OS error text', async () => {
    const { app, shell, location, open } = fixture()
    expect(await location(trusted)).toBe(directory)
    expect(shell.openPath).not.toHaveBeenCalled()
    let finish!: (value: string) => void
    shell.openPath.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    let settled = false
    const pending = open(trusted).then((ok: boolean) => { settled = true; return ok })
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(shell.openPath).toHaveBeenCalledExactlyOnceWith(directory)
    finish('')
    expect(await pending).toBe(true)
    shell.openPath.mockResolvedValueOnce('synthetic OS failure with private diagnostic')
    expect(await open(trusted)).toBe(false)
    shell.openPath.mockRejectedValueOnce(new Error('synthetic OS rejection with private diagnostic'))
    expect(await open(trusted)).toBe(false)
    expect(app.getPath.mock.calls).toEqual([['userData'], ['userData'], ['userData'], ['userData']])
    expect(shell.openPath.mock.calls).toEqual([[directory], [directory], [directory]])
  })

  it('fails closed for missing, relative or unreadable configuration', async () => {
    const { app, shell, location, open } = fixture()
    for (const root of ['', 'relative']) {
      app.getPath.mockReturnValue(root)
      expect(await location(trusted)).toBeNull()
      expect(await open(trusted)).toBe(false)
    }
    app.getPath.mockImplementation(() => { throw new Error('synthetic configuration error') })
    expect(await location(trusted)).toBeNull()
    expect(await open(trusted)).toBe(false)
    expect(shell.openPath).not.toHaveBeenCalled()
  })

  it('preload exposes only the two fixed calls and forwards no renderer arguments', async () => {
    const exposed: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>> = {}
    const invoke = vi.fn(async () => undefined)
    runInNewContext(readFileSync(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8'), {
      require: (name: string) => {
        expect(name).toBe('electron')
        return { contextBridge: { exposeInMainWorld: (key: string, api: typeof exposed[string]) => { exposed[key] = api } },
          ipcRenderer: { invoke } }
      },
    })
    const api = exposed.fitlabGuiStorage!
    expect(Object.keys(api)).toEqual(['location', 'openFolder'])
    await api.location!('untrusted path')
    await api.openFolder!('untrusted path')
    expect(invoke.mock.calls).toEqual([['fitlab:gui-storage-location'], ['fitlab:open-gui-storage-folder']])
  })
})
