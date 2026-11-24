import { expect, test, vi } from 'vitest'
import { LOADOUT_KEY, type LoadoutLibrary } from './model'
import { editPlanFolder, PLAN_LAYOUT_KEY, planOrderRanks, planTreeEntries, projectPlanTree, type PlanLayout } from './layout'
import { planRelocator, relocateSavedPlan } from './relocate'

const library: LoadoutLibrary = {
  version: 1, revision: 3, versions: { beta: { created: 1, changed: 2 } },
  plans: [
    { id: 'alpha', name: 'Alpha', items: [] },
    { id: 'beta', name: 'Beta', items: [{ typeId: 19540, kind: 'implant', slot: 1 }],
      pilot: { name: 'Synthetic pilot', profile: { defaultLevel: 5, levels: { 3300: 0 } } } },
    { id: 'gamma', name: 'Gamma', items: [] },
  ],
}
const layout: PlanLayout = {
  version: 1, revision: 7, folders: ['Fleet/Sub', 'Hangar'], assignments: [
    { planId: 'gamma', path: 'Fleet/Sub' }, { planId: 'orphan', path: 'Fleet/Sub/Hidden' },
  ],
}
function fixture() {
  const originalLibrary = JSON.stringify(library, null, 2)
  const originalLayout = JSON.stringify(layout)
  const records = new Map([[LOADOUT_KEY, originalLibrary], [PLAN_LAYOUT_KEY, originalLayout]])
  const storage = {
    getItem: vi.fn((key: string) => records.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { records.set(key, value) }),
  }
  return { storage, records, originalLibrary, originalLayout }
}

test('reorders root rows and writes only layout, preserving exact basic library and versions', () => {
  const { storage, records, originalLibrary } = fixture()
  const result = relocateSavedPlan(storage, { source: 'p:beta', layout, library }, { target: 'p:alpha', mode: 'before' })
  expect(result.status).toBe('saved')
  if (result.status !== 'saved') throw new Error('move failed')
  expect(result.data).toMatchObject({ ...layout, revision: 8 })
  const tree = projectPlanTree(library.plans, result.data, 'a')
  expect(planTreeEntries([], tree.ungrouped, planOrderRanks(result.data)).map(e => e.key)).toEqual(['p:beta', 'p:alpha'])
  expect(storage.setItem.mock.calls).toEqual([[PLAN_LAYOUT_KEY, JSON.stringify(result.data)]])
  expect(records.get(LOADOUT_KEY)).toBe(originalLibrary)
})

test('supports mixed sibling targets, rewrites descendant paths and keeps empty implicit parents', () => {
  const move = planRelocator(library.plans, layout)
  const root = move('f:Hangar', { target: 'f:Fleet', mode: 'before' })
  expect(root).toMatchObject({ status: 'saved', data: { order: ['p:alpha', 'p:beta', 'f:Hangar', 'f:Fleet', 'f:Fleet/Sub', 'p:gamma'] } })
  const nested = move('f:Fleet/Sub', { target: 'f:Hangar', mode: 'inside' })
  expect(nested).toMatchObject({ status: 'saved', moved: 'f:Hangar/Sub', destination: 'Hangar', data: {
    folders: ['Hangar/Sub', 'Hangar', 'Fleet'],
    assignments: [{ planId: 'gamma', path: 'Hangar/Sub' }, { planId: 'orphan', path: 'Hangar/Sub/Hidden' }],
    order: ['p:alpha', 'p:beta', 'f:Fleet', 'p:gamma', 'f:Hangar', 'f:Hangar/Sub'],
  } })
  const mixed = move('p:beta', { target: 'f:Fleet/Sub', mode: 'before' })
  expect(mixed).toMatchObject({ status: 'saved', destination: 'Fleet', data: {
    assignments: [...layout.assignments, { planId: 'beta', path: 'Fleet' }],
  } })
  if (mixed.status !== 'saved') throw new Error('move failed')
  const fleet = projectPlanTree(library.plans, mixed.data).folders[0]!
  expect(planTreeEntries(fleet.folders, fleet.plans, planOrderRanks(mixed.data)).map(entry => entry.key)).toEqual(['p:beta', 'f:Fleet/Sub'])
  const ungrouped = planRelocator(library.plans, mixed.data)('p:beta', { target: null, mode: 'inside' })
  expect(ungrouped).toMatchObject({ status: 'saved', destination: '', data: { assignments: [...layout.assignments, { planId: 'beta', path: '' }] } })
})

test('rejects missing, self, descendant, colliding, meaningless and over-depth targets', () => {
  const deep = Array(16).fill('D').join('/')
  const move = planRelocator(library.plans, { ...layout, folders: [...layout.folders, deep],
    assignments: [...layout.assignments, { planId: 'missing', path: 'Hangar/Fleet/Future' }] })
  expect(move('f:Fleet', { target: 'f:Fleet', mode: 'before' }).status).toBe('invalid')
  expect(move('f:Fleet', { target: 'f:Fleet/Sub', mode: 'inside' }).status).toBe('invalid')
  expect(move('f:Fleet', { target: 'f:Hangar', mode: 'inside' }).status).toBe('invalid')
  expect(move('f:Fleet', { target: `f:${deep}`, mode: 'inside' }).status).toBe('invalid')
  expect(move('p:alpha', { target: 'f:Fleet', mode: 'after' }).status).toBe('invalid')
  expect(move('p:alpha', { target: 'p:beta', mode: 'before' }).status).toBe('unchanged')
  expect(move('p:alpha', { target: 'f:Unknown', mode: 'inside' }).status).toBe('conflict')
})

test('preserves storage on stale and corrupt reads or write refusal', () => {
  const { storage, records, originalLibrary, originalLayout } = fixture()
  const move = () => relocateSavedPlan(storage, { source: 'p:beta', layout, library }, { target: 'p:alpha', mode: 'before' })
  records.set(LOADOUT_KEY, JSON.stringify({ ...library, plans: library.plans.slice(1) }))
  expect(move().status).toBe('conflict')
  records.set(LOADOUT_KEY, originalLibrary)
  records.set(PLAN_LAYOUT_KEY, JSON.stringify({ ...layout, revision: 8 }))
  expect(move().status).toBe('conflict')
  records.set(PLAN_LAYOUT_KEY, '{corrupt')
  expect(move().status).toBe('corrupt')
  expect(records.get(PLAN_LAYOUT_KEY)).toBe('{corrupt')
  storage.getItem.mockImplementationOnce(() => { throw new Error('synthetic read error') })
  expect(move().status).toBe('unavailable')
  expect(storage.setItem).not.toHaveBeenCalled()
  records.set(PLAN_LAYOUT_KEY, originalLayout)
  storage.setItem.mockImplementationOnce(() => { throw new Error('synthetic write error') })
  expect(move().status).toBe('write-failed')
  expect(records.get(PLAN_LAYOUT_KEY)).toBe(originalLayout)
  expect(records.get(LOADOUT_KEY)).toBe(originalLibrary)
})

test('folder rename remaps persisted order keys across descendants', () => {
  const { storage, records } = fixture()
  const ordered: PlanLayout = { ...layout, order: ['f:Hangar', 'f:Fleet', 'f:Fleet/Sub', 'p:gamma'] }
  records.set(PLAN_LAYOUT_KEY, JSON.stringify(ordered))
  const result = editPlanFolder(storage, { planRevision: library.revision, layout: ordered },
    { kind: 'rename', source: 'Fleet' }, 'Operations')
  expect(result).toMatchObject({ status: 'saved', data: { order: ['f:Hangar', 'f:Operations', 'f:Operations/Sub', 'p:gamma'] } })
})
