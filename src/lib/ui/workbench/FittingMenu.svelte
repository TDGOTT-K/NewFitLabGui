<script module lang="ts">
  import { workbench } from '../../workbench/store.svelte'

  export function menuAnchor(event: MouseEvent | KeyboardEvent) {
    event.preventDefault()
    event.stopPropagation()
    const origin = event.currentTarget as HTMLElement
    const bounds = origin.getBoundingClientRect()
    const pointer = event instanceof MouseEvent && (event.clientX || event.clientY)
    const owner = workbench.viewOwner, revision = workbench.revision, input = workbench.input
    const catalog = workbench.catalogClient, engine = workbench.engineClient
    return {
      origin,
      x: pointer && event instanceof MouseEvent ? event.clientX : bounds.left,
      y: pointer && event instanceof MouseEvent ? event.clientY : bounds.bottom,
      current: () => origin.isConnected && origin.checkVisibility() && !document.querySelector(':modal') &&
        !workbench.editorDeleted && owner === workbench.viewOwner && revision === workbench.revision &&
        catalog === workbench.catalogClient && engine === workbench.engineClient && input === workbench.input,
    }
  }
</script>

<script lang="ts">
  import { onMount, type Snippet } from 'svelte'

  let { anchor, kind, label, close, children }: {
    anchor: ReturnType<typeof menuAnchor>
    kind: 'ship' | 'slot' | 'rack'
    label: string
    close: (restore?: boolean) => void
    children: Snippet
  } = $props()
  let menu: HTMLDivElement
  const enabled = () => [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]

  $effect(() => { if (!anchor.current()) close(false) })

  onMount(() => {
    if (!anchor.current()) return
    const position = () => {
      menu.style.left = Math.max(8, Math.min(anchor.x, innerWidth - menu.offsetWidth - 8)) + 'px'
      menu.style.top = Math.max(8, Math.min(anchor.y, innerHeight - menu.offsetHeight - 8)) + 'px'
    }
    position()
    if (!menu.querySelector('button')) { close(false); return }
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    ;(enabled()[0] ?? menu).focus({ preventScroll: true })
    return () => observer.disconnect()
  })

  function keys(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Tab' || event.key === 'Escape') {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation() }
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = enabled()
    if (!buttons.length) return
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  function outside(event: Event) {
    if (!event.composedPath().includes(menu)) close(false)
  }
</script>

<svelte:window onpointerdown={outside} onwheel={outside} onresize={() => close(false)} onblur={() => close(false)} />

<div class="context-menu" class:ship-menu={kind === 'ship'} class:fitting-menu={kind !== 'ship'} class:rack-menu={kind === 'rack'}
  role="menu" tabindex="-1" aria-label={label} bind:this={menu} onkeydown={keys}
  onclickcapture={event => {
    if (!anchor.current()) { event.preventDefault(); event.stopPropagation(); close(false) }
  }}>
  {@render children()}
</div>

<style>
  .context-menu { position: fixed; z-index: 100; width: 250px; min-width: 0; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; padding: 5px; background: var(--panel); border: 1px solid var(--floating-border); box-shadow: 0 14px 50px var(--shadow); animation: appear .1s ease-out; }
  .context-menu :global(.menu-title) { padding: 7px 9px 10px; color: var(--muted); font-size: 11px; border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow-wrap: anywhere; }
  .context-menu :global(button) { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; padding: 9px; font-size: 12px; text-align: left; white-space: normal; overflow-wrap: anywhere; }
  .context-menu :global(button:focus) { background: var(--row); outline: 1px solid var(--accent); }
  .context-menu :global(button.danger) { color: var(--danger); }
  .context-menu :global(button.rack-overload) { color: var(--rack-menu-overload); }
  .context-menu :global(svg) { width: 16px; height: 16px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .context-menu :global(.menu-selected-icon) { width: 13px; height: 13px; margin-left: auto; color: var(--accent); }
  @keyframes appear { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .context-menu { animation: none; } }
</style>
