import type { CatalogClient, LoadoutSlot } from '../catalog/types'
import type { WorkbenchStore } from '../workbench/store.svelte'
import { captureFitted, type FittedTarget } from './fitted'

type PlanContext = { kind: 'plan'; workspace: string; planId: string; item: LoadoutSlot }
type ItemContext = ReturnType<typeof captureFitted> | PlanContext

export interface ItemInfoRequest { typeId: number; ship: boolean; client: CatalogClient; origin: HTMLElement | null; context?: ItemContext }

class ItemInfoState {
  request = $state.raw<ItemInfoRequest | null>(null)
  private locator: ((typeId: number, client: CatalogClient) => void) | null = null
  registerLocator(locator: (typeId: number, client: CatalogClient) => void) {
    this.locator = locator
    return () => { if (this.locator === locator) this.locator = null }
  }
  locateItem(typeId: number, client: CatalogClient) {
    this.locator?.(typeId, client)
  }
  locate() {
    if (this.request && !this.request.ship && this.request.context?.kind !== 'plan') this.locateItem(this.request.typeId, this.request.client)
  }
  open(typeId: number, client: CatalogClient, origin: HTMLElement | null, ship = false) {
    this.request = { typeId, client, origin, ship }
  }
  openFitted(typeId: number, store: WorkbenchStore, origin: HTMLElement | null, target: FittedTarget) {
    this.request = { typeId, client: store.catalogClient, origin, ship: target === 'ship',
      context: captureFitted(store, target, typeId) }
  }
  openPlan(typeId: number, client: CatalogClient, origin: HTMLElement, context: PlanContext) {
    this.request = { typeId, client, origin, ship: false, context }
  }
  close(restoreFocus = true) {
    const origin = this.request?.origin
    this.request = null
    if (restoreFocus && origin?.isConnected && origin.checkVisibility()) origin.focus({ preventScroll: true })
  }
}

export const itemInfo = new ItemInfoState()
