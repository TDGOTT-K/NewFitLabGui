const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const MAX_BYTES = 4 * 1024 * 1024
const fail = code => { throw Object.assign(new Error(code), { code }) }
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const integer = (v, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= min && v <= max
const typeId = v => integer(v, 1, 2147483647)
const text = (v, max) => typeof v === 'string' && v.length <= max
const keys = (v, allowed) => object(v) && Object.keys(v).every(key => allowed.includes(key))
const list = (v, validate) => Array.isArray(v) && v.length <= 10000 && v.every(validate)
const racks = ['high', 'med', 'low', 'rig', 'sub']
const states = ['offline', 'online', 'active', 'overload']
const levels = v => object(v) && Object.entries(v).every(([id, level]) => /^[1-9][0-9]*$/.test(id) && typeId(Number(id)) && integer(level, 0, 5))
const position = v => keys(v, ['rack', 'index']) && racks.includes(v.rack) && integer(v.index, 0, 999)
function mutation(v) {
  return keys(v, ['baseTypeId', 'mutaplasmidTypeId', 'ruleVersion', 'attributes']) && object(v.attributes) &&
    Object.entries(v.attributes).every(([id, value]) => /^[0-9]+$/.test(id) && Number.isFinite(value)) &&
    (v.baseTypeId === undefined || typeId(v.baseTypeId)) && (v.mutaplasmidTypeId === undefined || typeId(v.mutaplasmidTypeId)) &&
    (v.ruleVersion === undefined || text(v.ruleVersion, 120) && !!v.ruleVersion.trim() &&
      Buffer.from(v.ruleVersion, 'utf8').toString('utf8') === v.ruleVersion)
}
function validateShare(v) {
  if (!keys(v, ['format', 'hullTypeId', 'name', 'notes', 'tags', 'pilot', 'slots', 'drones', 'cargo', 'levels', 'sourceFingerprint', 'crystals', 'fighters', 'plan', 'options'])) return false
  const fighter = f => f === null || keys(f, ['typeId', 'quantity', 'active', 'excludedAbilities', 'includedSecondaryAbilities']) &&
    typeId(f.typeId) && integer(f.quantity, 1, 100000) && (f.active === undefined || typeof f.active === 'boolean') &&
    list(f.excludedAbilities, n => integer(n)) && list(f.includedSecondaryAbilities, n => integer(n))
  return ['EVF4', 'EVFL1', 'EVF2', 'EVF3'].includes(v.format) && typeId(v.hullTypeId) && text(v.name, 120) && text(v.notes, 4000) &&
    list(v.tags, tag => text(tag, 120)) && text(v.pilot, 200) &&
    list(v.slots, s => keys(s, ['rack', 'index', 'typeId', 'chargeTypeId', 'state', 'loadedCharges', 'mutation', 'abyssalName']) &&
      racks.includes(s.rack) && integer(s.index, 0, 999) && (s.typeId === null || typeId(s.typeId)) &&
      (s.chargeTypeId === null || typeId(s.chargeTypeId)) && (s.state === null || states.includes(s.state)) &&
      (s.loadedCharges === undefined || integer(s.loadedCharges)) && (s.mutation === undefined || mutation(s.mutation)) &&
      (s.abyssalName === undefined || text(s.abyssalName, 200))) &&
    list(v.drones, d => keys(d, ['typeId', 'count', 'active', 'mutation']) && typeId(d.typeId) && integer(d.count, 1, 100000) &&
      integer(d.active, 0, d.count) && (d.mutation === undefined || mutation(d.mutation))) &&
    (v.cargo === undefined || list(v.cargo, c => keys(c, ['typeId', 'count']) && typeId(c.typeId) && integer(c.count, 1, 100000))) &&
    (v.levels === undefined || levels(v.levels)) && (v.sourceFingerprint === undefined || text(v.sourceFingerprint, 64)) &&
    (v.crystals === undefined || list(v.crystals, c => keys(c, ['typeId', 'damage', 'module']) && typeId(c.typeId) &&
      Number.isFinite(c.damage) && c.damage >= 0 && c.damage <= 1 && (c.module === undefined || position(c.module)))) &&
    (v.fighters === undefined || keys(v.fighters, ['tubes', 'reserve']) && list(v.fighters.tubes, fighter) && list(v.fighters.reserve, fighter)) &&
    (v.plan === undefined || keys(v.plan, ['name', 'implants', 'boosters', 'pilot']) && text(v.plan.name, 80) &&
      list(v.plan.implants, i => keys(i, ['typeId', 'slot']) && typeId(i.typeId) && integer(i.slot, 1, 10)) &&
      list(v.plan.boosters, b => keys(b, ['typeId', 'slot', 'enabledSideEffects']) && typeId(b.typeId) && integer(b.slot, 1, 1000) && list(b.enabledSideEffects, n => integer(n))) &&
      (v.plan.pilot === undefined || keys(v.plan.pilot, ['name', 'levels']) && text(v.plan.pilot.name, 200) && levels(v.plan.pilot.levels))) &&
    (v.options === undefined || keys(v.options, ['outputMetric', 'defenseMode', 'capacitorHorizon', 'damageProfile', 'tacticalModeTypeId']) &&
      (v.options.outputMetric === undefined || ['nominalCycleDps', 'loadedCycleDps'].includes(v.options.outputMetric)) &&
      (v.options.defenseMode === undefined || ['hp', 'ehp', 'targeted'].includes(v.options.defenseMode)) &&
      (v.options.capacitorHorizon === undefined || Number.isFinite(v.options.capacitorHorizon)) &&
      (v.options.damageProfile === undefined || list(v.options.damageProfile, n => Number.isFinite(n))) &&
      (v.options.tacticalModeTypeId === undefined || v.options.tacticalModeTypeId === null || typeId(v.options.tacticalModeTypeId)))
}
function validateRequest(v) {
  return keys(v, ['schemaVersion', 'hullTypeId', 'modules', 'drones', 'implants', 'boosters', 'skills', 'cargo']) &&
    v.schemaVersion === 'fit-eval-v1' && typeId(v.hullTypeId) &&
    list(v.modules, m => keys(m, ['rack', 'index', 'typeId', 'state', 'chargeTypeId']) &&
      ['high', 'med', 'low', 'rig', 'sub'].includes(m.rack) && integer(m.index, -2147483648, 2147483647) && typeId(m.typeId) &&
      ['offline', 'online', 'active', 'overload'].includes(m.state) &&
      (m.chargeTypeId === undefined || m.chargeTypeId === null || typeId(m.chargeTypeId))) &&
    list(v.drones, d => keys(d, ['index', 'typeId', 'count', 'active']) && integer(d.index, -2147483648, 2147483647) &&
      typeId(d.typeId) && integer(d.count, -2147483648, 2147483647) &&
      (d.active === undefined || integer(d.active, -2147483648, 2147483647))) &&
    list(v.implants, typeId) && list(v.boosters, typeId) &&
    keys(v.skills, ['levels', 'defaultLevel']) && integer(v.skills.defaultLevel, 0, 5) && object(v.skills.levels) &&
    levels(v.skills.levels) &&
    (v.cargo === undefined || v.cargo === null || list(v.cargo, c => keys(c, ['typeId', 'quantity']) && typeId(c.typeId) && integer(c.quantity, 1, 2147483647)))
}
function validateAppliedPlan(value, request) {
  if (!keys(value, ['plan', 'source', 'customized']) || typeof value.customized !== 'boolean') return false
  const { plan, source } = value
  if (source === undefined ? !value.customized :
    !keys(source, ['created', 'changed']) || !integer(source.created) || !integer(source.changed, source.created)) return false
  if (!keys(plan, ['id', 'name', 'items']) || !text(plan.id, 80) || !plan.id.trim() ||
    !text(plan.name, 80) || !plan.name.trim() || !list(plan.items, item =>
      keys(item, ['kind', 'slot', 'typeId']) && ['implant', 'booster'].includes(item.kind) &&
      integer(item.slot, 1, 1000) && typeId(item.typeId)) || plan.items.length > 1000 ||
    new Set(plan.items.map(item => item.kind + ':' + item.slot)).size !== plan.items.length ||
    new Set(plan.items.map(item => item.typeId)).size !== plan.items.length) return false
  return ['implant', 'booster'].every(kind => {
    const ids = plan.items.filter(item => item.kind === kind).map(item => item.typeId)
    const installed = kind === 'implant' ? request.implants : request.boosters
    return ids.length === installed.length && ids.every((id, index) => id === installed[index])
  })
}
function validateFit(v) {
  return keys(v, ['id', 'name', 'tags', 'notes', 'characterName', 'characterId', 'request', 'share', 'appliedPlan']) &&
    typeof v.id === 'string' && /^personal-[0-9a-f-]{36}$/.test(v.id) &&
    text(v.name, 120) && !!v.name.trim() && text(v.notes, 4000) && text(v.characterName, 200) &&
    (v.characterId === undefined || text(v.characterId, 80) && !!v.characterId.trim()) &&
    list(v.tags, tag => text(tag, 120) && !!tag.trim()) && v.tags.length <= 128 && new Set(v.tags).size === v.tags.length &&
    validateRequest(v.request) && (v.share === undefined || validateShare(v.share) && v.share.hullTypeId === v.request.hullTypeId) &&
    (v.appliedPlan === undefined || v.share === undefined && validateAppliedPlan(v.appliedPlan, v.request))
}

class PersonalFitLibrary {
  constructor(userData, io = fs) {
    this.directory = userData
    this.file = path.join(userData, 'personal-fits.v1.json')
    this.io = io
    this.queue = Promise.resolve()
  }
  async read() {
    let raw
    try {
      const info = await this.io.lstat(this.file)
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) fail('LIBRARY_CORRUPT')
      raw = await this.io.readFile(this.file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, fits: [], selectedId: null }
      throw error
    }
    let library
    try { library = JSON.parse(raw) } catch { fail('LIBRARY_CORRUPT') }
    if (!object(library)) fail('LIBRARY_CORRUPT')
    if (library.version !== 1) fail('LIBRARY_VERSION')
    if (!keys(library, ['version', 'fits', 'selectedId']) || !list(library.fits, validateFit) ||
      new Set(library.fits.map(fit => fit.id)).size !== library.fits.length ||
      library.selectedId !== null && !library.fits.some(fit => fit.id === library.selectedId)) fail('LIBRARY_CORRUPT')
    return library
  }
  mutate(change) {
    const next = this.queue.then(async () => {
      // Never overwrite a corrupt or unknown-version source file.
      const library = await this.read()
      if (change(library) === false) return library
      // EVF4 can carry signed-zero mutation values; ordinary stringify would lose them.
      const json = JSON.stringify(library, (_key, value) => Object.is(value, -0) ? JSON.rawJSON('-0') : value, 2)
      if (Buffer.byteLength(json) > MAX_BYTES) fail('LIBRARY_TOO_LARGE')
      const temporary = path.join(this.directory, 'personal-fits.' + randomUUID() + '.tmp')
      await this.io.mkdir(this.directory, { recursive: true })
      let handle
      try {
        handle = await this.io.open(temporary, 'wx', 0o600)
        await handle.writeFile(json, 'utf8')
        await handle.sync()
        await handle.close(); handle = undefined
        await this.io.rename(temporary, this.file)
      } finally {
        await handle?.close().catch(() => {})
        await this.io.unlink(temporary).catch(() => {})
      }
      return library
    })
    this.queue = next.catch(() => {})
    return next
  }
  save(fit) {
    if (!validateFit(fit)) return Promise.reject(Object.assign(new Error('LIBRARY_INVALID'), { code: 'LIBRARY_INVALID' }))
    const snapshot = structuredClone(fit)
    return this.mutate(library => {
      const index = library.fits.findIndex(fit => fit.id === snapshot.id)
      if (index < 0) library.fits.push(snapshot)
      else library.fits[index] = snapshot
      library.selectedId = snapshot.id
    })
  }
  delete(id) {
    return this.mutate(library => {
      if (!library.fits.some(fit => fit.id === id)) fail('LIBRARY_NOT_FOUND')
      library.fits = library.fits.filter(fit => fit.id !== id)
      if (library.selectedId === id) library.selectedId = null
    })
  }
  rename(value) {
    if (!keys(value, ['id', 'name']) || !text(value.id, 120) || !text(value.name, 120) || !value.name.trim()) fail('LIBRARY_INVALID')
    const { id, name } = value
    return this.mutate(library => {
      const fit = library.fits.find(fit => fit.id === id)
      if (!fit) fail('LIBRARY_NOT_FOUND')
      // Use the guarded disk record, not a stale renderer copy of its fitting.
      // Unlike Save, renaming a different row must not select it on restart.
      fit.name = name.trim()
    })
  }
  notes(value) {
    if (!keys(value, ['id', 'notes']) || !text(value.id, 120) || !text(value.notes, 4000)) fail('LIBRARY_INVALID')
    const { id, notes } = value
    return this.mutate(library => {
      const fit = library.fits.find(fit => fit.id === id)
      if (!fit) fail('LIBRARY_NOT_FOUND')
      // Save the guarded complete row, never a stale renderer fitting or selection.
      fit.notes = notes.trim()
    })
  }
  select(id) {
    return this.mutate(library => {
      if (!library.fits.some(fit => fit.id === id)) fail('LIBRARY_NOT_FOUND')
      if (library.selectedId === id) return false
      library.selectedId = id
    })
  }
  async list() { await this.queue; return this.read() }
}

function registerPersonalFitIpc(ipcMain, library, isTrusted) {
  ipcMain.handle('fitlab:personal-fits', async (event, operation, value) => {
    if (!isTrusted(event) || !['list', 'save', 'delete', 'select', 'rename', 'notes'].includes(operation)) return { ok: false, code: 'IPC_DENIED' }
    try {
      const result = operation === 'list' ? await library.list() : operation === 'save' ? await library.save(value)
        : operation === 'select' ? await library.select(value) : operation === 'rename' ? await library.rename(value)
          : operation === 'notes' ? await library.notes(value) : await library.delete(value)
      return { ok: true, library: result }
    } catch (error) {
      return { ok: false, code: /^LIBRARY_[A-Z_]+$/.test(error.code ?? '') ? error.code : 'LIBRARY_IO' }
    }
  })
}
module.exports = { PersonalFitLibrary, registerPersonalFitIpc, validateRequest, validateFit }
