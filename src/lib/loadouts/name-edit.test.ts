import { describe, expect, it } from 'vitest'
import { beginPlanName, finishPlanName } from './name-edit'
import type { LoadoutPlan } from './model'

const plan = (): LoadoutPlan => ({ id: 'synthetic-name-owner', name: 'Fixture Alpha', items: [] })
describe('transactional local plan name', () => {
  it('buffers without mutating and commits only a trimmed nonempty changed name', () => {
    const current = plan(), edit = beginPlanName(current)
    expect(current).toEqual(plan())
    expect(finishPlanName(edit, current, '  Renamed Alpha  ', true)).toBe(true)
    expect(current).toEqual({ ...plan(), name: 'Renamed Alpha' })
  })
  it.each(['', '   ', '\n\t', ' Fixture Alpha ', 'x'.repeat(81)])('rejects blank, unchanged or oversized input %j', value => {
    const current = plan()
    expect(finishPlanName(beginPlanName(current), current, value, true)).toBe(false)
    expect(current).toEqual(plan())
  })
  it('keeps canceled new and already-dirty drafts unchanged', () => {
    for (const name of ['Synthetic New', 'Already dirty']) {
      const current = { ...plan(), name }, before = structuredClone(current)
      expect(finishPlanName(beginPlanName(current), current, 'Canceled', false)).toBe(false)
      expect(current).toEqual(before)
    }
  })
  it('preserves exact identity, items and opaque text, with max80 UTF-16 units', () => {
    const current = plan(), items = current.items
    const name = '<b>{name} $&</b>' + 'x'.repeat(64)
    expect(name.length).toBe(80)
    expect(finishPlanName(beginPlanName(current), current, name, true)).toBe(true)
    expect(current.name).toBe(name); expect(current.id).toBe(plan().id); expect(current.items).toBe(items)
  })
  it('rejects a removed or replaced draft even with an identical saved ID', () => {
    const original = plan(), edit = beginPlanName(original), replacement = plan()
    expect(finishPlanName(edit, null, 'Late', true)).toBe(false)
    expect(finishPlanName(edit, replacement, 'Late', true)).toBe(false)
    expect(original).toEqual(plan()); expect(replacement).toEqual(plan())
  })
  it('does not overwrite a same-object name changed by another lifecycle', () => {
    const current = plan(), edit = beginPlanName(current)
    current.name = 'Newer committed name'
    expect(finishPlanName(edit, current, 'Late', true)).toBe(false)
    expect(current.name).toBe('Newer committed name')
  })
})
