import { languages, isLanguage, readLanguage, translateFor, t as legacyT, gameName, type Language, type Parameters } from '../i18n/translator'
import { t as keyedT, renderMessage as keyedMessage, formatNumber, formatDate, type Message, type MessageKey, type MessageArgs } from '../i18n/keyed/messages'
import { officialName } from '../catalog/localization'
import type { CatalogBranch, CatalogItem } from '../catalog/types'
import type { HostNames } from '../engine/host-contract'
export { languages, type Language }

class LanguagePreference {
  current = $state<Language>(readLanguage({ getItem: key => localStorage.getItem(key) }, navigator.language))
  // Methods read reactive state inside Svelte bindings; stored model strings remain canonical.
  text(source: unknown) { return translateFor(this.current, source) }
  t(key: string, params?: Parameters) { return legacyT(this.current, key, params) }
  name(name: string, english = '') { return gameName(name, english, this.current) }
  official(names: HostNames | undefined, english?: string) { return officialName(names, this.current, english) }
  item(item: Pick<CatalogItem, 'name' | 'englishName' | 'names'>) { return item.names ? this.official(item.names, item.englishName)! : this.name(item.name, item.englishName) }
  /** Existing branch presentation only; canonical names/paths and fixture fallback stay unchanged. */
  branch(branch: Pick<CatalogBranch, 'name' | 'names'>): string {
    return branch.names ? this.official(branch.names) ?? keyedT(this.current, 'catalog.metadataUnavailable') : this.text(branch.name)
  }
  path(item: CatalogItem) { return item.path.map((key, index) => item.pathNames
    ? this.official(item.pathNames[index]) ?? keyedT(this.current, 'catalog.metadataUnavailable') : this.text(key)) }
  number(value: number, options?: Intl.NumberFormatOptions) { return formatNumber(this.current, value, options) }
  date(value: Date | number, options?: Intl.DateTimeFormatOptions) { return formatDate(this.current, value, options) }
  set(value: string) {
    if (!isLanguage(value)) return
    this.current = value
    try { localStorage.setItem('fitlab-language', value) }
    catch { /* Selection still works if optional persistence is blocked. */ }
  }
}
export const language = new LanguagePreference()

/** Reactive keyed API for all migrated/new UI. Legacy language.text/t remain unmigrated. */
export function t<K extends MessageKey>(key: K, ...args: MessageArgs<K>): string {
  return keyedT(language.current, key, ...args)
}
export function renderMessage(message: Message): string {
  return keyedMessage(language.current, message)
}
