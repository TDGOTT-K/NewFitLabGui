import type { HostNames } from './metadata'
import type { Language } from '../i18n/languages'
import { toTraditional } from '../i18n/vendor/opencc.js'

/** Official maps only: absent selected entry falls back to English, never another locale.
 * Empty official entries are meaningful (e.g. dimensionless units), not missing entries. */
export function officialName(names: HostNames | undefined, locale: Language, english?: string): string | undefined {
  const selected = locale === 'zh-CN' || locale === 'zh-TW' ? 'zh' : locale
  const value = names?.[selected] ?? names?.en ?? english
  return locale === 'zh-TW' && value !== undefined ? toTraditional(value) : value
}

/** Match official entries and the declared English display fallback for local filters. */
export function matchesOfficialName(names: HostNames | undefined, english: string, query: string, prefix = false): boolean {
  const q = query.toLowerCase()
  return [english, ...Object.values(names ?? {})].some(value =>
    prefix ? value.toLowerCase().startsWith(q) : value.toLowerCase().includes(q))
}
