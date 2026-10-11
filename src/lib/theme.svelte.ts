const KEY = 'fitlab.theme'

function readLightPreference(): boolean {
  try { return localStorage.getItem(KEY) === 'light' }
  catch { return false } // Optional persistence must not prevent app startup.
}

class Theme {
  light = $state(readLightPreference())
  constructor() { this.apply() }
  toggle() {
    this.setLight(!this.light)
  }
  setLight(light: boolean) {
    this.light = light
    try { localStorage.setItem(KEY, this.light ? 'light' : 'dark') }
    catch { /* Theme switching remains available without persistence. */ }
    this.apply()
  }
  private apply() { document.documentElement.classList.toggle('light', this.light) }
}

export const theme = new Theme()
