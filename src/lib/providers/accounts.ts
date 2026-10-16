import type { Message } from '../i18n/keyed/messages'

export interface AccountMetadata { characterId: number; name: string; lastSync: string | null }
export const accountCodes = ['HOST_UNAVAILABLE', 'ENCRYPTION_UNAVAILABLE', 'RELOGIN_REQUIRED', 'PORT_BUSY', 'LOGIN_BUSY',
  'LOGIN_CANCELLED', 'LOGIN_TIMEOUT', 'INVALID_CALLBACK', 'INVALID_RESPONSE', 'PROVIDER_UNAVAILABLE', 'STORAGE_FAILED',
  'ACCOUNT_MISSING', 'INVALID_REQUEST', 'IPC_DENIED', 'METHOD_DENIED'] as const
export type AccountCode = typeof accountCodes[number]
export interface AccountStatus {
  characters: AccountMetadata[]
  startupSyncIds: number[]
  errors: { characterId: number; code: AccountCode }[]
  encryptionAvailable: boolean
  hostAvailable: false
  marketEnabled: boolean
  code: AccountCode | null
}
export interface AccountBridge {
  status(): Promise<unknown>
  login(): Promise<unknown>
  sync(characterId: number): Promise<unknown>
  forget(characterId: number): Promise<unknown>
  startup(characterId: number, enabled: boolean): Promise<unknown>
  market(enabled: boolean): Promise<unknown>
}
declare global { interface Window { fitlabAccounts?: AccountBridge } }
const id = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const code = (v: unknown): v is AccountCode => accountCodes.includes(v as AccountCode)
export function validAccountStatus(value: unknown): value is AccountStatus {
  if (!object(value) || Object.keys(value).sort().join(',') !== 'characters,code,encryptionAvailable,errors,hostAvailable,marketEnabled,startupSyncIds' ||
    !Array.isArray(value.characters) || value.characters.length > 100 || !value.characters.every(c => object(c) &&
      Object.keys(c).sort().join(',') === 'characterId,lastSync,name' && id(c.characterId) && typeof c.name === 'string' &&
      c.name.length > 0 && c.name.length <= 200 && !/[\x00-\x1f\x7f]/.test(c.name) &&
      (c.lastSync === null || typeof c.lastSync === 'string' && Number.isFinite(Date.parse(c.lastSync))))) return false
  const ids = value.characters.map(c => c.characterId)
  return new Set(ids).size === ids.length && Array.isArray(value.startupSyncIds) &&
    value.startupSyncIds.every(n => id(n) && ids.includes(n)) && new Set(value.startupSyncIds).size === value.startupSyncIds.length &&
    Array.isArray(value.errors) && value.errors.length <= 100 && value.errors.every(e => object(e) &&
      Object.keys(e).sort().join(',') === 'characterId,code' && ids.includes(e.characterId) && code(e.code)) &&
    typeof value.encryptionAvailable === 'boolean' && value.hostAvailable === false && typeof value.marketEnabled === 'boolean' &&
    (value.code === null || code(value.code))
}
export async function accountResult(request: () => Promise<unknown>): Promise<AccountStatus> {
  try { const result = await request(); if (validAccountStatus(result)) return result } catch { /* No raw errors in UI. */ }
  throw new Error('PROVIDER_UNAVAILABLE')
}
export function accountDiagnostic(code: AccountCode | null): Message | null {
  switch (code) {
    case null: return null
    case 'HOST_UNAVAILABLE': return { key: 'accounts.hostUnavailable', params: {} } satisfies Message
    case 'ENCRYPTION_UNAVAILABLE': return { key: 'accounts.noEncryption', params: {} } satisfies Message
    case 'RELOGIN_REQUIRED': return { key: 'accounts.relogin', params: {} } satisfies Message
    case 'PORT_BUSY': return { key: 'accounts.portBusy', params: {} } satisfies Message
    case 'LOGIN_BUSY': return { key: 'accounts.loginBusy', params: {} } satisfies Message
    case 'LOGIN_CANCELLED': return { key: 'accounts.cancelled', params: {} } satisfies Message
    case 'LOGIN_TIMEOUT': return { key: 'accounts.timeout', params: {} } satisfies Message
    case 'STORAGE_FAILED': return { key: 'accounts.storageFailed', params: {} } satisfies Message
    case 'ACCOUNT_MISSING': return { key: 'accounts.missing', params: {} } satisfies Message
    default: return { key: 'accounts.failed', params: {} } satisfies Message
  }
}
