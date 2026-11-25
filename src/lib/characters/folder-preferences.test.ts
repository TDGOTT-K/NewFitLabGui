import { describe, expect, it } from 'vitest'
import { FolderToggleIntent, mergeFolderPreferences, writeFolderOpen } from './folder-preferences'
import { CHARACTER_KEY, type CharacterStorage } from './model'

const library = (): CharacterStorage => ({
  folders: [{ id: 'legacy', name: 'Legacy' }, { id: 'closed', name: 'Closed', open: false }, { id: 'opened', name: 'Open', open: true }],
  characters: [
    { id: 'alpha', name: 'Alpha', folder: 'legacy', profile: { defaultLevel: 0, levels: { 3300: 3 } } },
    { id: 'beta', name: 'Beta', folder: 'closed', profile: { defaultLevel: 5, levels: { 3300: 0 } } },
  ],
})
function memory() {
  let raw = JSON.stringify(library())
  const writes: { key: string; value: string }[] = []
  return { get raw() { return raw }, set raw(value: string) { raw = value }, writes,
    storage: { getItem: () => raw, setItem: (key: string, value: string) => { writes.push({ key, value }); raw = value } } }
}
describe('shared fitting-picker folder preferences', () => {
  it('persists only an existing changed folder preference and preserves profiles, assignments and order', () => {
    const source = memory(), before = library()
    const result = writeFolderOpen(source.storage, 'legacy', false)
    expect(result).toEqual({ ok: true, data: { ...before, folders: [{ ...before.folders[0], open: false }, ...before.folders.slice(1)] } })
    expect(source.writes).toHaveLength(1)
    expect(source.writes[0]!.key).toBe(CHARACTER_KEY)
    expect(JSON.parse(source.raw).characters).toEqual(before.characters)
    if (!result.ok) throw new Error('Expected isolated preference save')
    result.data.characters[0]!.profile.levels[3300] = 5
    expect(JSON.parse(source.raw).characters).toEqual(before.characters)
    expect(writeFolderOpen(source.storage, 'legacy', true).ok).toBe(true)
    expect(JSON.parse(source.raw)).toEqual({ ...before, folders: [{ ...before.folders[0], open: true }, ...before.folders.slice(1)] })
  })
  it('never materializes missing/default folders or rewrites absent/default/no-op preferences', () => {
    const source = memory(), before = source.raw
    for (const [id, open] of [['legacy', true], ['closed', false], ['opened', true], ['default', false], ['missing', false]] as const) {
      expect(writeFolderOpen(source.storage, id, open)).toEqual({ ok: true, data: library() })
    }
    expect(source.raw).toBe(before); expect(source.writes).toEqual([])
  })
  it('uses the current saved library rather than replacing independently changed profiles or folder order', () => {
    const source = memory(), current = library()
    current.characters[1]!.profile.levels[3300] = 4
    current.characters.reverse(); current.folders.reverse()
    source.raw = JSON.stringify(current)
    expect(writeFolderOpen(source.storage, 'closed', true)).toEqual({ ok: true,
      data: { ...current, folders: current.folders.map(folder => folder.id === 'closed' ? { ...folder, open: true } : folder) } })
    expect(JSON.parse(source.raw).characters).toEqual(current.characters)
    expect(JSON.parse(source.raw).folders.map((folder: { id: string }) => folder.id)).toEqual(current.folders.map(folder => folder.id))
  })
  it.each(['corrupt', 'unavailable', 'quota', 'changed-before-write'] as const)('fails closed without overwriting originals: %s', failure => {
    const source = memory(), initial = source.raw
    let reads = 0
    if (failure === 'corrupt') source.raw = '{damaged original'
    const storage = {
      getItem: () => {
        if (failure === 'unavailable') throw new Error('Synthetic read denial')
        if (failure === 'changed-before-write' && ++reads === 2) source.raw = '{changed before write'
        return source.raw
      },
      setItem: (key: string, value: string) => {
        if (failure === 'quota') throw new Error('Synthetic quota')
        source.storage.setItem(key, value)
      },
    }
    expect(writeFolderOpen(storage, 'legacy', false)).toEqual({ ok: false,
      reason: failure === 'quota' ? 'write-failed' : failure === 'unavailable' ? 'unavailable' : 'corrupt' })
    expect(source.raw).toBe(failure === 'corrupt' ? '{damaged original' : failure === 'changed-before-write' ? '{changed before write' : initial)
    expect(source.writes).toEqual([])
  })
  it('refreshes only known preferences, including a newly absent preference, without mutating the mounted data', () => {
    const before = library(), current = library()
    current.folders[0]!.name = 'Not a folder rename'
    current.folders[0]!.open = false
    delete current.folders[1]!.open
    const original = structuredClone(before)
    expect(mergeFolderPreferences(before.folders, current.folders)).toEqual([
      { id: 'legacy', name: 'Legacy', open: false }, { id: 'closed', name: 'Closed' }, before.folders[2],
    ])
    expect(mergeFolderPreferences(before.folders, [])).toEqual(before.folders)
    expect(before).toEqual(original)
  })
  it('consumes only a connected, explicit summary activation once; programmatic/no-op/search/hidden toggles are ignored', () => {
    const intent = new FolderToggleIntent(), element = { open: true, isConnected: true }
    const user = { isTrusted: true, defaultPrevented: false }
    element.open = false
    expect(intent.take(element, true)).toBeUndefined() // Programmatic change has no activation.
    intent.arm(element, { ...user, isTrusted: false }, true); element.open = true
    expect(intent.take(element, true)).toBeUndefined()
    intent.arm(element, user, true); element.open = false
    expect(intent.take(element, true)).toBe(false)
    expect(intent.take(element, true)).toBeUndefined()
    intent.arm(element, user, true)
    expect(intent.take(element, true)).toBeUndefined() // No actual state change.
    for (const disabled of ['search', 'hidden']) {
      intent.arm(element, user, true); element.open = !element.open
      expect(intent.take(element, false), disabled).toBeUndefined()
    }
    intent.arm(element, user, true); element.open = !element.open; element.isConnected = false
    expect(intent.take(element, true)).toBeUndefined()
    element.isConnected = true
    intent.arm(element, { ...user, defaultPrevented: true }, true); element.open = !element.open
    expect(intent.take(element, true)).toBeUndefined()
    const cancelledLater = { ...user }
    intent.arm(element, cancelledLater, true); cancelledLater.defaultPrevented = true; element.open = !element.open
    expect(intent.take(element, true)).toBeUndefined()
    intent.arm(element, user, false); element.open = !element.open
    expect(intent.take(element, true)).toBeUndefined()
  })
})
