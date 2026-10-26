import type { ApplyInput, CombatBridge, CombatReply, CombatSource, SourceStatus } from './types'

export class CombatClientError extends Error {
  constructor(public readonly fault: Extract<CombatReply<never>, { ok: false }>['error']) {
    super(fault.message); this.name = 'CombatClientError'
  }
}
export function unwrapCombat<T>(reply: CombatReply<T>): T {
  if (!reply.ok) throw new CombatClientError(reply.error)
  return reply.result
}
/** Both live and file sources use exactly these reads; no renderer filesystem or Host transport. */
export class DesktopCombatSource implements CombatSource {
  readonly mode: 'live' | 'replay'
  readonly label: string
  readonly sourceId: string
  constructor(private readonly bridge: CombatBridge, status: SourceStatus) {
    if (status.mode === 'mock') throw new Error('A desktop source cannot be a mock.')
    this.mode = status.mode; this.label = status.label; this.sourceId = status.sourceId
  }
  async status() { return unwrapCombat(await this.bridge.status(this.sourceId)) }
  async manifest() { return unwrapCombat(await this.bridge.manifest(this.sourceId)) }
  async frame(tick: number) { return unwrapCombat(await this.bridge.frame(this.sourceId, tick)) }
  async record(tick: number) { return unwrapCombat(await this.bridge.record(this.sourceId, tick)) }
  async entity(id: string, tick: number) { return unwrapCombat(await this.bridge.entity(this.sourceId, id, tick)) }
  async close() { unwrapCombat(await this.bridge.close(this.sourceId)) }
  async step(options?: { ticks?: number; budgetMs?: number }) { return unwrapCombat(await this.bridge.step(this.sourceId, options)) }
  async apply(input: ApplyInput) { return unwrapCombat(await this.bridge.apply(this.sourceId, input)) }
  async retry() { return unwrapCombat(await this.bridge.retry(this.sourceId)) }
  async observe(owner: string) { return unwrapCombat(await this.bridge.observe(this.sourceId, owner)) }
  async cancel() { unwrapCombat(await this.bridge.cancel(this.sourceId)) }
  async export() { return unwrapCombat(await this.bridge.export(this.sourceId)) }
  async frames(fromTick: number, toTick: number) { return unwrapCombat(await this.bridge.frames(this.sourceId, fromTick, toTick)) }
}
export async function openLiveCombat(bridge: CombatBridge, input: Parameters<CombatBridge['open']>[0]) {
  return new DesktopCombatSource(bridge, unwrapCombat(await bridge.open(input)))
}
export async function openCombatReplay(bridge: CombatBridge) {
  const status = unwrapCombat(await bridge.openReplay())
  return status ? new DesktopCombatSource(bridge, status) : null
}
/** No production/browser fallback and no automatic substitution for a failed live source. */
export async function createDevelopmentCombatMock(): Promise<CombatSource> {
  if (!import.meta.env.DEV) throw new Error('Combat mock is development-only.')
  const { createMockCombatSource } = await import('./mock')
  return createMockCombatSource()
}
