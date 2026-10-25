import type { CombatSource } from './types'

// An empty, explicitly unavailable DEV source, never simulated engine output or golden numbers.
export function createMockCombatSource(): CombatSource {
  if (!import.meta.env.DEV) throw new Error('Combat mock is development-only.')
  const unavailable = async (): Promise<never> => { throw new Error('DEV MOCK — combat data unavailable; not engine output.') }
  return {
    mode: 'mock', label: 'DEV MOCK — not engine output',
    status: async () => ({ sourceId: 'dev-mock', mode: 'mock', label: 'DEV MOCK — not engine output',
      tick: 0, revision: null, recordBytes: null, recordBudgetBytes: null, stopped: true, pending: null }),
    manifest: unavailable, frame: async () => null, record: async () => null, entity: async () => null,
    close: async () => {},
  }
}
