import assert from 'node:assert/strict'
import { it } from 'vitest'
import { PlanSessionCache, planSessionKey, validSession, type PlanSession, type PlanOwner } from './session'
import { LoadoutDraft } from './draft.svelte'
import { LOADOUT_KEY, readPlans, type LoadoutPlan } from './model'

// Isolated in-memory GUI records. No old saves, catalog/effect or runtime claims.
const original: LoadoutPlan = { id: 'alpha', name: 'Saved Alpha', items: [{ typeId: 19540, kind: 'implant', slot: 1 }],
  pilot: { name: 'Captured pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } } }
const value = (owner: PlanOwner = 'fitting', saved = true): PlanSession => ({ version: 1, owner,
  plan: { ...structuredClone(original), name: 'Unsaved Alpha' }, baseline: saved ? JSON.stringify(original) : '', baseRevision: 7 })
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial)), calls: string[] = []
  let fail: 'get' | 'set' | 'remove' | null = null
  return { data, calls, set fail(v: typeof fail) { fail = v },
    getItem(key: string) { if (fail === 'get') throw Error('synthetic'); return data.get(key) ?? null },
    setItem(key: string, raw: string) { if (fail === 'set') throw Error('synthetic'); calls.push(`set:${key}`); data.set(key, raw) },
    removeItem(key: string) { if (fail === 'remove') throw Error('synthetic'); calls.push(`remove:${key}`); data.delete(key) },
  }
}
const library = (revision = 7, plans = [original]) => memory({ [LOADOUT_KEY]: JSON.stringify({ version: 1, revision, plans }) })
const cacheWith = (session = value()) => {
  const raw = JSON.stringify(session), storage = memory({ [planSessionKey(session.owner)]: raw })
  const cache = new PlanSessionCache(storage, session.owner)
  assert.equal(cache.read().status, 'ok')
  return { cache, storage, raw }
}

for (const owner of ['fitting', 'characters'] as const) for (const saved of [false, true]) {
  it(`hydrates exact ${owner} ${saved ? 'saved' : 'new'} dirty plan, independent of saved data and session objects`, () => {
    const session = value(owner, saved), storage = memory({ [planSessionKey(owner)]: JSON.stringify(session) }), disk = library(7, saved ? [original] : [])
    const draft = new LoadoutDraft(); draft.connectSession(owner, storage, disk)
    assert.deepEqual(draft.plan, session.plan); assert.equal(draft.baseline, session.baseline); assert.equal(draft.baseRevision, 7)
    assert.equal(draft.dirty, true); assert.equal(draft.blocksUnload, true); assert.equal(draft.busy, false)
    assert.equal(draft.sessionNotice?.key, 'loadouts.sessionRestored')
    draft.plan!.items[0]!.typeId = 42
    assert.equal(JSON.parse(storage.getItem(planSessionKey(owner))!).plan.items[0].typeId, 19540)
    assert.deepEqual(readPlans(disk), { status: 'ok', data: { version: 1, revision: 7, plans: saved ? [original] : [] } })
  })
}
it('caches both owners independently and reconnects once without replacing live route-retained edits', () => {
  const storage = memory(), disk = library(), fitting = new LoadoutDraft(), characters = new LoadoutDraft()
  for (const [owner, draft] of [['fitting', fitting], ['characters', characters]] as const) {
    draft.connectSession(owner, storage, disk); draft.plan = value(owner).plan; draft.baseline = JSON.stringify(original); draft.baseRevision = 7
    draft.cacheSession()
  }
  fitting.plan!.name = 'Newer'; fitting.cacheSession(); fitting.connectSession('fitting', storage, disk)
  assert.equal(fitting.plan!.name, 'Newer'); assert.equal(characters.plan!.name, 'Unsaved Alpha')
  assert.equal(fitting.retireSession(), true)
  assert.equal(storage.getItem(planSessionKey('fitting')), null)
  assert.equal(JSON.parse(storage.getItem(planSessionKey('characters'))!).plan.name, 'Unsaved Alpha')
})
for (const name of ['', '   ', 'Opaque <b>{name}</b>']) it(`preserves the exact draft name buffer ${JSON.stringify(name)}`, () => {
  const draft = value(); draft.plan.name = name
  assert.equal(validSession(draft, 'fitting'), true)
  const { cache, storage } = cacheWith(draft)
  assert.deepEqual(cache.read(), { status: 'ok', data: draft }); assert.equal(storage.calls.length, 0)
})
const corrupt: unknown[] = [null, [], { ...value(), version: 2 }, { ...value(), owner: 'characters' }, { ...value(), extra: true },
  { ...value(), baseRevision: null }, { ...value(), baseRevision: -1 }, { ...value(), baseRevision: 0.1 },
  { ...value(), baseline: 'broken' }, { ...value(), baseline: JSON.stringify({ ...original, id: 'other' }) },
  { ...value(), sourceVersion: { created: 3, changed: 8 } },
  { ...value(), sourceVersion: { created: 4, changed: 3 } },
  { ...value('fitting', false), sourceVersion: { created: 0, changed: 0 } },
  { ...value(), baseline: JSON.stringify(value().plan) }, { ...value(), plan: { ...original, enabledSideEffects: [] } },
  { ...value(), plan: { ...original, items: [{ typeId: 19540, kind: 'implant', slot: 1, effects: [] }] } },
  { ...value(), plan: { ...original, items: [...original.items, ...original.items] } },
  { ...value(), plan: { ...original, name: 'x'.repeat(81) } }]
for (const [index, bad] of corrupt.entries()) it(`rejects malformed/unsupported session ${index} without overwrite or retirement`, () => {
  const raw = JSON.stringify(bad), storage = memory({ [planSessionKey('fitting')]: raw }), cache = new PlanSessionCache(storage, 'fitting')
  assert.equal(cache.read().status, 'corrupt'); assert.equal(cache.write(value()), 'corrupt'); assert.equal(cache.retire(), 'corrupt')
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(storage.calls.length, 0)
})
it('retains unparsable original bytes and ignores unrelated legacy personal keys', () => {
  const key = planSessionKey('fitting'), storage = memory({ [key]: '{broken', 'fitlab-loadout-draft': 'private-unread' })
  const draft = new LoadoutDraft(); draft.connectSession('fitting', storage, library()); draft.cacheSession()
  assert.equal(draft.plan, null); assert.equal(draft.sessionNotice?.key, 'loadouts.sessionFailed')
  assert.equal(draft.retireSession(), true); assert.equal(storage.calls.length, 0); assert.equal(storage.getItem(key), '{broken')
  const empty = new LoadoutDraft(); empty.connectSession('characters', storage, library()); assert.equal(empty.plan, null)
})
it('read-before-write lease never replaces bytes changed by a different owner of the exact key', () => {
  const { cache, storage } = cacheWith(), raw = 'changed original'
  storage.data.set(planSessionKey('fitting'), raw)
  assert.equal(cache.write(value()), 'changed'); assert.equal(cache.retire(), 'changed')
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(storage.calls.length, 0)
})
it('unchanged hydration preserves valid original serialization as well as its values', () => {
  const raw = JSON.stringify(value(), null, 2), storage = memory({ [planSessionKey('fitting')]: raw }), draft = new LoadoutDraft()
  draft.connectSession('fitting', storage, library()); draft.cacheSession()
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(storage.calls.length, 0)
})
for (const failure of ['get', 'set', 'remove'] as const) it(`reports session ${failure} failure without modifying its original`, () => {
  const { storage, cache, raw } = cacheWith(); storage.fail = failure
  const next = value(); next.plan.name = 'Changed'
  assert.equal(failure === 'remove' ? cache.retire() : cache.write(next), failure === 'get' ? 'unavailable' : 'write-failed')
  storage.fail = null; assert.equal(storage.getItem(planSessionKey('fitting')), raw)
})
for (const failure of ['corrupt', 'unavailable'] as const) it(`does not hydrate/retire over ${failure} saved-library originals`, () => {
  const { storage, raw } = cacheWith(), disk = library()
  if (failure === 'corrupt') disk.data.set(LOADOUT_KEY, 'broken saved library')
  else disk.fail = 'get'
  const draft = new LoadoutDraft(); draft.connectSession('fitting', storage, disk); draft.cacheSession()
  assert.equal(draft.plan, null); assert.equal(draft.retireSession(), true)
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(storage.calls.length, 0)
})
for (const saved of [false, true]) it(`explicit Save retires only the ${saved ? 'saved' : 'new'} owner and acknowledges the new clean revision`, () => {
  const session = value('fitting', saved)
  session.plan.items.push({ kind: 'booster', slot: 1, typeId: 9950, enabledSideEffects: [2737, 2749] })
  const { storage, raw } = cacheWith(session), disk = library(7, saved ? [original] : [])
  storage.data.set(planSessionKey('characters'), JSON.stringify(value('characters')))
  const draft = new LoadoutDraft(); draft.connectSession('fitting', storage, disk)
  const result = draft.save({ getItem: disk.getItem, setItem: (key, bytes) => {
    assert.equal(storage.getItem(planSessionKey('fitting')), raw)
    disk.setItem(key, bytes)
  } })
  assert.equal(result.ok, true); assert.equal('sessionRetirementFailed' in result, false)
  assert.equal(draft.dirty, false); assert.equal(draft.baseRevision, 8)
  assert.equal(draft.sessionNotice, null)
  assert.equal(storage.getItem(planSessionKey('fitting')), null); assert.notEqual(storage.getItem(planSessionKey('characters')), null)
  assert.deepEqual(storage.calls, [`remove:${planSessionKey('fitting')}`])
  assert.equal(draft.baseline, JSON.stringify(session.plan))
  assert.deepEqual(JSON.parse(disk.getItem(LOADOUT_KEY)!).plans[0], session.plan)
})
for (const reason of ['conflict', 'corrupt', 'unavailable', 'write-failed'] as const) it(`failed explicit Save ${reason} preserves exact cached and in-document drafts`, () => {
  const { storage, raw } = cacheWith(), disk = library(), draft = new LoadoutDraft()
  draft.connectSession('fitting', storage, disk)
  if (reason === 'conflict') disk.data.set(LOADOUT_KEY, JSON.stringify({ version: 1, revision: 8, plans: [{ ...original, name: 'Newer saved' }] }))
  if (reason === 'corrupt') disk.data.set(LOADOUT_KEY, 'broken library')
  if (reason === 'unavailable') disk.fail = 'get'
  if (reason === 'write-failed') disk.fail = 'set'
  assert.deepEqual(draft.save(disk), { ok: false, reason })
  assert.deepEqual(draft.plan, value().plan); assert.equal(draft.dirty, true); assert.equal(draft.baseRevision, 7)
  assert.equal(storage.getItem(planSessionKey('fitting')), raw)
})
it('restores stale revision and original baseline without rebasing to a newer library', () => {
  const { storage } = cacheWith(), disk = library(8, [{ ...original, name: 'Newer library' }]), draft = new LoadoutDraft()
  draft.connectSession('fitting', storage, disk)
  assert.equal(draft.baseRevision, 7); assert.equal(draft.baseline, JSON.stringify(original)); assert.equal(draft.dirty, true)
  assert.deepEqual(draft.save(disk), { ok: false, reason: 'conflict' })
})
it('same-revision replacement or a new-draft ID collision cannot silently overwrite an original', () => {
  for (const saved of [true, false]) {
    const { storage } = cacheWith(value('fitting', saved)), disk = library(7, [{ ...original, name: 'Same revision changed bytes' }]), draft = new LoadoutDraft()
    draft.connectSession('fitting', storage, disk)
    assert.deepEqual(draft.save(disk), { ok: false, reason: 'conflict' }); assert.equal(storage.calls.length, 0)
  }
})
it('blocks library writes if the cache lease cannot be verified, without switching mechanisms', () => {
  const { storage, raw } = cacheWith(), disk = library(), draft = new LoadoutDraft()
  draft.connectSession('fitting', storage, disk); storage.fail = 'get'
  assert.deepEqual(draft.save(disk), { ok: false, reason: 'session-failed' })
  assert.equal(disk.calls.length, 0); storage.fail = null
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(draft.dirty, true)
})
it('failed library write preserves exact cache bytes even if a recovery setItem would be unavailable', () => {
  const raw = JSON.stringify(value(), null, 2), key = planSessionKey('fitting')
  const storage = memory({ [key]: raw }), cache = new PlanSessionCache(storage, 'fitting'); cache.read()
  const result = cache.commit(() => { storage.fail = 'set'; return { ok: false, reason: 'write-failed' } })
  assert.deepEqual(result, { ok: false, reason: 'write-failed' })
  storage.fail = null
  assert.equal(storage.getItem(key), raw); assert.deepEqual(storage.calls, [])
})
it('failed Save retains the exact dirty owner snapshot without requiring a session recovery write', () => {
  const raw = JSON.stringify(value(), null, 2), key = planSessionKey('fitting')
  const storage = memory({ [key]: raw }), disk = library(), draft = new LoadoutDraft()
  draft.connectSession('fitting', storage, disk)
  const before = { plan: JSON.stringify(draft.plan), baseline: draft.baseline, revision: draft.baseRevision }
  const result = draft.save({ getItem: disk.getItem, setItem: () => { storage.fail = 'set'; throw Error('synthetic quota') } })
  assert.deepEqual(result, { ok: false, reason: 'write-failed' })
  assert.deepEqual({ plan: JSON.stringify(draft.plan), baseline: draft.baseline, revision: draft.baseRevision }, before)
  assert.equal(draft.dirty, true); assert.deepEqual(readPlans(disk), { status: 'ok', data: { version: 1, revision: 7, plans: [original] } })
  storage.fail = null
  assert.equal(storage.getItem(key), raw); assert.deepEqual(storage.calls, [])
})
it('a throwing library writer does not retire or rewrite the cache', () => {
  const { storage, raw, cache } = cacheWith(), error = Error('synthetic library failure')
  assert.throws(() => cache.commit(() => { storage.fail = 'set'; throw error }), actual => actual === error)
  storage.fail = null
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.deepEqual(storage.calls, [])
})
it('acknowledged Save stays successful and clean when owner-cache retirement fails', () => {
  const { storage, raw } = cacheWith(), disk = library(), draft = new LoadoutDraft()
  const other = JSON.stringify(value('characters'), null, 2)
  storage.data.set(planSessionKey('characters'), other)
  draft.connectSession('fitting', storage, disk); storage.fail = 'remove'
  const result = draft.save(disk)
  assert.equal(result.ok, true)
  assert.equal('sessionRetirementFailed' in result && result.sessionRetirementFailed, true)
  assert.equal(draft.dirty, false); assert.equal(draft.baseline, JSON.stringify(value().plan)); assert.equal(draft.baseRevision, 8)
  assert.equal(draft.sessionNotice?.key, 'loadouts.sessionFailed')
  assert.deepEqual(readPlans(disk), { status: 'ok', data: { version: 1, revision: 8, plans: [value().plan],
    versions: { alpha: { created: 0, changed: 8 } } } })
  assert.equal(disk.calls.length, 1); assert.equal(storage.getItem(planSessionKey('fitting')), raw)
  assert.equal(storage.getItem(planSessionKey('characters')), other); assert.deepEqual(storage.calls, [])
  // A later cleanup retry does not write or roll back the acknowledged library.
  storage.fail = null; draft.cacheSession()
  assert.equal(storage.getItem(planSessionKey('fitting')), null); assert.equal(disk.calls.length, 1)
  assert.equal(storage.getItem(planSessionKey('characters')), other); assert.equal(draft.sessionNotice, null)
})
it('native Discard approval preserves recoverable bytes until the window actually closes', () => {
  const { storage, raw } = cacheWith(), draft = new LoadoutDraft(); draft.connectSession('fitting', storage, library())
  draft.revokeQuitApproval(); assert.equal(storage.getItem(planSessionKey('fitting')), raw)
  draft.approveQuit(); assert.equal(draft.blocksUnload, false)
  draft.cacheSession(); assert.equal(storage.getItem(planSessionKey('fitting')), raw)
  draft.revokeQuitApproval(); assert.equal(draft.blocksUnload, true)
  assert.equal(storage.getItem(planSessionKey('fitting')), raw); assert.equal(draft.dirty, true)
})
it('busy or newer content cannot use prior native Discard consent to unload', () => {
  const { storage, raw } = cacheWith(), draft = new LoadoutDraft(); draft.connectSession('fitting', storage, library())
  draft.approveQuit(); draft.busy = true; assert.equal(draft.blocksUnload, true)
  draft.busy = false; draft.plan!.name = 'Newer unsaved'; assert.equal(draft.blocksUnload, true)
  assert.equal(storage.getItem(planSessionKey('fitting')), raw)
})
it('restores source version and rejects a same-revision replacement with identical plan bytes', () => {
  const sourceVersion = { created: 1, changed: 4 }
  const { storage, raw } = cacheWith({ ...value(), sourceVersion })
  const disk = library()
  disk.data.set(LOADOUT_KEY, JSON.stringify({ version: 1, revision: 7, plans: [original],
    versions: { alpha: { created: 3, changed: 7 } } }))
  const draft = new LoadoutDraft(); draft.connectSession('fitting', storage, disk)
  assert.deepEqual(draft.sourceVersion, sourceVersion)
  assert.equal(draft.plan?.pilot?.profile.levels[3300], 0)
  draft.cacheSession(); assert.equal(storage.getItem(planSessionKey('fitting')), raw)
  assert.deepEqual(draft.save(disk), { ok: false, reason: 'conflict' })
})
