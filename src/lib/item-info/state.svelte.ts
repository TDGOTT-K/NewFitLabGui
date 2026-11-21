import type { CatalogClient } from '../catalog/types'

export interface ItemInfoRequest { typeId: number; ship: boolean; client: CatalogClient; origin: HTMLElement | null }

class ItemInfoState {
  request = $state.raw<ItemInfoRequest | null>(null)
  private locator: ((request: ItemInfoRequest) => void) | null = null
  registerLocator(locator: (request: ItemInfoRequest) => void) {
    this.locator = locator
    return () => { if (this.locator === locator) this.locator = null }
  }
  locate() {
    if (this.request && !this.request.ship) this.locator?.(this.request)
  }
  open(typeId: number, client: CatalogClient, origin: HTMLElement | null, ship = false) {
    this.request = { typeId, client, origin, ship }
  }
  close(restoreFocus = true) {
    const origin = this.request?.origin
    this.request = null
    if (restoreFocus && origin?.isConnected && origin.checkVisibility()) origin.focus({ preventScroll: true })
  }
}

export const itemInfo = new ItemInfoState()
