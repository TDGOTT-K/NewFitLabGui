import { describe, expect, it, vi } from 'vitest'
import { to64 } from './binary'
import { crc32c, decodeFrames, inspectPlanFrames } from './frames'
import { parsePlanText, readPlanFiles } from './plan-import'

function packet(bytes: number[]) {
  const data = Uint8Array.from([...bytes, 0, 0, 0, 0])
  new DataView(data.buffer).setUint32(bytes.length, crc32c(data.subarray(0, -4)), true)
  return 'EVF4:' + to64(data)
}

describe('plan transport preflight, without any Host admission', () => {
  it('requires the exact transport header and bounds JS strings separately from file bytes', async () => {
    for (const prefix of ['', 'FITLAB-PLAN/1\n', 'FITLAB-PLAN/4 ', 'FITLAB-PLAN/4\r']) {
      expect(() => parsePlanText(prefix + '{}')).toThrow('planShare.header')
    }
    expect(() => parsePlanText('FITLAB-PLAN/4\n[]')).toThrow('share.errorStructure')
    expect(() => parsePlanText('FITLAB-PLAN/4\n{')).toThrow('share.errorStructure')
    expect(parsePlanText('FITLAB-PLAN/4\r\n{}')).toEqual({})
    const input = 'FITLAB-PLAN/4\n{"label":"漢"}'.padEnd(250000)
    expect(parsePlanText(input)).toEqual({ label: '漢' })
    expect(() => parsePlanText(input + ' ')).toThrow('share.errorTooLarge')
    const text = vi.fn(async () => input)
    const file = { type: 'text/plain', size: new TextEncoder().encode(input).length, text } as unknown as File
    await expect(readPlanFiles([file], [], () => true)).rejects.toThrow('share.errorTooLarge')
    await expect(readPlanFiles(Array(25).fill(file), [], () => true)).rejects.toThrow('planShare.batch')
    await expect(readPlanFiles([file], [], () => false)).resolves.toBeUndefined()
    expect(text).not.toHaveBeenCalled()
  })

  it('keeps plan and fitting packets distinct, even with valid checksums', async () => {
    const plan = packet([0x4b, 0xf1, 12, 1, 42])
    const fitting = packet([0x4b, 0xf1, 4, 1, 42])
    await expect(inspectPlanFrames([plan])).resolves.toEqual({ count: 1, total: 1 })
    await expect(decodeFrames([plan])).rejects.toThrow('share.errorKind')
    await expect(inspectPlanFrames([fitting])).rejects.toThrow('planShare.wrongKind')
    await expect(inspectPlanFrames(['FPLAN1:unsupported'])).rejects.toThrow('planShare.legacy')
  })

  it('counts distinct pieces, rejects conflicting or mixed pieces, and checks the assembled hash', async () => {
    const part = (index: number, byte: number, hash = 1) =>
      packet([0x4c, 0xf1, 12, ...Array(32).fill(hash), 2, index, 1, byte])
    const first = part(1, 42)
    await expect(inspectPlanFrames([first, first])).resolves.toEqual({ count: 1, total: 2 })
    await expect(inspectPlanFrames([first, part(1, 43)])).rejects.toThrow('share.errorConflict')
    await expect(inspectPlanFrames([first, part(2, 43, 2)])).rejects.toThrow('share.errorMixed')
    await expect(inspectPlanFrames([part(2, 43), first])).rejects.toThrow('share.errorChecksum')
  })
})
