import type { Message } from '../i18n/keyed/messages'

/** Locale-independent admission diagnostic; never echo payload/runtime error text. */
export class ShareError extends Error {
  readonly diagnostic: Message
  constructor(diagnostic: Message) {
    super(diagnostic.key)
    this.name = 'ShareError'
    this.diagnostic = diagnostic
  }
}

export function shareDiagnostic(error: unknown, fallback: Message): Message {
  if (error instanceof ShareError) return error.diagnostic
  return fallback
}
