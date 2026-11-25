import { describe, expect, it } from 'vitest'
import { clampWorkspaceSize, PLAN_WORKSPACE_SIZE_KEY, readWorkspaceSize, workspaceSizeBounds, writeWorkspaceSize } from './workspace-size'

describe('plan workspace size preferences', () => {
  it('restores each admitted dimension independently', () => {
    expect(readWorkspaceSize({ getItem: () => '{"width":310,"height":0}' })).toEqual({ width: 310, height: 205 })
    expect(readWorkspaceSize({ getItem: () => '{"width":1e3080,"height":160.5}' })).toEqual({ width: 260, height: 160.5 })
    expect(readWorkspaceSize({ getItem: () => '{"width":"310","height":-10}' })).toEqual({ width: 260, height: 205 })
  })

  it('tolerates absent, corrupt and inaccessible storage and writes only its own key', () => {
    for (const getItem of [() => null, () => '{', () => { throw new Error('unavailable') }]) {
      expect(readWorkspaceSize({ getItem })).toEqual({ width: 260, height: 205 })
    }
    const setItem = (key: string, value: string) => {
      expect(key).toBe(PLAN_WORKSPACE_SIZE_KEY)
      expect(value).toBe('{"width":280,"height":220}')
    }
    const preferred = { width: 280, height: 220 }
    writeWorkspaceSize({ setItem }, preferred)
    expect(() => writeWorkspaceSize({ setItem: () => { throw new Error('quota') } }, preferred)).not.toThrow()
    expect(preferred).toEqual({ width: 280, height: 220 })
  })

  it('ignores zero-size measurements and only clamps the displayed value', () => {
    expect(workspaceSizeBounds(0, 500, 50)).toBeNull()
    expect(workspaceSizeBounds(500, 0, 50)).toBeNull()
    const small = workspaceSizeBounds(420, 360, 54)!
    expect(small).toEqual({ width: { min: 160, max: 160 }, height: { min: 100, max: 100 } })
    const large = workspaceSizeBounds(900, 560, 55)!
    expect(clampWorkspaceSize(625, large.width)).toBe(600)
    expect(clampWorkspaceSize(205, large.height)).toBe(205)
  })
})
