import { describe, expect, it } from 'vitest'
import { SkillInspectorController, skillInspectorPosition, type SkillInspection } from './inspector'
import type { CharacterSkillClient } from './adapter'
import type { TypeDescription } from '../engine/catalog-contract'
import { officialName } from '../catalog/localization'

// Isolated GUI/transport controls, NOT successful real-Host evidence.
const description = (typeId = 3300, text: Record<string, string> | null = { en: 'Official <b>source</b>\ntext' }): TypeDescription => ({
  schemaVersion: 'type-description-v1', engineVersion: 'synthetic-test', dataBuild: 1, dataSourceSha256: 'a'.repeat(64),
  typeId, source: 'official-sde:types.description', textFormat: 'eve-markup', description: text,
})
function client(read?: CharacterSkillClient['description']): CharacterSkillClient {
  const unused = async (): Promise<never> => { throw new Error('Inspector must not edit, project SP or evaluate fits') }
  return { description: read, catalog: unused, points: unused, preset: unused, select: unused }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const available = (value: TypeDescription) => ({ status: 'available' as const, value })
function setup() {
  const events: (SkillInspection | null)[] = []
  return { events, inspector: new SkillInspectorController(value => events.push(value)) }
}

describe('skill inspector display-only lifecycle', () => {
  it('publishes heading context and loading synchronously, then retains raw inert official text', async () => {
    const { inspector, events } = setup(), pending = deferred<ReturnType<typeof available>>()
    const read = inspector.show(client(() => pending.promise), 3300, null)
    expect(events).toEqual([{ typeId: 3300, level: null, status: 'loading' }])
    pending.resolve(available(description()))
    await read
    expect(events.at(-1)).toEqual({ typeId: 3300, level: null, status: 'available', description: description().description })
    expect(Object.keys(events.at(-1)!)).toEqual(['typeId', 'level', 'status', 'description'])
  })
  it('reuses one validated description across name/levels without calculating a level total', async () => {
    const { inspector, events } = setup(); let calls = 0
    const source = description(), reader = client(async () => { calls++; return available(source) })
    await inspector.show(reader, 3300, null)
    source.description!.en = 'mutated source'
    inspector.hide()
    for (const level of [1, 2, 3, 4, 5]) await inspector.show(reader, 3300, level)
    expect(calls).toBe(1)
    expect(events.at(-1)).toEqual({ typeId: 3300, level: 5, status: 'available', description: description().description })
  })
  it('deduplicates pending reads while publishing only the current level context', async () => {
    const { inspector, events } = setup(), pending = deferred<ReturnType<typeof available>>(); let calls = 0
    const reader = client(() => { calls++; return pending.promise })
    const first = inspector.show(reader, 3300, null), second = inspector.show(reader, 3300, 3)
    pending.resolve(available(description())); await Promise.all([first, second])
    expect(calls).toBe(1)
    expect(events.filter(value => value?.status === 'available')).toEqual([
      { typeId: 3300, level: 3, status: 'available', description: description().description },
    ])
  })
  it('cancels late completion after leave/blur/scroll/hash or view destruction', async () => {
    const { inspector, events } = setup(), pending = deferred<ReturnType<typeof available>>()
    const read = inspector.show(client(() => pending.promise), 3300, 3)
    inspector.hide(); pending.resolve(available(description())); await read
    expect(events).toEqual([{ typeId: 3300, level: 3, status: 'loading' }, null])
  })
  it('suppresses out-of-order type results and isolates caches across replaced clients', async () => {
    const { inspector, events } = setup(), slow = deferred<ReturnType<typeof available>>()
    const old = client(() => slow.promise), current = client(async id => available(description(id, { en: 'new connection' })))
    const pending = inspector.show(old, 3300, 1)
    await inspector.show(current, 3311, null)
    slow.resolve(available(description())); await pending
    expect(events.at(-1)).toMatchObject({ typeId: 3311, status: 'available', description: { en: 'new connection' } })
    await inspector.show(current, 3300, 5)
    expect(events.at(-1)).toMatchObject({ typeId: 3300, status: 'available', description: { en: 'new connection' } })
  })
  it('does not echo exception text or cache rejected reads; the same entry can retry', async () => {
    const { inspector, events } = setup(); let calls = 0
    const reader = client(async () => { calls++; if (calls === 1) throw new Error('private-path-or-provider-text'); return available(description()) })
    await inspector.show(reader, 3300, 3)
    expect(events.at(-1)).toEqual({ typeId: 3300, level: 3, status: 'error' })
    inspector.hide(); await inspector.show(reader, 3300, null)
    expect(calls).toBe(2); expect(events.at(-1)?.status).toBe('available')
    expect(JSON.stringify(events)).not.toContain('private-path')
  })
  it('keeps absent capability, unavailable result and null source unavailable without invented data', async () => {
    for (const reader of [client(), client(async () => ({ status: 'unavailable', reason: { key: 'characters.skillsUnavailable', params: {} } })),
      client(async () => available(description(3300, null)))]) {
      const { inspector, events } = setup()
      await inspector.show(reader, 3300, 3)
      expect(events.at(-1)).toEqual({ typeId: 3300, level: 3, status: 'unavailable' })
    }
  })
  it('does not permanently cache unavailable/null responses as success', async () => {
    const { inspector, events } = setup(); let calls = 0
    const reader = client(async () => available(description(3300, ++calls === 1 ? null : { en: 'recovered source' })))
    await inspector.show(reader, 3300, null); inspector.hide(); await inspector.show(reader, 3300, 2)
    expect(calls).toBe(2); expect(events.at(-1)).toMatchObject({ status: 'available', description: { en: 'recovered source' } })
  })
  it('handles a throwing optional capability getter as a retryable error, not an unhandled rejection', async () => {
    const { inspector, events } = setup(), reader = client()
    Object.defineProperty(reader, 'description', { configurable: true, get() { throw new Error('isolated denied getter') } })
    await inspector.show(reader, 3300, null)
    expect(events.at(-1)).toEqual({ typeId: 3300, level: null, status: 'error' })
    Object.defineProperty(reader, 'description', { value: async () => available(description()) })
    await inspector.show(reader, 3300, 3)
    expect(events.at(-1)?.status).toBe('available')
  })
  it('rejects malformed and mismatched responses, then admits a corrected retry', async () => {
    for (const bad of [{ ...description(), typeId: 3311 }, { ...description(), textFormat: 'html' },
      { ...description(), description: { en: 5 } }, { ...description(), bonusTotal: 123 }]) {
      const { inspector, events } = setup(); let calls = 0
      const reader = client(async () => available((++calls === 1 ? bad : description()) as TypeDescription))
      await inspector.show(reader, 3300, 3); expect(events.at(-1)?.status).toBe('error')
      inspector.hide(); await inspector.show(reader, 3300, 3)
      expect(calls).toBe(2); expect(events.at(-1)?.status).toBe('available')
    }
  })
  it('retains empty official text and selected-locale/English-only fallback without guessed translation', async () => {
    const { inspector, events } = setup()
    await inspector.show(client(async () => available(description(3300, { en: '', ja: 'source-ja' }))), 3300, null)
    const result = events.at(-1)!
    if (result.status !== 'available') throw new Error('Expected source text')
    expect(officialName(result.description, 'en')).toBe('')
    expect(officialName(result.description, 'ja')).toBe('source-ja')
    expect(officialName(result.description, 'de')).toBe('')
    expect(officialName({ ja: 'source-ja' }, 'en')).toBeUndefined()
  })
  it('rejects invalid identity/level contexts before any read', async () => {
    const { inspector, events } = setup(); let calls = 0
    const reader = client(async () => { calls++; return available(description()) })
    for (const id of [0, -1, 0.5, NaN, 2147483648]) await inspector.show(reader, id, null)
    for (const level of [0, -1, 6, 1.5, NaN]) await inspector.show(reader, 3300, level)
    expect(calls).toBe(0); expect(events.every(value => value === null)).toBe(true)
  })
  it('matches old above-anchor/clamped placement, including narrow/short viewports', () => {
    expect(skillInspectorPosition({ left: 500, top: 600 }, { width: 340, height: 100 }, { width: 1440, height: 900 })).toEqual({ left: 500, top: 490 })
    expect(skillInspectorPosition({ left: 1400, top: 40 }, { width: 340, height: 180 }, { width: 1440, height: 900 })).toEqual({ left: 1090, top: 10 })
    expect(skillInspectorPosition({ left: -20, top: -5 }, { width: 340, height: 600 }, { width: 320, height: 240 })).toEqual({ left: 10, top: 10 })
  })
})
