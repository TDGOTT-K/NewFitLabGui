import { describe, expect, it } from 'vitest'
import { LoadoutDraft } from './draft.svelte'
import { LOADOUT_KEY, readPlans } from './model'

describe('session-only loadout editor drafts', () => {
  it('keeps calculation snapshots in their own dirty owner and revokes only its quit approval', () => {
    const fitting = new LoadoutDraft(), characters = new LoadoutDraft()
    fitting.plan = { id: 'fitting', name: 'Saved', items: [] }
    fitting.baseline = JSON.stringify(fitting.plan)
    characters.plan = { id: 'characters', name: 'Other', items: [] }
    const other = JSON.stringify(characters.plan)
    fitting.approveQuit()
    const pilot = { name: 'Alpha', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } }
    expect(fitting.setPilot(fitting.plan, pilot)).toBe(true)
    pilot.name = 'Renamed'; pilot.profile.levels[3300] = 4
    expect(fitting.plan.pilot).toEqual({ name: 'Alpha', profile: { defaultLevel: 5, levels: { 3300: 3, 3301: 0 } } })
    expect(fitting.dirty).toBe(true); expect(fitting.blocksUnload).toBe(true)
    expect(JSON.stringify(characters.plan)).toBe(other)
    const snapshot = fitting.plan
    fitting.approveQuit()
    expect(fitting.setPilot(snapshot, { name: 'Alpha', profile: { defaultLevel: 5, levels: { 3301: 0, 3300: 3 } } })).toBe(true)
    expect(fitting.plan).toBe(snapshot); expect(fitting.blocksUnload).toBe(false)
  })
  it('rejects busy, stale-owner and unsupported pilot changes without replacing the current draft', () => {
    const draft = new LoadoutDraft(), pilot = { name: 'Beta', profile: { defaultLevel: 0, levels: { 3300: 4 } } }
    draft.plan = { id: 'one', name: 'One', items: [] }
    const old = draft.plan
    draft.busy = true; expect(draft.setPilot(old, pilot)).toBe(false)
    draft.busy = false; draft.plan = { id: 'two', name: 'Two', items: [] }
    expect(draft.setPilot(old, pilot)).toBe(false)
    expect(draft.setPilot(draft.plan, { ...pilot, profile: { defaultLevel: 6, levels: {} } })).toBe(false)
    expect(draft.plan).toEqual({ id: 'two', name: 'Two', items: [] })
  })
  it('retains calculation input across unmounted explicit native Save and failed/conflicting Save', () => {
    const draft = new LoadoutDraft()
    draft.plan = { id: 'one', name: 'One', items: [] }
    draft.baseRevision = 2
    draft.setPilot(draft.plan, { name: 'Alpha', profile: { defaultLevel: 0, levels: { 3300: 3, 3301: 0 } } })
    const before = JSON.stringify(draft.plan)
    let raw = JSON.stringify({ version: 1, revision: 2, plans: [] })
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value } }
    expect(draft.save({ ...storage, setItem: () => { throw Error('quota') } })).toEqual({ ok: false, reason: 'write-failed' })
    expect(JSON.stringify(draft.plan)).toBe(before); expect(draft.dirty).toBe(true)
    expect(draft.save(storage)).toMatchObject({ ok: true })
    expect(JSON.stringify(draft.plan)).toBe(before); expect(draft.dirty).toBe(false)
    expect(JSON.parse(raw).plans[0].pilot).toEqual(draft.plan.pilot)
    draft.setPilot(draft.plan!, { name: 'Beta', profile: { defaultLevel: 5, levels: { 3300: 0 } } })
    const dirty = JSON.stringify(draft.plan)
    raw = JSON.stringify({ ...JSON.parse(raw), revision: 4 })
    const original = raw
    expect(draft.save(storage)).toEqual({ ok: false, reason: 'conflict' })
    expect(JSON.stringify(draft.plan)).toBe(dirty); expect(draft.dirty).toBe(true); expect(raw).toBe(original)
  })
  it('retains unsaved edits, baseline and pending state independently of a route or another editor', () => {
    const fitting = new LoadoutDraft(), characters = new LoadoutDraft()
    fitting.plan = { id: 'synthetic', name: 'Unsaved plan', items: [] }
    fitting.busy = true
    fitting.baseRevision = 1
    const remounted = fitting
    expect(remounted.dirty).toBe(true); expect(remounted.busy).toBe(true)
    expect(remounted.baseRevision).toBe(1); expect(characters.baseRevision).toBeNull()
    expect(characters.plan).toBeNull(); expect(characters.dirty).toBe(false)
    remounted.baseline = JSON.stringify(remounted.plan)
    expect(remounted.dirty).toBe(false)
    remounted.plan!.name = 'Another unsaved edit'
    expect(fitting.dirty).toBe(true)
    remounted.plan = null; remounted.baseline = ''; remounted.busy = false
    expect(fitting.dirty).toBe(false); expect(fitting.busy).toBe(false)
  })
  it('approves only the exact idle draft and revokes consent after an independent veto', () => {
    const draft = new LoadoutDraft()
    draft.plan = { id: 'synthetic', name: 'Unsaved plan', items: [] }
    expect(draft.blocksUnload).toBe(true)
    draft.busy = true; expect(draft.approveQuit()).toBe(false); expect(draft.blocksUnload).toBe(true)
    draft.busy = false; expect(draft.approveQuit()).toBe(true); expect(draft.blocksUnload).toBe(false)
    draft.plan.name = 'Newer edit'; expect(draft.blocksUnload).toBe(true)
    draft.approveQuit(); draft.revokeQuitApproval(); expect(draft.blocksUnload).toBe(true)
    expect(draft.plan.name).toBe('Newer edit'); expect(draft.dirty).toBe(true)
  })
  it('saves an unmounted draft only explicitly, retaining other plans and the acknowledged revision', () => {
    const original = { version: 1, revision: 2, plans: [{ id: 'other', name: 'Other saved plan', items: [] }] }
    let raw = JSON.stringify(original)
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value } }
    const draft = new LoadoutDraft()
    draft.plan = { id: 'synthetic', name: ' Explicit close save ', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] }
    draft.baseRevision = 2
    expect(JSON.parse(raw)).toEqual(original)
    expect(draft.save(storage)).toMatchObject({ ok: true, data: { revision: 3 } })
    expect(readPlans(storage)).toMatchObject({ status: 'ok', data: { plans: [original.plans[0], { name: 'Explicit close save' }] } })
    expect(draft.dirty).toBe(false); expect(draft.baseRevision).toBe(3); expect(draft.blocksUnload).toBe(false)
  })
  for (const reason of ['write-failed', 'conflict', 'corrupt', 'unavailable'] as const) it(`retains the native-close draft and original bytes on ${reason}`, () => {
    const raw = reason === 'corrupt' ? 'malformed original' : JSON.stringify({ version: 1, revision: 2, plans: [] })
    const storage = { getItem: (_key: string) => { if (reason === 'unavailable') throw Error('denied'); return raw },
      setItem: (_key: string, _value: string) => { throw Error('denied') } }
    const draft = new LoadoutDraft()
    draft.plan = { id: 'synthetic', name: 'Keep this draft', items: [] }
    draft.baseRevision = reason === 'conflict' ? 1 : 2
    expect(draft.save(storage)).toEqual({ ok: false, reason })
    expect(draft.plan.name).toBe('Keep this draft'); expect(draft.dirty).toBe(true); expect(draft.blocksUnload).toBe(true)
    if (reason !== 'unavailable') expect(storage.getItem(LOADOUT_KEY)).toBe(raw)
  })
})
