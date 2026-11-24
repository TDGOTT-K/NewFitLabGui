import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostEngineClient, MockEngineClient } from './client'
import { ALL_FIVE, modulePath } from './types'
import { decodeFitResult, HOST_SCHEMA, type HostBridge, type HostReply } from './host-contract'

describe('engine types', () => {
  it('builds item paths the way NEngine FitInput.Path does', () => {
    expect(modulePath({ rack: 'high', index: 2 })).toBe('high:2')
  })

  it('mock client returns one item per module path', async () => {
    const result = await new MockEngineClient().evaluateFit({
      hullTypeId: 622,
      modules: [{ rack: 'low', index: 0, typeId: 2048, state: 'online' }],
      drones: [], implants: [], boosters: [], skills: ALL_FIVE,
    })
    expect(Object.keys(result.items)).toEqual(['hull', 'low:0'])
    expect(result.stats).toEqual({})
    expect(result.issues[0]?.code).toBe('ENGINE_UNAVAILABLE')
  })
})

const bare = { hullTypeId: 587, modules: [], drones: [], implants: [], boosters: [], skills: ALL_FIVE }
const result = { schemaVersion: HOST_SCHEMA, engineVersion: '0.1.0', dataBuild: 3503375,
  items: { ship: { 48: 162.5 } }, stats: { 'cpu.total': 162.5, 'dps.total': 0 }, issues: [],
  unsupported: ['cap.stability', 'damage.applied', 'fighters'] }
const api = (): HostBridge => ({
  evaluateFit: vi.fn(async (): Promise<HostReply> => ({ ok: true, result })),
  searchCatalog: async () => ({ ok: true, result: {} }), catalogType: async () => ({ ok: true, result: {} }),
  catalogCharges: async () => ({ ok: true, result: {} }),
  engineInfo: async () => ({ ok: true, result: { ...result, dataSourceSha256: 'public-static-data', categories: [] } }),
})

describe('HostEngineClient', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules() })
  it('resends full immutable fits including ordered duplicate cargo; preserves versioned results and absent stats', async () => {
    const bridge = api(), client = new HostEngineClient(bridge)
    const fit = { ...bare, cargo: [{ typeId: 178, quantity: 2 }, { typeId: 178, quantity: 1 }] }
    expect(await client.evaluateFit(fit)).toBe(result)
    expect(bridge.evaluateFit).toHaveBeenCalledWith({ ...fit, schemaVersion: HOST_SCHEMA, includeStatInfo: true })
    const sent = vi.mocked(bridge.evaluateFit).mock.calls[0]![0]
    expect(sent.cargo).not.toBe(fit.cargo)
    expect(result.stats).not.toHaveProperty('cap.stability')
    expect(result.stats['dps.total']).toBe(0)
    expect((await client.info()).engineVersion).toBe(result.engineVersion)
    await client.evaluateFit(bare)
    expect(bridge.evaluateFit).toHaveBeenLastCalledWith({ ...bare, schemaVersion: HOST_SCHEMA, includeStatInfo: true })
  })
  it('keeps fitting issues in results, but rejects transport faults with their code/message/data', async () => {
    const bridge = api(), client = new HostEngineClient(bridge)
    const issue = { severity: 'error', code: 'MODULE_RACK_MISMATCH', path: 'low:0', message: 'Wrong rack.' }
    bridge.evaluateFit = async () => ({ ok: true, result: { ...result, issues: [issue] } })
    expect((await client.evaluateFit(bare)).issues).toEqual([issue])
    bridge.evaluateFit = async () => ({ ok: false, error: { code: -32602, message: 'Unknown typeId.', data: { typeId: -1 } } })
    await expect(client.evaluateFit(bare)).rejects.toMatchObject({ code: -32602, message: 'Unknown typeId.', data: { typeId: -1 } })
  })
  it.each([
    { ...result, schemaVersion: 'fit-eval-v2' }, { ...result, engineVersion: undefined },
    { ...result, dataBuild: '3503375' }, { ...result, items: { ship: { nope: 1 } } },
    { ...result, stats: { 'cpu.total': Number.NaN } }, { ...result, stats: { 'cap.stability': 0 } },
    { ...result, unsupported: undefined }, { ...result, issues: [{ severity: 'fatal' }] },
  ])('rejects malformed/version-mismatched results without manufacturing values', response => {
    expect(() => decodeFitResult(response)).toThrowError(/invalid fit-eval-v1/)
  })
  it('uses the real preload bridge in development and production instead of the mock', async () => {
    for (const dev of [true, false]) {
      vi.stubEnv('DEV', dev); vi.stubGlobal('window', { fitlabEngine: api() }); vi.resetModules()
      const { defaultEngineClient } = await import('./client')
      expect(await defaultEngineClient.evaluateFit(bare)).toEqual(result)
    }
  })
  it('rejects malformed IPC envelopes', async () => {
    const bridge = api()
    bridge.evaluateFit = async () => ({ ok: 'yes', result } as unknown as HostReply)
    await expect(new HostEngineClient(bridge).evaluateFit(bare)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
})
