import { describe, expect, it } from 'vitest'
import { CHARACTER_KEY, readCharacters, writeCharacters, validProfile, copyProfile, type CharacterStorage } from './model'
import { ALL_FIVE, NO_SKILLS } from '../engine/types'

const example = (): CharacterStorage => ({ folders: [{ id: 'folder', name: '测试' }], characters: [
  { id: 'gui-character', name: 'GUI 测试角色', folder: 'folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
] })
describe('independent GUI character storage', () => {
  it('reads/writes only the new GUI key and allowlisted data', () => {
    const keys: string[] = []
    let saved = ''
    const storage = { getItem: (key: string) => { keys.push(key); return saved }, setItem: (key: string, value: string) => { keys.push(key); saved = value } }
    const data = example()
    Object.assign(data.characters[0]!, { token: 'discard-this-field', source: 'legacy', eveCharacterId: 123 })
    expect(writeCharacters(storage,data)).toBe(true)
    expect(readCharacters(storage)).toEqual(example())
    expect(keys).toEqual([CHARACTER_KEY,CHARACTER_KEY])
    expect(saved).not.toMatch(/token|legacy|eveCharacterId/)
  })
  it.each(['{', 'null', '{"characters":[],"folders":null}'])('handles malformed storage %s', saved => {
    expect(readCharacters({ getItem: () => saved, setItem: () => {} })).toEqual({ folders: [], characters: [] })
  })
  it('handles blocked reads and quota failure without claiming a save', () => {
    const storage = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('quota') } }
    expect(readCharacters(storage)).toEqual({ folders: [], characters: [] })
    expect(writeCharacters(storage,example())).toBe(false)
  })
  it('rejects reserved/duplicate IDs, dangling folders and invalid levels', () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('must not write') } }
    const invalid = example(); invalid.characters[0]!.id = 'all5'
    expect(writeCharacters(storage,invalid)).toBe(false)
    invalid.characters[0]!.id = 'gui'; invalid.characters.push({ ...invalid.characters[0]! })
    expect(writeCharacters(storage,invalid)).toBe(false)
    invalid.characters.pop(); invalid.characters[0]!.folder = 'missing'
    expect(writeCharacters(storage,invalid)).toBe(false)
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
