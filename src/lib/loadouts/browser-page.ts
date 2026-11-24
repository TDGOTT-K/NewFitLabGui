import type { CatalogClient, CatalogItem, LoadoutSlot } from '../catalog/types'

export type PlanBrowserItem = CatalogItem & { declaredSlot: LoadoutSlot }
export type PlanBrowserDragSource = {
  item: PlanBrowserItem
  client: CatalogClient
  current: () => boolean
}

export class BrowserCatalogUnavailable extends Error {
  constructor() { super('unavailable') }
}

/** Category identity narrows search only. It never establishes kind/slot admission. */
export async function loadBrowserPage(client: CatalogClient, query: string, view: { kind: LoadoutSlot['kind']; slot: number | null },
  signal: AbortSignal, offset?: number) {
  signal.throwIfAborted()
  if (!client.loadout) throw new BrowserCatalogUnavailable()
  const result = await client.search({ query, filter: { path: ['Category 20'] }, offset, signal })
  signal.throwIfAborted()
  if (result.source !== 'engine' || result.unavailable) throw new BrowserCatalogUnavailable()
  const items: PlanBrowserItem[] = []
  let metadataUnavailable = false
  // Stdio cannot cancel an in-flight lookup. Do not queue the remaining page
  // after supersession; no guessed slot, category, taxonomy or count fallback.
  for (const item of result.items) {
    signal.throwIfAborted()
    try {
      const resolved = await client.loadout(item.typeId)
      signal.throwIfAborted()
      if (resolved.status !== 'available' || !['implant', 'booster'].includes(resolved.value.kind) ||
        !Number.isSafeInteger(resolved.value.slot) || resolved.value.slot < 1 || resolved.value.slot > 1000) {
        metadataUnavailable = true; continue
      }
      if (resolved.value.kind === view.kind && (view.slot === null || resolved.value.slot === view.slot)) {
        items.push({ ...item, declaredSlot: { kind: resolved.value.kind, slot: resolved.value.slot } })
      }
    } catch { signal.throwIfAborted(); metadataUnavailable = true }
  }
  return { items, metadataUnavailable, nextOffset: result.nextOffset }
}
