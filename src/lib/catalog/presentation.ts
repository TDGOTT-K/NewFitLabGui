import { HostClientError } from '../engine/host-contract'
import type { Message } from '../i18n/keyed/messages'

/** Same safe-code policy as the Host boundary; never retain exception text or data. */
export function catalogFailure(error: unknown, fallback: Message): Message {
  if (!(error instanceof HostClientError)) return fallback
  const code = typeof error.code === 'number' ? String(error.code)
    : /^[A-Z_]+$/.test(error.code) ? error.code : 'ENGINE_FAILURE'
  if (code === 'ENGINE_START') return { key: 'catalog.engineStart', params: { code } } satisfies Message
  if (['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].includes(code)) {
    return { key: 'catalog.engineDisconnected', params: { code } } satisfies Message
  }
  if (code === 'ENGINE_TIMEOUT') return { key: 'catalog.engineTimeout', params: { code } } satisfies Message
  if (['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].includes(code)) {
    return { key: 'catalog.engineInvalid', params: { code } } satisfies Message
  }
  if (typeof error.code === 'number') return { key: 'catalog.engineRejected', params: { code } } satisfies Message
  return { key: 'catalog.engineConnectionFailed', params: { code } } satisfies Message
}
