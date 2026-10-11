import type { FitInput, FitResult } from './types'
import { decodeEngineInfo, decodeFitResult, desktopHost, HOST_SCHEMA, unwrapHost, type HostBridge } from './host-contract'

/** Everything the UI asks of the engine. Views depend on this interface, never on a transport. */
export interface EngineClient {
  evaluateFit(input: FitInput): Promise<FitResult>
}

/** Development-only unavailable fixture; never a live calculation. */
export class MockEngineClient implements EngineClient {
  async evaluateFit(input: FitInput): Promise<FitResult> {
    const items: FitResult['items'] = { hull: {} }
    for (const m of input.modules) items[`${m.rack}:${m.index}`] = {}
    return { items, stats: {}, issues: [{
      severity: 'warning', code: 'ENGINE_UNAVAILABLE', path: null,
      message: '演示模式：尚未接入计算引擎',
    }] }
  }
}

/** A disconnected production client never substitutes a development calculation. */
export class UnavailableEngineClient implements EngineClient {
  async evaluateFit(_input: FitInput): Promise<FitResult> {
    return { items: {}, stats: {}, issues: [{
      severity: 'warning', code: 'ENGINE_UNAVAILABLE', path: null,
      message: '尚未接入计算引擎',
    }] }
  }
}

export class HostEngineClient implements EngineClient {
  constructor(private bridge: HostBridge) {}
  async evaluateFit(input: FitInput) {
    return decodeFitResult(unwrapHost(await this.bridge.evaluateFit({ ...structuredClone(input), schemaVersion: HOST_SCHEMA })))
  }
  async info() { return decodeEngineInfo(unwrapHost(await this.bridge.engineInfo())) }
}

const host = desktopHost()
export const defaultEngineClient: EngineClient = host ? new HostEngineClient(host) : import.meta.env.DEV
  ? new MockEngineClient()
  : new UnavailableEngineClient()
