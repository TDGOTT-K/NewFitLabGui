import { describe, expect, it, vi } from 'vitest'
import { HostCharacterSkillClient, LOCAL_SKILLS_NOTICE } from './adapter'
import type { CatalogSearchRequest, HostBridge, HostTypeSummary } from '../engine/host-contract'
import type { SkillAdjustment, SkillAdjustmentRequest } from '../engine/skill-adjustment'

// Explicitly synthetic transport fixtures; real fixed-Host evidence is retained separately.
const skill = (typeId = 3300, groupId = 255): HostTypeSummary => ({ typeId, groupId, categoryId: 16,
  name: `Skill ${typeId}`, published: true, names: { en: `Official ${typeId}`, zh: `官方 ${typeId}` },
  groupNames: { en: 'Same label', zh: '同名组' }, categoryNames: { en: 'Skill' } })
function setup(pages = [{ total: 2, offset: 0, types: [skill()] }, { total: 2, offset: 1, types: [skill(3311, 256)] }]) {
  const bridge: HostBridge = {
    engineInfo: vi.fn(async () => ({ ok: true as const, result: { schemaVersion: 'fit-eval-v1', engineVersion: '0.1.0',
      dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64), unsupported: [], categories: [{ categoryId: 16,
        groups: [{ groupId: 255, name: 'Same label', published: true }, { groupId: 256, name: 'Same label', published: true }] }] } })),
    searchCatalog: vi.fn(async (params: CatalogSearchRequest) => ({ ok: true as const, result: pages.find(page => page.offset === params.offset) })),
    catalogType: vi.fn(), catalogCharges: vi.fn(), evaluateFit: vi.fn(),
  }
  return { bridge, client: new HostCharacterSkillClient(bridge) }
}
describe('fixed Host local comparison-level input', () => {
  it('reads descriptions only for admitted skill identities through the existing strict description adapter', async () => {
    const { client, bridge } = setup()
    const value = { schemaVersion: 'type-description-v1', engineVersion: 'synthetic-test', dataBuild: 1,
      dataSourceSha256: 'a'.repeat(64), typeId: 3300, source: 'official-sde:types.description',
      textFormat: 'eve-markup', description: { en: 'Isolated description, not a modifier result' } }
    bridge.catalogDescription = vi.fn(async () => ({ ok: true as const, result: value }))
    expect((await client.description(9999)).status).toBe('unavailable')
    expect((await client.description(2147483648)).status).toBe('unavailable')
    expect(bridge.catalogDescription).not.toHaveBeenCalled()
    expect(await client.description(3300)).toEqual({ status: 'available', value })
    expect(bridge.catalogDescription).toHaveBeenCalledWith({ schemaVersion: 'type-description-v1', typeId: 3300 })
    value.typeId = 3311
    await expect(client.description(3300)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    expect(bridge.catalogType).not.toHaveBeenCalled()
    expect(bridge.evaluateFit).not.toHaveBeenCalled()
  })
  it('does not invent a description capability for an older/disconnected bridge', async () => {
    const { client, bridge } = setup()
    expect((await client.description(3300)).status).toBe('unavailable')
    expect(bridge.engineInfo).not.toHaveBeenCalled()
  })
  it('loads the complete paged catalog with canonical group identities and official labels; caches concurrent reads', async () => {
    const { client, bridge } = setup()
    const [a, b] = await Promise.all([client.catalog(), client.catalog()])
    expect(a).toBe(b)
    expect(a).toMatchObject({ status: 'available', value: { source: 'engine', items: [
      { typeId: 3300, group: '255', names: skill().names }, { typeId: 3311, group: '256', names: skill(3311).names },
    ], groupNames: { 255: skill().groupNames, 256: skill().groupNames } } })
    expect(bridge.engineInfo).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.searchCatalog).mock.calls.map(([params]) => params)).toEqual([
      { query: '', categoryId: 16, publishedOnly: true, offset: 0, limit: 500 },
      { query: '', categoryId: 16, publishedOnly: true, offset: 1, limit: 500 },
    ])
    expect(bridge.catalogType).not.toHaveBeenCalled()
  })
  for (const level of [0, 1, 2, 3, 4, 5]) it(`accepts explicit level${level} and preset without prerequisites/SP/formulas or mutating input`, async () => {
    const { client, bridge } = setup(), profile = { defaultLevel: 5, levels: { 3311: 3 } }
    const before = structuredClone(profile)
    expect(await client.select(profile, 3300, level)).toEqual({ status: 'available', value: {
      profile: { defaultLevel: 5, levels: { 3311: 3, 3300: level } }, notice: LOCAL_SKILLS_NOTICE,
    } })
    expect(profile).toEqual(before)
    expect(await client.preset(level)).toEqual({ status: 'available', value: {
      profile: { defaultLevel: level, levels: {} }, notice: LOCAL_SKILLS_NOTICE,
    } })
    expect((await client.points(profile)).status).toBe('unavailable')
    expect(bridge.evaluateFit).not.toHaveBeenCalled()
  })
  for (const level of [-1, 6, 0.5, NaN, Infinity]) it(`rejects invalid local level ${level} without a catalog RPC`, async () => {
    const { client, bridge } = setup()
    expect((await client.select({ defaultLevel: 0, levels: {} }, 3300, level)).status).toBe('unavailable')
    expect((await client.preset(level)).status).toBe('unavailable')
    expect(bridge.searchCatalog).not.toHaveBeenCalled()
  })
  it('rejects noncatalog identities and profile overflows, retains explicit zero, and cannot be fooled by mutated presentation data', async () => {
    const { client } = setup()
    const catalog = await client.catalog()
    if (catalog.status !== 'available') throw new Error('fixture unavailable')
    catalog.value.items.push({ ...catalog.value.items[0]!, typeId: 9999 })
    expect((await client.select({ defaultLevel: 5, levels: {} }, 9999, 1)).status).toBe('unavailable')
    expect((await client.select({ defaultLevel: 5, levels: {} }, -1, 1)).status).toBe('unavailable')
    expect((await client.select({ defaultLevel: 5, levels: { 2147483648: 2 } }, 3300, 1)).status).toBe('unavailable')
    const full = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [10000 + i, 1]))
    expect((await client.select({ defaultLevel: 0, levels: full }, 3300, 1)).status).toBe('unavailable')
    expect(await client.select({ defaultLevel: 5, levels: { 3300: 0 } }, 3311, 2)).toMatchObject({ status: 'available',
      value: { profile: { defaultLevel: 5, levels: { 3300: 0, 3311: 2 } } } })
  })
  for (const corrupt of ['duplicate', 'category', 'unpublished', 'group', 'total', 'gap', 'offset'] as const)
    it(`rejects ${corrupt} catalog without a DEV fallback or partially usable identities`, async () => {
      const pages = [{ total: 2, offset: 0, types: [skill()] }, { total: 2, offset: 1, types: [skill(3311)] }]
      if (corrupt === 'duplicate') pages[1]!.types[0]!.typeId = 3300
      if (corrupt === 'category') pages[1]!.types[0]!.categoryId = 7
      if (corrupt === 'unpublished') pages[1]!.types[0]!.published = false
      if (corrupt === 'group') pages[1]!.types[0]!.groupId = 999
      if (corrupt === 'total') pages[1]!.total = 3
      if (corrupt === 'gap') pages[1]!.types = []
      if (corrupt === 'offset') pages[1]!.offset = 2
      const { client } = setup(pages)
      expect(await client.catalog()).toEqual({ status: 'unavailable', reason: { key: 'characters.catalogFailed', params: {} } })
      expect((await client.select({ defaultLevel: 0, levels: {} }, 3300, 3)).status).toBe('unavailable')
    })
  it('retains unavailable SP without any RPC and allows a genuine catalog retry after failure', async () => {
    const { client, bridge } = setup()
    expect((await client.points()).status).toBe('unavailable')
    expect(bridge.engineInfo).not.toHaveBeenCalled()
    vi.mocked(bridge.searchCatalog).mockRejectedValueOnce(new Error('synthetic failure'))
    expect((await client.catalog()).status).toBe('unavailable')
    expect((await client.catalog()).status).toBe('available')
  })
})

function adjustment(request: SkillAdjustmentRequest): SkillAdjustment {
  const from = request.profile.levels[3300] ?? request.profile.defaultLevel
  return { schemaVersion: request.schemaVersion, engineVersion: '0.1.0', dataBuild: request.dataBuild,
    dataSourceSha256: request.dataSourceSha256, semantics: 'raiseSelectedPrerequisites',
    profile: { defaultLevel: request.profile.defaultLevel, levels: { ...request.profile.levels, 3300: 3 } },
    raisedSkills: [{ typeId: 3300, fromLevel: from, toLevel: 3, wasExplicit: Object.hasOwn(request.profile.levels, 3300) }],
    evaluatedTypeIds: [3300, 3311], complete: false, unavailable: [{ typeId: 3311, slot: 2, reason: 'incompletePair' }] }
}

describe('explicit Host prerequisite adjustment', () => {
  it('scopes one edit and a separate preset to admitted roots and preserves raw mode and explicit zero', async () => {
    const { client, bridge } = setup()
    const rpc = vi.fn(async (request: SkillAdjustmentRequest) => ({ ok: true as const, result: adjustment(request) }))
    bridge.adjustSkillPrerequisites = rpc
    const profile = { defaultLevel: 2, levels: { 3300: 0, 3350: 0 } }
    expect(await client.select(profile, 3311, 1)).toMatchObject({ value: { profile: { defaultLevel: 2, levels: { 3300: 0, 3311: 1, 3350: 0 } } } })
    expect(rpc).not.toHaveBeenCalled()
    expect(await client.adjustSelection!(profile, 3311, 1)).toMatchObject({ status: 'available', value: {
      profile: { defaultLevel: 2, levels: { 3300: 3, 3311: 1, 3350: 0 } },
      adjustment: { complete: false, unavailable: [{ typeId: 3311, slot: 2, reason: 'incompletePair' }] },
    } })
    expect(rpc).toHaveBeenNthCalledWith(1, { schemaVersion: 'skill-prerequisites-v1', dataBuild: 3503375,
      dataSourceSha256: 'a'.repeat(64), typeIds: [3311], profile: { defaultLevel: 2, levels: { 3300: 0, 3311: 1, 3350: 0 } } })
    expect(profile).toEqual({ defaultLevel: 2, levels: { 3300: 0, 3350: 0 } })
    expect(await client.adjustPreset!(1)).toMatchObject({ status: 'available', value: { profile: { defaultLevel: 1, levels: { 3300: 3 } } } })
    expect(rpc).toHaveBeenNthCalledWith(2, expect.objectContaining({ typeIds: [3300, 3311], profile: { defaultLevel: 1, levels: {} } }))
    expect(await client.adjustSelection!(profile, 3311, 0)).toMatchObject({ value: { profile: { levels: { 3300: 0, 3311: 0, 3350: 0 } } } })
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(bridge.evaluateFit).not.toHaveBeenCalled()
  })

  it.each(['identity', 'zero', 'default', 'unreported', 'downgrade', 'duplicate', 'metadata', 'missingRoot', 'partialMissingRoot'] as const)(
    'rejects a %s inconsistency before applying any returned profile', async defect => {
      const { client, bridge } = setup()
      bridge.adjustSkillPrerequisites = async request => {
        const result = adjustment(request)
        if (defect === 'identity') result.dataBuild++
        if (defect === 'zero') delete result.profile.levels[3350]
        if (defect === 'default') result.profile.defaultLevel++
        if (defect === 'unreported') result.profile.levels[3350] = 5
        if (defect === 'downgrade') result.profile.levels[3311] = 0
        if (defect === 'duplicate') result.raisedSkills.push(result.raisedSkills[0]!)
        if (defect === 'metadata') result.complete = true
        if (defect === 'missingRoot') {
          result.complete = true
          result.unavailable = []
          result.evaluatedTypeIds = [3300]
        }
        if (defect === 'partialMissingRoot') {
          result.evaluatedTypeIds = [3300]
          result.unavailable = [{ typeId: 3300, slot: null, reason: 'unavailableSlotDefinitions' }]
        }
        return { ok: true, result }
      }
      await expect(client.adjustSelection!({ defaultLevel: 0, levels: { 3350: 0 } }, 3311, 1)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
    })

  it('leaves unavailable capability and Host faults explicit', async () => {
    const { client, bridge } = setup()
    const profile = { defaultLevel: 0, levels: { 3300: 0 } }
    expect(client.adjustSelection).toBeUndefined()
    expect(client.adjustPreset).toBeUndefined()
    bridge.adjustSkillPrerequisites = async () => ({ ok: false, error: { code: -32602, message: 'Synthetic stale data' } })
    await expect(client.adjustSelection!(profile, 3311, 1)).rejects.toMatchObject({ code: -32602 })
    expect(profile).toEqual({ defaultLevel: 0, levels: { 3300: 0 } })
  })
})
