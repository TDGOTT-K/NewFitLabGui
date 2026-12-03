import { expect, it, vi } from 'vitest'
import type { CharacterAvailability, ProfileSelection } from './adapter'
import { createComparisonCharacters, type ComparisonLevel } from './comparison'
import { CHARACTER_KEY, readCharacters, writeCharacters, type CharacterStorage } from './model'
import type { SkillProfile } from '../engine/types'

// Synthetic workflow input only; this does not represent the pinned Host's coverage.
function adjusted(level: number, complete = true): CharacterAvailability<ProfileSelection> {
  const profile = { defaultLevel: level, levels: { 3300: 5 } }
  return { status: 'available', value: { profile, adjustment: {
    schemaVersion: 'skill-prerequisites-v1', semantics: 'raiseSelectedPrerequisites',
    dataBuild: 1, dataSourceSha256: 'a'.repeat(64), engineVersion: 'synthetic',
    profile, evaluatedTypeIds: [3300], raisedSkills: [],
    complete, unavailable: complete ? [] : [{ typeId: 3300, slot: 1, reason: 'incompletePair' }],
  } } }
}

function action() {
  return {
    confirm: vi.fn(async () => true),
    dirty: () => false,
    owns: () => true,
    adjustPreset: vi.fn(async (level: number) => adjusted(level)),
    append: vi.fn((_level: ComparisonLevel, _profile: SkillProfile) => true),
  }
}

it('does not request or write anything on Cancel or while the current draft is dirty', async () => {
  const args = action()
  args.confirm.mockResolvedValueOnce(false)
  expect(await createComparisonCharacters({ ...args, dirty: () => true })).toEqual({ status: 'cancelled' })
  expect(await createComparisonCharacters({ ...args, dirty: () => true })).toEqual({ status: 'dirty' })
  expect(args.adjustPreset).not.toHaveBeenCalled()
  expect(args.append).not.toHaveBeenCalled()
})

it('keeps storage untouched without a prerequisite capability, with raw defaults, or with an incomplete receipt', async () => {
  const args = action()
  expect(await createComparisonCharacters({ ...args, adjustPreset: undefined })).toEqual({ status: 'unavailable' })
  args.adjustPreset.mockResolvedValueOnce({ status: 'available', value: { profile: { defaultLevel: 1, levels: {} } } })
  expect(await createComparisonCharacters(args)).toEqual({ status: 'unavailable' })
  args.adjustPreset.mockClear()
  args.adjustPreset.mockImplementation(level => Promise.resolve(adjusted(level, level !== 3)))
  expect(await createComparisonCharacters(args)).toEqual({ status: 'unavailable' })
  expect(args.adjustPreset.mock.calls).toEqual([[1], [2], [3]])
  expect(args.append).not.toHaveBeenCalled()
})

it('rejects a mismatched level or a failed adjustment without writes', async () => {
  const args = action()
  args.adjustPreset.mockResolvedValueOnce(adjusted(4))
  expect(await createComparisonCharacters(args)).toEqual({ status: 'unavailable' })
  args.adjustPreset.mockRejectedValueOnce(new Error('synthetic failure'))
  expect(await createComparisonCharacters(args)).toEqual({ status: 'unavailable' })
  expect(args.append).not.toHaveBeenCalled()
})

it('retires pending results when selection or the request owner changes', async () => {
  const args = action()
  let current = true
  let finish!: (result: CharacterAvailability<ProfileSelection>) => void
  args.adjustPreset.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = createComparisonCharacters({ ...args, owns: () => current })
  await Promise.resolve()
  expect(args.adjustPreset).toHaveBeenCalledWith(1)
  current = false
  finish(adjusted(1))
  expect(await pending).toEqual({ status: 'stale' })
  expect(args.append).not.toHaveBeenCalled()
})

it.each([false, true])('adds independent profiles and retains acknowledged writes on failure (%s)', async fail => {
  const original: CharacterStorage = { folders: [{ id: 'folder', name: 'Synthetic folder', open: false }],
    characters: [{ id: 'existing', name: 'Alpha', folder: 'folder', profile: { defaultLevel: 0, levels: { 3300: 3 } } }] }
  let raw = JSON.stringify(original)
  const storage = { getItem: () => raw, setItem: vi.fn((key: string, value: string) => {
    expect(key).toBe(CHARACTER_KEY)
    if (fail && storage.setItem.mock.calls.length === 3) throw new Error('synthetic storage rejection')
    raw = value
  }) }
  const args = action()
  args.append.mockImplementation((level, profile) => {
    // All four receipts must be ready before the first saved record.
    expect(args.adjustPreset.mock.calls).toEqual([[1], [2], [3], [4]])
    const stored = readCharacters(storage)
    if (!('data' in stored)) throw new Error('Synthetic roster invalid')
    const { data } = stored
    return writeCharacters(storage, { ...data, characters: [...data.characters,
      { id: 'comparison-' + level, name: 'Synthetic ' + level, folder: 'folder', profile }] }).ok
  })
  const result = await createComparisonCharacters(args)
  expect(result).toEqual(fail ? { status: 'write-failed', count: 2 } : { status: 'created' })
  const stored = readCharacters(storage)
  if (!('data' in stored)) throw new Error('Synthetic roster invalid')
  const saved = stored.data
  expect(saved.characters[0]).toEqual(original.characters[0])
  expect(saved.folders).toEqual(original.folders)
  expect(saved.characters.slice(1).map(character => [character.id, character.profile.defaultLevel])).toEqual(
    fail ? [['comparison-1', 1], ['comparison-2', 2]]
      : [['comparison-1', 1], ['comparison-2', 2], ['comparison-3', 3], ['comparison-4', 4]])
  expect(args.append.mock.calls.map(([level]) => level)).toEqual(fail ? [1, 2, 3] : [1, 2, 3, 4])
  expect(args.append.mock.calls[0]![1].levels).not.toBe(args.append.mock.calls[1]![1].levels)
})
