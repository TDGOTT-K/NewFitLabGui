import { describe, expect, it } from 'vitest'
import { MockEngineClient } from './client'
import { ALL_FIVE, modulePath } from './types'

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
