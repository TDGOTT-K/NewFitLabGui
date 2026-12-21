import type { CatalogClient } from '../catalog/types'

export interface ItemInfoRequest { typeId: number; ship: boolean; client: CatalogClient; origin: HTMLElement | null }

class ItemInfoState {
  request = $state.raw<ItemInfoRequest | null>(null)
  private locator: ((request: ItemInfoRequest, current: () => boolean) => void) | null = null
  registerLocator(locator: (request: ItemInfoRequest, current: () => boolean) => void) {
    this.locator = locator
    return () => { if (this.locator === locator) this.locator = null }
  }
  locate() {
    const request = this.request
    if (request && !request.ship) this.locator?.(request, () => this.request === request)
  }
  locateFitted(typeId: number, client: CatalogClient, origin: HTMLElement, current: () => boolean) {
    const info = this.request
    this.locator?.({ typeId, client, origin, ship: false }, () => this.request === info && current())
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
