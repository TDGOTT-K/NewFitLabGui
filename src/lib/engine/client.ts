import type { FitInput, FitResult } from './types'

/** Everything the UI asks of the engine. Views depend on this interface, never on a transport. */
export interface EngineClient {
  evaluateFit(input: FitInput): Promise<FitResult>
}

/** Placeholder until the NewFitlab Host exposes a JSON fit-evaluation endpoint. */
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

export const defaultEngineClient: EngineClient = import.meta.env.DEV
  ? new MockEngineClient()
  : new UnavailableEngineClient()
