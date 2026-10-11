import { describe, expect, it } from 'vitest'
import fixture from '../../../reference/fixture.json'
import codes from './fixtures.json'
import { Reader, Writer, digest, from64, to64 } from './binary'
import { crc32c, decodeFrames, splitCodes } from './frames'
import { decodeFitCodes, evaluationLimit, exportV2, fittingFromShare } from './codec'
import { applyV3, projectLegacy, unpackV2, unpackV4 } from './payload'
import { emptyFitting, engineInput } from '../workbench/fitting'

// Golden codes were emitted by the audited frozen encoders from reference/fixture.json
// plus public IDs and explicitly synthetic inputs. No old catalog, saves or API is used here.
const base = fixture.fits[0]!
const seal = (b: Uint8Array) => { const out = new Uint8Array(b.length + 4); out.set(b); new DataView(out.buffer).setUint32(b.length, crc32c(b), true); return out }
const raw4 = (raw: Uint8Array, control = 4) => { const w = new Writer(); w.raw(Uint8Array.of(0x4b, 0xf1, control)); w.u(raw.length); w.raw(raw); return ['EVF4:' + to64(seal(w.end()))] }
async function legacyJson(p: unknown) {
  const raw = new TextEncoder().encode(JSON.stringify(p)), reader = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')).getReader()
  const chunks: Uint8Array[] = []; for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value) }
  const b = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { b.set(c, at); at += c.length }
  return [`EVFL1:${await digest(b)}:1:1:${to64(b)}`]
}
async function v4Parts(packet: Uint8Array) {
  const hash = Uint8Array.from((await digest(packet)).match(/../g)!, x => parseInt(x, 16)), cut = Math.ceil(packet.length / 2)
  return Array.from({ length: 2 }, (_, i) => {
    const w = new Writer(), part = packet.slice(i * cut, (i + 1) * cut)
    w.raw(Uint8Array.of(0x4c, 0xf1, 4)); w.raw(hash); w.u(2); w.u(i + 1); w.u(part.length); w.raw(part)
    return 'EVF4:' + to64(seal(w.end()))
  })
}
describe('frozen share format compatibility', () => {
  for (const key of ['evfl1', 'evf2', 'evf3', 'evf4'] as const) it(`imports frozen ${key} fixture into GUI fitting inputs`, async () => {
    const fit = await decodeFitCodes(codes[key]), state = fittingFromShare(fit)
    expect(fit.format.toLowerCase()).toBe(key)
    expect(fit.name).toBe(base.name); expect(fit.notes).toBe(base.notes)
    expect(fit.slots).toEqual([{ rack: 'high', index: 0, typeId: 455, chargeTypeId: 247, state: 'overload' }, { rack: 'med', index: 2, typeId: null, chargeTypeId: null, state: 'offline' }])
    expect(engineInput(state)).toEqual({ hullTypeId: 587, modules: [{ rack: 'high', index: 0, typeId: 455, chargeTypeId: 247, state: 'overload' }], drones: [{ typeId: 2456, index: 0, count: 5, active: 2 }], cargo: [{ typeId: 247, quantity: 200 }, { typeId: 247, quantity: 1 }], implants: [], boosters: [], skills: { defaultLevel: 0, levels: key === 'evf4' ? {} : { 3300: 0, 3301: 5 } } })
    expect(fit.tags).toEqual(key === 'evf4' ? [] : base.tags)
    expect(fit.pilot).toBe(key === 'evf4' ? '' : base.characterName)
    expect(state.share).toEqual(fit)
    expect(evaluationLimit(fit)).toBe(key === 'evf4' ? 'EVF4 规则指纹未验证；当前 Host 不提供对应规则绑定，计算不可用' : undefined)
  })
  for (const key of ['extended3', 'extended4'] as const) it(`preserves all portable extended inputs in ${key}, not native identity`, async () => {
    const fit = await decodeFitCodes(codes[key]), state = fittingFromShare(fit)
    expect(fit.slots[0]?.loadedCharges).toBe(0)
    expect(fit.slots[0]?.abyssalName).toBe('合成测试')
    expect(fit.slots[0]?.mutation).toEqual({ baseTypeId: 455, mutaplasmidTypeId: 47700, ruleVersion: 'native-mutated-instance-v2', attributes: { 6: key === 'extended4' ? -0 : 0, 9: -7, 54: 1234.56789012345 } })
    expect(fit.drones[0]?.mutation?.attributes[54]).toBe(1.2345678901234)
    expect(fit.crystals).toEqual([{ typeId: 247, damage: 0.125, module: { rack: 'high', index: 0 } }, { typeId: 247, damage: 0 }])
    expect(fit.fighters?.tubes[0]).toBeNull()
    expect(fit.fighters?.tubes[1]).toEqual({ typeId: 23055, quantity: 6, active: true, excludedAbilities: key === 'extended4' ? [1, 4] : [4, 1], includedSecondaryAbilities: [9] })
    expect(fit.fighters?.reserve[0]?.active).toBe(false); expect(fit.fighters?.reserve[1]).toBeNull()
    expect(fit.plan?.implants).toEqual([{ typeId: 19540, slot: 1 }])
    expect(fit.plan?.boosters).toEqual([{ typeId: 9950, slot: 1, enabledSideEffects: [2737] }])
    expect(fit.plan?.pilot).toEqual(key === 'extended4' ? undefined : { name: '合成角色', levels: { 3300: 2 } })
    expect(fit.options).toEqual({ outputMetric: 'loadedCycleDps', defenseMode: 'targeted', damageProfile: [25, 12.125, 30, 32.875], capacitorHorizon: 900, tacticalModeTypeId: null })
    expect(evaluationLimit(fit)).toContain('计算不可用')
    expect(JSON.stringify(state)).not.toMatch(/nativeFitId|synthetic-native|sourceBinding|revision|fitHash|rollReceipt|share-crystal|characterId/)
    await expect(exportV2(fit, state, fit.pilot)).rejects.toThrow('不会降级')
  })
  it('preserves absent versus explicitly empty inventories and unspecified state', async () => {
    const absent = await decodeFitCodes(codes.empty4), declared = await decodeFitCodes(codes.declared4), defaults = await decodeFitCodes(codes.default4)
    expect(Object.hasOwn(absent, 'cargo')).toBe(false); expect(Object.hasOwn(absent, 'crystals')).toBe(false)
    expect(declared.cargo).toEqual([]); expect(declared.crystals).toEqual([])
    expect(defaults.slots[0]?.state).toBeNull()
    expect(evaluationLimit(defaults)).toContain('指纹未验证')
    expect(Object.hasOwn(engineInput(fittingFromShare(absent)), 'cargo')).toBe(false)
  })
  it('maps every rack and state without game-rule inference and supports compressed EVF2', async () => {
    const { raw } = await decodeFrames(codes.evfl1), p = JSON.parse(new TextDecoder().decode(raw))
    p.slots = ['high', 'mid', 'low', 'rig', 'subsystem'].map((rack, i) => [rack + '-9', 455, null, [null, 'Offline', 'Online', 'Active', 'Overload'][i]])
    const fit = await decodeFitCodes(await legacyJson(p))
    expect(fit.slots.map(s => [s.rack, s.index, s.state])).toEqual([['high', 9, null], ['med', 9, 'offline'], ['low', 9, 'online'], ['rig', 9, 'active'], ['sub', 9, 'overload']])
    expect(evaluationLimit(fit)).toContain('未指定')
    const exported = await exportV2(fit, fittingFromShare(fit), fit.pilot)
    expect((await decodeFitCodes(exported)).slots).toEqual(fit.slots)
    const { raw: binary } = await decodeFrames(codes.evf2), reader = new Blob([binary]).stream().pipeThrough(new CompressionStream('gzip')).getReader()
    const chunks: Uint8Array[] = []; for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value) }
    const zipped = new Uint8Array(chunks.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of chunks) { zipped.set(b, at); at += b.length }
    const hash = Uint8Array.from((await digest(zipped)).match(/../g)!, x => parseInt(x, 16)), packet = new Uint8Array(39 + zipped.length)
    packet.set([69, 86, 70, 50, 1, 1, 1]); packet.set(hash, 7); packet.set(zipped, 39)
    expect(await decodeFitCodes(['EVFB:' + to64(packet)])).toEqual(await decodeFitCodes(codes.evf2))
  })
  it('reorders parts and accepts identical duplicates; rejects missing, mixed and conflicting parts', async () => {
    const expected = await decodeFitCodes(codes.extended3)
    expect(await decodeFitCodes([...codes.extended3].reverse().concat(codes.extended3[0]!))).toEqual(expected)
    await expect(decodeFitCodes(codes.extended3.slice(1))).rejects.toThrow('不完整')
    await expect(decodeFitCodes([...codes.evf2, ...codes.evf3])).rejects.toThrow('不同')
    await expect(decodeFitCodes([...codes.evf4, ...codes.extended4])).rejects.toThrow('不同')
    const b = from64(codes.extended3[0]!.slice(5)); b[40]! ^= 1
    await expect(decodeFitCodes([...codes.extended3, 'EVFB:' + to64(b)])).rejects.toThrow('冲突')
    const packet = from64(codes.extended4[0]!.slice(5)), parts = await v4Parts(packet)
    expect(await decodeFitCodes([...parts].reverse().concat(parts[0]!))).toEqual(await decodeFitCodes(codes.extended4))
    await expect(decodeFitCodes(parts.slice(1))).rejects.toThrow('不完整')
    const wrong = from64(parts[1]!.slice(5)); wrong[wrong.length - 5]! ^= 1
    await expect(decodeFitCodes([parts[0]!, 'EVF4:' + to64(seal(wrong.subarray(0, -4)))])).rejects.toThrow('校验')
  })
})
describe('strict malformed-input admission', () => {
  it('checks CRC32C, kinds, reserved bits, base64 and all payload truncations/trailing bytes', async () => {
    expect(crc32c(new TextEncoder().encode('123456789'))).toBe(0xe3069283)
    for (const invalid of [[], ['EVFB:AAAA'], ['EVF4:AA=='], ['EVFL1:not-a-hash:1:1:A'], ['EVF2:AAAA'], ['EVF3:AAAA'], ['EVFB:!!!!'], [...codes.evf2, 'not-code']]) await expect(decodeFitCodes(invalid)).rejects.toThrow()
    for (const key of ['evf2', 'evf4'] as const) {
      const { raw } = await decodeFrames(codes[key])
      const unpack = key === 'evf4' ? unpackV4 : unpackV2
      for (let i = 0; i < raw.length; i++) expect(() => unpack(raw.slice(0, i))).toThrow()
      expect(() => unpack(Uint8Array.from([...raw, 0]))).toThrow('尾部')
    }
    const { raw } = await decodeFrames(codes.evf4)
    await expect(decodeFitCodes(raw4(raw, 12))).rejects.toThrow('类型')
    await expect(decodeFitCodes(raw4(raw, 68))).rejects.toThrow('版本')
    await expect(decodeFitCodes(raw4(raw, 36))).rejects.toThrow()
    const b = from64(codes.evf4[0]!.slice(5)); b[b.length - 1]! ^= 1
    await expect(decodeFitCodes(['EVF4:' + to64(b)])).rejects.toThrow('校验')
    expect(() => new Reader(Uint8Array.of(128, 0)).u()).toThrow()
    expect(() => new Reader(Uint8Array.of(255, 255, 255, 255, 31)).u()).toThrow()
    const w = new Writer(); w.u(1001); expect(() => new Reader(w.end()).u(1000)).toThrow()
    expect(() => new Reader(Uint8Array.of(1)).end()).toThrow()
    expect(() => new Reader(Uint8Array.of(1, 255)).text(2)).toThrow()
    const invalidState = new Writer()
    invalidState.u(587); invalidState.text('synthetic', 120); invalidState.text('', 4000); invalidState.text('', 200)
    invalidState.u(0); invalidState.u(1); invalidState.u(0xffffffff)
    expect(() => unpackV2(invalidState.end())).toThrow()
  })
  it('validates legacy structure, text, states, coordinates, inventories and skills; drops unknown private fields', async () => {
    const { raw } = await decodeFrames(codes.evfl1), p = JSON.parse(new TextDecoder().decode(raw))
    const bad = [ { ...p, name: ' ' }, { ...p, tags: [1] }, { ...p, notes: 'x'.repeat(4001) }, { ...p, ship: 0 }, { ...p, slots: [...p.slots, p.slots[0]] }, { ...p, slots: [['high-1000', 455, null, 'Online']] }, { ...p, slots: [['high-0', 455, null, 'Bogus']] }, { ...p, drones: [[2456, 1, 2]] }, { ...p, cargo: [[247, 0]] }, { ...p, skillGroups: [[6, [3300]]] }, { ...p, skillGroups: [[0, [3300, 0]]] }, { ...p, skillGroups: [[0, [3300]], [0, [3301]]] }, { ...p, skillGroups: [[0, [0xffffffff, 1]]] }, { ...p, slots: Array(101).fill(p.slots[0]) } ]
    for (const value of bad) expect(() => projectLegacy(value, 'EVFL1')).toThrow()
    const withPrivate = { ...p, nativeFitId: 'synthetic-secret', revision: 99, fitHash: 'synthetic-secret', accounts: ['synthetic-secret'], scenario: { targetFitId: 'synthetic-secret' } }
    expect(JSON.stringify(await decodeFitCodes(await legacyJson(withPrivate)))).not.toContain('synthetic-secret')
    await expect(decodeFitCodes(await legacyJson({ ...p, name: '<script>synthetic</script>', skills: [], skillGroups: undefined }))).resolves.toHaveProperty('name', '<script>synthetic</script>')
  })
  it('rejects malformed EVF3 extension references and numeric fields without native-state projection', async () => {
    const { raw } = await decodeFrames(codes.extended3), e = JSON.parse(new TextDecoder().decode(raw)), p = unpackV2(from64(e.base))
    const fit = () => projectLegacy(p, 'EVF3')
    const extra = e.extra
    for (const bad of [ { ...extra, slots: [] }, { ...extra, slots: [{ ...extra.slots[0], key: 'low-0' }, extra.slots[1]] }, { ...extra, crystals: [{ typeId: 247, damage: 2 }] }, { ...extra, crystals: [{ typeId: 247, damage: 0, moduleId: 'high-9' }] }, { ...extra, capacitorHorizon: 0 }, { ...extra, damageProfile: [-1, 0, 0, 1] }, { ...extra, fighterLoadout: { tubes: [{ typeId: 23055, quantity: 0 }], reserve: [] } }, { ...extra, loadoutPlan: { name: 'test', implants: [{ typeId: 19540, slot: 1 }, { typeId: 19540, slot: 1 }], boosters: [] } }, { ...extra, slots: [{ ...extra.slots[0], mutation: { attributes: { 54: null } } }, extra.slots[1]] } ]) expect(() => applyV3(fit(), bad)).toThrow()
  })
  it('bounds caller input and decompression; checks declared raw length', async () => {
    expect(splitCodes(' \n ')).toEqual([]); expect(() => splitCodes('x'.repeat(60001))).toThrow('过大')
    await expect(decodeFitCodes(Array(49).fill(codes.evf2[0]))).rejects.toThrow()
    const w = new Writer(); w.u(1); w.raw(Uint8Array.of(0x03, 0x00)) // valid empty raw-deflate, wrong length
    await expect(decodeFitCodes(raw4(w.end(), 20))).rejects.toThrow('长度')
    await expect(decodeFitCodes(await legacyJson({ data: 'x'.repeat(200001) }))).rejects.toThrow('过大')
  })
})
describe('explicit EVF2 export', () => {
  it('roundtrips fixture metadata, skills, states, holes and ordered duplicate inventories', async () => {
    const f = await decodeFitCodes(codes.evf2), exported = await exportV2(f, fittingFromShare(f), f.pilot)
    expect(exported).toEqual(codes.evf2)
    expect(await decodeFitCodes(exported)).toEqual(f)
    expect(await decodeFitCodes(await exportV2(base, emptyFitting(587), base.characterName))).toMatchObject({ name: base.name, tags: base.tags, notes: base.notes, slots: [], cargo: [], levels: {} })
  })
  it('refuses unavailable EVF4 binding, extended fields, stale equipment and unsupported skill defaults', async () => {
    for (const key of ['evf4', 'extended3', 'extended4', 'empty4'] as const) {
      const f = await decodeFitCodes(codes[key]); await expect(exportV2(f, fittingFromShare(f), f.pilot)).rejects.toThrow('无法完整表达')
    }
    const f = await decodeFitCodes(codes.evf2), state = fittingFromShare(f); state.input.modules[0]!.state = 'offline'
    await expect(exportV2(f, state, f.pilot)).rejects.toThrow('已变化')
    state.input.skills.defaultLevel = 5
    await expect(exportV2(f, state, f.pilot)).rejects.toThrow('默认技能')
  })
  it('exports multipart notes without truncation, also accepting duplicate/reordered parts', async () => {
    const f = await decodeFitCodes(codes.evf2); f.notes = 'synthetic '.repeat(400).slice(0, 4000)
    const exported = await exportV2(f, fittingFromShare(f), f.pilot)
    expect(exported.length).toBeGreaterThan(1)
    expect((await decodeFitCodes([...exported].reverse().concat(exported[0]!))).notes).toBe(f.notes)
  })
  it('does not replace an omitted pilot name with the GUI display fallback', async () => {
    const f = await decodeFitCodes(codes.evf2); f.pilot = ''
    const exported = await exportV2(f, fittingFromShare(f), '分享技能快照')
    expect((await decodeFitCodes(exported)).pilot).toBe('')
  })
})
