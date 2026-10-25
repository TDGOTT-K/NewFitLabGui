import { describe, expect, it, vi } from 'vitest'
import { HostCatalogAdapter } from './host'
import type { HostBridge } from '../engine/host-contract'

function adapter(categoryId: number, attributes: Record<number, number>, names?: Record<number, string>) {
  const catalogType = vi.fn(async () => ({ ok: true, result: {
    type: { typeId: 42, name: 'Misleading Booster Implant', categoryId, groupId: 300, published: true },
    groupName: 'Misleading name', rack: null, attributes, requiredSkills: [],
    ...(names ? { attributeInfo: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, {
      name, displayName: { en: 'Translated label is not a capability' }, unitId: null, unit: null,
    }])) } : {}),
  } }))
  return { client: new HostCatalogAdapter({ catalogType } as unknown as HostBridge), catalogType }
}
describe('explicit Host implant/booster slot metadata', () => {
  it('uses internal metadata names rather than numeric tables, English item names or localized labels', async () => {
    const { client, catalogType } = adapter(20, { 12345: 3 }, { 12345: 'implantness' })
    expect(await client.loadout(42)).toEqual({ status: 'available', value: { kind: 'implant', slot: 3 } })
    expect(await client.loadout(42)).toEqual({ status: 'available', value: { kind: 'implant', slot: 3 } })
    expect(catalogType).toHaveBeenCalledTimes(1)
    expect(await adapter(20, { 331: 1, 1087: 2 }, { 331: 'implantness', 1087: 'boosterness' }).client.loadout(42))
      .toEqual({ status: 'available', value: { kind: 'booster', slot: 2 } })
  })
  it.each([
    [7, { 331: 1 }, { 331: 'implantness' }], [20, { 331: 1 }, undefined],
    [20, { 331: 1 }, { 331: 'Misleading implantness label' }],
    [20, { 331: 0 }, { 331: 'implantness' }],
    [20, { 331: -1 }, { 331: 'implantness' }], [20, { 331: 1.5 }, { 331: 'implantness' }],
    [20, { 331: 1001 }, { 331: 'implantness' }], [20, { 331: 1, 332: 2 }, { 331: 'implantness', 332: 'implantness' }],
  ] as const)('leaves missing, wrong-category and ambiguous slot capabilities unavailable: %j', async (category, attributes, metadata) => {
    expect(await adapter(category, attributes, metadata).client.loadout(42)).toMatchObject({ status: 'unavailable' })
  })
  it('rejects inconsistent wire metadata rather than inventing a missing attribute value', async () => {
    await expect(adapter(20, {}, { 331: 'implantness' }).client.loadout(42)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
})
