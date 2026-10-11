import type { FitMetadata } from '../workbench/drafts'
import { emptyFitting, type FittingState } from '../workbench/fitting'
import { Writer, from64, invalid, uint } from './binary'
import { decodeFrames, encodeV2Frames } from './frames'
import { applyV3, projectLegacy, record, text, unpackV2, unpackV4 } from './payload'
import type { PortableFit } from './types'

export async function decodeFitCodes(codes: readonly string[]): Promise<PortableFit> {
  try {
    const { format, raw } = await decodeFrames(codes)
    if (format === 'EVF4') return unpackV4(raw)
    if (format === 'EVF2') return projectLegacy(unpackV2(raw), format)
    const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    if (format === 'EVFL1') return projectLegacy(json, format)
    const extension = record(json)
    if (typeof extension.base !== 'string') invalid()
    return applyV3(projectLegacy(unpackV2(from64(extension.base as string)), format), extension.extra)
  } catch (error) {
    // Parser/stream errors must not echo payload text, private fields or runtime diagnostics.
    const message = error instanceof Error && /^(分享|混入|不支持此)/.test(error.message) ? error.message : '分享码无效或压缩数据损坏'
    throw new Error(message)
  }
}
export function evaluationLimit(fit: PortableFit): string | undefined {
  if (fit.sourceFingerprint) return 'EVF4 规则指纹未验证；当前 Host 不提供对应规则绑定，计算不可用'
  if (fit.plan?.pilot || fit.options || fit.crystals || fit.fighters || fit.slots.some(s => s.mutation || s.loadedCharges !== undefined) || fit.drones.some(d => d.mutation) || fit.plan?.boosters.some(b => b.enabledSideEffects.length)) return '分享包含当前 Host 无法表达的输入；已保留原始便携字段，计算不可用'
  if (fit.slots.some(s => s.typeId === null && s.chargeTypeId !== null || s.typeId !== null && s.state === null)) return '分享含未指定装备状态或空槽弹药；已保留，计算不可用'
  return undefined
}
export function fittingFromShare(fit: PortableFit): FittingState {
  const state = emptyFitting(fit.hullTypeId)
  state.input.modules = fit.slots.filter(s => s.typeId !== null).map(s => ({ rack: s.rack, index: s.index, typeId: s.typeId!, state: s.state ?? 'online', chargeTypeId: s.chargeTypeId }))
  state.input.skills = { defaultLevel: 0, levels: { ...fit.levels } }
  state.input.implants = fit.plan?.implants.map(i => i.typeId) ?? []
  state.input.boosters = fit.plan?.boosters.map(b => b.typeId) ?? []
  state.drones = fit.drones.map((d, index) => ({ index, typeId: d.typeId, count: d.count, active: d.active }))
  state.cargo = fit.cargo?.map(c => ({ ...c })) ?? []
  state.share = structuredClone(fit)
  return state
}
/** Export only the documented EVF2 subset. No version fallback or loss of extended inputs. */
export async function exportV2(metadata: FitMetadata, state: FittingState, pilot: string): Promise<string[]> {
  const imported = state.share
  if (imported && (imported.sourceFingerprint || imported.plan || imported.options || imported.crystals || imported.fighters || imported.cargo === undefined || imported.slots.some(s => s.loadedCharges !== undefined || s.mutation || s.abyssalName !== undefined) || imported.drones.some(d => d.mutation))) throw new Error('EVF2 无法完整表达此装配的便携字段；导出已拒绝，不会降级或丢弃数据')
  if (state.input.implants.length || state.input.boosters.length || state.input.skills.defaultLevel !== 0) throw new Error('EVF2 不支持物品方案或默认技能等级；导出已拒绝')
  const fit: PortableFit = { format: 'EVF2', hullTypeId: state.input.hullTypeId, name: text(metadata.name, 120, true), notes: metadata.notes, tags: metadata.tags, pilot: imported ? imported.pilot : pilot,
    slots: imported ? structuredClone(imported.slots) : state.input.modules.map(m => ({ rack: m.rack, index: m.index, typeId: m.typeId, chargeTypeId: m.chargeTypeId ?? null, state: m.state })),
    drones: state.drones.map(d => ({ typeId: d.typeId, count: d.count, active: d.active })), cargo: state.cargo.map(c => ({ ...c })), levels: { ...state.input.skills.levels } }
  // Share equipment is retained as an immutable import snapshot; reject stale projections.
  if (imported) {
    const original = fittingFromShare(imported)
    if (JSON.stringify({ input: original.input, drones: original.drones, cargo: original.cargo }) !== JSON.stringify({ input: state.input, drones: state.drones, cargo: state.cargo })) throw new Error('分享装备已变化；EVF2 导出已拒绝以避免丢失保留字段')
  }
  const w = new Writer(), racks = ['high', 'med', 'low', 'rig', 'sub'], states = [null, 'offline', 'online', 'active', 'overload']
  w.u(uint(fit.hullTypeId)); w.text(fit.name, 120); w.text(fit.notes, 4000); w.text(fit.pilot, 200)
  w.u(fit.tags.length); fit.tags.forEach(t => w.text(t, 120)); w.u(fit.slots.length)
  for (const s of fit.slots) {
    const rack = racks.indexOf(s.rack), st = states.indexOf(s.state)
    if (rack < 0 || st < 0) invalid()
    w.u(rack | st << 3); w.u(uint(s.index, 999)); w.u(s.typeId ?? 0); w.u(s.chargeTypeId ?? 0)
  }
  for (const key of ['drones', 'cargo'] as const) {
    const rows = fit[key]!; w.u(rows.length)
    for (const row of rows) { w.u(row.typeId); w.u(row.count); if (key === 'drones') w.u('active' in row ? row.active : 0) }
  }
  const groups = new Map<number, number[]>()
  for (const [id, level] of Object.entries(fit.levels!)) { uint(+id); uint(level, 5); const group = groups.get(level) ?? []; group.push(+id); groups.set(level, group) }
  w.u(groups.size)
  for (const [level, ids] of [...groups].sort((a, b) => a[0] - b[0])) {
    w.u(level); w.u(ids.length); let previous = 0
    for (const id of ids.sort((a, b) => a - b)) { w.u(id - previous); previous = id }
  }
  // Validate our own explicit projection with the same bounded admission parser.
  projectLegacy(unpackV2(w.end()), 'EVF2')
  return encodeV2Frames(w.end())
}
