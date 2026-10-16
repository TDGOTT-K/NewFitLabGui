// GUI-owned files only. No legacy discovery, migration, backup or token export.
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const fail = () => { throw new Error('STORAGE_FAILED') }

class AtomicJson {
  constructor(directory, name, io = fs) { this.file = path.join(directory, name); this.io = io }
  async check() {
    try {
      const stat = await this.io.lstat(this.file)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) fail()
    } catch (error) { if (error.code !== 'ENOENT') fail() }
  }
  async read(fallback) {
    await this.check()
    try { return JSON.parse(await this.io.readFile(this.file, 'utf8')) }
    catch (error) { if (error.code === 'ENOENT') return fallback; fail() }
  }
  async write(value) {
    let content
    try { content = JSON.stringify(value) } catch { fail() }
    if (Buffer.byteLength(content) > 1024 * 1024) fail()
    await this.check()
    const temporary = `${this.file}.${randomUUID()}.tmp`
    let handle
    try {
      handle = await this.io.open(temporary, 'wx', 0o600)
      await handle.writeFile(content, 'utf8')
      await handle.sync()
      await handle.close(); handle = null
      await this.io.rename(temporary, this.file)
    } catch { fail() }
    finally {
      if (handle) await handle.close().catch(() => {})
      await this.io.unlink(temporary).catch(() => {})
    }
  }
}
const characterId = value => Number.isSafeInteger(value) && value > 0
const identity = value => characterId(value?.characterId) && typeof value.name === 'string' &&
  value.name.length > 0 && value.name.length <= 200 && !/[\x00-\x1f\x7f]/.test(value.name) &&
  (value.lastSync === null || typeof value.lastSync === 'string' && Number.isFinite(Date.parse(value.lastSync)))

class AccountStorage {
  constructor(directory, safeStorage, io) {
    this.file = new AtomicJson(directory, 'eve-accounts.v1.json', io)
    this.safeStorage = safeStorage
  }
  available() {
    try {
      // Electron's Linux basic_text backend is not protected storage.
      return this.safeStorage.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'
    } catch { return false }
  }
  async read() {
    const data = await this.file.read({ version: 1, entries: [] })
    if (data?.version !== 1 || Object.keys(data).some(k => !['version', 'entries'].includes(k)) || !Array.isArray(data.entries) || data.entries.length > 100 ||
      data.entries.some(e => !identity(e) || typeof e.startupSync !== 'boolean' ||
        typeof e.protectedToken !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(e.protectedToken) || e.protectedToken.length > 65536 ||
        Object.keys(e).some(k => !['characterId', 'name', 'lastSync', 'startupSync', 'protectedToken'].includes(k))) ||
      new Set(data.entries.map(e => e.characterId)).size !== data.entries.length) fail()
    return data.entries
  }
  async write(entries) { await this.file.write({ version: 1, entries }) }
  protect(token) {
    if (!this.available()) throw new Error('ENCRYPTION_UNAVAILABLE')
    try { return this.safeStorage.encryptString(token).toString('base64') } catch { fail() }
  }
  unprotect(entry) {
    if (!this.available()) throw new Error('ENCRYPTION_UNAVAILABLE')
    try { return this.safeStorage.decryptString(Buffer.from(entry.protectedToken, 'base64')) } catch { fail() }
  }
}
module.exports = { AtomicJson, AccountStorage, characterId, identity }
