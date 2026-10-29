import type { CharacterSkillClient } from './adapter'
import { decodeTypeDescription } from '../engine/catalog-decode'

export interface SkillContext { typeId: number; level: number | null }
export type SkillInspection = SkillContext & (
  { status: 'loading' | 'unavailable' | 'error' } |
  { status: 'available'; description: Record<string, string> }
)
type Reading = Omit<Extract<SkillInspection, { status: 'available' }>, keyof SkillContext> |
  { status: 'unavailable' | 'error' }

/** A view-owned lifetime. Cache only validated source text, keyed by client AND type.
 * Host stdio cannot abort an in-flight read; cancellation invalidates publication instead. */
export class SkillInspectorController {
  private generation = 0
  private cache = new WeakMap<CharacterSkillClient, Map<number, Promise<Reading>>>()
  constructor(private publish: (value: SkillInspection | null) => void) {}

  hide() { this.generation++; this.publish(null) }

  async show(client: CharacterSkillClient, typeId: number, level: number | null) {
    const generation = ++this.generation
    const context = { typeId, level }
    if (!Number.isSafeInteger(typeId) || typeId <= 0 || typeId > 2147483647 ||
      level !== null && (!Number.isInteger(level) || level < 1 || level > 5)) {
      this.publish(null); return
    }
    this.publish({ ...context, status: 'loading' })
    let cache = this.cache.get(client)
    if (!cache) { cache = new Map(); this.cache.set(client, cache) }
    let pending = cache.get(typeId)
    if (!pending) {
      pending = this.read(client, typeId)
      cache.set(typeId, pending)
      const request = pending
      void pending.then(value => {
        if (value.status !== 'available' && cache.get(typeId) === request) cache.delete(typeId)
      })
    }
    const result = await pending
    if (generation === this.generation) this.publish({ ...context, ...result })
  }

  private async read(client: CharacterSkillClient, typeId: number): Promise<Reading> {
    try {
      if (!client.description) return { status: 'unavailable' }
      const result = await client.description(typeId)
      if (result.status !== 'available') return { status: 'unavailable' }
      const value = decodeTypeDescription(result.value)
      if (value.typeId !== typeId) return { status: 'error' }
      return value.description === null ? { status: 'unavailable' }
        : { status: 'available', description: { ...value.description } }
    } catch {
      // Do not retain/echo arbitrary Host, process or exception text.
      return { status: 'error' }
    }
  }
}

/** Same 10px viewport clearance and above-anchor placement as public skill-hover.js. */
export function skillInspectorPosition(anchor: { left: number; top: number },
  tooltip: { width: number; height: number }, viewport: { width: number; height: number }) {
  return {
    left: Math.max(10, Math.min(anchor.left, viewport.width - tooltip.width - 10)),
    top: Math.max(10, Math.min(anchor.top - tooltip.height - 10, viewport.height - tooltip.height - 10)),
  }
}
