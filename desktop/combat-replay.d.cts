import type { EntityInfo, Frame, Manifest, TickRecord } from '../src/lib/combat/types'
export class ReplayStore {
  constructor(manifest: Manifest)
  readonly manifest: Manifest
  readonly tick: number
  append(frame: Frame, record: TickRecord | null): void
  frame(tick: number): Frame | null
  record(tick: number): TickRecord | null
  entity(id: string, tick: number): EntityInfo | null
}
export function readReplay(path: string, options?: { maxBytes?: number; maxLineBytes?: number }): Promise<ReplayStore>
