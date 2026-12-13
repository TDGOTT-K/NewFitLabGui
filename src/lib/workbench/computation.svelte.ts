import { untrack } from 'svelte'
import type { EngineClient } from '../engine/client'
import type { FitInput } from '../engine/types'
import type { Message } from '../i18n/keyed/messages'
import { evaluateInspector, type InspectorEvaluation } from './inspector'

interface ComputationInput { input: FitInput; client: EngineClient; unavailable?: Message }
interface ComputationState {
  owner?: ComputationInput
  inputVersion: number
  evaluation: InspectorEvaluation | null
  unavailable?: Message
}

/** One publisher for the editable draft, independent of any fitting view.
 * Versions suppress late replies, not transport work; only EngineClient computes. */
export class WorkbenchComputation {
  private generation = 0
  private current = $state.raw<ComputationState>({ inputVersion: 0, evaluation: null })
  get inputVersion() { return this.current.inputVersion }
  get evaluation() { return this.current.evaluation }
  get result() { return this.current.evaluation?.result ?? null }
  get unavailable() { return this.current.unavailable }

  // A slot can be rebound during render, before the app observer's next effect.
  evaluationFor(input: FitInput, client: EngineClient) {
    const { owner, evaluation } = this.current
    return owner?.input === input && owner.client === client ? evaluation : null
  }

  async update(owner: ComputationInput) {
    const { input, client, unavailable } = owner
    const generation = ++this.generation
    this.current = { owner, inputVersion: this.current.inputVersion + 1, unavailable,
      evaluation: unavailable ? { status: 'unavailable', result: null } : null }
    if (unavailable) return
    const evaluation = await evaluateInspector(client, structuredClone(input))
    if (generation === this.generation) this.current = { ...this.current, evaluation }
  }

  invalidate() {
    this.generation++
    this.current = { ...this.current, evaluation: null }
  }

  /** App lifetime owns the observer; Inspector/slots neither start nor stop it. */
  start(read: () => ComputationInput): () => void {
    return $effect.root(() => {
      $effect(() => {
        const request = read()
        untrack(() => { void this.update(request) })
        return () => this.invalidate()
      })
    })
  }
}
