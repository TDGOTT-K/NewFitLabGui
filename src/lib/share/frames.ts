import type { Message } from '../i18n/keyed/messages'
import { ShareError } from './diagnostics'
import { Reader, Writer, digest, from64, hex, inflate, invalid, to64 } from './binary'

export function crc32c(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0) }
  return (crc ^ 0xffffffff) >>> 0
}
interface Part { format: 'EVFL1' | 'EVF2' | 'EVF3' | 'EVF4'; hash: string; index: number; total: number; data: Uint8Array | string; codec: number }
function v4(bytes: Uint8Array, plan = false): Part {
  if (bytes.length < 8 || bytes.length > 24000 || new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(bytes.length - 4, true) !== crc32c(bytes.subarray(0, -4))) throw new ShareError({ key: 'share.errorChecksum', params: {} } satisfies Message)
  const r = new Reader(bytes.subarray(0, -4)), magic = r.bits(8), second = r.bits(8), control = r.bits(8)
  if (second !== 0xf1 || (control & 7) !== 4 || (control & 0xc0)) throw new ShareError({ key: 'share.errorVersion', params: {} } satisfies Message)
  if (plan && !(control & 8)) throw new ShareError({ key: 'planShare.wrongKind', params: {} } satisfies Message)
  if (!plan && (control & 8)) throw new ShareError({ key: 'share.errorKind', params: {} } satisfies Message)
  if (magic === 0x4b) {
    const codec = control >> 4; if (codec > 1) invalid()
    const data = r.raw(r.u(200000)); r.end()
    return { format: 'EVF4', hash: to64(bytes), index: 1, total: 1, codec, data }
  }
  if (magic !== 0x4c || control >> 4) invalid()
  const hash = hex(r.raw(32)), total = r.u(24), index = r.u(total), data = r.raw(r.u(1200))
  if (total < 2 || index < 1 || !data.length) invalid()
  r.end(); return { format: 'EVF4', hash, total, index, data, codec: 0 }
}
function parse(code: string): Part {
  if (code.startsWith('EVF4:')) return v4(from64(code.slice(5)))
  if (code.startsWith('EVFB:')) {
    if (code.length > 1000) invalid()
    const b = from64(code.slice(5))
    if (b.length < 40 || b.length > 639 || b[0] !== 69 || b[1] !== 86 || b[2] !== 70 || (b[3] !== 50 && b[3] !== 51) || b[4]! > 1 || b[5]! < 1 || b[5]! > b[6]! || b[6]! > 16) invalid()
    return { format: b[3] === 50 ? 'EVF2' : 'EVF3', codec: b[4]!, index: b[5]!, total: b[6]!, hash: hex(b.slice(7, 39)), data: b.slice(39) }
  }
  const m = /^EVFL1:([a-f0-9]{64}):(\d{1,2}):(\d{1,2}):([A-Za-z0-9+/=]{1,950})$/.exec(code)
  if (!m || +m[2]! < 1 || +m[2]! > +m[3]! || +m[3]! > 16) return invalid()
  return { format: 'EVFL1', hash: m[1]!, index: +m[2]!, total: +m[3]!, data: m[4]!, codec: 1 }
}
export function splitCodes(text: string): string[] {
  if (text.length > 60000) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
  return text.trim().split(/\s+/).filter(Boolean)
}
export async function decodeFrames(codes: readonly string[]): Promise<{ format: Part['format']; raw: Uint8Array }> {
  if (!codes.length || codes.length > 48 || codes.some(code => typeof code !== 'string' || code.length > 34005)) invalid()
  if (codes.reduce((n, code) => n + code.length, 0) > 60000) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
  return assemble([...new Set(codes)].map(parse), false)
}

/** Only transport integrity. Kind 1 still needs its own document and source admission. */
export async function inspectPlanFrames(codes: readonly string[]) {
  const unique = [...new Set(codes)]
  if (!unique.length) return invalid()
  if (unique.length > 48 || unique.reduce((n, code) => n + code.length, 0) > 60000)
    throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
  if (unique.some(code => code.startsWith('FPLAN1:'))) {
    if (!unique.every(code => code.startsWith('FPLAN1:'))) throw new ShareError({ key: 'share.errorMixed', params: {} } satisfies Message)
    throw new ShareError({ key: 'planShare.legacy', params: {} } satisfies Message)
  }
  const parts = unique.map(code => {
    if (!code.startsWith('EVF4:')) throw new ShareError({ key: 'planShare.wrongKind', params: {} } satisfies Message)
    return v4(from64(code.slice(5)), true)
  })
  const total = parts[0]!.total, count = new Set(parts.map(part => part.index)).size
  try {
    await assemble(parts, true)
  } catch (error) {
    if (!(error instanceof ShareError && error.diagnostic.key === 'share.errorIncomplete')) throw error
  }
  return { count, total }
}

async function assemble(parts: Part[], plan: boolean) {
  const first = parts[0]!
  if (parts.some(p => p.format !== first.format || p.hash !== first.hash || p.total !== first.total || p.codec !== first.codec)) throw new ShareError({ key: 'share.errorMixed', params: {} } satisfies Message)
  const map = new Map<number, Part['data']>()
  for (const p of parts) {
    if (map.has(p.index) && JSON.stringify(map.get(p.index)) !== JSON.stringify(p.data)) throw new ShareError({ key: 'share.errorConflict', params: {} } satisfies Message)
    map.set(p.index, p.data)
  }
  if (map.size !== first.total) throw new ShareError({ key: 'share.errorIncomplete', params: {} } satisfies Message)
  let bytes: Uint8Array
  if (first.format === 'EVFL1') bytes = from64(Array.from({ length: first.total }, (_, i) => map.get(i + 1) as string).join(''))
  else {
    const chunks = Array.from({ length: first.total }, (_, i) => map.get(i + 1) as Uint8Array), n = chunks.reduce((n, b) => n + b.length, 0)
    if (n > 24000) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message)
    bytes = new Uint8Array(n); let at = 0
    for (const b of chunks) { bytes.set(b, at); at += b.length }
  }
  if (first.format === 'EVF4') {
    const packet = first.total === 1 ? first : await (async () => {
      if (await digest(bytes) !== first.hash) throw new ShareError({ key: 'share.errorChecksum', params: {} } satisfies Message)
      const p = v4(bytes, plan); if (p.total !== 1) invalid(); return p
    })()
    const data = packet.data as Uint8Array
    if (!packet.codec) return { format: first.format, raw: data }
    const r = new Reader(data), length = r.u(200000); r.align()
    const raw = await inflate(data.subarray(r.at / 8), 'deflate-raw', length)
    if (raw.length !== length) throw new ShareError({ key: 'share.errorLength', params: {} } satisfies Message)
    return { format: first.format, raw }
  }
  if (bytes.length > 24000 || await digest(bytes) !== first.hash) throw new ShareError({ key: 'share.errorChecksum', params: {} } satisfies Message)
  return { format: first.format, raw: first.codec ? await inflate(bytes, 'gzip') : bytes }
}
/** Explicit EVF2, uncompressed binary framing. Never invoked as a fallback. */
export async function encodeV2Frames(raw: Uint8Array): Promise<string[]> {
  const total = Math.ceil(raw.length / 600)
  if (!total || total > 16) throw new ShareError({ key: 'share.errorV2TooLarge', params: {} } satisfies Message)
  const hash = Uint8Array.from((await digest(raw)).match(/../g)!, x => parseInt(x, 16))
  return Array.from({ length: total }, (_, i) => {
    const w = new Writer(); w.raw(Uint8Array.of(69, 86, 70, 50, 0, i + 1, total)); w.raw(hash); w.raw(raw.slice(i * 600, (i + 1) * 600))
    return 'EVFB:' + to64(w.end())
  })
}
