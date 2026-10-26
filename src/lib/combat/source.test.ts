import { afterEach, describe, expect, it, vi } from 'vitest'
import { CombatClientError, createDevelopmentCombatMock, DesktopCombatSource, openCombatReplay } from './source'
import type { CombatBridge, SourceStatus } from './types'

afterEach(() => vi.unstubAllEnvs())
describe('renderer-facing combat sources', () => {
  it.each(['live', 'replay'] as const)('uses identical tick read operations for %s with no Node access', async mode => {
    const status: SourceStatus = { sourceId: 'opaque-id', mode, label: mode, tick: 2, revision: mode === 'live' ? 1 : null,
      stopped: mode === 'replay', recordBytes: null, recordBudgetBytes: null, pending: null }
    const invoke = vi.fn(async () => ({ ok: true as const, result: null }))
    const bridge = { frame: invoke, record: invoke, entity: invoke, close: invoke } as unknown as CombatBridge
    const source = new DesktopCombatSource(bridge, status)
    expect(source.mode).toBe(mode)
    expect(await source.frame(2)).toBeNull(); expect(invoke).toHaveBeenLastCalledWith('opaque-id', 2)
    expect(await source.record(2)).toBeNull(); expect(invoke).toHaveBeenLastCalledWith('opaque-id', 2)
    expect(await source.entity('spawned', 2)).toBeNull(); expect(invoke).toHaveBeenLastCalledWith('opaque-id', 'spawned', 2)
    await source.close(); expect(invoke).toHaveBeenLastCalledWith('opaque-id')
  })
  it('preserves errors instead of falling back to a mock or invented data', async () => {
    const bridge = { openReplay: async () => ({ ok: false, error: { code: 'REPLAY_INVALID', message: 'Cannot read combat replay.' } }) } as CombatBridge
    await expect(openCombatReplay(bridge)).rejects.toBeInstanceOf(CombatClientError)
    expect(await openCombatReplay({ openReplay: async () => ({ ok: true, result: null }) } as CombatBridge)).toBeNull()
  })
  it('labels a DEV mock as mock and excludes it in production, without golden engine numbers', async () => {
    vi.stubEnv('DEV', true)
    const source = await createDevelopmentCombatMock()
    expect(source.mode).toBe('mock'); expect(source.label).toContain('DEV MOCK')
    expect(source.label).toContain('not engine output')
    expect(await source.frame(0)).toBeNull(); expect(await source.record(0)).toBeNull()
    await expect(source.manifest()).rejects.toThrow('unavailable')
    vi.stubEnv('DEV', false)
    await expect(createDevelopmentCombatMock()).rejects.toThrow('development-only')
  })
})
