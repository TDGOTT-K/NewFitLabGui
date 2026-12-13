import type { EngineClient } from '../engine/client'
import type { FitInput, FitIssue, FitResult } from '../engine/types'
import { HostClientError } from '../engine/host-contract'
import { t, type Message } from '../i18n/keyed/messages'
import type { Language } from '../i18n/languages'

export interface InspectorEvaluation {
  status: 'unavailable' | 'received'
  result: FitResult | null
  error?: Message
}

/** Only the GUI's scope label and severity are translated; Host diagnostics remain opaque. */
export function formatFitIssue(locale: Language, { severity, path, code, message }: FitIssue): string {
  return t(locale, 'fit.issue', {
    severity: severity === 'error' ? t(locale, 'fit.error') : t(locale, 'fit.warning'),
    path: path ?? t(locale, 'inspector.ship'), code, message,
  })
}

/** Same safe-code policy as the legacy Host boundary; never retain process text/data. */
export function inspectorFailure(cause: unknown): Message {
  if (!(cause instanceof HostClientError)) return { key: 'inspector.evaluationFailed', params: {} } satisfies Message
  const code = typeof cause.code === 'number' ? String(cause.code)
    : /^[A-Z_]+$/.test(cause.code) ? cause.code : 'ENGINE_FAILURE'
  if (code === 'ENGINE_START') return { key: 'inspector.engineStart', params: { code } } satisfies Message
  if (['ENGINE_EXIT', 'ENGINE_EOF', 'ENGINE_CLOSED'].includes(code)) {
    return { key: 'inspector.engineDisconnected', params: { code } } satisfies Message
  }
  if (code === 'ENGINE_TIMEOUT') return { key: 'inspector.engineTimeout', params: { code } } satisfies Message
  if (['ENGINE_PROTOCOL', 'ENGINE_SCHEMA'].includes(code)) {
    return { key: 'inspector.engineInvalid', params: { code } } satisfies Message
  }
  if (typeof cause.code === 'number') return { key: 'inspector.engineRejected', params: { code } } satisfies Message
  return { key: 'inspector.engineConnectionFailed', params: { code } } satisfies Message
}

/** Physical fitting errors are normal Host results: keep both partial stats and issues. */
export async function evaluateInspector(client: EngineClient, input: FitInput): Promise<InspectorEvaluation> {
  try {
    const result = await client.evaluateFit(structuredClone(input))
    const disconnected = result.issues.some(issue => issue.code === 'ENGINE_UNAVAILABLE')
    const unavailable = disconnected ||
      (!Object.keys(result.stats).length && !Object.values(result.items).some(item => Object.keys(item).length))
    // An unavailable reading can still carry current diagnostics or source identity.
    const hasDetails = result.issues.length || result.unsupported?.length || result.engineVersion || result.dataBuild !== undefined
    return { status: unavailable ? 'unavailable' : 'received', result: disconnected || unavailable && !hasDetails ? null : result }
  } catch (cause) {
    return { status: 'unavailable', result: null, error: inspectorFailure(cause) }
  }
}
