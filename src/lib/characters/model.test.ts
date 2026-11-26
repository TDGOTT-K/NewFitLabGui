import { describe, expect, it } from 'vitest'
import { ALL_FIVE_NAME, NO_SKILLS_NAME, DEFAULT_FOLDER_NAME, COPY_SUFFIX, CHARACTER_KEY, readCharacters, writeCharacters, validProfile, copyProfile, createCharacterDraft, reorderCharacters, type CharacterStorage } from './model'
import { ALL_FIVE, NO_SKILLS } from '../engine/types'

const example = (): CharacterStorage => ({ folders: [{ id: 'folder', name: '测试' }], characters: [
  { id: 'gui-character', name: 'GUI 测试角色', folder: 'folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
] })
const empty = (): CharacterStorage => ({ folders: [], characters: [] })
function memory(raw: string | null) {
  const writes: string[] = []
  return { get raw() { return raw }, writes, storage: {
    getItem: () => raw,
    setItem: (_key: string, value: string) => { writes.push(value); raw = value },
  } }
}
describe('independent GUI character storage', () => {
  it('New retains the selected custom folder, resets builtins/root and never copies selected skills', () => {
    const source = example().characters[0]!, original = structuredClone(source)
    const draft = createCharacterDraft('child', 'Folder Child', source)
    expect(draft).toEqual({ id: 'child', name: 'Folder Child', folder: 'folder', profile: NO_SKILLS })
    expect(source).toEqual(original)
    const storage = memory(JSON.stringify(example()))
    expect(storage.writes).toEqual([])
    expect(writeCharacters(storage.storage, { ...example(), characters: [source, draft] })).toEqual({ ok: true })
    expect(readCharacters(storage.storage)).toEqual({ status: 'ok', data: { ...example(), characters: [source, draft] } })
    for (const [id, folder] of [['root', ''], ['all5', 'default'], ['none', 'default']]) {
      expect(createCharacterDraft('child', 'Root Child', { ...source, id: id!, folder: folder! }).folder).toBe('')
    }
  })
  it('Copy follows its own source folder and profile rather than the selected character', () => {
    const selected = example().characters[0]!, source = { ...selected, id: 'other', folder: '', profile: ALL_FIVE }
    const draft = createCharacterDraft('copy', 'Copy', selected, source)
    expect(draft).toEqual({ id: 'copy', name: 'Copy', folder: '', profile: ALL_FIVE })
    expect(draft.profile).not.toBe(source.profile); expect(draft.profile.levels).not.toBe(source.profile.levels)
    draft.profile.levels[3300] = 2
    expect(source.profile).toEqual(ALL_FIVE); expect(selected.profile.levels[3300]).toBe(3)
    for (const id of ['all5', 'none']) expect(createCharacterDraft('copy', 'Builtin Copy', selected, { ...source, id, folder: 'default' }).folder).toBe('')
  })
  it('persists before/after row order without changing folders, profiles or the input', () => {
    const data = example(), alpha = data.characters[0]!
    data.characters.push({ ...alpha, id: 'beta', name: 'Beta', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
      { ...alpha, id: 'root', name: 'Root', folder: '' })
    const original = structuredClone(data)
    const before = reorderCharacters(data, 'beta', alpha.id, false)!
    expect(before.characters.map(c => c.id)).toEqual(['beta', alpha.id, 'root'])
    expect(before.folders).toEqual(data.folders)
    expect(before.characters).toEqual([data.characters[1], alpha, data.characters[2]])
    const source = memory(null)
    expect(writeCharacters(source.storage, before)).toEqual({ ok: true })
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: before })
    expect(reorderCharacters(before, 'beta', alpha.id, true)).toEqual(original)
    expect(data).toEqual(original)
    for (const [id, target, after] of [[alpha.id, alpha.id, false], ['missing', alpha.id, false],
      ['all5', alpha.id, false], [alpha.id, 'missing', false], ['root', alpha.id, false],
      ['beta', alpha.id, true]] as const) expect(reorderCharacters(data, id, target, after)).toBeNull()
  })
  it('round-trips optional folder preferences without changing legacy records or independent profiles', () => {
    const data = example()
    data.folders.push({ id: 'open', name: 'Open' }, { id: 'legacy', name: 'Legacy' })
    Object.assign(data.folders[0]!, { open: false, token: 'discard-folder-field' })
    Object.assign(data.folders[1]!, { open: true })
    data.characters.push({ id: 'second', name: 'Independent', folder: 'open', profile: { defaultLevel: 5, levels: { 3300: 0 } } })
    const source = memory(null)
    expect(writeCharacters(source.storage, data)).toEqual({ ok: true })
    const expected = structuredClone(data)
    delete (expected.folders[0] as unknown as Record<string, unknown>).token
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: expected })
    expect(source.raw).not.toContain('token')
    const loaded = readCharacters(source.storage)
    if (loaded.status !== 'ok') throw new Error('Expected synthetic library')
    loaded.data.characters[0]!.profile.levels[3300] = 4
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: expected })
  })
  it.each([null, 0, 1, 'false', [], {}])('rejects a malformed folder preference without overwriting it: %j', open => {
    const data = example()
    Object.assign(data.folders[0]!, { open })
    const raw = JSON.stringify(data), source = memory(raw)
    expect(readCharacters(source.storage)).toEqual({ status: 'corrupt' })
    expect(writeCharacters(source.storage, example())).toEqual({ ok: false, reason: 'corrupt' })
    expect(source.raw).toBe(raw)
    expect(source.writes).toEqual([])
    expect(writeCharacters(memory(null).storage, data)).toEqual({ ok: false, reason: 'invalid' })
  })
  it('keeps the canonical builtin/default/copy identities exact and opaque text unchanged', () => {
    expect([ALL_FIVE_NAME, NO_SKILLS_NAME, DEFAULT_FOLDER_NAME, COPY_SUFFIX]).toEqual(['全技能 V · 模拟角色', '无技能 · 基础对照', '默认', ' · 副本'])
    const data = example(), opaque = 'Opaque {name} <b>$&'
    data.characters[0]!.name = opaque; data.folders[0]!.name = opaque
    data.characters[0]!.profile = { defaultLevel: 5, levels: { 3300: 0 } }
    let saved: string | null = null
    const storage = { getItem: () => saved, setItem: (_key: string, value: string) => { saved = value } }
    expect(writeCharacters(storage, data)).toEqual({ ok: true })
    expect(readCharacters(storage)).toEqual({ status: 'ok', data })
  })
  it.each(['invalid-json', 'invalid-structure', 'unavailable'] as const)('refuses destructive writes after a failed read: %s', failure => {
    let raw = failure === 'invalid-json' ? '{broken original' : '{"characters":[],"folders":null}'
    const original = raw, writes: string[] = []
    const storage = {
      getItem: () => { if (failure === 'unavailable') throw new Error('denied'); return raw },
      setItem: (_key: string, value: string) => { writes.push(value); raw = value },
    }
    readCharacters(storage)
    writeCharacters(storage, { characters: [], folders: [{ id: 'new', name: 'New folder' }] })
    // Check the actual side effect first, independently of the read-result API.
    expect(raw).toBe(original)
    expect(writes).toEqual([])
  })
  it('reads/writes only the new GUI key and allowlisted data', () => {
    const keys: string[] = []
    let saved: string | null = null
    const storage = { getItem: (key: string) => { keys.push(key); return saved }, setItem: (key: string, value: string) => { keys.push(key); saved = value } }
    const data = example()
    Object.assign(data.characters[0]!, { token: 'discard-this-field', source: 'legacy', eveCharacterId: 123 })
    expect(writeCharacters(storage,data)).toEqual({ ok: true })
    expect(readCharacters(storage)).toEqual({ status: 'ok', data: example() })
    expect(keys).toEqual([CHARACTER_KEY,CHARACTER_KEY,CHARACTER_KEY])
    expect(saved).not.toMatch(/token|legacy|eveCharacterId/)
  })
  it.each(['{', '', 'null', '[]', '42', '{}', '{"characters":[],"folders":null}',
    '{"characters":[null],"folders":[]}', '{"characters":[],"folders":[null]}',
    JSON.stringify({ ...example(), characters: [...example().characters, { ...example().characters[0]!, id: 'other', profile: { defaultLevel: 6, levels: {} } }] }),
    JSON.stringify({ ...example(), folders: [...example().folders, ...example().folders] }),
    JSON.stringify({ ...example(), characters: [{ ...example().characters[0]!, folder: 'missing' }] }),
  ])('diagnoses corrupt storage and preserves the exact original on subsequent writes: %s', raw => {
    const source = memory(raw)
    expect(readCharacters(source.storage)).toEqual({ status: 'corrupt' })
    // A folder creation must not replace the failed read with an empty library.
    expect(writeCharacters(source.storage, { ...empty(), folders: [{ id: 'new-folder', name: 'New' }] })).toEqual({ ok: false, reason: 'corrupt' })
    expect(writeCharacters(source.storage, example())).toEqual({ ok: false, reason: 'corrupt' })
    expect(source.writes).toEqual([])
    expect(source.raw).toBe(raw)
  })
  it('distinguishes a missing key from corrupt content and permits the first save', () => {
    const source = memory(null)
    expect(readCharacters(source.storage)).toEqual({ status: 'empty', data: empty() })
    expect(source.writes).toEqual([])
    expect(writeCharacters(source.storage, example())).toEqual({ ok: true })
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: example() })
  })
  it('accepts an explicitly persisted empty library without treating it as a read failure', () => {
    const raw = JSON.stringify(empty()), source = memory(raw)
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: empty() })
    expect(source.raw).toBe(raw)
    expect(source.writes).toEqual([])
    expect(writeCharacters(source.storage, example())).toEqual({ ok: true })
  })
  it('sanitizes valid reads without writing the source or mutating returned profiles across reads', () => {
    const data = example()
    data.characters[0]!.name = '  GUI 测试角色  '
    Object.assign(data.characters[0]!, { token: 'discard-this-field' })
    const raw = JSON.stringify(data), source = memory(raw)
    const loaded = readCharacters(source.storage)
    expect(loaded).toEqual({ status: 'ok', data: example() })
    if (loaded.status !== 'ok') throw new Error('Expected readable synthetic library')
    loaded.data.characters[0]!.profile.levels[3300] = 5
    expect(readCharacters(source.storage)).toEqual({ status: 'ok', data: example() })
    expect(source.writes).toEqual([])
    expect(source.raw).toBe(raw)
  })
  it('blocks writes when reads or lazy storage acquisition are denied, even if a setter would succeed', () => {
    let writes = 0
    const storage = { getItem: () => { throw new Error('blocked') }, setItem: () => { writes++ } }
    expect(readCharacters(storage)).toEqual({ status: 'unavailable' })
    expect(writeCharacters(storage,example())).toEqual({ ok: false, reason: 'unavailable' })
    expect(writes).toBe(0)
  })
  it('keeps the current source and input draft when a readable library hits quota failure', () => {
    const raw = JSON.stringify(example()), draft = example()
    draft.characters[0]!.name = 'Still unsaved'
    const before = structuredClone(draft)
    const storage = { getItem: () => raw, setItem: () => { throw new Error('quota') } }
    expect(readCharacters(storage)).toEqual({ status: 'ok', data: example() })
    expect(writeCharacters(storage,draft)).toEqual({ ok: false, reason: 'write-failed' })
    expect(readCharacters(storage)).toEqual({ status: 'ok', data: example() })
    expect(draft).toEqual(before)
  })
  it.each(['corrupt', 'unavailable'] as const)('rechecks the source at write time after a successful load: %s', failure => {
    let raw = JSON.stringify(example()), denied = false, writes = 0
    const storage = { getItem: () => { if (denied) throw new Error('blocked'); return raw }, setItem: () => { writes++ } }
    expect(readCharacters(storage)).toEqual({ status: 'ok', data: example() })
    if (failure === 'corrupt') raw = '{damaged after load'
    else denied = true
    const original = raw
    expect(writeCharacters(storage,example())).toEqual({ ok: false, reason: failure })
    expect(writes).toBe(0)
    expect(raw).toBe(original)
  })
  it('rejects reserved/duplicate IDs, dangling folders and invalid levels', () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('must not write') } }
    const invalid = example(); invalid.characters[0]!.id = 'all5'
    expect(writeCharacters(storage,invalid)).toEqual({ ok: false, reason: 'invalid' })
    invalid.characters[0]!.id = 'gui'; invalid.characters.push({ ...invalid.characters[0]! })
    expect(writeCharacters(storage,invalid)).toEqual({ ok: false, reason: 'invalid' })
    invalid.characters.pop(); invalid.characters[0]!.folder = 'missing'
    expect(writeCharacters(storage,invalid)).toEqual({ ok: false, reason: 'invalid' })
    expect(validProfile({ defaultLevel: 0, levels: { 3300: 6 } })).toBe(false)
    expect(validProfile({ defaultLevel: 5, levels: [] })).toBe(false)
    expect(validProfile({ defaultLevel: 0, levels: { '-1': 4 } })).toBe(false)
    expect(validProfile({ defaultLevel: 0, levels: { '1.5': 4 } })).toBe(false)
  })
  it('keeps all-five and no-skills independent and preserves explicit zero overrides', () => {
    const full = copyProfile(ALL_FIVE)
    full.levels[3300] = 0
    expect(full.defaultLevel).toBe(5)
    expect(ALL_FIVE).toEqual({ defaultLevel: 5, levels: {} })
    expect(NO_SKILLS).toEqual({ defaultLevel: 0, levels: {} })
    expect(validProfile(full)).toBe(true)
  })
})
