import type { Message } from '../i18n/keyed/messages'
import { ShareError } from './diagnostics'
/** Frozen share wire primitives; no engine rules or legacy state transport. */
export const invalid = (): never => { throw new ShareError({ key: 'share.errorStructure', params: {} } satisfies Message) }
export function uint(value: unknown, max = 0xffffffff): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) return invalid()
  return value
}
export class Reader {
  at = 0
  readonly bytes: Uint8Array
  private readonly canonical: boolean
  constructor(bytes: Uint8Array, canonical = true) {
    this.bytes = bytes
    this.canonical = canonical
    if (bytes.length > 200000) invalid()
  }
  bits(n: number): number {
    if (this.at + n > this.bytes.length * 8) throw new ShareError({ key: 'share.errorTruncated', params: {} } satisfies Message)
    let value = 0
    for (let i = 0; i < n; i++) { const at = this.at++; value += ((this.bytes[at >> 3]! >> (at % 8)) & 1) * 2 ** i }
    return value
  }
  u(max = 0xffffffff): number {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const b = this.bits(8); value += (b & 127) * 2 ** (7 * i)
      if (value > max) invalid()
      if (!(b & 128)) { if (this.canonical && i && b === 0) invalid(); return value }
    }
    return invalid()
  }
  raw(n: number): Uint8Array {
    uint(n, 200000)
    if (this.at + n * 8 > this.bytes.length * 8) throw new ShareError({ key: 'share.errorTruncated', params: {} } satisfies Message)
    return Uint8Array.from({ length: n }, () => this.bits(8))
  }
  text(max: number): string {
    const value = new TextDecoder('utf-8', { fatal: true }).decode(this.raw(this.u(max * 4)))
    if (value.length > max) invalid()
    return value
  }
  num(): number {
    const mode = this.bits(2)
    if (mode === 0) return this.u()
    if (mode === 1) { const v = this.u(); return v % 2 ? -(v + 1) / 2 : v / 2 }
    if (mode !== 2) return invalid()
    const b = this.raw(8), v = new DataView(b.buffer).getFloat64(0, true)
    if (!Number.isFinite(v)) invalid()
    return v
  }
  align() { while (this.at % 8) if (this.bits(1) !== 0) invalid() }
  end() { this.align(); if (this.at !== this.bytes.length * 8) throw new ShareError({ key: 'share.errorTrailing', params: {} } satisfies Message) }
}
export class Writer {
  private bytes: number[] = []
  u(value: number) {
    uint(value)
    do { const b = value % 128; value = Math.floor(value / 128); this.bytes.push(b + (value ? 128 : 0)) } while (value)
  }
  raw(bytes: Uint8Array) { this.bytes.push(...bytes) }
  text(value: string, max: number) {
    if (typeof value !== 'string' || value.length > max) invalid()
    const bytes = new TextEncoder().encode(value)
    if (new TextDecoder('utf-8', { fatal: true }).decode(bytes) !== value) invalid()
    this.u(bytes.length); this.raw(bytes)
  }
  end() { return Uint8Array.from(this.bytes) }
}
export const to64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b))
export function from64(value: string): Uint8Array {
  if (value.length > 34000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) invalid()
  return Uint8Array.from(atob(value), c => c.charCodeAt(0))
}
export const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('')
export const digest = async (b: Uint8Array): Promise<string> => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b)))
export async function inflate(bytes: Uint8Array, format: CompressionFormat, limit = 200000): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader()
  const chunks: Uint8Array[] = []; let n = 0
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > limit) throw new ShareError({ key: 'share.errorTooLarge', params: {} } satisfies Message); chunks.push(value) }
  } finally { await reader.cancel() }
  const result = new Uint8Array(n); let at = 0
  for (const b of chunks) { result.set(b, at); at += b.length }
  return result
}
