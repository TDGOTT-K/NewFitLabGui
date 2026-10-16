const { AccountStorage, AtomicJson, characterId } = require('./account-storage.cjs')
const { safeCode } = require('./eve-oauth.cjs')

class Accounts {
  constructor(directory, safeStorage, oauth, market, io) {
    this.storage = new AccountStorage(directory, safeStorage, io)
    this.preferences = new AtomicJson(directory, 'provider-settings.v1.json', io)
    this.oauth = oauth
    this.market = market
    this.entries = []
    this.access = new Map()
    this.errors = new Map()
    this.queue = Promise.resolve()
    this.initialized = false
    this.failure = null
  }
  serial(work) {
    const result = this.queue.then(work)
    this.queue = result.catch(() => {})
    return result
  }
  async initialize() {
    if (this.initialized) return
    this.initialized = true
    try {
      this.entries = await this.storage.read()
      // Preserve the GUI's explicit public-provider launch consent only when no
      // GUI preference exists. A saved UI opt-out always overrides that flag.
      const settings = await this.preferences.read({ version: 1, marketEnabled: this.market.enabled })
      if (settings?.version !== 1 || typeof settings.marketEnabled !== 'boolean' ||
        Object.keys(settings).some(k => !['version', 'marketEnabled'].includes(k))) throw new Error('STORAGE_FAILED')
      this.market.enabled = settings.marketEnabled
      // No startup authentication/network call until #39 supplies a declared contract.
      for (const entry of this.entries) if (entry.startupSync) this.errors.set(entry.characterId, 'HOST_UNAVAILABLE')
    } catch { this.failure = 'STORAGE_FAILED'; this.market.enabled = false }
  }
  snapshot(code = this.failure) {
    return { characters: this.entries.map(({ characterId, name, lastSync }) => ({ characterId, name, lastSync })),
      startupSyncIds: this.entries.filter(e => e.startupSync).map(e => e.characterId),
      errors: [...this.errors].map(([characterId, code]) => ({ characterId, code })),
      encryptionAvailable: this.storage.available(), hostAvailable: false, marketEnabled: this.market.enabled, code }
  }
  async run(operation, params) {
    return this.serial(async () => {
      if (this.disposed) return { code: 'LOGIN_CANCELLED' }
      await this.initialize()
      if (this.failure) return this.snapshot()
      try {
        if (operation === 'status') return this.snapshot()
        // Intentionally no adapter/skill DTO/login success while Host #39 is missing.
        if (operation === 'login') return this.snapshot('HOST_UNAVAILABLE')
        if (operation === 'market') {
          await this.preferences.write({ version: 1, marketEnabled: params.enabled })
          this.market.enabled = params.enabled
          return this.snapshot()
        }
        const entry = this.entries.find(e => e.characterId === params.characterId)
        if (!entry) return this.snapshot('ACCOUNT_MISSING')
        if (operation === 'sync') {
          this.errors.set(entry.characterId, 'HOST_UNAVAILABLE')
          return this.snapshot('HOST_UNAVAILABLE')
        }
        if (operation === 'startup') {
          if (!this.storage.available() || !entry.protectedToken) return this.snapshot('ENCRYPTION_UNAVAILABLE')
          const entries = this.entries.map(e => e === entry ? { ...e, startupSync: params.enabled } : e)
          await this.storage.write(entries.filter(e => e.protectedToken))
          this.entries = entries
        } else if (operation === 'forget') {
          // Remove locally BEFORE best-effort revoke. A provider failure never restores a token.
          let token
          try { if (entry.protectedToken) token = this.storage.unprotect(entry) } catch { /* Removal still works when decryption fails. */ }
          const entries = this.entries.filter(e => e !== entry)
          await this.storage.write(entries.filter(e => e.protectedToken))
          this.entries = entries; this.access.delete(entry.characterId); this.errors.delete(entry.characterId)
          if (token) { try { await this.oauth.revoke(token) } catch { /* Local forget succeeded; revoke is best effort. */ } }
        }
        return this.snapshot()
      } catch (error) { return this.snapshot(safeCode(error)) }
    })
  }
  // Main-only independent OAuth lifecycle. Deliberately not callable from IPC
  // until the real Host import contract is available. Tests use synthetic providers.
  login() {
    return this.serial(async () => {
      if (this.disposed) throw new Error('LOGIN_CANCELLED')
      await this.initialize()
      if (this.failure) throw new Error(this.failure)
      const token = await this.oauth.login()
      return this.accept(token)
    })
  }
  async accept(token) {
    if (this.disposed) throw new Error('LOGIN_CANCELLED')
    const previous = this.entries.find(e => e.characterId === token.characterId)
    const entry = { characterId: token.characterId, name: token.name, lastSync: previous?.lastSync ?? null,
      startupSync: previous?.startupSync ?? false }
    if (this.storage.available()) entry.protectedToken = this.storage.protect(token.refreshToken)
    else entry.startupSync = false
    const entries = [...this.entries.filter(e => e.characterId !== entry.characterId), entry]
    if (entries.length > 100) throw new Error('STORAGE_FAILED')
    // Durable encrypted rotation precedes publishing the new access token/identity.
    // In the one-shot fallback no refresh token is retained even in session state.
    await this.storage.write(entries.filter(e => e.protectedToken))
    if (this.disposed) throw new Error('LOGIN_CANCELLED')
    this.entries = entries
    this.access.set(entry.characterId, { accessToken: token.accessToken, expiresAt: token.expiresAt })
    this.errors.delete(entry.characterId)
    return this.snapshot(entry.protectedToken ? null : 'ENCRYPTION_UNAVAILABLE')
  }
  refresh(id) {
    return this.serial(async () => {
      if (this.disposed) throw new Error('LOGIN_CANCELLED')
      await this.initialize()
      if (this.failure) throw new Error(this.failure)
      const entry = this.entries.find(e => e.characterId === id)
      if (!entry) throw new Error('ACCOUNT_MISSING')
      const cached = this.access.get(id)
      if (cached && cached.expiresAt > Date.now() + 30000) return
      try {
        if (!entry.protectedToken) throw new Error('RELOGIN_REQUIRED')
        const token = await this.oauth.refresh(this.storage.unprotect(entry), async rotated => {
          if (this.disposed) throw new Error('LOGIN_CANCELLED')
          const protectedToken = this.storage.protect(rotated)
          const entries = this.entries.map(e => e === entry ? { ...e, protectedToken } : e)
          await this.storage.write(entries.filter(e => e.protectedToken))
          this.entries = entries
        })
        if (token.characterId !== id) throw new Error('INVALID_RESPONSE')
        await this.accept(token)
      } catch (error) {
        this.access.delete(id)
        this.errors.set(id, safeCode(error))
        throw new Error(safeCode(error))
      }
    })
  }
  dispose() { this.disposed = true; this.oauth.dispose(); this.access.clear() }
}
function registerAccountIpc(ipcMain, accounts, isTrusted) {
  ipcMain.handle('fitlab:accounts', async (event, operation, params) => {
    if (!isTrusted(event)) return { code: 'IPC_DENIED' }
    if (!['status', 'login', 'sync', 'forget', 'startup', 'market'].includes(operation)) return { code: 'METHOD_DENIED' }
    const expected = ['status', 'login'].includes(operation) ? [] : operation === 'market' ? ['enabled']
      : operation === 'startup' ? ['characterId', 'enabled'] : ['characterId']
    if (expected.length === 0 ? params !== undefined : !params || typeof params !== 'object' || Array.isArray(params) ||
      Object.keys(params).length !== expected.length || !expected.every(k => Object.hasOwn(params, k)) ||
      expected.includes('characterId') && !characterId(params.characterId) || expected.includes('enabled') && typeof params.enabled !== 'boolean') {
      return { code: 'INVALID_REQUEST' }
    }
    try { return await accounts.run(operation, params) } catch { return { code: 'PROVIDER_UNAVAILABLE' } }
  })
}
module.exports = { Accounts, registerAccountIpc }
