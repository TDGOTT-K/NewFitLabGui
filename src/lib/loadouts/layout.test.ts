import { describe, expect, it, vi } from 'vitest'
import { LOADOUT_KEY, readPlans, type LoadoutPlan } from './model'
import { editPlanFolder, PLAN_LAYOUT_KEY, projectPlanTree, readPlanLayout, validPlanLayout, type PlanLayout } from './layout'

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

describe('saved-plan folder commands', () => {
  function fixture(data: PlanLayout | null = layout) {
    const libraryBytes = JSON.stringify({ version: 1, revision: 3, plans })
    const records = new Map([[LOADOUT_KEY, libraryBytes]])
    if (data) records.set(PLAN_LAYOUT_KEY, JSON.stringify(data))
    const storage = {
      getItem: vi.fn((key: string) => records.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { records.set(key, value) }),
    }
    return { storage, records, libraryBytes, expected: { planRevision: 3, layout: data } }
  }

  it('creates a trimmed root on a legacy library with exactly one layout write', () => {
    const { storage, records, libraryBytes, expected } = fixture(null)
    const data = { version: 1, revision: 1, folders: ['Wing'], assignments: [] }
    expect(editPlanFolder(storage, expected, { kind: 'create', parent: '' }, ' Wing '))
      .toEqual({ status: 'saved', data, path: 'Wing', parent: '' })
    expect(storage.setItem.mock.calls).toEqual([[PLAN_LAYOUT_KEY, JSON.stringify(data)]])
    expect(records.get(LOADOUT_KEY)).toBe(libraryBytes)
  })

  it('creates a child of an implicit parent without changing existing keys or assignments', () => {
    const { storage, expected } = fixture()
    expect(editPlanFolder(storage, expected, { kind: 'create', parent: 'Fleet' }, 'Reserve'))
      .toMatchObject({ status: 'saved', path: 'Fleet/Reserve', data: {
        ...layout, revision: 8, folders: [...layout.folders, 'Fleet/Reserve'],
      } })
  })

  it('rewrites the exact subtree, preserving order, orphaned assignments and all plan bytes', () => {
    const original: PlanLayout = {
      ...layout, folders: ['Fleet', 'Fleet/Sub', 'Empty Bay', 'Fleetwood/Sub', 'Fleet/Reserve'],
      assignments: [...layout.assignments, { planId: 'orphan', path: 'Fleet/Sub/Deep' },
        { planId: 'unrelated', path: 'Fleetwood/Sub' }, { planId: 'alpha', path: '' }],
    }
    const { storage, records, libraryBytes, expected } = fixture(original)
    const data = { ...original, revision: 8,
      folders: ['Operations', 'Operations/Sub', 'Empty Bay', 'Fleetwood/Sub', 'Operations/Reserve'],
      assignments: [
        { planId: 'beta', path: 'Operations' }, { planId: 'gamma', path: 'Operations/Sub' },
        { planId: 'orphan', path: 'Operations/Sub/Deep' }, { planId: 'unrelated', path: 'Fleetwood/Sub' }, { planId: 'alpha', path: '' },
      ],
    }
    expect(editPlanFolder(storage, expected, { kind: 'rename', source: 'Fleet' }, 'Operations')).toMatchObject({ status: 'saved', data })
    expect(storage.setItem.mock.calls).toEqual([[PLAN_LAYOUT_KEY, JSON.stringify(data)]])
    expect(records.get(LOADOUT_KEY)).toBe(libraryBytes)
    expect(original.folders[0]).toBe('Fleet')
  })

  it.each(['Fleet', 'Empty Bay', 'Ungrouped', '未分组', 'A/B', 'A\\B', '.', '..', 'A'.repeat(41)])(
    'rejects an invalid, reserved or duplicate root name %s', name => {
      const { storage, expected } = fixture()
      expect(editPlanFolder(storage, expected, { kind: 'create', parent: '' }, name)).toEqual({ status: 'invalid' })
      expect(storage.setItem).not.toHaveBeenCalled()
    },
  )

  it('rejects overflow, a missing parent and a collision with an orphaned assignment', () => {
    const deep = Array.from({ length: 16 }, () => 'D').join('/')
    const { storage, expected } = fixture({ ...layout, folders: [...layout.folders, deep],
      assignments: [...layout.assignments, { planId: 'orphan', path: 'Parked/Child' }] })
    expect(editPlanFolder(storage, expected, { kind: 'create', parent: deep }, 'Overflow').status).toBe('invalid')
    expect(editPlanFolder(storage, expected, { kind: 'create', parent: 'Missing' }, 'Child').status).toBe('conflict')
    expect(editPlanFolder(storage, expected, { kind: 'rename', source: 'Fleet' }, 'Parked').status).toBe('invalid')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('does not write for whitespace-only or unchanged input', () => {
    const { storage, expected } = fixture()
    for (const value of [' ', ' Fleet ']) {
      expect(editPlanFolder(storage, expected, { kind: 'rename', source: 'Fleet' }, value).status).toBe('unchanged')
    }
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it.each([PLAN_LAYOUT_KEY, LOADOUT_KEY])('rejects stale, corrupt and unreadable %s', key => {
    const { storage, records, expected } = fixture()
    records.set(key, JSON.stringify({ ...JSON.parse(records.get(key)!), revision: 11 }))
    const rename = () => editPlanFolder(storage, expected, { kind: 'rename', source: 'Fleet' }, 'Operations')
    expect(rename().status).toBe('conflict')
    records.set(key, '{broken')
    expect(rename().status).toBe('corrupt')
    expect(records.get(key)).toBe('{broken')
    storage.getItem.mockImplementation(k => {
      if (k === key) throw new Error('synthetic unavailable')
      return records.get(k) ?? null
    })
    expect(rename().status).toBe('unavailable')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('leaves the original layout and library intact when storage rejects the write', () => {
    const { storage, records, libraryBytes, expected } = fixture()
    storage.setItem.mockImplementationOnce(() => { throw new DOMException('Synthetic quota', 'QuotaExceededError') })
    expect(editPlanFolder(storage, expected, { kind: 'rename', source: 'Fleet' }, 'Operations').status).toBe('write-failed')
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(records.get(PLAN_LAYOUT_KEY)).toBe(JSON.stringify(layout))
    expect(records.get(LOADOUT_KEY)).toBe(libraryBytes)
  })
})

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
