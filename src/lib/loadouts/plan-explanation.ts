export const PLAN_LOCK_MS = 800
export type PlanExplanationView<T> = { owner: T; mode: 'preview' | 'locked' | 'focus' }

/** Owns the transient view only. There is intentionally no summary request or cache
 * until a compatible producer exists. */
export class PlanExplanation<T> {
  private current: PlanExplanationView<T> | null = null
  private timer?: ReturnType<typeof setTimeout>
  private readonly publish: (view: PlanExplanationView<T> | null) => void

  constructor(publish: (view: PlanExplanationView<T> | null) => void) { this.publish = publish }

  private stopTimer() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private show(owner: T, mode: PlanExplanationView<T>['mode']) {
    this.stopTimer()
    const view = { owner, mode }
    this.current = view
    this.publish(view)
    return view
  }

  enter(owner: T) {
    if (this.current?.owner === owner) { this.cross(); return }
    const view = this.show(owner, 'preview')
    this.timer = setTimeout(() => {
      if (this.current === view) this.show(owner, 'locked')
    }, PLAN_LOCK_MS)
  }

  focus(owner: T) { this.show(owner, 'focus') }

  leave(owner: T) {
    const view = this.current
    if (!view || view.owner !== owner) return
    if (view.mode === 'preview') { this.dismiss(); return }
    this.stopTimer()
    this.timer = setTimeout(() => {
      if (this.current === view) this.dismiss()
    }, 120)
  }

  cross() {
    if (this.current?.mode !== 'preview') this.stopTimer()
  }

  dismiss() {
    this.stopTimer()
    if (!this.current) return false
    this.current = null
    this.publish(null)
    return true
  }
}
