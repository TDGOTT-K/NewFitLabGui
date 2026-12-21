import type { Snippet } from 'svelte'

/** Presentation rows only. A catalog declaration is not a calculation step. */
export interface ExplanationRow {
  label: string
  value: string
  kind?: 'source' | 'user'
  child?: Explanation
}
export interface ExplanationRows {
  terms?: ExplanationRow[]
  conditions?: ExplanationRow[]
}
export interface Explanation extends ExplanationRows {
  title: string
  result: string
  lockable?: boolean
  interactive?: Snippet
  deferred?: symbol
}

type Reader = () => Explanation
export const anchors = new WeakMap<HTMLElement, Reader>()

/** Keep context and producer inputs off the DOM, including nested rows. */
export function explain(element: HTMLElement, read: Reader | undefined) {
  const tab = element.getAttribute('tabindex')
  function update(reader: Reader | undefined) {
    if (reader) {
      anchors.set(element, reader)
      element.setAttribute('data-explain', '')
      element.tabIndex = 0
    } else {
      anchors.delete(element)
      element.removeAttribute('data-explain')
      if (tab === null) element.removeAttribute('tabindex')
      else element.setAttribute('tabindex', tab)
    }
  }
  update(read)
  return { update, destroy: () => update(undefined) }
}

type Loader = () => Promise<ExplanationRows>
interface Entry { load: Loader; pending?: Promise<ExplanationRows> }
export class ExpiredDetail extends Error {}

/** One opaque key per exact owner, item, attribute and locale. The caller owns
 * admission, including matching the actual producer response to that snapshot. */
export class DeferredDetails {
  private entries = new Map<symbol, Entry>()

  register(key: symbol, load: Loader) {
    if (!this.entries.has(key)) {
      this.entries.set(key, { load })
      if (this.entries.size > 2048) this.entries.delete(this.entries.keys().next().value!)
    }
    return key
  }

  load(key: symbol) {
    const entry = this.entries.get(key)
    if (!entry) return Promise.reject<ExplanationRows>(new ExpiredDetail())
    return entry.pending ??= Promise.resolve().then(entry.load).then(rows => {
      if (this.entries.get(key) !== entry) throw new ExpiredDetail()
      return rows
    }).catch(error => {
      delete entry.pending
      throw error
    })
  }
}

export const details = new DeferredDetails()
