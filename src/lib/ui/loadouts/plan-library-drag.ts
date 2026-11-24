import type { PlanLayoutKey } from '../../loadouts/layout'
import type { PlanDropIntent } from '../../loadouts/relocate'

const HOLD_MS = 200
const PROGRESS_MS = 120
const DWELL_MS = 650
const EDGE_PX = 24
const selector = '[data-plan-drag-key]'

type Options = {
  enabled: () => boolean
  start: (source: PlanLayoutKey) => boolean
  validate: (intent: PlanDropIntent) => boolean
  commit: (intent: PlanDropIntent) => void
  hold: (value: { x: number; y: number; progress: number } | null) => void
  mark: (row: HTMLElement, intent: PlanDropIntent) => void
  clear: () => void
  end: () => void
}

/** The aside owns the gesture. The scroll list supplies the edge and blank targets. */
export function planLibraryDrag(node: HTMLElement, options: Options) {
  const listeners = new AbortController()
  const config = { signal: listeners.signal, capture: true }
  let press: { row: HTMLElement; pointer: number; x: number; y: number; at: number } | undefined
  let source: HTMLElement | undefined
  let holdFrame = 0, scrollFrame = 0, dwell = 0, suppressContext = 0
  let lastPoint: { x: number; y: number } | null = null
  let hover: { row: HTMLElement; center: boolean; inside: boolean } | null = null
  let drop: PlanDropIntent | undefined
  let marked: HTMLElement | undefined

  function clearHold() {
    cancelAnimationFrame(holdFrame)
    press = undefined
    options.hold(null)
  }
  function mark(row: HTMLElement, intent?: PlanDropIntent) {
    if (marked) delete marked.dataset.planDropIntent
    drop = undefined
    marked = undefined
    options.clear()
    if (!intent || !options.validate(intent)) return
    row.dataset.planDropIntent = intent.mode
    marked = row
    drop = intent
    options.mark(row, intent)
  }
  function clearTarget() {
    window.clearTimeout(dwell)
    hover = null
    mark(node)
  }
  function cancel() {
    clearHold()
    source = undefined
    lastPoint = null
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
    clearTarget()
    options.end()
  }
  function drawHold() {
    if (!press || !options.enabled() || !press.row.isConnected) { clearHold(); return }
    const elapsed = performance.now() - press.at
    if (elapsed >= PROGRESS_MS) {
      options.hold({ x: press.x, y: press.y, progress: Math.min(1, elapsed / HOLD_MS) })
    }
    if (elapsed < HOLD_MS) holdFrame = requestAnimationFrame(drawHold)
  }
  function rowAt(element: EventTarget | null) {
    const row = element instanceof Element ? element.closest<HTMLElement>(selector) : null
    return row && node.contains(row) ? row : null
  }
  function cancelRightDrag(event: MouseEvent) {
    if (!(source || press)) return
    suppressContext = performance.now() + 700
    cancel()
    event.preventDefault()
    event.stopPropagation()
  }
  function pointerDown(event: PointerEvent) {
    if (event.button === 2) { cancelRightDrag(event); return }
    clearHold()
    const row = rowAt(event.target)
    if (event.button !== 0 || event.pointerType !== 'mouse' || row?.draggable !== true || !options.enabled()) return
    press = { row, pointer: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() }
    holdFrame = requestAnimationFrame(drawHold)
  }
  function pointerMove(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointer) return
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6 && performance.now() - press.at < HOLD_MS) {
      clearHold()
    }
  }
  function start(event: DragEvent) {
    const row = rowAt(event.target)
    const key = row?.dataset.planDragKey as PlanLayoutKey | undefined
    if (!row || !key) return
    if (!press || press.row !== row || performance.now() - press.at < HOLD_MS ||
        !options.enabled() || !event.dataTransfer || !options.start(key)) {
      event.preventDefault()
      clearHold()
      return
    }
    clearHold()
    source = row
    suppressContext = 0
    event.dataTransfer.setData('application/x-newfitlab-plan-layout', key)
    event.dataTransfer.effectAllowed = 'move'
  }
  function aim(x: number, y: number, element: Element | null) {
    if (!element || !node.contains(element)) { clearTarget(); return }
    const row = rowAt(element)
    if (row) {
      const target = row.dataset.planDragKey as PlanLayoutKey
      if (target === 'f:') {
        clearTarget()
        mark(row, { mode: 'inside', target: null })
        return
      }
      const rect = row.getBoundingClientRect()
      const ratio = (y - rect.top) / rect.height
      const center = target.startsWith('f:') && ratio > .28 && ratio < .72 && x > rect.left + EDGE_PX
      if (hover?.row !== row || hover.center !== center) {
        clearTarget()
        const current = { row, center, inside: false }
        hover = current
        if (center) dwell = window.setTimeout(() => {
          if (hover !== current || !source || !row.isConnected || !options.enabled()) return
          current.inside = true
          mark(row, { mode: 'inside', target })
        }, DWELL_MS)
      }
      mark(row, { target, mode: hover?.inside ? 'inside' : ratio < .5 ? 'before' : 'after' })
      return
    }
    clearTarget()
    if (element.matches('.plan-list, .plan-library, .plan-library-head, .plan-library-actions, .plan-library-body, [data-plan-drag-blank]')) {
      mark(element as HTMLElement, { mode: 'inside', target: null })
    }
  }
  function scroll() {
    scrollFrame = 0
    if (!source || !lastPoint || !options.enabled()) return
    const list = node.querySelector<HTMLElement>('.plan-list')
    if (!list) return
    const bounds = list.getBoundingClientRect(), { x, y } = lastPoint
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
    const delta = y < bounds.top + EDGE_PX ? -8 : y > bounds.bottom - EDGE_PX ? 8 : 0
    if (!delta) return
    const previous = list.scrollTop
    list.scrollTop += delta
    if (previous !== list.scrollTop) {
      aim(x, y, document.elementFromPoint(x, y))
      scrollFrame = requestAnimationFrame(scroll)
    }
  }
  function over(event: DragEvent) {
    if (!source) return
    if (event.buttons & 2) { cancelRightDrag(event); return }
    if (!options.enabled() || !source.isConnected) { cancel(); return }
    if (event.target instanceof Element) aim(event.clientX, event.clientY, event.target)
    if (drop) event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = drop ? 'move' : 'none'
    lastPoint = { x: event.clientX, y: event.clientY }
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scroll)
  }

  window.addEventListener('pointerdown', event => {
    if (node.contains(event.target as Node) || event.button === 2 && (source || press)) pointerDown(event)
  }, config)
  window.addEventListener('pointermove', pointerMove, config)
  // A second mouse button can fire mousedown without a second pointerdown.
  window.addEventListener('mousedown', event => { if (event.button === 2) cancelRightDrag(event) }, config)
  window.addEventListener('drag', event => { if (event.buttons & 2) cancelRightDrag(event) }, config)
  window.addEventListener('pointerup', clearHold, config)
  window.addEventListener('pointercancel', clearHold, config) // Also sent by Chromium at native drag start.
  window.addEventListener('blur', event => { if (event.target === window) cancel() }, config)
  window.addEventListener('hashchange', cancel, config)
  window.addEventListener('dragend', cancel, config)
  window.addEventListener('keydown', event => { if (event.key === 'Escape') cancel() }, config)
  window.addEventListener('contextmenu', event => {
    if (!source && performance.now() >= suppressContext) return
    event.preventDefault()
    event.stopPropagation()
    suppressContext = 0
    cancel()
  }, config)
  node.addEventListener('dragstart', start, config)
  node.addEventListener('dragover', over, config)
  node.addEventListener('dragleave', event => {
    if (!node.contains(event.relatedTarget as Node | null)) {
      lastPoint = null
      clearTarget()
    }
  }, config)
  node.addEventListener('drop', event => {
    if (!source) return
    event.preventDefault()
    if (options.enabled() && source.isConnected) {
      aim(event.clientX, event.clientY, event.target instanceof Element ? event.target : null)
      if (drop) options.commit(drop)
    }
    cancel()
  }, config)
  return { destroy() { listeners.abort(); cancel() } }
}
