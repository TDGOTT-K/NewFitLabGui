import type { CatalogClient } from '../catalog/types'
import { copyProfile, type GuiCharacter } from '../characters/model'
import type { EngineClient } from '../engine/client'
import { HOST_SCHEMA } from '../engine/host-contract'
import type { FitResult } from '../engine/types'
import type { Message } from '../i18n/keyed/messages'
import type { PersonalFit } from '../library/personal.svelte'
import { engineInput } from '../workbench/fitting'
import { evaluationLimit, fittingFromShare } from './codec'
import type { PortableFit } from './types'

export interface ImagePreview {
  status: Message
  report?: FitResult
  candidate?: PersonalFit
}

/** Never install the portable snapshot in an editor. Its embedded pilot is
 * provenance, separate from both the request and the saved recipient. */
export async function previewImage(source: PortableFit, pilot: GuiCharacter,
    catalog: Pick<CatalogClient, 'source' | 'type'>, engine: Pick<EngineClient, 'evaluateFit'>, owns: () => boolean): Promise<ImagePreview | undefined> {
  const limit = evaluationLimit(source)
  if (limit) return { status: limit }
  const fitting = fittingFromShare(source)
  fitting.input.skills = copyProfile(pilot.profile)
  const input = engineInput(fitting)
  const record: PersonalFit = {
    id: 'personal-' + crypto.randomUUID(), name: source.name, notes: source.notes, tags: [...source.tags],
    characterName: pilot.name, characterId: pilot.id, share: fitting.share!,
    request: { ...input, schemaVersion: HOST_SCHEMA },
  }
  const unavailable: Message = { key: 'inspector.unavailable', params: {} }
  if (catalog.source !== 'engine') return { status: unavailable }
  const ids = new Set([input.hullTypeId, ...input.modules.flatMap(m => m.chargeTypeId ? [m.typeId, m.chargeTypeId] : [m.typeId]),
    ...input.drones.map(d => d.typeId), ...(input.cargo ?? []).map(c => c.typeId), ...input.implants, ...input.boosters])
  for (const id of ids) {
    if (!owns()) return
    const item = await catalog.type(id).catch(() => undefined)
    if (!owns()) return
    if (item?.status !== 'available' || item.value.typeId !== id) {
      return { status: { key: 'catalog.itemUnavailable', params: { typeId: id } } }
    }
  }
  if (!owns()) return
  const report = await engine.evaluateFit(structuredClone(input)).catch(() => undefined)
  if (!owns()) return
  if (!report) return { status: { key: 'inspector.evaluationFailed', params: {} } satisfies Message }
  if (report.schemaVersion !== HOST_SCHEMA || report.issues.some(i => i.code === 'ENGINE_UNAVAILABLE') ||
      (!Object.keys(report.stats).length && !Object.values(report.items).some(values => Object.keys(values).length))) {
    return { status: unavailable, report }
  }
  // A returned analysis may include fitting problems. Saving an independent
  // record is not a certification of legality.
  return { candidate: record, report, status: { key: 'imageImport.report', params: {} } satisfies Message }
}
