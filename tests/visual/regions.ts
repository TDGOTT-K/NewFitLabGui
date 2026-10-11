export interface Region {
  /** File name under reference/old-ui/ (without .png). */
  name: string
  /** Route hash, e.g. "#library". */
  hash: string
  /** Same selector must exist in old and new UI. */
  selector: string
  /** Allowed fraction of differing pixels. */
  tolerance?: number
  theme?: 'dark' | 'light'
  action?: 'fitting' | 'settings' | 'about' | 'info'
  /** Pending regions are not claimed complete; references may still need operator provision. */
  implemented: boolean
}

export const REGIONS: Region[] = [
  { name: 'header-library', hash: '#library', selector: 'header', implemented: true },
  { name: 'header-characters', hash: '#characters', selector: 'header', implemented: true },
  { name: 'header-fitting', hash: '#library', action: 'fitting', selector: 'header', implemented: true },
  { name: 'header-light', hash: '#library', theme: 'light', selector: 'header', implemented: true },
  { name: 'library-tree', hash: '#library', selector: '#library-nav', implemented: true },
  { name: 'library-row', hash: '#library', selector: '.library-row', implemented: true },
  { name: 'library-light', hash: '#library', theme: 'light', selector: '#library-page', implemented: true },
  { name: 'fitting-title', hash: '#library', action: 'fitting', selector: '#editor-page .title', implemented: true },
  // Frozen dark parity only. Light is checked separately against the isolated live fixture;
  // a frozen light region requires an operator-supplied reference image, not a test-generated one.
  { name: 'equipment-browser', hash: '#library', action: 'fitting', theme: 'dark', selector: '.browser', implemented: true },
  { name: 'fitting-slots', hash: '#library', action: 'fitting', selector: '.fitting', implemented: true },
  // Unavailable-engine geometry only; successful numeric-state acceptance is separate.
  { name: 'fitting-inspector', hash: '#library', action: 'fitting', selector: '.inspector', implemented: true },
  { name: 'fitting-status', hash: '#library', action: 'fitting', selector: 'footer.status', implemented: true },
  { name: 'characters', hash: '#characters', selector: '#characters-page', implemented: true },
  { name: 'settings', hash: '#library', action: 'settings', selector: '#flow-dialog', implemented: true },
  { name: 'about', hash: '#library', action: 'about', selector: '#flow-dialog', implemented: true },
  // Unavailable attributes only. Successful content and a frozen light fixture remain pending.
  { name: 'item-info', hash: '#library', action: 'info', selector: '#info-window', implemented: true },
  // Fixture shell delivered in #14. Frozen dark/light sandbox acceptance remains pending:
  // operator references are absent and workers must not create them. Supplemental isolated
  // style checks and interaction tests do not replace immutable full-surface pixel coverage.
  { name: 'sandbox-shell', hash: '#sandbox', selector: '#sandbox-page', theme: 'dark', implemented: false },
  { name: 'sandbox-shell-light', hash: '#sandbox', selector: '#sandbox-page', theme: 'light', implemented: false },
]
