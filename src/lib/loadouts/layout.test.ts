import { describe, expect, it, vi } from 'vitest'
import { LOADOUT_KEY, readPlans, type LoadoutPlan } from './model'
import { PLAN_LAYOUT_KEY, projectPlanTree, readPlanLayout, validPlanLayout, type PlanLayout } from './layout'

// Synthetic GUI metadata only; no legacy state or Host layout/capability claim.
const plans: LoadoutPlan[] = [
  { id: 'alpha', name: 'Alpha', items: [] },
  { id: 'beta', name: 'Beta', items: [{ typeId: 19540, kind: 'implant', slot: 1 }] },
  { id: 'gamma', name: 'Gamma', items: [{ typeId: 9950, kind: 'booster', slot: 1 }] },
]
const layout: PlanLayout = { version: 1, revision: 7, folders: ['Fleet/Sub', 'Empty Bay'], assignments: [
  { planId: 'beta', path: 'Fleet' }, { planId: 'gamma', path: 'Fleet/Sub' },
] }
const ids = (rows: LoadoutPlan[]) => rows.map(p => p.id)

describe('GUI-owned read-only plan layout', () => {
  it('reads only its separate key and accepts absent metadata without changing basic plans', () => {
    const raw = JSON.stringify({ version: 1, revision: 3, plans })
    const storage = { getItem: vi.fn((key: string) => key === LOADOUT_KEY ? raw : null), setItem: vi.fn() }
    expect(readPlans(storage)).toEqual({ status: 'ok', data: JSON.parse(raw) })
    storage.getItem.mockClear()
    expect(readPlanLayout(storage)).toEqual({ status: 'ok', data: null })
    expect(storage.getItem.mock.calls).toEqual([[PLAN_LAYOUT_KEY]])
    expect(projectPlanTree(plans, null)).toEqual({ folders: [], ungrouped: plans })
    expect(ids(projectPlanTree(plans, null, 'beTA').ungrouped)).toEqual(['beta'])
    expect(storage.setItem).not.toHaveBeenCalled()
  })
  it('retains explicit empty folders, exact IDs and temporarily unknown assignments without normalizing storage', () => {
    const data = { ...layout, assignments: [...layout.assignments, { planId: 'not-currently-saved', path: 'Retained/Path' }] }
    const raw = JSON.stringify(data), storage = { getItem: vi.fn(() => raw), setItem: vi.fn() }
    expect(readPlanLayout(storage)).toEqual({ status: 'ok', data })
    const read = readPlanLayout(storage)
    if (read.status !== 'ok' || !read.data) throw new Error('read')
    read.data.folders.push('Only in copy')
    expect(readPlanLayout(storage)).toEqual({ status: 'ok', data })
    expect(projectPlanTree(plans, data).folders.map(f => f.path)).toEqual(['Fleet', 'Empty Bay'])
    expect(storage.getItem()).toBe(raw)
    expect(storage.setItem).not.toHaveBeenCalled()
  })
  it.each([
    '', '{', '{}', JSON.stringify({ ...layout, version: 2 }), JSON.stringify({ ...layout, revision: -1 }),
    JSON.stringify({ ...layout, revision: .5 }), JSON.stringify({ ...layout, order: ['do-not-drop'] }),
    JSON.stringify({ ...layout, folders: ['', 'Fleet'] }), JSON.stringify({ ...layout, folders: ['Fleet', 'Fleet'] }),
    JSON.stringify({ ...layout, folders: ['Fleet//Sub'] }), JSON.stringify({ ...layout, folders: ['Fleet/ Sub'] }),
    JSON.stringify({ ...layout, folders: ['Fleet/'] }), JSON.stringify({ ...layout, folders: [Array(17).fill('Sub').join('/')] }),
    JSON.stringify({ ...layout, folders: ['x'.repeat(1001)] }), JSON.stringify({ ...layout, folders: Array(501).fill('Fleet') }),
    JSON.stringify({ ...layout, assignments: [{ planId: '', path: 'Fleet' }] }),
    JSON.stringify({ ...layout, assignments: [{ planId: 'beta', path: 'Fleet' }, { planId: 'beta', path: 'Other' }] }),
    JSON.stringify({ ...layout, assignments: [{ planId: 'beta', path: 1 }] }),
    JSON.stringify({ ...layout, assignments: [{ planId: 'beta', path: 'Fleet', open: true }] }),
  ])('preserves unreadable/unsupported layout without partial repair: %s', raw => {
    const storage = { getItem: vi.fn(() => raw), setItem: vi.fn() }
    expect(readPlanLayout(storage)).toEqual({ status: 'corrupt' })
    expect(storage.getItem()).toBe(raw)
    expect(storage.setItem).not.toHaveBeenCalled()
  })
  it('distinguishes unavailable reads from absent metadata, never attempting a write', () => {
    const storage = { getItem: vi.fn(() => { throw new Error('synthetic unavailable') }), setItem: vi.fn() }
    expect(readPlanLayout(storage)).toEqual({ status: 'unavailable' })
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(validPlanLayout({ ...layout, assignments: [{ planId: 'alpha', path: '' }] })).toBe(true)
  })
})

describe('read-only saved-plan projection', () => {
  it('fills implicit ancestors and leaves ungrouped beside root folders, with unchanged child paths/items/order', () => {
    const before = JSON.stringify({ plans, layout }), tree = projectPlanTree(plans, layout)
    expect(ids(tree.ungrouped)).toEqual(['alpha'])
    expect(tree.folders.map(f => [f.path, f.name])).toEqual([['Fleet', 'Fleet'], ['Empty Bay', 'Empty Bay']])
    const fleet = tree.folders[0]!
    expect(ids(fleet.plans)).toEqual(['beta'])
    expect(fleet.folders.map(f => [f.path, f.name, ids(f.plans)])).toEqual([['Fleet/Sub', 'Sub', ['gamma']]])
    expect(tree.folders[1]).toMatchObject({ folders: [], plans: [] })
    expect(fleet.plans[0]).toBe(plans[1])
    expect(JSON.stringify({ plans, layout })).toBe(before)
  })
  it('matches plan name and whole folder path while retaining ancestors, including empty matching folders', () => {
    const byFolder = projectPlanTree(plans, layout, ' FLEET ')
    expect(byFolder.ungrouped).toEqual([])
    expect(byFolder.folders.map(f => f.path)).toEqual(['Fleet'])
    expect(ids(byFolder.folders[0]!.plans)).toEqual(['beta'])
    expect(ids(byFolder.folders[0]!.folders[0]!.plans)).toEqual(['gamma'])
    for (const query of ['Gamma', 'fleet/sub']) {
      const tree = projectPlanTree(plans, layout, query)
      expect(tree.folders[0]).toMatchObject({ path: 'Fleet', plans: [], folders: [{ path: 'Fleet/Sub' }] })
      expect(ids(tree.folders[0]!.folders[0]!.plans)).toEqual(['gamma'])
    }
    expect(projectPlanTree(plans, layout, 'empty bay')).toEqual({ folders: [{ path: 'Empty Bay', name: 'Empty Bay', folders: [], plans: [] }], ungrouped: [] })
    expect(projectPlanTree(plans, { ...layout, folders: ['Hangar/Vacant'] }, 'Vacant').folders)
      .toEqual([{ path: 'Hangar', name: 'Hangar', plans: [], folders: [{ path: 'Hangar/Vacant', name: 'Vacant', plans: [], folders: [] }] }])
    expect(projectPlanTree(plans, layout, 'no such plan')).toEqual({ folders: [], ungrouped: [] })
  })
  it('uses exact case-sensitive assignment IDs and paths, not duplicate plan names or substring parents', () => {
    const rows: LoadoutPlan[] = ['one', 'two', 'ONE'].map(id => ({ id, name: 'Same', items: [] }))
    const data: PlanLayout = { version: 1, revision: 0, folders: ['Fleet', 'Fleetwood'], assignments: [
      { planId: 'one', path: 'Fleet/Sub' }, { planId: 'two', path: 'Fleetwood/Sub' },
    ] }
    const tree = projectPlanTree(rows, data)
    expect(ids(tree.ungrouped)).toEqual(['ONE'])
    expect(ids(tree.folders[0]!.folders[0]!.plans)).toEqual(['one'])
    expect(ids(tree.folders[1]!.folders[0]!.plans)).toEqual(['two'])
    expect(ids(projectPlanTree(rows, data, 'Fleet/Sub').folders[0]!.folders[0]!.plans)).toEqual(['one'])
  })
  it('does not retain search pruning or mutate frozen inputs across repeated projections', () => {
    const data = structuredClone(layout), rows = structuredClone(plans)
    data.assignments.forEach(Object.freeze); Object.freeze(data.assignments); Object.freeze(data.folders); Object.freeze(data)
    rows.forEach(p => { p.items.forEach(Object.freeze); Object.freeze(p.items); Object.freeze(p) }); Object.freeze(rows)
    const before = projectPlanTree(rows, data)
    projectPlanTree(rows, data, 'Empty Bay'); projectPlanTree(rows, data, 'Gamma')
    expect(projectPlanTree(rows, data, '  ')).toEqual(before)
  })
})
