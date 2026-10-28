import { describe, expect, it } from 'vitest'
import { compareSkillNames } from './skill-order'
import { HostCharacterSkillClient, type SkillEntry } from './adapter'
import type { HostBridge } from '../engine/host-contract'
import fixture from './skill-order.fixture.json'
import canonical from './display-skills.json'
import companion from './skill-names.dev.json'
import type { HostNames } from '../catalog/metadata'

const ids = (items: SkillEntry[]) => items.map(item => item.typeId)
const groups = (items: SkillEntry[]) => Object.fromEntries([...new Set(items.map(item => item.group))]
  .sort().map(group => [group, ids(items.filter(item => item.group === group)).sort((a, b) => a - b)]))
const unexpected = async (): Promise<never> => { throw new Error('Navigation regression must not compute or request more metadata') }
const bridge: HostBridge = {
  engineInfo: async () => ({ ok: true, result: structuredClone(fixture.engineInfo) }),
  searchCatalog: async params => {
    expect(params).toEqual({ query: '', categoryId: 16, publishedOnly: true, offset: params.offset, limit: 500 })
    const page = fixture.pages.find(page => page.offset === params.offset)
    if (!page) throw new Error('Unexpected retained-catalog page')
    return { ok: true, result: structuredClone(page) }
  },
  catalogType: unexpected, catalogCharges: unexpected, evaluateFit: unexpected,
}

describe('Chinese-canonical skill navigation order', () => {
  it('matches the retained old 66-ID Gunnery order in the unchanged official 511-row catalog', async () => {
    const raw = structuredClone(fixture)
    const loaded = await new HostCharacterSkillClient(bridge).catalog()
    if (loaded.status !== 'available') throw new Error('Retained catalog unavailable')
    const items = loaded.value.items, before = structuredClone(items)
    for (const item of items) { Object.freeze(item.names); Object.freeze(item) }
    Object.freeze(items)
    const ordered = items.slice().sort(compareSkillNames)
    expect(items).toHaveLength(511)
    expect(new Set(ids(items)).size).toBe(511)
    expect(ids(ordered.filter(item => item.group === '255'))).toEqual(fixture.gunneryOrder)
    // Every bucket, raw DTO name/map and object identity is retained; only a view is sorted.
    expect(groups(ordered)).toEqual(groups(before))
    expect(Object.keys(groups(ordered))).toHaveLength(24)
    expect(items).toEqual(before)
    expect(fixture).toEqual(raw)
    for (const item of ordered) expect(item).toBe(items.find(raw => raw.typeId === item.typeId))
  })

  it('retains the complete DEV canonical-name order and mapless injected-client behavior', () => {
    const names: Readonly<Record<string, HostNames>> = companion.namesByTypeId
    const annotated = canonical.map(item => ({ ...item, names: names[item.typeId] }))
    const previous = canonical.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    expect(ids(annotated.sort(compareSkillNames))).toEqual(ids(previous))
    const mapless: SkillEntry[] = [
      { typeId: 1, name: '中', englishName: 'A', group: 'same' },
      { typeId: 2, name: '大', englishName: 'Z', group: 'same', names: { en: 'Different' } },
      { typeId: 3, name: '小', englishName: 'B', group: 'other' },
    ]
    expect(mapless.slice().sort(compareSkillNames)).toEqual(mapless.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')))
  })

  it('uses only the Chinese canonical key, preserving empty entries and stable ties without an ID tie-breaker', () => {
    // Explicitly synthetic presentation controls, not authoritative catalog additions.
    const base: SkillEntry = { typeId: 2, name: 'Raw Z', englishName: 'English Z', group: 'unchanged', names: { zh: '同名', en: 'A' } }
    const same: SkillEntry = { ...base, typeId: 1, name: 'Raw A', names: { zh: '同名', en: 'Z', ja: '別名' } }
    expect(compareSkillNames(base, same)).toBe(0)
    expect(ids([base, same].sort(compareSkillNames))).toEqual([2, 1])
    const empty: SkillEntry = { ...base, typeId: 3, names: { zh: '', en: 'Z' } }
    expect(ids([base, empty].sort(compareSkillNames))).toEqual([3, 2])
    expect(compareSkillNames(empty, { ...empty, name: 'Different raw fallback' })).toBe(0)
  })
})
