import type { FitEvalRequest } from '../engine/host-contract'

// Wire shapes: NewFitlab 17300619, ReplayContract.cs and ARCHITECTURE §8.2.
// JSON-valued extension/observation fields remain opaque, never interpreted as EVE rules.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }
export type Vector = [number, number, number]
export interface Team { id: string; name: string; color: string }
export interface Command {
  ship: string; action: string; module?: string | null; target?: string | null
  timeUs?: number; range?: number; quantity?: number; enabled?: boolean
}
export interface ScenarioInput {
  seed: number; durationSeconds: number; teams: Team[]
  ships: { id: string; team: string; name: string; fit: FitEvalRequest }[]
  commands?: { tick: number; owner: string; command: Command }[] | null
  ruleSetId?: string | null; allowOfflineUnsupported?: boolean
  scripts?: Record<string, Record<string, string>> | null; setup?: string | null
  grids?: { id: string; min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }[] | null
  stations?: { id: string; serviceDurationUs: number; chargeTypeId?: number; initialQuantity?: number }[] | null
}
export interface Diagnostic { path: string; typeId: number; effectId: number; reason: string }
export interface EntityInfo {
  id: string; kind: 'ship' | 'drone' | 'fighter' | 'missile' | 'bomb'; team: string
  ownerId: string | null; parentId: string | null; typeId: number; groupId: number
  name: string; radius: number | null; base: Record<string, number | null>
  modules: { path: string; typeId: number; rack: string }[]
}
export interface Manifest {
  schemaVersion: 'combat-replay-v1'; engineVersion: string; dataBuild: number
  ruleSetId: string; seed: number; tickUs: number; teams: Team[]; entities: EntityInfo[]
  missingFields: { field: string; scope: string; reason: string }[]; degraded: Diagnostic[]
  setupSourceHash?: string | null
}
export interface ReplayModule {
  path: string; state: string; targetId: string | null; cycleStartUs: number | null; cycleUs: number | null
  chargeTypeId: number | null; charges: number | null
  reload: { startUs: number; endUs: number; chargeTypeId: number } | null
  heat: number | null; damaged: number | null; blocked: string | null
  desiredActive: boolean; autoRepeat: boolean; cycling: boolean; deactivating: boolean
  overload: boolean | null; overloadApplied: boolean | null; burnedOut: boolean | null
  hitpoints: number | null; capacity: number | null; canOverload: boolean
}
export interface ReplayEntity {
  id: string; pos: Vector; vel: Vector; heading: Vector; hp: Vector | null; cap: number | null; state: string
  nav: { mode: string; targetId: string | null; distance: number | null; speedFraction: number | null } | null
  locks: { targetId: string; state: string; startUs: number | null; completeUs: number | null }[]
  modules: ReplayModule[]; heat: { high: number | null; mid: number | null; low: number | null }
  cur: Record<string, number | null>
  droneGroups?: { path: string; status: string; order: string | null; targetId: string | null
    members: { id: string; status: string; targetId: string | null }[]
    occupiedActive: number; occupiedBandwidth: number; activeLimit: number; bandwidthLimit: number }[]
}
export interface ReplayEvent {
  seq: number; timeUs: number; kind: string; sourceId: string | null; targetId: string | null; module: string | null
  [key: string]: Json
}
export interface Frame {
  tick: number; timeUs: number; hash: string; entities: ReplayEntity[]
  activeEffects: { effectId: string; channel: string; sourceId: string; module: string; targetId: string
    startUs: number; cycleStartUs: number; cycleUs: number; endUs: number | null; magnitude: Record<string, number> }[]
  events: ReplayEvent[]; stations?: { id: string; ships: Record<string, string> }[]
}
export interface TickRecord {
  tick: number
  commands: { commandSeq: number; owner: string; source: 'script' | 'manual' | 'input'; order: number; command: Command }[]
  scripts: { owner: string; cpuUsed: number; cpuLimit: number; bucket: number; logs: string[]; fault: string | null
    memory: { op: 'set'; value: string } | { op: 'keep' } }[]
  scriptReplaced: { owner: string; bundleHash: string }[]
}
export interface FrameRange { frames: Frame[]; records: (TickRecord | null)[] }
export interface OpenResult { sessionId: string; manifest: Manifest; tick: 0; frame: Frame }
export interface StepResult extends FrameRange {
  opId: string; revision: number; tick: number; completed: boolean
  records: TickRecord[]; recordBytes: number; recordBudgetBytes: number
  stopReason: 'BUDGET' | 'CANCELED' | 'RECORD_BUDGET' | null
}
export type ApplyInput = { owner: string } & (
  { commands: Command[]; source?: never } | { source: Record<string, string>; commands?: never })
export interface ApplyResult { opId: string; revision: number; accepted: boolean; effectiveTick: number; diagnostics: Diagnostic[] }
export interface Observation {
  owner: string; tick: number; revision: number; observation: JsonObject; memory: string
  entities: JsonObject[]; unsupported: string[]
}
export interface ExportResult { bytes: number; ticks: number; finalHash: string }
export type SourceMode = 'live' | 'replay' | 'mock'
export interface SourceStatus {
  sourceId: string; mode: SourceMode; label: string; tick: number; revision: number | null
  recordBytes: number | null; recordBudgetBytes: number | null; stopped: boolean
  pending: { method: 'scenario.step' | 'scenario.apply'; opId: string } | null
}
export interface CombatFault {
  code: string | number; message: string
  details?: { revision?: number; tick?: number; recordBytes?: number; recordBudgetBytes?: number; requiredBytes?: number }
}
export type CombatReply<T> = { ok: true; result: T } | { ok: false; error: CombatFault }
export interface CombatBridge {
  open(input: ScenarioInput): Promise<CombatReply<SourceStatus>>
  step(sourceId: string, options?: { ticks?: number; budgetMs?: number }): Promise<CombatReply<StepResult>>
  apply(sourceId: string, input: ApplyInput): Promise<CombatReply<ApplyResult>>
  retry(sourceId: string): Promise<CombatReply<StepResult | ApplyResult>>
  observe(sourceId: string, owner: string): Promise<CombatReply<Observation>>
  frames(sourceId: string, fromTick: number, toTick: number): Promise<CombatReply<FrameRange>>
  cancel(sourceId: string): Promise<CombatReply<null>>
  export(sourceId: string): Promise<CombatReply<ExportResult | null>>
  close(sourceId: string): Promise<CombatReply<null>>
  openReplay(): Promise<CombatReply<SourceStatus | null>>
  status(sourceId: string): Promise<CombatReply<SourceStatus>>
  manifest(sourceId: string): Promise<CombatReply<Manifest>>
  frame(sourceId: string, tick: number): Promise<CombatReply<Frame | null>>
  record(sourceId: string, tick: number): Promise<CombatReply<TickRecord | null>>
  entity(sourceId: string, id: string, tick: number): Promise<CombatReply<EntityInfo | null>>
}
/** Shared read boundary for live sessions, offline files and explicitly DEV-only mocks. */
export interface CombatSource {
  readonly mode: SourceMode
  readonly label: string
  status(): Promise<SourceStatus>
  manifest(): Promise<Manifest>
  frame(tick: number): Promise<Frame | null>
  record(tick: number): Promise<TickRecord | null>
  entity(id: string, tick: number): Promise<EntityInfo | null>
  close(): Promise<void>
}
