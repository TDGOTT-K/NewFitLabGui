import { describe, expect, it, vi } from 'vitest'
import type { FitInput, FitResult } from '../engine/types'
import { from64 } from './binary'
import { decodeFitCodes } from './codec'
import codes from './fixtures.json'
import { checkImageSize, imageTransport } from './image-scan'
import { previewImage } from './image-preview'

const pilot = () => ({ id: 'local', name: 'Local pilot', folder: '', profile: { defaultLevel: 1, levels: { 3300: 3, 3301: 0 } } })
const catalog = {
  source: 'engine' as const,
  type: async (typeId: number) => ({ status: 'available' as const, value: { typeId, name: String(typeId), englishName: String(typeId), groupId: 1, path: [] } }),
}
const report: FitResult = {
  schemaVersion: 'fit-eval-v1', items: {}, stats: { 'dps.total': 1 },
  issues: [{ severity: 'error', path: null, code: 'TEST', message: 'Synthetic fitting issue' }],
}

describe('local QR admission', () => {
  it('admits both exact limits; rejects a single extra byte or pixel before scanning', () => {
    const max = 25 * 1024 * 1024
    expect(() => checkImageSize(max, 10000, 5000)).not.toThrow()
    expect(() => checkImageSize(max + 1)).toThrow('imageImport.bytes')
    expect(() => checkImageSize(1, 50000001, 1)).toThrow('imageImport.pixels')
  })
  it('ignores informational QR text and keeps the binary transports byte-exact', () => {
    expect(imageTransport({ data: 'https://example.invalid/', binaryData: [] })).toBeUndefined()
    expect(imageTransport({ data: codes.evfl1[0]!, binaryData: [] })).toBe(codes.evfl1[0])
    for (const text of [...codes.evf2, ...codes.evf3, ...codes.evf4]) {
      expect(imageTransport({ data: '', binaryData: [...from64(text.slice(5))] })).toBe(text)
    }
  })
  it('refuses source-bound or unsupported fits before catalog lookup or calculation', async () => {
    const type = vi.fn(catalog.type), evaluateFit = vi.fn(async () => report)
    for (const input of [codes.evf4, codes.extended3]) {
      const preview = await previewImage(await decodeFitCodes(input), pilot(), { ...catalog, type }, { evaluateFit }, () => true)
      expect(preview?.status.key).toMatch(/^share\.limit/)
      expect(preview?.candidate).toBeUndefined()
    }
    expect(type).not.toHaveBeenCalled()
    expect(evaluateFit).not.toHaveBeenCalled()
  })
  it('snapshots both sides before lookup, retaining issues and the exact portable data', async () => {
    const source = await decodeFitCodes(codes.evf2), local = pilot()
    const original = structuredClone(source), recipient = structuredClone(local)
    const task = previewImage(source, local, catalog, {
      async evaluateFit(input: FitInput) {
        expect(input.skills).toEqual(recipient.profile)
        input.skills.levels[3300] = 5
        return report
      },
    }, () => true)
    local.profile.levels[3300] = 0; local.name = 'Changed'
    source.tags.length = 0; source.slots.length = 0
    const preview = await task
    expect(preview?.report?.issues).toEqual(report.issues)
    expect(preview?.candidate?.share).toEqual(original)
    expect(preview?.candidate?.request.skills).toEqual(recipient.profile)
    expect(preview?.candidate?.characterName).toBe(recipient.name)
    expect(preview?.candidate?.id).toMatch(/^personal-/)
  })
  it('cannot publish an unavailable, rejected or retired calculation', async () => {
    const source = await decodeFitCodes(codes.evf2)
    let current = true
    const run = (evaluateFit: () => Promise<FitResult>) => previewImage(source, pilot(), catalog, { evaluateFit }, () => current)
    const failed = await run(async () => { throw new Error('untrusted runtime text') })
    expect(failed?.status.key).toBe('inspector.evaluationFailed')
    expect(failed?.candidate).toBeUndefined()
    const unavailable = await run(async () => ({ ...report, stats: {} }))
    expect(unavailable?.candidate).toBeUndefined()
    expect(await run(async () => { current = false; return report })).toBeUndefined()
  })
})
