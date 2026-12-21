import type { EngineClient } from '../engine/client'
import { decodeFitResult, HOST_SCHEMA } from '../engine/host-contract'
import { assertContract } from '../engine/schema'
import type { Message } from '../i18n/keyed/messages'
import type { Language } from '../i18n/languages'
import type { FitCopy } from '../library/clipboard.svelte'
import { sameDraftValue } from '../workbench/draft-values'
import { engineInput } from '../workbench/fitting'
import { evaluationLimit, fittingFromShare } from './codec'
import type { PortableFit } from './types'

export interface ImageOptions { language: Language; details: boolean; cargo: boolean; notes: boolean }
// Local canvas boundary only. No transport, Host DTO or wire format is implied.
export type RenderImage = (options: ImageOptions) => Promise<{ canvas: HTMLCanvasElement; missingIcons: number }>

type ImageFields = Pick<PortableFit, 'name' | 'tags' | 'hullTypeId' | 'slots' | 'drones' | 'cargo'> & Partial<Pick<PortableFit, 'notes'>>

/** Loss check and privacy allowlist for basic image inputs, NOT an encoder.
 * Neither the original share nor the evaluation request is a portable payload. */
export function imageFields(fit: FitCopy, notes: boolean): ImageFields | null {
  const { request, share } = fit
  if (!request.cargo || fit.appliedPlan || request.implants.length || request.boosters.length ||
      request.drones.some((drone, index) => drone.index !== index)) return null
  if (share) {
    if (share.format === 'EVF4' || share.sourceFingerprint !== undefined || share.plan || evaluationLimit(share)) return null
    const { schemaVersion, includeStatInfo, ...input } = request
    if (!sameDraftValue(input, engineInput(fittingFromShare(share)))) return null
  }
  const slots = share?.slots ?? request.modules
  return {
    name: fit.name, tags: [...fit.tags], hullTypeId: request.hullTypeId,
    slots: slots.map(({ rack, index, typeId, state, chargeTypeId, ...extra }) => ({
      rack, index, typeId, state, chargeTypeId: chargeTypeId ?? null,
      ...('abyssalName' in extra && typeof extra.abyssalName === 'string' ? { abyssalName: extra.abyssalName } : {}),
    })),
    drones: request.drones.map(({ typeId, count, active }) => ({ typeId, count, active })),
    cargo: request.cargo.map(({ typeId, quantity }) => ({ typeId, count: quantity })),
    ...(notes ? { notes: fit.notes } : {}),
  }
}

export async function prepareImage(fit: FitCopy, engine: EngineClient): Promise<Message | RenderImage> {
  const limit = fit.share && evaluationLimit(fit.share)
  if (limit) return limit
  assertContract(HOST_SCHEMA, 'request', fit.request)
  if (!imageFields(fit, false)) return { key: 'shareImage.loss', params: {} } satisfies Message
  const { schemaVersion, includeStatInfo, ...input } = structuredClone(fit.request)
  const result = await engine.evaluateFit(input)
  if (!result.issues.some(issue => issue.code === 'ENGINE_UNAVAILABLE')) {
    decodeFitResult(result)
    if (result.issues.some(issue => issue.severity === 'error')) return { key: 'shareImage.calculationFailed', params: {} } satisfies Message
  }
  // 585e45cf: fit-eval-v1 supplies items, direct stats and engine/build only.
  // It has no native image report, valuation, or compact-share source tuple.
  // Never treat a build/hash as that binding or substitute exportV2 (pilot/skills).
  return { key: 'shareImage.unavailable', params: {} } satisfies Message
}

export function imageFilename(name: string) {
  const base = Array.from(name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').trim())
    .slice(0, 80).join('').replace(/[. ]+$/, '') || 'FitLab'
  return (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(base) ? '_' : '') + base + '.png'
}
