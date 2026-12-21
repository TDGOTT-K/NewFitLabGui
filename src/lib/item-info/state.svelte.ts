import type { CatalogClient } from '../catalog/types'

export interface InventoryOrigin {
  bay: 'drone' | 'cargo'
  position: number
  count: number
  drone?: { index: number; active: number }
  current: () => boolean
}
export interface ItemInfoRequest {
  typeId: number; ship: boolean; client: CatalogClient; origin: HTMLElement | null
  inventory?: InventoryOrigin
}

class ItemInfoState {
  request = $state.raw<ItemInfoRequest | null>(null)
  private locator: ((request: ItemInfoRequest) => void) | null = null
  registerLocator(locator: (request: ItemInfoRequest) => void) {
    this.locator = locator
    return () => { if (this.locator === locator) this.locator = null }
  }
  locate(request = this.request) {
    if (request && !request.ship && (!request.inventory || request.inventory.current())) this.locator?.(request)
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
