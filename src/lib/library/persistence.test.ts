import { createRequire } from 'node:module'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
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
  it('routes preload rename only through the fixed personal-fit operation and primitive metadata', async () => {
    const exposed: Record<string, unknown> = {}, invoke = vi.fn(async () => ({ ok: false, code: 'LIBRARY_IO' }))
    runInNewContext(await readFile(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8'), {
      require: (specifier: string) => {
        expect(specifier).toBe('electron')
        return { contextBridge: { exposeInMainWorld: (key: string, value: unknown) => { exposed[key] = value } }, ipcRenderer: { invoke } }
      },
    })
    const bridge = exposed.fitlabPersonalFits as { rename(id: string, name: string): Promise<unknown> }
    expect(await bridge.rename(fit().id, 'Opaque <b>{name} $&</b>')).toEqual({ ok: false, code: 'LIBRARY_IO' })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('fitlab:personal-fits', 'rename', { id: fit().id, name: 'Opaque <b>{name} $&</b>' })
    expect(Object.keys(bridge).sort()).toEqual(['delete', 'list', 'notes', 'rename', 'save', 'select'])
  })

  it('routes notes through a fixed primitive operation without exposing arbitrary IPC', async () => {
    const exposed: Record<string, unknown> = {}, invoke = vi.fn(async () => ({ ok: false, code: 'LIBRARY_IO' }))
    runInNewContext(await readFile(new URL('../../../desktop/preload.cjs', import.meta.url), 'utf8'), {
      require: () => ({ contextBridge: { exposeInMainWorld: (key: string, value: unknown) => { exposed[key] = value } }, ipcRenderer: { invoke } }),
    })
    const bridge = exposed.fitlabPersonalFits as { notes(id: string, notes: string): Promise<unknown> }
    expect(await bridge.notes(fit().id, '<b>{notes} $&</b>')).toEqual({ ok: false, code: 'LIBRARY_IO' })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('fitlab:personal-fits', 'notes', { id: fit().id, notes: '<b>{notes} $&</b>' })
  })

  it('atomically saves only other-row notes with full content/selection retained on restart and failure', async () => {
    const { directory, store } = await library(), original = fit()
    const share = await decodeFitCodes(codes.extended4)
    const other = { ...fit(), id: 'personal-22345678-1234-1234-1234-123456789abc', share,
      request: { ...engineInput(fittingFromShare(share)), schemaVersion: 'fit-eval-v1' as const } }
    await store.save(original); await store.save(other); await store.select(original.id)
    await store.notes({ id: other.id, notes: '  <b>{notes} $&</b>\nFull multiline  ' })
    expect(await new PersonalFitLibrary(directory).list()).toEqual({ version: 1, selectedId: original.id,
      fits: [original, { ...other, notes: '<b>{notes} $&</b>\nFull multiline' }] })
    const before = await readFile(store.file, 'utf8')
    for (const value of [{ id: other.id, notes: 'x'.repeat(4001) }, { id: other.id, notes: null }, { id: other.id, notes: 'Valid', request: {} }]) {
      await expect(Promise.resolve().then(() => store.notes(value))).rejects.toMatchObject({ code: 'LIBRARY_INVALID' })
    }
    await expect(store.notes({ id: 'missing', notes: '' })).rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' })
    const fs = await import('node:fs/promises')
    const failing = new PersonalFitLibrary(directory, { ...fs, rename: async () => { throw Object.assign(new Error('fixture failure'), { code: 'EACCES' }) } })
    await expect(failing.notes({ id: other.id, notes: 'Must not commit' })).rejects.toMatchObject({ code: 'EACCES' })
    expect(await readFile(store.file, 'utf8')).toBe(before)
    await store.notes({ id: other.id, notes: '' }); expect((await store.list()).fits[1].notes).toBe('')
    let handler!: (event: boolean, operation: string, value: unknown) => Promise<unknown>
    registerPersonalFitIpc({ handle: (_channel: string, fn: typeof handler) => { handler = fn } }, store, (trusted: boolean) => trusted)
    expect(await handler(false, 'notes', { id: other.id, notes: 'Denied' })).toEqual({ ok: false, code: 'IPC_DENIED' })
    expect(await handler(true, 'notes', { id: other.id, notes: 'Saved' })).toMatchObject({ ok: true, library: { selectedId: original.id } })
  })

  it('keeps original bytes and selected identity after a failed rename atomic write', async () => {
    const { directory, store } = await library(), original = fit()
    await store.save(original)
    const before = await readFile(store.file, 'utf8'), fs = await import('node:fs/promises')
    const failing = new PersonalFitLibrary(directory, { ...fs, rename: async () => { throw Object.assign(new Error('synthetic failure'), { code: 'EACCES' }) } })
    await expect(failing.rename({ id: original.id, name: 'Must not commit' })).rejects.toMatchObject({ code: 'EACCES' })
    expect(await readFile(store.file, 'utf8')).toBe(before)
    expect(await store.list()).toEqual({ version: 1, fits: [original], selectedId: original.id })
    expect(await readdir(directory)).toEqual(['personal-fits.v1.json'])
  })

  it('atomically renames only the requested metadata while preserving selection, full inputs and restart state', async () => {
    const { directory, store } = await library(), original = fit()
    const other = { ...fit(), id: 'personal-22345678-1234-1234-1234-123456789abc' }
    await store.save(original); await store.save(other); await store.select(original.id)
    await store.rename({ id: other.id, name: '  Opaque <b>{name} $&</b>  ' })
    expect(await new PersonalFitLibrary(directory).list()).toEqual({ version: 1, selectedId: original.id,
      fits: [original, { ...other, name: 'Opaque <b>{name} $&</b>' }] })
    const before = await readFile(store.file, 'utf8')
    for (const value of [{ id: other.id, name: ' ' }, { id: other.id, name: 'x'.repeat(121) }, { id: other.id, name: 'Valid', request: {} }]) {
      await expect(Promise.resolve().then(() => store.rename(value))).rejects.toMatchObject({ code: 'LIBRARY_INVALID' })
    }
    await expect(store.rename({ id: 'missing', name: 'Name' })).rejects.toMatchObject({ code: 'LIBRARY_NOT_FOUND' })
    expect(await readFile(store.file, 'utf8')).toBe(before)
  })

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
  it('Library deletion keeps original bytes on failure and removes only the named row across restart', async () => {
    const { directory, store } = await library(), original = fit()
    const other = { ...fit(), id: 'personal-22345678-1234-1234-1234-123456789abc', name: 'Other deletion row' }
    await store.save(original); await store.save(other); await store.select(original.id)
    const before = await readFile(store.file, 'utf8'), fs = await import('node:fs/promises')
    const failing = new PersonalFitLibrary(directory, { ...fs, rename: async () => { throw Object.assign(new Error('synthetic delete failure'), { code: 'EACCES' }) } })
    await expect(failing.delete(original.id)).rejects.toMatchObject({ code: 'EACCES' })
    expect(await readFile(store.file, 'utf8')).toBe(before)
    expect(await readdir(directory)).toEqual(['personal-fits.v1.json'])
    await store.delete(other.id)
    expect(await new PersonalFitLibrary(directory).list()).toEqual({ version: 1, fits: [original], selectedId: original.id })
    await store.delete(original.id)
    expect(await new PersonalFitLibrary(directory).list()).toEqual({ version: 1, fits: [], selectedId: null })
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
    expect(await invoke(false, 'rename', { id: fit().id, name: 'Denied' })).toEqual({ ok: false, code: 'IPC_DENIED' })
    expect(await invoke(true, 'rename', { id: fit().id, name: 'Name', path: 'arbitrary path' })).toEqual({ ok: false, code: 'LIBRARY_INVALID' })
    await invoke(true, 'save', fit())
    expect(await invoke(true, 'rename', { id: fit().id, name: 'Trusted rename' })).toMatchObject({ ok: true,
      library: { fits: [{ ...fit(), name: 'Trusted rename' }], selectedId: fit().id } })
  })
})
