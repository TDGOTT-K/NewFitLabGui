import type { LoadoutSlot } from '../catalog/types'

export type BrowserKind = LoadoutSlot['kind']
export class PlanBrowserView {
  query = $state('')
  // Scroll is presentation-only, not an input to catalog searches.
  scroll = 0
}

/** Public plan-browser.js:8–15. Per owner, per kind/slot; never persisted. */
export class PlanBrowserNavigation {
  kind = $state<BrowserKind>('implant')
  slot = $state<number | null>(null)
  private views = new Map<string, PlanBrowserView>()
  get view() {
    const key = `${this.kind}/${this.slot ?? 'all'}`
    let view = this.views.get(key)
    if (!view) { view = new PlanBrowserView(); this.views.set(key, view) }
    return view
  }
  select(kind: BrowserKind, slot: number | null = null) {
    this.kind = kind; this.slot = slot
  }
}

export const planBrowserNavigation = {
  fitting: new PlanBrowserNavigation(), characters: new PlanBrowserNavigation(),
}
