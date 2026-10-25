import type { ApplyInput, ApplyResult, EntityInfo, ExportResult, Frame, FrameRange, Manifest,
  Observation, ScenarioInput, SourceStatus, StepResult, TickRecord } from '../src/lib/combat/types'
export interface CombatTransport { request(method: string, params?: unknown): Promise<unknown> }
export class HostCombatClient {
  constructor(transport: CombatTransport, options?: { uuid?: () => string; retryDelayMs?: number; retryLimit?: number })
  readonly queue: Promise<void>
  open(input: ScenarioInput): Promise<SourceStatus>
  openReplay(path: string): Promise<SourceStatus>
  status(id: string): SourceStatus
  manifest(id: string): Manifest
  frame(id: string, tick: number): Promise<Frame | null>
  record(id: string, tick: number): Promise<TickRecord | null>
  entity(id: string, entityId: string, tick: number): Promise<EntityInfo | null>
  frames(id: string, fromTick: number, toTick: number): Promise<FrameRange>
  step(id: string, options?: { ticks?: number; budgetMs?: number }): Promise<StepResult>
  apply(id: string, input: ApplyInput): Promise<ApplyResult>
  retry(id: string): Promise<StepResult | ApplyResult>
  observe(id: string, owner: string): Promise<Observation>
  cancel(id: string): Promise<null>
  export(id: string, path: string): Promise<ExportResult>
  close(id: string): Promise<null>
}
