import { HostClientError } from '../engine/host-contract'
import type { CatalogClient, CatalogQuery, CatalogResults } from './types'

/** Reveal only real unfiltered pages; never insert a fabricated/pinned search row. */
export async function catalogLocation(client: CatalogClient, request: CatalogQuery, typeId: number,
  current: () => boolean): Promise<CatalogResults> {
  let result = await client.search(request), offset = request.offset ?? 0
  while (current() && !result.unavailable && !result.items.some(item => item.typeId === typeId) && result.nextOffset !== undefined) {
    const next = result.nextOffset
    if (!Number.isSafeInteger(next) || next <= offset) throw new HostClientError('ENGINE_SCHEMA', 'Invalid catalog continuation.')
    const page = await client.search({ ...request, offset: next })
    if (!current()) return result
    if (page.unavailable) return page
    if (page.total !== result.total) throw new HostClientError('ENGINE_SCHEMA', 'Inconsistent catalog total.')
    const items = [...result.items, ...page.items]
    if (new Set(items.map(item => item.typeId)).size !== items.length) throw new HostClientError('ENGINE_SCHEMA', 'Duplicate catalog entries.')
    result = { ...page, items }; offset = next
  }
  return result
}
