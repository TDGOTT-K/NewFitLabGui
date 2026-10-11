import { languages, isLanguage, readLanguage, translateFor, t as legacyT, gameName, type Language, type Parameters } from '../i18n/translator'
import { t as keyedT, renderMessage as keyedMessage, formatNumber, formatDate, type Message, type MessageKey, type MessageArgs } from '../i18n/keyed/messages'
export { languages, type Language }

class LanguagePreference {
  current = $state<Language>(readLanguage({ getItem: key => localStorage.getItem(key) }, navigator.language))
  // Methods read reactive state inside Svelte bindings; stored model strings remain canonical.
  text(source: unknown) { return translateFor(this.current, source) }
  t(key: string, params?: Parameters) { return legacyT(this.current, key, params) }
  name(name: string, english = '') { return gameName(name, english, this.current) }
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
