<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { language } from '../../settings/language.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import { anchors, type Explanation } from './details'
  import ExplanationPanel from './ExplanationPanel.svelte'

  interface Entry { anchor: HTMLElement; read: () => Explanation; locked: boolean }
  let chain = $state<Entry[]>([])
  let leave: ReturnType<typeof setTimeout> | undefined
  let reflow = false

  function closeFrom(depth: number) {
    clearTimeout(leave)
    if (depth === 0) reflow = false
    chain.splice(depth)
  }

  function show(target: EventTarget | null, focus: boolean) {
    if (!(target instanceof Element)) return
    const anchor = target.closest<HTMLElement>('[data-explain]')
    if (!anchor || !anchor.isConnected) return
    const read = anchors.get(anchor)
    if (!read) return
    const parent = anchor.closest<HTMLElement>('.stat-explanation')
    const depth = parent ? Number(parent.dataset.depth) + 1 : 0
    if (depth > 6 || (depth && !chain[depth - 1]?.locked)) return
    clearTimeout(leave)
    const current = chain[depth]
    if (current?.anchor === anchor) {
      if (focus) current.locked = true
      return
    }
    closeFrom(depth)
    chain.push({ anchor, read, locked: focus })
  }

  function keepDepth(target: EventTarget | null) {
    if (!(target instanceof Element)) return 0
    const surface = target.closest<HTMLElement>('.stat-explanation, .explain-bridge')
    let keep = surface?.matches('.locked, .interactive') ? Number(surface.dataset.depth) + 1 : 0
    chain.forEach((entry, i) => { if (entry.anchor.contains(target)) keep = Math.max(keep, i + 1) })
    return keep
  }

  function track(target: EventTarget | null) {
    clearTimeout(leave)
    const keep = keepDepth(target)
    const preview = chain.findIndex((entry, i) => i >= keep && !entry.locked && !entry.read().interactive)
    if (preview >= 0) closeFrom(preview)
    if (keep < chain.length) leave = setTimeout(() => closeFrom(keep), 120)
  }

  $effect.pre(() => {
    void workbench.viewOwner
    void workbench.computation.inputVersion
    void workbench.displayEvaluation
    void workbench.engineClient
    void workbench.catalogClient
    untrack(() => closeFrom(0))
  })
  $effect.pre(() => {
    void language.current
    untrack(() => {
      reflow = chain.some(entry => entry.locked)
      clearTimeout(leave)
    })
  })
  $effect(() => {
    if (!chain.length) return
    const observer = new MutationObserver(() => {
      const index = chain.findIndex(({ anchor }) => !anchor.isConnected || !anchors.has(anchor) ||
        !!anchor.closest('[hidden]') || !anchor.checkVisibility({ visibilityProperty: true }))
      if (index >= 0) closeFrom(index)
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['hidden', 'class', 'open', 'data-explain'] })
    return () => observer.disconnect()
  })

  onMount(() => {
    const controller = new AbortController()
    const { signal } = controller
    document.addEventListener('pointerover', event => {
      if (reflow) return
      track(event.target)
      show(event.target, false)
    }, { signal })
    document.addEventListener('pointerout', event => { if (!reflow) track(event.relatedTarget) }, { signal })
    document.addEventListener('pointermove', event => {
      if (reflow && (event.movementX || event.movementY)) { reflow = false; track(event.target) }
    }, { signal })
    document.addEventListener('wheel', () => { reflow = false }, { signal, passive: true })
    document.addEventListener('focusin', event => show(event.target, true), { signal })
    document.addEventListener('pointerdown', event => {
      if (chain.length && !keepDepth(event.target)) closeFrom(0)
    }, { signal, capture: true })
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || !chain.length) return
      event.preventDefault()
      event.stopImmediatePropagation()
      closeFrom(chain.length - 1)
    }, { signal, capture: true })
    document.addEventListener('scroll', event => {
      if (reflow || !chain.length || (event.target instanceof Element && event.target.closest('.stat-explanation'))) return
      closeFrom(0)
    }, { signal, capture: true })
    window.addEventListener('resize', () => closeFrom(0), { signal })
    return () => { controller.abort(); clearTimeout(leave) }
  })
</script>

{#each chain as entry, depth (entry.anchor)}
  <ExplanationPanel anchor={entry.anchor} read={entry.read} {depth} bind:locked={entry.locked} />
{/each}

<style>
  :global([data-explain]) { cursor: help; }
  :global([data-explain]:hover) { background: color-mix(in srgb, var(--accent) 6%, transparent); }
</style>
