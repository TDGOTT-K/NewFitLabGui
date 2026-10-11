import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { registerExternalLinks, handleExternalPopup } = require('../../../desktop/external-links.cjs')

describe('restricted external-link shell', () => {
  it('accepts only fixed public destinations from the trusted window main frame', async () => {
    const ipc = { handle: vi.fn() }, shell = { openExternal: vi.fn(async (_url: string) => {}) }
    registerExternalLinks(ipc, shell, (event: { trusted: boolean }) => event.trusted)
    const [channel, handler] = ipc.handle.mock.calls[0]!
    expect(channel).toBe('fitlab:external')
    expect(await handler({ trusted: false }, 'website')).toBe(false)
    for (const value of [undefined, null, {}, ['website'], '__proto__', 'toString',
      'https://imfishman.com/', 'https://imfishman.com.evil.test/', 'mailto:other@example.test',
      'file:///C:/private', 'javascript:alert(1)', 'cmd.exe']) {
      expect(await handler({ trusted: true }, value)).toBe(false)
    }
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(await handler({ trusted: true }, 'website')).toBe(true)
    expect(await handler({ trusted: true }, 'email')).toBe(true)
    expect(shell.openExternal.mock.calls.map(call => call[0])).toEqual([
      'https://imfishman.com/', 'mailto:wzx2377951590@gmail.com',
    ])
    shell.openExternal.mockRejectedValueOnce(new Error('private shell diagnostic'))
    expect(await handler({ trusted: true }, 'website')).toBe(false)
  })

  it('denies renderer popups and only delegates exact known links to the shell', async () => {
    const shell = { openExternal: vi.fn(async (_url: string) => {}) }
    for (const url of ['http://imfishman.com/', 'https://imfishman.com.evil.test/',
      'https://imfishman.com/?command=anything', 'file:///C:/private', 'javascript:alert(1)',
      'mailto:wzx2377951590@gmail.com?body=anything']) {
      expect(handleExternalPopup(shell, url)).toEqual({ action: 'deny' })
    }
    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(handleExternalPopup(shell, 'https://imfishman.com/')).toEqual({ action: 'deny' })
    expect(handleExternalPopup(shell, 'mailto:wzx2377951590@gmail.com')).toEqual({ action: 'deny' })
    expect(shell.openExternal).toHaveBeenCalledTimes(2)
    shell.openExternal.mockRejectedValueOnce(new Error('shell unavailable'))
    expect(handleExternalPopup(shell, 'https://imfishman.com/')).toEqual({ action: 'deny' })
    await Promise.resolve()
  })

  it('exposes a single fixed preload operation, without arbitrary IPC or Node access', async () => {
    const exposed: Record<string, { open: (destination: string) => Promise<boolean> }> = {}
    const invoke = vi.fn(async () => true)
    runInNewContext(readFileSync(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8'), {
      require: (name: string) => {
        expect(name).toBe('electron')
        return { contextBridge: { exposeInMainWorld: (key: string, api: typeof exposed[string]) => { exposed[key] = api } },
          ipcRenderer: { invoke, send: vi.fn() } }
      },
    })
    expect(Object.keys(exposed.fitlabExternal!)).toEqual(['open'])
    await exposed.fitlabExternal!.open('email')
    expect(invoke).toHaveBeenCalledWith('fitlab:external', 'email')
  })
})
