import { describe, expect, it } from 'vitest'
import type { CatalogClient, CatalogItem } from '../catalog/types'
import { exportEft, parseEft } from './eft'

// Synthetic declarations, not engine data or compatibility assertions.
const item = (typeId: number, englishName: string, zh?: string): CatalogItem => ({
  typeId, englishName, name: englishName, groupId: 1, path: [], names: zh ? { zh } : {},
})
const items = [item(587, 'Rifter', '裂谷级'), item(1, 'High'), item(2, 'Low'), item(3, 'Charge'),
  item(4, 'Drone'), item(5, 'Implant'), item(6, 'Booster'), item(7, 'Sub')]
const missing = { status: 'unavailable', reason: 'synthetic' } as const
const catalog: CatalogClient = {
  source: 'engine',
  async search() { return { source: 'engine', items } },
  async type(id) {
    const value = items.find(i => i.typeId === id)
    return value ? { status: 'available', value } : missing
  },
  async layout(id) { return id === 587 ? { status: 'available', value: { source: 'engine',
    racks: { high: 1, low: 1, med: 0, sub: 1, rig: 0 } } } : missing },
  async rack(id) { return id === 1 || id === 2 || id === 7
    ? { status: 'available', value: id === 1 ? 'high' : id === 2 ? 'low' : 'sub' } : missing },
  async charges(id) { return { status: 'available', value: id === 1 ? [3] : [] } },
  async states() { return { status: 'available', value: ['online', 'offline'] } },
  async inventory(id) { return id === 3 || id === 4 ? { status: 'available', value: id === 3 ? 'cargo' : 'drone' } : missing },
  async loadout(id) { return id === 5 || id === 6
    ? { status: 'available', value: { kind: id === 5 ? 'implant' : 'booster', slot: 1 } } : missing },
  async requirements() { return missing },
}
const signal = new AbortController().signal
const parse = (text: string) => parseEft('[裂谷级, Example]\r\n' + text, catalog, signal)

describe('one EFT fitting', () => {
  it('keeps admitted stacks, installed states and charge; snapshots before English export', async () => {
    const { fit } = await parse('High, Charge /offline\nLow\nSub\n\nDrone x2\nCharge x100000\nCharge x1\nImplant\nBooster')
    expect(fit?.input).toMatchObject({
      skills: { levels: {}, defaultLevel: 0 }, implants: [5], boosters: [6],
      cargo: [{ typeId: 3, quantity: 100000 }, { typeId: 3, quantity: 1 }],
      drones: [{ typeId: 4, count: 2, active: 0 }],
    })
    expect(fit?.input.modules[0]).toEqual({ typeId: 1, index: 0, rack: 'high', state: 'offline', chargeTypeId: 3 })
    expect(fit?.notes.length).toBeGreaterThan(0)
    const generated = exportEft({ ...fit!, extended: true }, catalog, signal)
    fit!.input.modules.length = 0
    const output = await generated
    expect(output.text).toBe('[Rifter, Example]\n\nLow\n\nHigh, Charge /offline\n\nSub\n\nDrone x2\n\nCharge x100000\nCharge x1\n\nImplant\nBooster')
    expect(output.notes.map(note => note.key)).toContain('eft.extended')
  })

  it('never accepts a partial parse or resolves ambiguity by page order', async () => {
    const result = await parse('Low\nLow\nLow, Charge\nImplant\nImplant\nBooster\nBooster\nCharge x0\nDrone x100001\nCharge x2 /offline\n<script>\n[Rifter, Second]')
    expect(result.fit).toBeUndefined()
    expect(result.issues.map(i => i.line)).toEqual([3, 4, 6, 8, 9, 10, 11, 12, 13])
    const ambiguous = await parseEft('[Rifter, Test]', { ...catalog, async search({ offset }) {
      return offset ? { source: 'engine', items: [item(8, 'Rifter')] }
        : { source: 'engine', items: [items[0]!], nextOffset: 1 }
    } }, signal)
    expect(ambiguous.issues[0]?.problem.key).toBe('eft.ambiguous')
    expect((await parseEft('  ', catalog, signal)).issues[0]?.line).toBe(1)
    expect((await parse('\n'.repeat(998) + 'Low')).fit).toBeDefined()
    expect((await parse('\n'.repeat(999) + 'Low')).issues[0]?.line).toBe(1001)
  })

  it('discards superseded lookup results and refuses missing export names', async () => {
    const token = new AbortController()
    const pending = parseEft('[Rifter, Test]', catalog, token.signal)
    token.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const { fit } = await parse('Low')
    await expect(exportEft({ ...fit!, extended: false }, { ...catalog, async type() { return missing } }, signal))
      .rejects.toMatchObject({ diagnostic: { key: 'eft.catalog' } })
  })
})
