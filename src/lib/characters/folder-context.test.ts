import { describe, expect, it } from 'vitest'
import { captureFolderContext, characterMenuPosition, folderContextMatches } from './folder-context'
import type { CharacterStorage } from './model'

const fixture = (): CharacterStorage => ({ folders: [{ id: 'folder', name: 'Opaque {name} <b>', open: false }],
  characters: [{ id: 'alpha', name: 'Alpha', folder: 'folder', profile: { defaultLevel: 5, levels: { 3300: 0 } } }] })
describe('folder context ownership without storage mutation', () => {
  it('captures a detached exact target without selecting or changing profiles, preferences or bytes', () => {
    const data = fixture(), before = structuredClone(data), raw = JSON.stringify(data, null, 2)
    const target = captureFolderContext(data, 'folder', raw)!
    expect(target.folder).toEqual(data.folders[0]); expect(target.folder).not.toBe(data.folders[0])
    expect(folderContextMatches(target, data, raw)).toBe(true)
    expect(data).toEqual(before); expect(target.raw).toBe(raw)
    target.folder.name = 'Detached'; expect(data).toEqual(before)
  })
  it.each(['default', '', 'missing'])('does not invent a writable folder for %s', id => {
    const data = fixture()
    expect(captureFolderContext(data, id, JSON.stringify(data))).toBeNull()
  })
  it('refuses a library changed externally before the menu opens, including unreadable bytes', () => {
    const data = fixture(), changed = fixture(); changed.characters[0]!.name = 'Other owner'
    for (const raw of [JSON.stringify(changed), '{corrupt', null]) expect(captureFolderContext(data, 'folder', raw)).toBeNull()
  })
  it.each(['{corrupt', null, 'different', JSON.stringify(fixture(), null, 2)])('rejects changed original bytes: %j', raw => {
    const data = fixture(), target = captureFolderContext(data, 'folder', JSON.stringify(data))!
    expect(folderContextMatches(target, data, raw)).toBe(false)
  })
  it.each(['rename', 'retire', 'roster', 'collapse'] as const)('rejects stale in-memory ownership: %s', change => {
    const data = fixture(), raw = JSON.stringify(data), target = captureFolderContext(data, 'folder', raw)!
    if (change === 'rename') data.folders[0]!.name = 'Replacement'
    if (change === 'retire') data.folders = [] // isolated array only; no physical retirement
    if (change === 'roster') data.characters[0]!.profile.levels[3300] = 3
    if (change === 'collapse') data.folders[0]!.open = true
    expect(folderContextMatches(target, data, raw)).toBe(false)
  })
  it('clamps actual menu dimensions using the frozen public 8px rule', () => {
    expect(characterMenuPosition(200, 300, 175, 182, 1440, 900)).toEqual({ x: 200, y: 300 })
    expect(characterMenuPosition(1439, 899, 290, 182, 1440, 900)).toEqual({ x: 1142, y: 710 })
    expect(characterMenuPosition(-10, -20, 175, 182, 320, 480)).toEqual({ x: 8, y: 8 })
  })
})
