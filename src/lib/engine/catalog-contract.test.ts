import { describe, expect, it, vi } from 'vitest'
import { decodeTypeDescription, decodeTypeTraits, decodeTypeEffects, decodeSkillPoints } from './catalog-decode'
import type { HostBridge } from './host-contract'
import { HostCatalogAdapter } from '../catalog/host'
import { HostCharacterSkillClient } from '../characters/adapter'
import { readDeclaration } from '../item-info/declarations'
import pointSchema from './contracts/skill-points-v1.schema.json'

// Inert, explicitly synthetic protocol controls. No actual gameplay values are asserted here.
const identity = { engineVersion: 'synthetic-protocol-only', dataBuild: 3503375, dataSourceSha256: 'a'.repeat(64), typeId: 587 }
const description = { ...identity, schemaVersion: 'type-description-v1', source: 'official-sde:types.description', textFormat: 'eve-markup',
  description: { en: 'Synthetic <b>source markup</b> & text', zh: '' } }
const bonus = { declarationIndex: 0, importance: null, bonus: 0, unitId: null, unit: null, isPositive: false, bonusText: {} }
const traits = { ...identity, schemaVersion: 'type-traits-v1', source: 'official-sde:typeBonus', semantics: 'display-declarations', textFormat: 'eve-markup',
  traits: { iconId: null, roleBonuses: [bonus], types: [], miscBonuses: null } }
const effect = { effectId: 1, isDefault: false, name: 'Synthetic static effect', category: 0, isOffensive: false, isAssistance: false,
  durationAttribute: { attributeId: 1, info: null }, dischargeAttribute: null, rangeAttribute: null, falloffAttribute: null,
  trackingSpeedAttribute: null, resistanceAttribute: null,
  modifiers: [{ declarationIndex: 0, func: 'ItemModifier', domain: 'shipID', operation: -1,
    modifiedAttribute: null, modifyingAttribute: null, filter: null }] }
const effects = { ...identity, schemaVersion: 'type-effects-v1', source: 'official-sde:typeDogma.dogmaEffects+dogmaEffects', semantics: 'static-declarations', effects: [effect] }
const rule = Object.fromEntries(Object.entries(pointSchema.$defs.rule.properties).map(([key, schema]) => [key, schema.const]))
const points = { schemaVersion: 'skill-points-v1', engineVersion: identity.engineVersion, dataBuild: identity.dataBuild,
  dataSourceSha256: identity.dataSourceSha256, rule, skillPointSemantics: 'minimumAtRequestedLevels', complete: true,
  minimumTotal: 0, knownMinimumSubtotal: 0, skills: [{ typeId: 3300, level: 0, thresholds: [0, null, null, null, null, null],
    minimumSkillPoints: 0, unavailableReason: null, reportedSkillPoints: null, projectedLevel: null }] }

describe('public catalog additions', () => {
  it('preserves null, empty text/maps/lists, zero, false and verbatim markup without interpreting effects', () => {
    expect(decodeTypeDescription(description)).toBe(description)
    for (const value of [null, {}, { en: '' }]) expect(decodeTypeDescription({ ...description, description: value }).description).toEqual(value)
    expect(decodeTypeTraits(traits).traits?.roleBonuses?.[0]).toEqual(bonus)
    expect(decodeTypeTraits({ ...traits, traits: null }).traits).toBeNull()
    expect(decodeTypeEffects(effects).effects[0]?.modifiers[0]?.operation).toBe(-1)
    expect(decodeTypeEffects(effects).effects[0]?.durationAttribute).toEqual({ attributeId: 1, info: null })
    expect(decodeTypeEffects({ ...effects, effects: [] }).effects).toEqual([])
  })
  it.each([[decodeTypeDescription, description], [decodeTypeTraits, traits], [decodeTypeEffects, effects], [decodeSkillPoints, points]] as const)
  ('fails malformed required fields, unexpected members and unaccepted versions', (decode, payload) => {
    expect(decode(payload)).toBe(payload)
    expect(() => decode({ ...payload, schemaVersion: 'unaccepted-version' })).toThrow()
    expect(() => decode({ ...payload, extra: 0 })).toThrow()
    expect(() => decode({ ...payload, dataBuild: undefined })).toThrow()
  })
  it('keeps incomplete minimum total null and rejects invalid threshold prefix/non-finite values', () => {
    const partial = { ...points, complete: false, minimumTotal: null, knownMinimumSubtotal: 0,
      skills: [{ ...points.skills[0], minimumSkillPoints: null, unavailableReason: 'missingSkillTimeConstant' }] }
    expect(decodeSkillPoints(partial).minimumTotal).toBeNull()
    expect(() => decodeSkillPoints({ ...partial, minimumTotal: 0 })).toThrow()
    expect(() => decodeSkillPoints({ ...points, skills: [{ ...points.skills[0], thresholds: [1, 2, 3, 4, 5, 6] }] })).toThrow()
    expect(() => decodeTypeTraits({ ...traits, traits: { ...traits.traits, roleBonuses: [{ ...bonus, bonus: Infinity }] } })).toThrow()
  })
  it('reads catalog metadata only on demand, matches requested identity and contains endpoint failures', async () => {
    const bridge = { catalogDescription: vi.fn(async () => ({ ok: true, result: description })),
      catalogTraits: vi.fn(async () => ({ ok: true, result: traits })), catalogEffects: vi.fn(async () => ({ ok: true, result: effects })) } as unknown as HostBridge
    const client = new HostCatalogAdapter(bridge)
    expect(await readDeclaration(client, 587, 'description')).toEqual({ status: 'received', value: description })
    expect(bridge.catalogTraits).not.toHaveBeenCalled()
    expect(await readDeclaration(client, 587, 'traits')).toEqual({ status: 'received', value: traits })
    expect(bridge.catalogTraits).toHaveBeenCalledWith({ schemaVersion: 'type-traits-v1', typeId: 587 })
    expect((await readDeclaration(client, 588, 'effects')).status).toBe('unavailable')
    expect(await readDeclaration(new HostCatalogAdapter({} as HostBridge), 587, 'traits')).toEqual({ status: 'unavailable', value: null })
    bridge.catalogDescription = async () => ({ ok: false, error: { code: -32601, message: 'private path' } })
    expect(await readDeclaration(client, 587, 'description')).toEqual({ status: 'unavailable', value: null,
      diagnostic: { key: 'itemInfo.diagnosticEngineRejected', params: { code: '-32601' } } })
  })
  it('projects explicit catalog skill levels, including zero overrides, without mutating profiles or using a known subtotal as total', async () => {
    const projectSkillPoints = vi.fn(async () => ({ ok: true as const, result: points }))
    const bridge = { projectSkillPoints,
      engineInfo: async () => ({ ok: true, result: { schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 3503375,
        dataSourceSha256: 'synthetic', unsupported: [], categories: [{ categoryId: 16, groups: [{ groupId: 1, name: 'Skills', published: true }] }] } }),
      searchCatalog: async () => ({ ok: true, result: { total: 1, offset: 0,
        types: [{ typeId: 3300, groupId: 1, categoryId: 16, published: true, name: 'Synthetic skill' }] } }),
    } as unknown as HostBridge
    const client = new HostCharacterSkillClient(bridge), profile = { defaultLevel: 5, levels: { 3300: 0 } }, before = structuredClone(profile)
    expect(client.pointSemantics).toBe('minimumAtRequestedLevels')
    expect(await client.points(profile)).toEqual({ status: 'available', value: 0 })
    expect(projectSkillPoints).toHaveBeenCalledWith({ schemaVersion: 'skill-points-v1', skills: [{ typeId: 3300, level: 0 }] })
    expect(profile).toEqual(before)
    expect((await client.points(profile, [9999])).status).toBe('unavailable')
    expect((await client.points(profile, [3300, 3300])).status).toBe('unavailable')
    bridge.projectSkillPoints = async () => ({ ok: true, result: { ...points, complete: false, minimumTotal: null,
      skills: [{ ...points.skills[0], minimumSkillPoints: null, unavailableReason: 'missingSkillTimeConstant' }] } })
    expect((await client.points(profile)).status).toBe('unavailable')
    bridge.projectSkillPoints = async () => ({ ok: true, result: { ...points, skills: [{ ...points.skills[0], typeId: 3301 }] } })
    expect((await client.points(profile)).status).toBe('unavailable')
  })
})
