import type { FitInput, HostFitResult, ModuleState, Rack } from './types'
import type { HostAttributeInfo, HostNames } from '../catalog/metadata'
import type { CapacitorRequest, MissileApplicationRequest, TurretApplicationRequest } from './derived-contract'
import type { SkillPointRequest } from './catalog-contract'
import type { SkillAdjustmentRequest } from './skill-adjustment'
import type { PlanAnalysisRequest } from './plan-analysis'
import type { BoosterRollRequest, BoosterVerifyRequest } from './booster-plan-roll'
import { assertContract } from './schema'
import { HostClientError } from './host-error'
export { HostClientError } from './host-error'
export type { HostAttributeInfo, HostNames } from '../catalog/metadata'

// Source: TDGOTT-K/NewFitlab 3bb534cb02bfd1214e23e8e5e4718cbd303dfc5f / src/NEngine.Host/Fitting/.
export const HOST_SCHEMA = 'fit-eval-v1' as const
export type FitEvalRequest = FitInput & { schemaVersion: typeof HOST_SCHEMA; includeStatInfo?: boolean }
export interface CatalogSearchRequest {
  query?: string; prefix?: boolean; groupId?: number; categoryId?: number
  publishedOnly?: boolean; offset?: number; limit?: number
}
export interface CatalogChargesRequest { moduleTypeId: number; publishedOnly?: boolean; offset?: number; limit?: number }
export interface HostTypeSummary {
  typeId: number; name: string; groupId: number; categoryId: number; published: boolean
  /** Additive v1 fields; absent only on the previously supported Host. */
  names?: HostNames; groupNames?: HostNames; categoryNames?: HostNames
}
export interface HostCatalogPage { total: number; offset: number; types: HostTypeSummary[] }
export interface HostTypeInfo {
  type: HostTypeSummary; groupName: string; rack: Rack | null
  attributes: Record<number, number>; requiredSkills: { skillTypeId: number; level: number }[]
  attributeInfo?: Record<number, HostAttributeInfo>
  slots?: Record<Rack, number | null> | null
  hardpoints?: { turret: number | null; launcher: number | null } | null
  metadataStates?: ModuleState[] | null
  acceptedStates?: ModuleState[] | null
  unsupported?: string[]
}
export interface HostEngineInfo {
  schemaVersion: typeof HOST_SCHEMA; engineVersion: string; dataBuild: number; dataSourceSha256: string
  unsupported: string[]
  categories: { categoryId: number; groups: { groupId: number; name: string; published: boolean }[] }[]
}
export type HostReply = { ok: true; result: unknown } |
  { ok: false; error: { code: string | number; message: string; data?: unknown } }
export interface HostBridge {
  evaluateFit(params: FitEvalRequest): Promise<HostReply>
  searchCatalog(params: CatalogSearchRequest): Promise<HostReply>
  catalogType(params: { typeId: number }): Promise<HostReply>
  catalogCharges(params: CatalogChargesRequest): Promise<HostReply>
  engineInfo(): Promise<HostReply>
  /** Absent on a legacy preload; never substitute mock calculations. */
  capacitorUsage?(params: CapacitorRequest<'capacitor-usage-v1'>): Promise<HostReply>
  capacitorAverage?(params: CapacitorRequest<'capacitor-average-v1'>): Promise<HostReply>
  capacitorDiscrete?(params: CapacitorRequest<'capacitor-discrete-v1'>): Promise<HostReply>
  turretApplication?(params: TurretApplicationRequest): Promise<HostReply>
  missileApplication?(params: MissileApplicationRequest): Promise<HostReply>
  catalogDescription?(params: { schemaVersion: 'type-description-v1'; typeId: number }): Promise<HostReply>
  catalogTraits?(params: { schemaVersion: 'type-traits-v1'; typeId: number }): Promise<HostReply>
  catalogEffects?(params: { schemaVersion: 'type-effects-v1'; typeId: number }): Promise<HostReply>
  projectSkillPoints?(params: SkillPointRequest): Promise<HostReply>
  adjustSkillPrerequisites?(params: SkillAdjustmentRequest): Promise<HostReply>
  analyzePlan?(params: PlanAnalysisRequest): Promise<HostReply>
  rollBoosters?(params: BoosterRollRequest): Promise<HostReply>
  verifyBoosterReceipt?(params: BoosterVerifyRequest): Promise<HostReply>
}
/** Safe renderer diagnostics: codes are surfaced without local paths or child stderr. */
export function hostFailureMessage(error: unknown): string | undefined {
  if (!(error instanceof HostClientError)) return undefined
  const code = typeof error.code === 'number' ? String(error.code)
    : /^[A-Z_]+$/.test(error.code) ? error.code : 'ENGINE_FAILURE'
  const reason = code === 'ENGINE_START' ? '无法启动 NewFitlab 引擎'
    : ['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].includes(code) ? 'NewFitlab 引擎连接已关闭'
    : code === 'ENGINE_TIMEOUT' ? 'NewFitlab 引擎响应超时'
    : ['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].includes(code) ? 'NewFitlab 引擎响应格式无效'
    : typeof error.code === 'number' ? 'NewFitlab 引擎拒绝了请求' : 'NewFitlab 引擎连接失败'
  return `${reason}（${code}），当前数据不可用。`
}
const invalid = (): never => { throw new HostClientError('ENGINE_SCHEMA', 'NewFitlab returned an invalid fit-eval-v1 payload.') }
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid()
}
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : invalid() }
function string(value: unknown): string { return typeof value === 'string' ? value : invalid() }
function integer(value: unknown): number { return typeof value === 'number' && Number.isSafeInteger(value) ? value : invalid() }
function boolean(value: unknown): boolean { return typeof value === 'boolean' ? value : invalid() }
function numbers(value: unknown, attributes = false): Record<string, number> {
  const result = object(value)
  for (const [key, number] of Object.entries(result)) {
    if (attributes && !/^[0-9]+$/.test(key) || typeof number !== 'number' || !Number.isFinite(number)) invalid()
  }
  return result as Record<string, number>
}
function versions(value: Record<string, unknown>) {
  if (value.schemaVersion !== HOST_SCHEMA) invalid()
  string(value.engineVersion); integer(value.dataBuild)
  const unsupported = list(value.unsupported).map(string)
  if (new Set(unsupported).size !== unsupported.length || unsupported.some(name =>
    !['cap.stability', 'damage.applied', 'fighters'].includes(name))) invalid()
}
export function unwrapHost(reply: unknown): unknown {
  const envelope = object(reply)
  if (envelope.ok === true && Object.hasOwn(envelope, 'result')) return envelope.result
  if (envelope.ok === false) {
    const error = object(envelope.error)
    if (typeof error.code !== 'string' && !(typeof error.code === 'number' && Number.isInteger(error.code))) invalid()
    throw new HostClientError(error.code as string | number, string(error.message), error.data)
  }
  return invalid()
}
export function decodeFitResult(value: unknown): HostFitResult {
  const result = object(value)
  versions(result)
  for (const attributes of Object.values(object(result.items))) numbers(attributes, true)
  const stats = numbers(result.stats)
  if (Object.hasOwn(result, 'statInfo')) for (const [key, metadata] of Object.entries(object(result.statInfo))) {
    if (!Object.hasOwn(stats, key)) invalid()
    assertContract(HOST_SCHEMA, 'statInfo', metadata)
  }
  for (const unsupported of list(result.unsupported).map(string)) {
    if (Object.hasOwn(stats, unsupported)) invalid()
  }
  for (const entry of list(result.issues)) {
    const issue = object(entry)
    if (!['warning', 'error'].includes(string(issue.severity))) invalid()
    string(issue.code); string(issue.message)
    if (issue.path !== null) string(issue.path)
  }
  return result as unknown as HostFitResult
}
function summary(value: unknown): HostTypeSummary {
  const type = object(value)
  integer(type.typeId); integer(type.groupId); integer(type.categoryId); string(type.name); boolean(type.published)
  // Admit the old additive-v1 boundary, but never silently accept malformed maps.
  const maps = ['names', 'groupNames', 'categoryNames'] as const
  if (maps.some(key => Object.hasOwn(type, key))) for (const key of maps) names(type[key])
  return type as unknown as HostTypeSummary
}
function names(value: unknown): HostNames {
  const map = object(value)
  for (const [key, entry] of Object.entries(map)) {
    if (!['en', 'zh', 'ja', 'de', 'ru', 'fr'].includes(key)) invalid()
    string(entry)
  }
  return map as HostNames
}
export function decodeCatalogPage(value: unknown): HostCatalogPage {
  const page = object(value)
  const total = integer(page.total), offset = integer(page.offset), types = list(page.types).map(summary)
  if (total < 0 || offset < 0 || types.length > Math.max(total - offset, 0)) invalid()
  return { total, offset, types }
}
export function decodeTypeInfo(value: unknown): HostTypeInfo {
  const info = object(value)
  summary(info.type); string(info.groupName); numbers(info.attributes, true)
  if (Object.hasOwn(info, 'attributeInfo')) for (const [key, value] of Object.entries(object(info.attributeInfo))) {
    if (!/^[0-9]+$/.test(key) || !Object.hasOwn(object(info.attributes), key)) invalid()
    const attribute = object(value)
    string(attribute.name); names(attribute.displayName)
    if (attribute.unitId !== null && integer(attribute.unitId) < 0) invalid()
    if (attribute.unit !== null) names(object(attribute.unit).displayName)
    if ((attribute.unitId === null) !== (attribute.unit === null)) invalid()
  }
  if (info.rack !== null && !['high', 'med', 'low', 'rig', 'sub'].includes(string(info.rack))) invalid()
  const extension = ['slots', 'hardpoints', 'metadataStates', 'acceptedStates', 'unsupported']
  if (extension.some(key => Object.hasOwn(info, key))) {
    for (const [key, fields] of [['slots', ['high', 'med', 'low', 'rig', 'sub']], ['hardpoints', ['turret', 'launcher']]] as const) {
      if (info[key] === null) continue
      const values = object(info[key])
      for (const field of fields) if (values[field] !== null && integer(values[field]) < 0) invalid()
    }
    for (const key of ['metadataStates', 'acceptedStates']) {
      if (info[key] === null) continue
      const states = list(info[key]).map(string)
      if (new Set(states).size !== states.length || states.some(state => !['offline', 'online', 'active', 'overload'].includes(state))) invalid()
    }
    if (info.metadataStates !== null && (info.acceptedStates === null ||
      list(info.metadataStates).some(state => !list(info.acceptedStates).includes(state)))) invalid()
    if (list(info.unsupported).some(entry => entry !== 'subsystem.contributions')) invalid()
  }
  for (const entry of list(info.requiredSkills)) {
    const skill = object(entry)
    integer(skill.skillTypeId)
    const level = integer(skill.level)
    if (level < 0 || level > 5) invalid()
  }
  return info as unknown as HostTypeInfo
}
export function decodeEngineInfo(value: unknown): HostEngineInfo {
  const info = object(value)
  versions(info); string(info.dataSourceSha256)
  for (const entry of list(info.categories)) {
    const category = object(entry)
    integer(category.categoryId)
    for (const entry of list(category.groups)) {
      const group = object(entry)
      integer(group.groupId); string(group.name); boolean(group.published)
    }
  }
  return info as unknown as HostEngineInfo
}
export const desktopHost = (): HostBridge | undefined => typeof window === 'undefined' ? undefined : window.fitlabEngine
