import { describe, expect, it, vi } from 'vitest'
import { catalogLocation } from './location'
import type { CatalogClient, CatalogItem, CatalogResults } from './types'

const item = (typeId: number): CatalogItem => ({ typeId, name: String(typeId), englishName: String(typeId), groupId: 1, path: ['a', 'b'] })
const page = (ids: number[], nextOffset?: number, total = 3): CatalogResults => ({ source: 'engine', items: ids.map(item), total, ...(nextOffset === undefined ? {} : { nextOffset }) })
function client(...pages: CatalogResults[]) {
  const search = vi.fn(async (_request: import('./types').CatalogQuery) => pages.shift()!)
  return { search, adapter: { search } as unknown as CatalogClient }
}
describe('authoritative equipment location paging', () => {
  it('retains actual accumulated pages and continuation, stops at the target', async () => {
    const { adapter, search } = client(page([1], 1), page([2], 2), page([3]))
    const controller = new AbortController(), request = { query: '', filter: null, signal: controller.signal }
    expect(await catalogLocation(adapter, request, 2, () => true)).toEqual(page([1, 2], 2))
    expect(search.mock.calls).toEqual([[request], [{ ...request, offset: 1 }]])
  })
  it('does not fetch continuation for a first-page match', async () => {
    const { adapter, search } = client(page([1], 1))
    expect(await catalogLocation(adapter, { query: '' }, 1, () => true)).toEqual(page([1], 1))
    expect(search).toHaveBeenCalledTimes(1)
  })
  it('absent/unavailable catalog results remain absent, without fabricated rows or totals', async () => {
    for (const response of [page([]), { source: 'unavailable', items: [], unavailable: 'missing' } satisfies CatalogResults]) {
      const { adapter, search } = client(response)
      expect(await catalogLocation(adapter, { query: '' }, 2, () => true)).toEqual(response)
      expect(search).toHaveBeenCalledTimes(1)
    }
  })
  it('does not queue another page after a superseding query/close', async () => {
    const { adapter, search } = client(page([1], 1))
    expect(await catalogLocation(adapter, { query: '' }, 2, () => false)).toEqual(page([1], 1))
    expect(search).toHaveBeenCalledTimes(1)
  })
  it('discards a late continuation after cancellation', async () => {
    let current = true
    const { adapter, search } = client(page([1], 1))
    search.mockImplementationOnce(async () => page([1], 1)).mockImplementationOnce(async () => { current = false; return page([2]) })
    expect(await catalogLocation(adapter, { query: '' }, 2, () => current)).toEqual(page([1], 1))
  })
  it.each([
    [page([1], 0)], [page([1], -1)], [page([1], 1.5)],
    [page([1], 1), page([1])], [page([1], 1), page([2], undefined, 4)],
    [page([1], 1), page([2], 1)],
  ])('rejects inconsistent or non-progressing paging %#', async (...pages) => {
    const { adapter } = client(...pages)
    await expect(catalogLocation(adapter, { query: '' }, 99, () => true)).rejects.toMatchObject({ code: 'ENGINE_SCHEMA' })
  })
  it('propagates page failures and never invents a match', async () => {
    const { adapter, search } = client(page([1], 1))
    search.mockImplementationOnce(async () => page([1], 1)).mockRejectedValueOnce(new Error('test-failure'))
    await expect(catalogLocation(adapter, { query: '' }, 2, () => true)).rejects.toThrow('test-failure')
  })
})
