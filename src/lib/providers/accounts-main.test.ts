import { createRequire } from 'node:module'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validAccountStatus, accountDiagnostic, accountResult } from './accounts'
const require = createRequire(import.meta.url)
const { Accounts, registerAccountIpc } = require('../../../desktop/accounts.cjs')
const { AccountStorage, AtomicJson } = require('../../../desktop/account-storage.cjs')
const { MarketProvider } = require('../../../desktop/providers.cjs')
const roots: string[] = []
afterEach(async () => { for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true }) })
async function root() { const directory = await mkdtemp(join(tmpdir(), 'gui-oauth-synthetic-')); roots.push(directory); return directory }
// Synthetic encryption, not a representation of Windows DPAPI. Real safeStorage is checked in Electron.
const key = Buffer.alloc(32, 7), iv = Buffer.alloc(12, 9)
const protectedStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => {
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    return Buffer.concat([cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()])
  },
  decryptString: (data: Buffer) => {
    const decipher = createDecipheriv('aes-256-gcm', key, iv); decipher.setAuthTag(data.subarray(-16))
    return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString('utf8')
  },
}
const tokens = (id = 90000001, refreshToken = 'synthetic-refresh-one') => ({ characterId: id, name: `Synthetic ${id}`,
  accessToken: 'synthetic-access-only-in-memory', refreshToken, expiresAt: Date.now() + 1200000 })
const provider = () => ({ login: vi.fn(async () => tokens()), refresh: vi.fn(), revoke: vi.fn(), dispose: vi.fn() })

describe('protected GUI-owned accounts', () => {
  it('defaults off, protects per-character refresh tokens only and exposes exactly metadata and controls', async () => {
    const directory = await root(), oauth = provider(), market = new MarketProvider()
    const accounts = new Accounts(directory, protectedStorage, oauth, market)
    expect(await accounts.run('status')).toMatchObject({ characters: [], startupSyncIds: [], marketEnabled: false, hostAvailable: false })
    const result = await accounts.login()
    expect(validAccountStatus(result)).toBe(true)
    expect(result.characters).toEqual([{ characterId: 90000001, name: 'Synthetic 90000001', lastSync: null }])
    const disk = await readFile(join(directory, 'eve-accounts.v1.json'), 'utf8')
    expect(disk).not.toContain('synthetic-refresh'); expect(disk).not.toContain('synthetic-access')
    expect(JSON.stringify(result)).not.toContain('Token')
    oauth.login.mockResolvedValueOnce(tokens(90000002))
    await accounts.login()
    const restarted = new Accounts(directory, protectedStorage, provider(), new MarketProvider())
    const restored = await restarted.run('status')
    expect(restored.characters).toHaveLength(2); expect(restored.startupSyncIds).toEqual([])
    expect(restarted.access.size).toBe(0)
    await restarted.run('startup', { characterId: 90000001, enabled: true })
    const again = new Accounts(directory, protectedStorage, provider(), new MarketProvider())
    expect(await again.run('status')).toMatchObject({ startupSyncIds: [90000001], errors: [{ characterId: 90000001, code: 'HOST_UNAVAILABLE' }] })
    expect(again.oauth.refresh).not.toHaveBeenCalled()
    expect(await again.run('sync', { characterId: 90000001 })).toMatchObject({ code: 'HOST_UNAVAILABLE', characters: restored.characters })
    expect(await again.run('login')).toMatchObject({ code: 'HOST_UNAVAILABLE' })
    expect(again.oauth.login).not.toHaveBeenCalled(); expect(again.oauth.refresh).not.toHaveBeenCalled()
  })
  it('atomically rotates before verification finishes and keeps access tokens in main memory only', async () => {
    const directory = await root(), oauth = provider(), accounts = new Accounts(directory, protectedStorage, oauth, new MarketProvider())
    await accounts.login(); accounts.access.clear()
    oauth.refresh.mockImplementationOnce(async (_old: string, rotated: (value: string) => Promise<void>) => {
      expect(_old).toBe('synthetic-refresh-one')
      await rotated('synthetic-refresh-two')
      const entries = await new AccountStorage(directory, protectedStorage).read()
      expect(new AccountStorage(directory, protectedStorage).unprotect(entries[0])).toBe('synthetic-refresh-two')
      expect(accounts.access.size).toBe(0)
      return tokens(90000001, 'synthetic-refresh-two')
    })
    await accounts.refresh(90000001)
    await accounts.refresh(90000001)
    expect(oauth.refresh).toHaveBeenCalledTimes(1)
    expect(accounts.access.get(90000001).accessToken).toBe(tokens().accessToken)
    expect((await readdir(directory)).filter(name => name.endsWith('.tmp'))).toEqual([])
    accounts.dispose(); expect(accounts.access.size).toBe(0)
  })
  it('retains durable rotation on verify failure; rejects identity mismatch and invalid_grant without false sync', async () => {
    const directory = await root(), oauth = provider(), accounts = new Accounts(directory, protectedStorage, oauth, new MarketProvider())
    await accounts.login(); accounts.access.clear()
    oauth.refresh.mockImplementationOnce(async (_old: string, rotated: (value: string) => Promise<void>) => {
      await rotated('synthetic-rotated-before-failed-verify'); throw new Error('INVALID_RESPONSE')
    })
    await expect(accounts.refresh(90000001)).rejects.toThrow('INVALID_RESPONSE')
    const storage = new AccountStorage(directory, protectedStorage)
    expect(storage.unprotect((await storage.read())[0])).toBe('synthetic-rotated-before-failed-verify')
    oauth.refresh.mockResolvedValueOnce(tokens(90000002))
    await expect(accounts.refresh(90000001)).rejects.toThrow('INVALID_RESPONSE')
    oauth.refresh.mockRejectedValueOnce(new Error('RELOGIN_REQUIRED'))
    await expect(accounts.refresh(90000001)).rejects.toThrow('RELOGIN_REQUIRED')
    expect(accounts.snapshot()).toMatchObject({ characters: [{ lastSync: null }], errors: [{ code: 'RELOGIN_REQUIRED' }] })
    expect(accounts.access.size).toBe(0)
  })
  it('does not publish new access tokens or overwrite the previous file on failed rotation', async () => {
    const directory = await root(), oauth = provider(), accounts = new Accounts(directory, protectedStorage, oauth, new MarketProvider())
    await accounts.login(); accounts.access.clear()
    const old = await readFile(join(directory, 'eve-accounts.v1.json'), 'utf8')
    accounts.storage.file.io = { ...fs, rename: async () => { throw new Error('private filesystem detail') } }
    oauth.refresh.mockImplementationOnce(async (_old: string, rotated: (value: string) => Promise<void>) => {
      await rotated('synthetic-new'); return tokens(90000001, 'synthetic-new')
    })
    await expect(accounts.refresh(90000001)).rejects.toThrow('STORAGE_FAILED')
    expect(await readFile(join(directory, 'eve-accounts.v1.json'), 'utf8')).toBe(old)
    expect(accounts.access.size).toBe(0)
    expect((await readdir(directory)).some(name => name.endsWith('.tmp'))).toBe(false)
  })
  it('never saves plaintext or retains refresh tokens when protected encryption is unavailable', async () => {
    for (const safeStorage of [{ ...protectedStorage, isEncryptionAvailable: () => false },
      { ...protectedStorage, getSelectedStorageBackend: () => 'basic_text' }]) {
      const directory = await root(), oauth = provider(), accounts = new Accounts(directory, safeStorage, oauth, new MarketProvider())
      const result = await accounts.login()
      expect(result).toMatchObject({ encryptionAvailable: false, code: 'ENCRYPTION_UNAVAILABLE', startupSyncIds: [] })
      expect(await new AccountStorage(directory, safeStorage).read()).toEqual([])
      expect(JSON.stringify(accounts.entries)).not.toContain('synthetic-refresh')
      accounts.access.clear()
      await expect(accounts.refresh(90000001)).rejects.toThrow('RELOGIN_REQUIRED')
      expect(await accounts.run('startup', { characterId: 90000001, enabled: true })).toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' })
    }
  })
  it('forgets locally before failed best-effort revoke and cannot resurrect forgotten accounts', async () => {
    const directory = await root(), oauth = provider(), accounts = new Accounts(directory, protectedStorage, oauth, new MarketProvider())
    await accounts.login()
    oauth.revoke.mockImplementationOnce(async () => {
      expect(await new AccountStorage(directory, protectedStorage).read()).toEqual([])
      expect(accounts.access.size).toBe(0); throw new Error('private provider detail')
    })
    const result = await accounts.run('forget', { characterId: 90000001 })
    expect(result.characters).toEqual([])
    expect(JSON.stringify(result)).not.toContain('private')
    await expect(accounts.refresh(90000001)).rejects.toThrow('ACCOUNT_MISSING')
    expect(oauth.refresh).not.toHaveBeenCalled()
  })
  it('persists market opt-in only and disables future price requests on opt-out', async () => {
    const directory = await root(), fetchImpl = vi.fn(), market = new MarketProvider({ fetchImpl })
    const accounts = new Accounts(directory, protectedStorage, provider(), market)
    await accounts.run('status'); await market.quote(587)
    expect(fetchImpl).not.toHaveBeenCalled()
    await accounts.run('market', { enabled: true })
    expect(fetchImpl).not.toHaveBeenCalled()
    const restarted = new Accounts(directory, protectedStorage, provider(), new MarketProvider({ fetchImpl }))
    expect((await restarted.run('status')).marketEnabled).toBe(true)
    await restarted.run('market', { enabled: false }); await restarted.market.quote(587)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('preserves explicit GUI launch consent only as a missing-preference fallback; saved opt-out wins', async () => {
    const directory = await root(), fetchImpl = vi.fn()
    for (const consent of [undefined, '', 'true', 'other-provider']) {
      const accounts = new Accounts(directory, protectedStorage, provider(), new MarketProvider({ consent, fetchImpl }))
      expect((await accounts.run('status')).marketEnabled).toBe(false)
    }
    const accounts = new Accounts(directory, protectedStorage, provider(),
      new MarketProvider({ consent: 'esi-tranquility-average', fetchImpl }))
    expect((await accounts.run('status')).marketEnabled).toBe(true)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual([]) // No automatic configuration/token migration.
    await accounts.run('market', { enabled: false })
    const restarted = new Accounts(directory, protectedStorage, provider(),
      new MarketProvider({ consent: 'esi-tranquility-average', fetchImpl }))
    expect((await restarted.run('status')).marketEnabled).toBe(false)
    await restarted.market.quote(587)
    expect(fetchImpl).not.toHaveBeenCalled()
    await restarted.preferences.write({ version: 1, marketEnabled: 'malformed' })
    const malformed = new Accounts(directory, protectedStorage, provider(),
      new MarketProvider({ consent: 'esi-tranquility-average', fetchImpl }))
    expect(await malformed.run('status')).toMatchObject({ marketEnabled: false, code: 'STORAGE_FAILED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('serializes refresh/forget, aborts outstanding market requests on opt-out and cannot return cached values while disabled', async () => {
    const directory = await root(), oauth = provider(), accounts = new Accounts(directory, protectedStorage, oauth, new MarketProvider())
    await accounts.login(); accounts.access.clear()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    oauth.refresh.mockImplementationOnce(async (_old: string, rotated: (value: string) => Promise<void>) => {
      await gate; await rotated('synthetic-queued-rotation'); return tokens(90000001, 'synthetic-queued-rotation')
    })
    const refreshing = accounts.refresh(90000001), forgetting = accounts.run('forget', { characterId: 90000001 })
    release(); await refreshing; await forgetting
    expect(accounts.snapshot().characters).toEqual([])
    expect(oauth.revoke).toHaveBeenCalledWith('synthetic-queued-rotation')
    const fetchImpl = vi.fn(async (_url: string, options: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => options.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
    })
    const market = new MarketProvider({ consent: 'esi-tranquility-average', fetchImpl })
    const pending = market.quote(587)
    market.enabled = false
    expect(await pending).toMatchObject({ status: 'disconnected', value: null, source: { fetchedAt: null } })
    const cached = new MarketProvider({ consent: 'esi-tranquility-average', fetchImpl: async () => new Response('[{"type_id":587,"average_price":42}]') })
    expect(await cached.quote(587)).toMatchObject({ value: 42 })
    cached.enabled = false
    expect(await cached.quote(587)).toMatchObject({ status: 'disconnected', value: null, source: { fetchedAt: null, contentSha256: null } })
  })
  it('fails closed and preserves malformed GUI files instead of inventing or migrating accounts', async () => {
    const directory = await root(), file = new AtomicJson(directory, 'eve-accounts.v1.json')
    await file.write({ version: 1, entries: [{ characterId: 1, refreshToken: 'synthetic-plaintext' }] })
    const old = await readFile(file.file, 'utf8'), accounts = new Accounts(directory, protectedStorage, provider(), new MarketProvider())
    expect(await accounts.run('status')).toMatchObject({ code: 'STORAGE_FAILED', characters: [], marketEnabled: false })
    await accounts.run('forget', { characterId: 1 })
    expect(await readFile(file.file, 'utf8')).toBe(old)
    expect(accounts.oauth.login).not.toHaveBeenCalled()
  })
})

describe('account metadata IPC and renderer normalization', () => {
  it('rejects untrusted frames, arbitrary operations and extra/malformed parameters', async () => {
    const ipc = { handle: vi.fn() }, accounts = { run: vi.fn(async () => ({})) }
    registerAccountIpc(ipc, accounts, (event: { trusted: boolean }) => event.trusted)
    const handler = ipc.handle.mock.calls[0]![1], trusted = { trusted: true }
    expect(await handler({ trusted: false }, 'status')).toEqual({ code: 'IPC_DENIED' })
    for (const op of ['token', 'refresh', '__proto__', 'https://evil.test']) expect(await handler(trusted, op)).toEqual({ code: 'METHOD_DENIED' })
    for (const [op, params] of [['status', {}], ['login', { scope: 'x' }], ['sync', { characterId: 0 }],
      ['sync', { characterId: '1' }], ['forget', { characterId: 1, token: 'synthetic' }], ['market', { enabled: 'true' }],
      ['startup', { characterId: 1 }], ['market', []], ['forget', null]]) {
      expect(await handler(trusted, op, params)).toEqual({ code: 'INVALID_REQUEST' })
    }
    expect(accounts.run).not.toHaveBeenCalled()
    await handler(trusted, 'status'); await handler(trusted, 'market', { enabled: true })
    expect(accounts.run).toHaveBeenCalledTimes(2)
  })
  it('accepts metadata only, never credentials or invented successful Host capability, and retains keyed diagnostics', async () => {
    const accounts = new Accounts(await root(), protectedStorage, provider(), new MarketProvider())
    const value = await accounts.run('status')
    expect(validAccountStatus(value)).toBe(true)
    for (const bad of [{ ...value, refreshToken: 'synthetic' }, { ...value, hostAvailable: true },
      { ...value, characters: [{ characterId: 1, name: 'Synthetic', lastSync: null, accessToken: 'synthetic' }] },
      { ...value, startupSyncIds: [1] }, { ...value, code: 'private diagnostic' }]) {
      expect(validAccountStatus(bad)).toBe(false)
      await expect(accountResult(async () => bad)).rejects.toThrow(/^PROVIDER_UNAVAILABLE$/)
    }
    expect(accountDiagnostic('RELOGIN_REQUIRED')).toEqual({ key: 'accounts.relogin', params: {} })
    expect(accountDiagnostic('PORT_BUSY')).toEqual({ key: 'accounts.portBusy', params: {} })
  })
})
