import { describe, expect, it, vi } from 'vitest'
import fixture from '../../../reference/fixture.json'
import type { FitCopy } from '../library/clipboard.svelte'
import { engineInput } from '../workbench/fitting'
import { decodeFitCodes, fittingFromShare } from './codec'
import codes from './fixtures.json'
import { imageFields, imageFilename, prepareImage } from './image'

function sample(): FitCopy {
  return {
    ...fixture.fits[0]!, characterId: 'local-id', characterName: 'private-pilot',
    notes: 'private-notes', request: {
      schemaVersion: 'fit-eval-v1', hullTypeId: 587, modules: [], drones: [], implants: [], boosters: [],
      skills: { defaultLevel: 5, levels: { 3300: 0 } },
      cargo: [{ typeId: 34, quantity: 1 }, { typeId: 34, quantity: 2 }],
    },
  }
}

describe('image export is not a text export', () => {
  it('projects only the portable fields, retaining duplicate cargo even without a visible inventory', () => {
    const fit = sample(), before = structuredClone(fit)
    const basic = { name: fit.name, tags: fit.tags, hullTypeId: 587, slots: [], drones: [],
      cargo: [{ typeId: 34, count: 1 }, { typeId: 34, count: 2 }] }
    expect(imageFields(fit, false)).toStrictEqual(basic)
    expect(imageFields(fit, true)).toStrictEqual({ ...basic, notes: fit.notes })
    expect(fit).toStrictEqual(before)
  })

  it('keeps imported empty slots but refuses stale equipment, undeclared cargo and unbound input', async () => {
    const fit = sample(), share = await decodeFitCodes(codes.evf2)
    fit.share = share
    fit.request = { ...engineInput(fittingFromShare(share)), schemaVersion: 'fit-eval-v1' }
    expect(imageFields(fit, false)?.slots).toEqual(share.slots)
    expect(imageFields(fit, false)).not.toHaveProperty('pilot')
    fit.request.hullTypeId++
    expect(imageFields(fit, true)).toBeNull()
    fit.request.cargo = null
    delete fit.share
    expect(imageFields(fit, false)).toBeNull()
    const evaluateFit = vi.fn()
    fit.share = await decodeFitCodes(codes.extended3)
    await expect(prepareImage(fit, { evaluateFit })).resolves.toMatchObject({ key: 'share.limitUnsupported' })
    expect(evaluateFit).not.toHaveBeenCalled()
  })

  it('does not grant image admission on the strength of a basic calculation', async () => {
    const fit = sample(), before = structuredClone(fit)
    const evaluateFit = vi.fn(async () => ({
      schemaVersion: 'fit-eval-v1' as const, engineVersion: '0.1.0', dataBuild: 3503375,
      items: { hull: {} }, stats: {}, issues: [], unsupported: [],
    }))
    await expect(prepareImage(fit, { evaluateFit })).resolves.toMatchObject({ key: 'shareImage.unavailable' })
    expect(evaluateFit).toHaveBeenCalledWith(expect.objectContaining({ skills: before.request.skills, cargo: before.request.cargo }))
    expect(fit).toStrictEqual(before)
  })

  it('bounds the opaque file name without splitting Unicode or exporting path components', () => {
    expect(imageFilename('CON')).toBe('_CON.png')
    expect(imageFilename('../x:y?')).toBe('.._x_y_.png')
    expect(imageFilename('🚀'.repeat(90))).toBe('🚀'.repeat(80) + '.png')
  })
})
