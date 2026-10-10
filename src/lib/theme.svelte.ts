const KEY = 'fitlab.theme'

class Theme {
  light = $state(localStorage.getItem(KEY) === 'light')
  constructor() { this.apply() }
  toggle() {
    this.light = !this.light
    localStorage.setItem(KEY, this.light ? 'light' : 'dark')
    this.apply()
  }
  private apply() { document.documentElement.classList.toggle('light', this.light) }
}

export const theme = new Theme()
