type Offset = { top: number; left: number }

export type WorkbenchScroll = {
  fitting?: Offset
  inspector?: Offset
  tree?: Offset
}

export function readOffset(pane: HTMLElement | undefined): Offset | undefined {
  if (pane?.isConnected) return { top: pane.scrollTop, left: pane.scrollLeft }
}

export function restoreOffset(pane: HTMLElement | undefined, offset: Offset | undefined) {
  // The browser clamps against the current content and supports either scroll direction.
  if (pane?.isConnected && offset) pane.scrollTo({ ...offset, behavior: 'instant' })
}

/** A new pane starts at zero. While its content is pending, carry an untouched
 * offset through another departure. Any newer scroll retires that offset. */
export function pendingOffset(offset: Offset | undefined, isCurrent: () => boolean) {
  let pending = offset
  const readPending = (pane: HTMLElement | undefined) => {
    const actual = readOffset(pane)
    return isCurrent() && actual && !actual.top && !actual.left ? pending : undefined
  }
  const cancel = () => { pending = undefined }
  return {
    cancel,
    read: (pane: HTMLElement | undefined) => readPending(pane) ?? readOffset(pane),
    restore(pane: HTMLElement | undefined) {
      const value = readPending(pane)
      cancel()
      restoreOffset(pane, value)
    },
  }
}
