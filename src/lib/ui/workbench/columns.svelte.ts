const preference = 'newfitlab.gui.workbench-widths.v1'
type Side = 'left' | 'right'
type Widths = Record<Side, number>
type Drag = { side: Side; handle: HTMLElement; id: number; x: number; width: number }

function readWidths(): Widths | null {
  try {
    const pair = JSON.parse(localStorage.getItem(preference) ?? 'null')
    if (Number.isFinite(pair?.left) && pair.left > 0 && Number.isFinite(pair.right) && pair.right > 0) {
      return { left: pair.left, right: pair.right }
    }
  } catch { /* An unavailable or corrupt preference should not block the editor. */ }
  return null
}

function fitColumns(total: number, desired: Widths) {
  const room = total - 700 // 200px per side, 300px for the fitting.
  const left = Math.max(0, desired.left - 200), right = Math.max(0, desired.right - 200)
  if (left + right <= room) return { left: 200 + left, right: 200 + right }
  // Divide the spare space proportionally, even for very large finite preferences.
  const scale = Math.max(left, right)
  const share = (left / scale) / (left / scale + right / scale)
  return { left: 200 + share * room, right: 200 + (1 - share) * room }
}

export class WorkbenchColumns {
  private preferred = readWidths()
  private total = $state(0)
  private workspace?: HTMLElement
  widths = $state.raw<Widths | null>(null)
  drag = $state.raw<Drag | null>(null)

  attach(workspace: HTMLElement) {
    this.workspace = workspace
    const layout = () => this.layout()
    const observer = new ResizeObserver(layout)
    observer.observe(workspace)
    window.addEventListener('resize', layout)
    layout()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', layout)
      this.finish()
      this.workspace = undefined
    }
  }

  private layout() {
    if (!this.workspace) return
    this.total = this.workspace.clientWidth
    if (innerWidth <= 820 || this.total < 700) {
      this.finish()
      this.widths = null
      this.workspace.style.removeProperty('grid-template-columns')
      return
    }
    const defaults = innerWidth <= 1100 ? { left: 260, right: 220 } : { left: 300, right: 260 }
    this.widths = fitColumns(this.total, this.preferred ?? defaults)
    const { left, right } = this.widths
    this.workspace.style.gridTemplateColumns = left + 'px minmax(300px, 1fr) ' + right + 'px'
  }

  position(side: Side) {
    if (!this.widths) return undefined
    return (side === 'left' ? this.widths.left : this.total - this.widths.right) + 'px'
  }

  maximum(side: Side) {
    return this.total - 300 - (this.widths?.[side === 'left' ? 'right' : 'left'] ?? 200)
  }

  private adjust(side: Side, start: number, delta: number) {
    if (!this.widths) return
    const width = start + (side === 'left' ? delta : -delta)
    this.preferred = { ...this.widths, [side]: Math.max(200, Math.min(width, this.maximum(side))) }
    this.layout()
  }

  private persist() {
    try {
      if (this.preferred) localStorage.setItem(preference, JSON.stringify(this.preferred))
      else localStorage.removeItem(preference)
    } catch { /* Keep using the in-memory layout for this entry. */ }
  }

  start(side: Side, event: PointerEvent & { currentTarget: HTMLElement }) {
    if (!this.widths || this.drag || event.button !== 0 || !event.isPrimary) return
    const handle = event.currentTarget
    event.preventDefault()
    // Capturing the pointer must not blur an unfinished title or tag edit.
    handle.setPointerCapture(event.pointerId)
    this.drag = { side, handle, id: event.pointerId, x: event.clientX, width: this.widths[side] }
  }

  move(event: PointerEvent) {
    const drag = this.drag
    if (drag?.id === event.pointerId && drag.handle.hasPointerCapture(drag.id)) {
      this.adjust(drag.side, drag.width, event.clientX - drag.x)
    }
  }

  finish(event?: PointerEvent) {
    const drag = this.drag
    if (!drag || (event && (event.pointerId !== drag.id || event.currentTarget !== drag.handle))) return
    this.drag = null
    if (drag.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id)
    this.persist()
  }

  key(side: Side, event: KeyboardEvent) {
    if (!this.widths || this.drag || event.isComposing || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    this.adjust(side, this.widths[side], (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 30 : 10))
    this.persist()
  }

  reset() {
    if (!this.widths || this.drag) return
    this.preferred = null
    this.persist()
    this.layout()
  }
}
