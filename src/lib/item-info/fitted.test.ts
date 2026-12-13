import { expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import type { CatalogItem } from '../catalog/types'
import type { FitInput, HostFitResult } from '../engine/types'
import { fittedPath, fittedSnapshot } from './fitted'

it('rejects stale selections and ambiguous positions even when the same type is present', () => {
  const input: FitInput = {
    hullTypeId: fixture.fits[0]!.shipId, skills: { defaultLevel: 0, levels: {} }, implants: [], boosters: [],
    modules: [{ rack: 'high', index: 1, typeId: 2889, chargeTypeId: 12608, state: 'online' }],
    drones: [{ index: 1, typeId: 2454, count: 1, active: 1 }],
  }
  expect(fittedPath(input, 'ship', 2889)).toBeNull()
  expect(fittedPath(input, { rack: 'high', index: 0 }, 2889)).toBeNull()
  expect(fittedPath(input, { rack: 'high', index: 1, ammo: true }, 2889)).toBeNull()
  expect(fittedPath(input, { drone: 0 }, 2454)).toBeNull()
  input.modules.push({ ...input.modules[0]!, typeId: 42 })
  expect(fittedPath(input, { rack: 'high', index: 1 }, 2889)).toBeNull()
  expect(fittedPath(input, { rack: 'high', index: 1, ammo: true }, 12608)).toBeNull()
})

it('does not borrow a parent, static value, unlabelled ID or different build for a missing reading', () => {
  const item: CatalogItem = {
    typeId: 2889, groupId: 1, name: 'Sample', englishName: 'Sample', path: [],
    attributes: { 51: 7 }, attributeInfo: { 51: { name: 'sample', displayName: { en: 'Sample' }, unitId: null, unit: null } },
  }
  const result: HostFitResult = {
    schemaVersion: 'fit-eval-v1', engineVersion: 'synthetic', dataBuild: 1, unsupported: [], issues: [],
    stats: { 'dps.total': 9 }, items: { ship: { 51: 1 }, 'high:0': { 51: 0 }, 'high:1': { 51: NaN, 90: 3 } },
  }
  expect(fittedSnapshot(item, 'high:0/charge', result)).toBeNull()
  expect(fittedSnapshot(item, 'high:1', result)).toBeNull()
  expect(fittedSnapshot(item, 'high:0', result, { engineVersion: 'synthetic', dataBuild: 2 })).toBeNull()
  expect(fittedSnapshot(item, 'high:0', result, { engineVersion: 'other', dataBuild: 1 })).toBeNull()
  expect(fittedSnapshot(item, 'high:0', result, result)?.rows[0]?.value).toBe(0)
})
