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
  /** Pending regions have references but are not claimed as implemented. */
  implemented: boolean
}

export const REGIONS: Region[] = [
  { name: 'header-library', hash: '#library', selector: 'header', implemented: true },
  { name: 'header-characters', hash: '#characters', selector: 'header', implemented: true },
  { name: 'header-fitting', hash: '#library', action: 'fitting', selector: 'header', implemented: true },
  { name: 'header-light', hash: '#library', theme: 'light', selector: 'header', implemented: true },
  { name: 'library-tree', hash: '#library', selector: '#library-nav', implemented: false },
  { name: 'library-row', hash: '#library', selector: '.library-row', implemented: false },
  { name: 'library-light', hash: '#library', theme: 'light', selector: '#library-page', implemented: false },
  { name: 'fitting-title', hash: '#library', action: 'fitting', selector: '#editor-page .title', implemented: false },
  { name: 'equipment-browser', hash: '#library', action: 'fitting', selector: '.browser', implemented: false },
  { name: 'fitting-slots', hash: '#library', action: 'fitting', selector: '.fitting', implemented: false },
  { name: 'fitting-inspector', hash: '#library', action: 'fitting', selector: '.inspector', implemented: false },
  { name: 'fitting-status', hash: '#library', action: 'fitting', selector: 'footer.status', implemented: false },
  { name: 'characters', hash: '#characters', selector: '#characters-page', implemented: false },
  { name: 'settings', hash: '#library', action: 'settings', selector: '#flow-dialog', implemented: false },
  { name: 'about', hash: '#library', action: 'about', selector: '#flow-dialog', implemented: false },
  { name: 'item-info', hash: '#library', action: 'info', selector: '#info-window', implemented: false },
]
