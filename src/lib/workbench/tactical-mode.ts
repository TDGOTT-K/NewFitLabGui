import type { CatalogClient } from '../catalog/types'
import type { EngineClient } from '../engine/client'
import type { FitInput } from '../engine/types'
import type { Language } from '../i18n/languages'
import { sameDraftValue } from './draft-values'
import { engineInput, FittingUnavailable, type FittingState } from './fitting'

type Selection = number | null | undefined
type ModeIcon = 'defense' | 'propulsion' | 'precision'
export interface ModeChoice {
  typeId: number
  label: string
  icon?: ModeIcon
}

/** Renderer adapter only. Nothing in fit-eval-v1 or PortableFit implements this.
 * An adapter must own a lossless editable input projection, normal evaluation
 * and persistence for this exact client pair, as well as explicit admission. */
export interface TacticalModeEditor {
  readonly catalog: CatalogClient
  readonly engine: EngineClient
  discover(hullTypeId: number, signal: AbortSignal): Promise<{
    hullTypeId: number
    candidates: { typeId: number; labels: Partial<Record<Language, string>>; icon?: ModeIcon }[]
  }>
  read(input: FittingState['input']): Selection
  write(input: FittingState['input'], selection: Selection): void
  admit(input: FitInput, signal: AbortSignal): Promise<boolean>
}

export interface TacticalModes {
  choices: readonly ModeChoice[]
  selected(): ModeChoice | undefined
  choose(id: number | null, signal: AbortSignal, connected: () => boolean): Promise<boolean>
}

const unavailable = () => new FittingUnavailable({ key: 'slots.modeUnavailable', params: {} })
const validId = (id: number) => Number.isSafeInteger(id) && id > 0

export async function modeChoices(editor: TacticalModeEditor, hull: number, locale: Language, signal: AbortSignal) {
  if (!validId(hull) || typeof editor.read !== 'function' || typeof editor.write !== 'function' ||
      typeof editor.admit !== 'function') throw unavailable()
  const result = await editor.discover(hull, signal)
  if (result?.hullTypeId !== hull || !Array.isArray(result.candidates)) throw unavailable()
  const ids = new Set<number>()
  const choices: ModeChoice[] = []
  for (const candidate of result.candidates) {
    const { typeId, icon, labels } = candidate
    const label = labels?.[locale]
    if (!validId(typeId) || ids.has(typeId) || typeof label !== 'string' || !label.trim() ||
        (icon !== undefined && !['defense', 'propulsion', 'precision'].includes(icon))) throw unavailable()
    ids.add(typeId)
    choices.push(Object.freeze({ typeId, label, icon }))
  }
  return Object.freeze(choices)
}

/** Only the adapter knows how to represent a mode. Never infer a field on
 * FitInput, project an import, or let a failed preparation touch the draft. */
export async function prepareMode(editor: TacticalModeEditor, current: FittingState, id: number | null, signal: AbortSignal) {
  const previous = editor.read(structuredClone(current.input))
  const projected = structuredClone(current.input)
  editor.write(projected, id)
  const next = structuredClone({ ...current, input: projected })
  // Even a reversible projection may not encode the selection in a basic
  // rack, skill or plan field. Round-trip the rest, including opaque data.
  for (const key of ['hullTypeId', 'modules', 'implants', 'boosters', 'skills'] as const) {
    if (!sameDraftValue(next.input[key], current.input[key])) throw unavailable()
  }
  if (editor.read(projected) !== id) throw unavailable()
  editor.write(projected, previous)
  if (!sameDraftValue(projected, current.input) || signal.aborted ||
      await editor.admit(engineInput(next), signal) !== true) throw unavailable()
  return next
}
