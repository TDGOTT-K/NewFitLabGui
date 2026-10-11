import zhCN from './catalogs/zh-CN.json' with { type: 'json' }
import zhTW from './catalogs/zh-TW.json' with { type: 'json' }
import en from './catalogs/en.json' with { type: 'json' }
import ja from './catalogs/ja.json' with { type: 'json' }
import de from './catalogs/de.json' with { type: 'json' }
import ru from './catalogs/ru.json' with { type: 'json' }
import fr from './catalogs/fr.json' with { type: 'json' }
import { parseMessage, formatMessage, type MessageNode } from './format.mjs'
import type { Language } from '../languages'
import type { Message, MessageKey, MessageArgs } from './schema'
export type { Message, MessageKey, MessageArgs } from './schema'

export const catalogs: Record<Language, Record<MessageKey, string>> = { 'zh-CN': zhCN, 'zh-TW': zhTW, en, ja, de, ru, fr }
const compiled = new Map<string, MessageNode[]>()

/** Explicit locale for logic/tests. UI imports reactive t(key, params) from settings. */
export function t<K extends MessageKey>(locale: Language, key: K, ...args: MessageArgs<K>): string {
  const catalog = catalogs[locale]
  if (!Object.hasOwn(catalog, key)) throw new Error(`Unknown message key: ${key}`)
  const id = `${locale}:${key}`
  let nodes = compiled.get(id)
  if (!nodes) { nodes = parseMessage(catalog[key]); compiled.set(id, nodes) }
  return formatMessage(nodes, locale, args[0] ?? {})
}

/** Logic retains key/params until presentation, so errors update with the locale. */
export function renderMessage(locale: Language, message: Message): string {
  // The discriminated Message union enforces parameter correspondence at the boundary.
  const nodes = parseMessage(catalogs[locale][message.key])
  return formatMessage(nodes, locale, message.params)
}

export function formatNumber(locale: Language, value: number, options?: Intl.NumberFormatOptions): string {
  if (!Number.isFinite(value)) throw new Error('Cannot format unavailable/non-finite number')
  return new Intl.NumberFormat(locale, options).format(value)
}
export function formatDate(locale: Language, value: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, options).format(value)
}
