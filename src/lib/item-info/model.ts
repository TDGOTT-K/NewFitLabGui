import type { CatalogClient, CatalogItem } from '../catalog/types'
import { HostClientError } from '../engine/host-contract'
import type { Message } from '../i18n/keyed/messages'

export interface ItemInformation {
  item: CatalogItem | null
  diagnostic: Message
  /** Preserve the catalog's canonical unavailability data; never translate it as UI copy. */
  unavailableReason?: string
  source: 'display-fixture' | 'engine' | 'unavailable'
}

function engineFailure(error: HostClientError): Message {
  const code = typeof error.code === 'number' ? String(error.code)
    : /^[A-Z_]+$/.test(error.code) ? error.code : 'ENGINE_FAILURE'
  if (code === 'ENGINE_START') return { key: 'itemInfo.diagnosticEngineStart', params: { code } } satisfies Message
  if (['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].includes(code)) {
    return { key: 'itemInfo.diagnosticEngineDisconnected', params: { code } } satisfies Message
  }
  if (code === 'ENGINE_TIMEOUT') return { key: 'itemInfo.diagnosticEngineTimeout', params: { code } } satisfies Message
  if (['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].includes(code)) {
    return { key: 'itemInfo.diagnosticEngineInvalid', params: { code } } satisfies Message
  }
  if (typeof error.code === 'number') return { key: 'itemInfo.diagnosticEngineRejected', params: { code } } satisfies Message
  return { key: 'itemInfo.diagnosticEngineConnectionFailed', params: { code } } satisfies Message
}

const catalogUnavailable = (): Message => ({ key: 'itemInfo.diagnosticCatalogUnavailable', params: {} } satisfies Message)

/** Metadata only. Attribute/trait/effect rendering awaits a fixed successful fixture. */
export async function readItemInformation(client: CatalogClient, typeId: number): Promise<ItemInformation> {
  try {
    const result = await client.type(typeId)
    if (result.status === 'unavailable') return { item: null, diagnostic: catalogUnavailable(),
      unavailableReason: result.reason, source: 'unavailable' }
    if (result.value.typeId !== typeId) return { item: null,
      diagnostic: { key: 'itemInfo.diagnosticIdentityMismatch', params: { typeId } } satisfies Message, source: 'unavailable' }
    return { item: result.value, source: client.source ?? 'unavailable', diagnostic: client.source === 'display-fixture'
      ? { key: 'itemInfo.diagnosticFixture', params: {} } satisfies Message
      : { key: 'itemInfo.diagnosticMetadataPending', params: {} } satisfies Message }
  } catch (error) {
    return { item: null, diagnostic: error instanceof HostClientError
      ? engineFailure(error) : { key: 'itemInfo.diagnosticReadFailed', params: {} } satisfies Message, source: 'unavailable' }
  }
}
