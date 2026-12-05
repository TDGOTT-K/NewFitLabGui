import { describe, expect, it, vi } from 'vitest'
import type { Page } from '@playwright/test'
import { waitForCatalogIdle } from '../../tests/helpers/catalog-search'

function isolatedPage() {
  let idle = false
  const pending: (() => void)[] = []
  const waitFor = vi.fn(async () => {
    if (!idle) await new Promise<void>(resolve => pending.push(resolve))
  })
  const locator = vi.fn(() => ({ waitFor }))
  return {
    page: { locator } as unknown as Page, locator, waitFor,
    finish() { idle = true; pending.splice(0).forEach(resolve => resolve()) },
    begin() { idle = false },
  }
}

describe('catalog completion synchronization', () => {
  it('waits for the exact idle attribute, not visibility or a fixed delay, within the existing 5s expectation limit', async () => {
    const context = isolatedPage(), completed = vi.fn()
    const waiting = waitForCatalogIdle(context.page).then(completed)
    await Promise.resolve()
    expect(completed).not.toHaveBeenCalled()
    expect(context.locator.mock.calls).toEqual([['#tree[aria-busy="false"]']])
    expect(context.waitFor.mock.calls).toEqual([[{ state: 'attached', timeout: 5_000 }]])
    context.finish(); await waiting
    expect(completed).toHaveBeenCalledOnce()
  })

  it('does not reuse completion across requests or independent pages', async () => {
    const first = isolatedPage(), second = isolatedPage()
    first.finish(); await waitForCatalogIdle(first.page)
    first.begin()
    const firstDone = vi.fn(), secondDone = vi.fn()
    const pendingFirst = waitForCatalogIdle(first.page).then(firstDone)
    const pendingSecond = waitForCatalogIdle(second.page).then(secondDone)
    await Promise.resolve()
    expect(firstDone).not.toHaveBeenCalled(); expect(secondDone).not.toHaveBeenCalled()
    first.finish(); await pendingFirst
    expect(secondDone).not.toHaveBeenCalled()
    second.finish(); await pendingSecond
    expect(first.waitFor).toHaveBeenCalledTimes(2)
    expect(second.waitFor).toHaveBeenCalledOnce()
  })

  it('returns immediately when already idle, without another search or a cached result', async () => {
    const context = isolatedPage()
    context.finish(); await waitForCatalogIdle(context.page); await waitForCatalogIdle(context.page)
    expect(context.locator).toHaveBeenCalledTimes(2)
    expect(context.waitFor).toHaveBeenCalledTimes(2)
  })

  it('propagates a missing/held-tree deadline failure without retry, fallback or suppressed assertions', async () => {
    const context = isolatedPage(), timeout = new Error('existing deadline')
    context.waitFor.mockRejectedValueOnce(timeout)
    await expect(waitForCatalogIdle(context.page)).rejects.toBe(timeout)
    expect(context.waitFor).toHaveBeenCalledOnce()
  })
})
