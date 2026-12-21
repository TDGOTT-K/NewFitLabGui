import { afterEach, expect, it, vi } from 'vitest'
import { PersonalLibraryStore, type LibraryReply, type PersonalFit } from './personal.svelte'

const saved: PersonalFit = {
  id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Synthetic', notes: '', tags: ['test'],
  characterName: 'Pilot', characterId: 'gui-pilot',
  request: { schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], implants: [], boosters: [],
    cargo: [{ typeId: 34, quantity: 2 }, { typeId: 34, quantity: 7 }], skills: { defaultLevel: 5, levels: { 3300: 0 } } },
  share: { format: 'EVF4', hullTypeId: 587, name: 'Opaque', notes: '', tags: [], pilot: 'Pilot',
    slots: [], drones: [], cargo: [{ typeId: 34, count: 2 }, { typeId: 34, count: 7 }], options: { capacitorHorizon: -0 } },
}
const success = (...fits: PersonalFit[]): LibraryReply => ({
  ok: true, library: { version: 1, fits, selectedId: fits[0]?.id ?? null },
})

afterEach(() => { vi.unstubAllGlobals() })

it('does not treat an absent personal bridge as a successful empty list', async () => {
  vi.stubGlobal('window', {})
  const store = new PersonalLibraryStore()
  expect(await store.load()).toBe(false)
  expect(store.listState.status).toBe('unavailable')
})

it.each(['stale snapshot', 'late error'])('an acknowledged save supersedes a deferred list: %s', async outcome => {
  let finish!: (reply: LibraryReply) => void
  const list = vi.fn(() => new Promise<LibraryReply>(resolve => { finish = resolve }))
  const save = vi.fn(async () => success(saved))
  vi.stubGlobal('window', { fitlabPersonalFits: { list, save } })
  const store = new PersonalLibraryStore()
  const first = store.load(), shared = store.load()
  expect(list).toHaveBeenCalledTimes(1)
  expect(store.listState.status).toBe('loading')
  expect(await store.save(saved)).toBe(true)
  finish(outcome === 'late error' ? { ok: false, code: 'LIBRARY_IO' } : success())
  expect(await Promise.all([first, shared])).toEqual([false, false])
  expect(store.listState.status).toBe('ready')
  expect(store.error).toBeNull()
  expect(store.fits).toEqual([saved])
  expect(store.selectedId).toBe(saved.id)
  expect(save).toHaveBeenCalledTimes(1)
})

it.each(['rejected', 'missing snapshot'])('%s refresh preserves records until an accepted empty list', async outcome => {
  const list = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(success(saved))
  if (outcome === 'rejected') list.mockRejectedValueOnce(new Error('private detail'))
  else list.mockResolvedValueOnce({ ok: true })
  list.mockResolvedValueOnce(success())
  vi.stubGlobal('window', { fitlabPersonalFits: { list } })
  const store = new PersonalLibraryStore()
  expect(await store.load()).toBe(true)
  expect(await store.load()).toBe(false)
  expect(store.listState).toEqual({ status: 'failed', error: { key: 'personal.failure', params: { code: 'LIBRARY_IPC' } } })
  expect(store.selectedId).toBe(saved.id)
  expect(store.fits).toEqual([saved])
  expect(await store.load()).toBe(true)
  expect(store.listState.status).toBe('ready')
  expect(store.fits).toEqual([])
  expect(store.selectedId).toBeNull()
  expect(list).toHaveBeenCalledTimes(3)
})
