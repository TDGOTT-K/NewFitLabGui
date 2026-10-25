import { createRequire } from 'node:module'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { fittingFromInput, engineInput } from '../workbench/fitting'
import { ALL_FIVE } from '../engine/types'
import type { PersonalFit } from './personal.svelte'
import fixture from '../../../reference/fixture.json'
import codes from '../share/fixtures.json'
import { decodeFitCodes, fittingFromShare } from '../share/codec'
import { decodeFrames } from '../share/frames'
import { from64 } from '../share/binary'
import { applyV3, projectLegacy, unpackV2 } from '../share/payload'

const require = createRequire(import.meta.url)
const { PersonalFitLibrary, registerPersonalFitIpc } = require('../../../desktop/personal-fits.cjs')
const directories: string[] = []
const fit = (): PersonalFit => ({ id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Fixture {name} $&', notes: 'Opaque notes',
  tags: ['fixture'], characterName: 'fixture pilot', request: { schemaVersion: 'fit-eval-v1', hullTypeId: fixture.fits[0]!.shipId,
    modules: [{ rack: 'high', index: 1, typeId: 2889, state: 'active', chargeTypeId: 12608 }],
    drones: [{ index: 0, typeId: 2456, count: 2, active: 1 }], implants: [10208], boosters: [9950],
    skills: { ...ALL_FIVE, levels: { 3327: 3 } }, cargo: [{ typeId: 34, quantity: 2 }, { typeId: 34, quantity: 1 }] } })
async function library() {
  const directory = await mkdtemp(join(tmpdir(), 'newfitlab-personal-test-'))
  directories.push(directory)
  return { directory, store: new PersonalFitLibrary(directory) }
}
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))) })

describe('main-process personal library', () => {
  it('round-trips optional local pilot identity and exact manual skills while accepting older records', async () => {
    const { directory, store } = await library(), original = fit()
    const selected = { ...original, characterId: 'synthetic-local-pilot',
      request: { ...original.request, skills: { defaultLevel: 5, levels: { 3300: 0, 3311: 3 } } } }
    await store.save(selected)
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([selected])
    for (const characterId of ['', ' ', 'x'.repeat(81), 123, null]) {
      await expect(store.save({ ...selected, characterId })).rejects.toMatchObject({ code: 'LIBRARY_INVALID' })
    }
    await store.save(original)
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([original])
  })
  it.each(['legacy-mutated-instance-v1 {name} $&', '旧规则版本', 'x'.repeat(120)])('preserves bounded opaque EVF3 mutation rule versions: %s', async ruleVersion => {
    const { raw } = await decodeFrames(codes.extended3)
    const extension = JSON.parse(new TextDecoder().decode(raw))
    extension.extra.slots[0].mutation.ruleVersion = ruleVersion
    extension.extra.drones[0].mutation.ruleVersion = ruleVersion
    const share = applyV3(projectLegacy(unpackV2(from64(extension.base)), 'EVF3'), extension.extra)
    const original = { ...fit(), name: share.name, notes: share.notes, tags: share.tags, share,
      request: { ...engineInput(fittingFromShare(share)), schemaVersion: 'fit-eval-v1' as const } }
    const { directory, store } = await library()
    await store.save(original)
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([original])
    for (const invalid of ['', ' ', 'x'.repeat(121), '\ud800']) {
      const bad = structuredClone(original)
      bad.share.slots[0]!.mutation!.ruleVersion = invalid
      await expect(store.save(bad)).rejects.toMatchObject({ code: 'LIBRARY_INVALID' })
    }
  })
  it.each(['evfl1', 'evf2', 'evf3', 'evf4', 'extended3', 'extended4'] as const)('preserves complete %s portable inputs alongside the full Host request on restart', async kind => {
    const share = await decodeFitCodes(codes[kind])
    const original = { ...fit(), name: share.name, notes: share.notes, tags: share.tags, share,
      request: { ...engineInput(fittingFromShare(share)), schemaVersion: 'fit-eval-v1' as const } }
    const { directory, store } = await library()
    await store.save(original)
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([original])
  })
  it('atomically saves full requests and opaque metadata, reloads after restart, and retains ordered duplicate cargo', async () => {
    const { directory, store } = await library(), original = fit()
    await store.save(original)
    const restarted = new PersonalFitLibrary(directory)
    expect(await restarted.list()).toEqual({ version: 1, fits: [original], selectedId: original.id })
    expect(await readdir(directory)).toEqual(['personal-fits.v1.json'])
    const { schemaVersion: _version, ...input } = original.request
    expect(engineInput(fittingFromInput(input))).toEqual(input)
  })
  it.each(['absent', 'null'] as const)('retains %s cargo, never inventing an empty array', async kind => {
    const original = fit()
    if (kind === 'absent') delete original.request.cargo
    else original.request.cargo = null
    const { schemaVersion: _version, ...input } = original.request
    expect(engineInput(fittingFromInput(input))).toEqual(input)
    const { store } = await library()
    expect((await store.save(original)).fits[0]).toEqual(original)
  })
  it('preserves structurally valid diagnosed inputs, optional drone activity and full cargo quantities without clamping', async () => {
    const original = fit()
    original.request.modules[0]!.index = -1
    original.request.drones = [{ typeId: 2456, index: 12, count: 3 } as PersonalFit['request']['drones'][number]]
    original.request.cargo = [{ typeId: 34, quantity: 2147483647 }]
    const { directory, store } = await library()
    await store.save(original)
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([original])
  })
  it.each(['{bad json', '{"version":999,"fits":[]}'])('shows corrupt/version errors and refuses to overwrite the original', async raw => {
    const { store } = await library()
    await writeFile(store.file, raw)
    const code = raw.includes('999') ? 'LIBRARY_VERSION' : 'LIBRARY_CORRUPT'
    await expect(store.list()).rejects.toMatchObject({ code })
    await expect(store.save(fit())).rejects.toMatchObject({ code })
    expect(await readFile(store.file, 'utf8')).toBe(raw)
  })
  it('does not silently drop one corrupt record or an unknown request field', async () => {
    const { store } = await library(), original = fit()
    await writeFile(store.file, JSON.stringify({ version: 1, selectedId: null, fits: [original, { ...original, name: null }] }))
    await expect(store.list()).rejects.toMatchObject({ code: 'LIBRARY_CORRUPT' })
    await expect(store.save({ ...original, request: { ...original.request, formula: 1 } })).rejects.toMatchObject({ code: 'LIBRARY_INVALID' })
  })
  it('serializes overlapping writes and supports rename, duplicate and deletion without mutating fixtures', async () => {
    const { directory, store } = await library(), original = fit(), fixtureBefore = JSON.stringify(fixture)
    const copy = { ...fit(), id: 'personal-22345678-1234-1234-1234-123456789abc' }
    await Promise.all([store.save(original), store.save(copy), store.save({ ...original, name: 'Renamed' })])
    expect((await new PersonalFitLibrary(directory).list()).fits).toEqual([{ ...original, name: 'Renamed' }, copy])
    await store.delete(copy.id)
    expect((await store.list()).fits).toHaveLength(1)
    expect((await store.list()).selectedId).toBe(original.id)
    expect(JSON.stringify(fixture)).toBe(fixtureBefore)
  })
  it('atomically remembers the selected saved fit without modifying records, including on process restart', async () => {
    const { directory, store } = await library(), original = fit()
    const copy = { ...fit(), id: 'personal-22345678-1234-1234-1234-123456789abc', name: 'Other saved fit' }
    await store.save(original); await store.save(copy)
    expect((await store.list()).selectedId).toBe(copy.id)
    await store.select(original.id)
    expect(await new PersonalFitLibrary(directory).list()).toEqual({ version: 1, fits: [original, copy], selectedId: original.id })
    const before = await readFile(store.file, 'utf8')
    await expect(store.select('missing')).rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' })
    expect(await readFile(store.file, 'utf8')).toBe(before)
    await store.select(original.id)
    expect(await readFile(store.file, 'utf8')).toBe(before)
  })
  it('keeps the previous file after a failed atomic rename and cleans up the temporary file', async () => {
    const { directory, store } = await library(), original = fit()
    await store.save(original)
    const fs = await import('node:fs/promises')
    const failing = new PersonalFitLibrary(directory, { ...fs, rename: async () => { throw Object.assign(new Error('private path'), { code: 'EACCES' }) } })
    await expect(failing.save({ ...original, name: 'Never committed' })).rejects.toMatchObject({ code: 'EACCES' })
    expect((await store.list()).fits).toEqual([original])
    expect(await readdir(directory)).toEqual(['personal-fits.v1.json'])
  })
  it('uses fixed trusted IPC operations and returns only safe error codes', async () => {
    const { store } = await library()
    let invoke!: (event: boolean, operation: string, value?: unknown) => Promise<unknown>
    registerPersonalFitIpc({ handle: (_name: string, handler: typeof invoke) => { invoke = handler } }, store, (trusted: boolean) => trusted)
    expect(await invoke(false, 'save', fit())).toEqual({ ok: false, code: 'IPC_DENIED' })
    expect(await invoke(true, 'readFile', 'arbitrary path')).toEqual({ ok: false, code: 'IPC_DENIED' })
    expect(await invoke(true, 'save', { name: 'incomplete' })).toEqual({ ok: false, code: 'LIBRARY_INVALID' })
    expect(await invoke(true, 'list')).toEqual({ ok: true, library: { version: 1, fits: [], selectedId: null } })
    expect(await invoke(false, 'select', fit().id)).toEqual({ ok: false, code: 'IPC_DENIED' })
    expect(await invoke(true, 'select', 'missing')).toEqual({ ok: false, code: 'LIBRARY_NOT_FOUND' })
  })
})
