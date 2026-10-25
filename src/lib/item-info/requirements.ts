import type { CatalogClient } from '../catalog/types'
import { HostClientError } from '../engine/host-contract'
import type { Message } from '../i18n/keyed/messages'
import { informationFailure, readItemInformation, type ItemInformation } from './model'

export interface RequiredSkill {
  typeId: number
  level: number
  information: ItemInformation
}
export type ItemRequirements =
  | { status: 'available'; rows: RequiredSkill[] }
  | { status: 'unavailable' }
  | { status: 'error'; diagnostic: Message }

/** Direct catalog requirements only, not a prerequisite tree or pilot assessment. */
export async function readItemRequirements(client: CatalogClient, typeId: number): Promise<ItemRequirements> {
  try {
    // Older/missing capabilities must not be interpreted as an explicit empty list.
    if (typeof client.requirements !== 'function') return { status: 'unavailable' }
    const result = await client.requirements(typeId)
    if (result.status === 'unavailable') return { status: 'unavailable' }
    if (!Array.isArray(result.value) || result.value.some(skill => !skill ||
      !Number.isSafeInteger(skill.typeId) || skill.typeId <= 0 ||
      !Number.isInteger(skill.level) || skill.level < 0 || skill.level > 5) ||
      new Set(result.value.map(skill => skill.typeId)).size !== result.value.length) {
      throw new HostClientError('ENGINE_SCHEMA', 'Invalid catalog requirements.')
    }
    // Snapshot before asynchronous name lookups; IDs/levels remain authoritative
    // even if an individual name lookup fails. Never recursively fetch requirements.
    const rows: RequiredSkill[] = []
    for (const skill of result.value.map(({ typeId, level }) => ({ typeId, level }))) {
      rows.push({ ...skill, information: await readItemInformation(client, skill.typeId) })
    }
    return { status: 'available', rows }
  } catch (error) {
    return { status: 'error', diagnostic: informationFailure(error) }
  }
}
