import { describe, expect, it } from 'vitest'
import { matchesPickerPlan, pickerButtonIndex, PlanPickerRead } from './picker'
import { LOADOUT_KEY, readPlans, type ReadResult } from './model'

const library = (): ReadResult => ({ status: 'ok', data: { version: 1, revision: 2, plans: [{ id: 'local', name: 'Opaque <b> Plan', items: [] }] } })
const deferred = () => {
  let resolve!: (value: ReadResult) => void, reject!: (reason: unknown) => void
  const promise = new Promise<ReadResult>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
describe('independent quick-picker reads (not engine admission)', () => {
  it('accepts a connected current delayed read only when released', async () => {
    const reader = new PlanPickerRead(), pending = deferred()
    let settled = false
    const result = reader.load(() => pending.promise, () => true).then(value => { settled = true; return value })
    await Promise.resolve(); expect(settled).toBe(false)
    pending.resolve(library()); expect(await result).toEqual(library())
  })
  it('discards dismissed success and does not repopulate a reopened picker', async () => {
    const reader = new PlanPickerRead(), pending = deferred()
    const old = reader.load(() => pending.promise, () => true)
    await Promise.resolve(); reader.cancel()
    const fresh = await reader.load(library, () => true)
    pending.resolve({ status: 'corrupt' })
    expect(await old).toBeNull(); expect(fresh).toEqual(library())
  })
  it('discards a rejected old read after owner replacement', async () => {
    const reader = new PlanPickerRead(), pending = deferred()
    let current = true
    const old = reader.load(() => pending.promise, () => current)
    await Promise.resolve(); current = false; pending.reject(new Error('private path'))
    expect(await old).toBeNull()
  })
  it('maps current rejected reads to safe unavailable, never exception text', async () => {
    expect(await new PlanPickerRead().load(() => Promise.reject(new Error('private path')), () => true)).toEqual({ status: 'unavailable' })
  })
  it('does not start a read whose owner is already detached', async () => {
    let calls = 0
    expect(await new PlanPickerRead().load(() => { calls++; return library() }, () => false)).toBeNull()
    expect(calls).toBe(0)
  })
  it('preserves successful empty, corrupt and unavailable as distinct results', async () => {
    for (const result of [{ status: 'ok', data: { version: 1, revision: 0, plans: [] } }, { status: 'corrupt' }, { status: 'unavailable' }] as ReadResult[]) {
      expect(await new PlanPickerRead().load(() => result, () => true)).toEqual(result)
    }
  })
  it('reads only strict GUI basic plans without writes or folder-field erasure', () => {
    let raw = JSON.stringify({ version: 1, revision: 0, plans: [{ id: 'basic', name: 'Basic', items: [] }] })
    const storage = { getItem: (key: string) => { expect(key).toBe(LOADOUT_KEY); return raw }, setItem: () => { throw new Error('must not write') } }
    const first = readPlans(storage)
    if (first.status !== 'ok') throw new Error('fixture invalid')
    first.data.plans[0]!.name = 'independent'
    expect(readPlans(storage)).not.toEqual(first)
    raw = JSON.stringify({ version: 1, revision: 0, plans: [{ id: 'basic', name: 'Basic', items: [], folder: 'unsupported' }] })
    expect(readPlans(storage)).toEqual({ status: 'corrupt' }); expect(raw).toContain('unsupported')
  })
  it('matches opaque names and full logical folder paths', () => {
    expect(matchesPickerPlan('Opaque <b> Plan', '', ' <B> ')).toBe(true)
    expect(matchesPickerPlan('Opaque <b> Plan', 'Flotte/Sous-groupe', ' FLOTTE/SOUS ')).toBe(true)
    expect(matchesPickerPlan('Opaque <b> Plan', '', '')).toBe(true)
    expect(matchesPickerPlan('Opaque <b> Plan', '', 'flotte')).toBe(false)
  })
  it('cycles visible actions in both directions, including search entry and empty list', () => {
    expect(pickerButtonIndex(4, -1, 1)).toBe(0); expect(pickerButtonIndex(4, -1, -1)).toBe(3)
    expect(pickerButtonIndex(4, 3, 1)).toBe(0); expect(pickerButtonIndex(4, 0, -1)).toBe(3)
    expect(pickerButtonIndex(2, 0, 1)).toBe(1); expect(pickerButtonIndex(0, -1, 1)).toBe(-1)
  })
})
