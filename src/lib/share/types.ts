import type { ModuleState, Rack } from '../engine/types'

export interface Mutation { baseTypeId?: number; mutaplasmidTypeId?: number; ruleVersion?: string; attributes: Record<number, number> }
export interface ShareSlot {
  rack: Rack; index: number; typeId: number | null; chargeTypeId: number | null; state: ModuleState | null
  loadedCharges?: number; mutation?: Mutation; abyssalName?: string
}
export interface ShareDrone { typeId: number; count: number; active: number; mutation?: Mutation }
export interface ItemPlan {
  name: string
  implants: { typeId: number; slot: number }[]
  boosters: { typeId: number; slot: number; enabledSideEffects: number[] }[]
  pilot?: { name: string; levels: Record<number, number> }
}
export interface ShareFighter { typeId: number; quantity: number; active?: boolean; excludedAbilities: number[]; includedSecondaryAbilities: number[] }
/** Explicit portable allowlist. Local/native identities, revisions and fit hashes never enter this model. */
export interface PortableFit {
  format: 'EVFL1' | 'EVF2' | 'EVF3' | 'EVF4'
  hullTypeId: number; name: string; notes: string; tags: string[]; pilot: string
  slots: ShareSlot[]; drones: ShareDrone[]
  cargo?: { typeId: number; count: number }[]
  levels?: Record<number, number>
  /** Opaque wire provenance only, NOT the native source/session/revision mechanism. */
  sourceFingerprint?: string
  crystals?: { typeId: number; damage: number; module?: { rack: Rack; index: number } }[]
  fighters?: { tubes: (ShareFighter | null)[]; reserve: (ShareFighter | null)[] }
  plan?: ItemPlan
  options?: { outputMetric?: 'nominalCycleDps' | 'loadedCycleDps'; defenseMode?: 'hp' | 'ehp' | 'targeted'; capacitorHorizon?: number; damageProfile?: number[]; tacticalModeTypeId?: number | null }
}
