import { languages, isLanguage, readLanguage, translateFor, t, gameName, type Language, type Parameters } from '../i18n/translator'
export { languages, type Language }

class LanguagePreference {
  current = $state<Language>(readLanguage({ getItem: key => localStorage.getItem(key) }, navigator.language))
  // Methods read reactive state inside Svelte bindings; stored model strings remain canonical.
  text(source: unknown) { return translateFor(this.current, source) }
  t(key: string, params?: Parameters) { return t(this.current, key, params) }
  name(name: string, english = '') { return gameName(name, english, this.current) }
  number(value: number, options?: Intl.NumberFormatOptions) { return new Intl.NumberFormat(this.current, options).format(value) }
  set(value: string) {
    if (!isLanguage(value)) return
    this.current = value
    try { localStorage.setItem('fitlab-language', value) }
    catch { /* Selection still works if optional persistence is blocked. */ }
  }
}
export const language = new LanguagePreference()
