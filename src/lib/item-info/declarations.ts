import type { CatalogClient, Availability } from '../catalog/types'
import type { TypeDescription, TypeTraits, TypeEffects } from '../engine/catalog-contract'
import type { Message } from '../i18n/keyed/messages'
import { informationFailure } from './model'

export type DeclarationReading<T> = { status: 'received'; value: T } | { status: 'unavailable'; value: null; diagnostic?: Message }
interface Declarations { description: TypeDescription; traits: TypeTraits; effects: TypeEffects }
/** Independent optional public metadata reads. The view owns lifetime guards. */
export async function readDeclaration<K extends keyof Declarations>(client: CatalogClient, typeId: number, kind: K): Promise<DeclarationReading<Declarations[K]>> {
  const operation = client[kind] as ((id: number) => Promise<Availability<Declarations[K]>>) | undefined
  if (!operation) return { status: 'unavailable', value: null }
  try {
    const result = await operation.call(client, typeId)
    return result.status === 'available' && result.value.typeId === typeId
      ? { status: 'received', value: result.value } : { status: 'unavailable', value: null }
  } catch (cause) { return { status: 'unavailable', value: null, diagnostic: informationFailure(cause) } }
}
