<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { language, t } from '../../settings/language.svelte'
  import { details, ExpiredDetail, explain, type Explanation, type ExplanationRow, type ExplanationRows } from './details'
  import LockAura from './LockAura.svelte'

  let { anchor, read, depth, locked = $bindable(false) }: {
    anchor: HTMLElement; read: () => Explanation; depth: number; locked: boolean
  } = $props()
  const id = $derived(depth ? 'stat-explanation-' + depth : 'stat-explanation')
  const detail = $derived(read())
  let resolved = $state.raw<{ key: symbol; rows?: ExplanationRows; expired?: boolean }>()
  const loaded = $derived(resolved?.key === detail.deferred ? resolved : undefined)
  const terms = $derived((loaded?.rows ?? detail).terms ?? [])
  const conditions = $derived((loaded?.rows ?? detail).conditions ?? [])
  const lockable = $derived(!!detail.deferred || !!detail.lockable || [...terms, ...conditions].some(row => row.child))
  const interactive = $derived(!lockable && !!detail.interactive)
  const leaf = $derived(!lockable && !interactive)
  const valueOnly = $derived(leaf && !terms.length && !conditions.length)
  const active = $derived(lockable && locked)
  let panel: HTMLElement
  let bridge: HTMLDivElement
  let box = $state.raw<{ x: number; y: number; width: number; height: number }>()

  function place() {
    if (!panel?.isConnected || !anchor.isConnected) return
    const rect = (anchor.closest('.loadout-quick') ?? anchor).getBoundingClientRect()
    const width = panel.offsetWidth, height = panel.offsetHeight
    let x = rect.left - width - 10
    if (x < 8) x = rect.right + 10
    x = Math.max(8, Math.min(x, innerWidth - width - 8))
    const y = Math.max(8, Math.min(rect.top, innerHeight - height - 8))
    panel.style.left = x + 'px'
    panel.style.top = y + 'px'
    const left = x + width <= rect.left ? x + width : rect.right
    const right = x + width <= rect.left ? rect.left : x
    const top = Math.max(y, rect.top)
    bridge.style.left = left + 'px'
    bridge.style.top = top + 'px'
    bridge.style.width = Math.max(0, right - left) + 'px'
    bridge.style.height = Math.max(0, Math.min(y + height, rect.bottom) - top) + 'px'
    box = { x, y, width, height }
  }

  onMount(() => {
    const key = id
    const description = anchor.getAttribute('aria-describedby')
    anchor.setAttribute('aria-describedby', description ? description + ' ' + key : key)
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    observer.observe(anchor)
    return () => {
      observer.disconnect()
      const remaining = anchor.getAttribute('aria-describedby')?.split(/\s+/).filter(token => token !== key).join(' ')
      if (remaining) anchor.setAttribute('aria-describedby', remaining)
      else anchor.removeAttribute('aria-describedby')
    }
  })
  $effect(() => {
    void language.current
    void detail
    void tick().then(place)
  })
  $effect(() => {
    const key = detail.deferred
    if (!key) return
    let current = true
    const owned = () => current && panel?.isConnected && anchor.isConnected && detail.deferred === key
    void details.load(key).then(rows => {
      if (owned()) resolved = { key, rows }
    }, error => {
      if (owned()) resolved = { key, expired: error instanceof ExpiredDetail }
    })
    return () => { current = false }
  })
</script>

{#snippet lines(rows: ExplanationRow[])}
  {#each rows as row}
    {@const child = depth < 6 ? row.child : undefined}
    <div class="explain-line" class:explain-source={row.kind === 'source'} class:has-detail={!!child}
      use:explain={child ? () => child! : undefined}>
      <span>{row.label}</span>
      <b translate={row.kind === 'user' ? 'no' : undefined}>{row.value}{#if child} <span class="detail-arrow">›</span>{/if}</b>
    </div>
  {/each}
{/snippet}

<div class="explain-bridge" class:locked={active} class:interactive data-depth={depth} bind:this={bridge} style:z-index={149 + depth * 2}></div>
<section {id} bind:this={panel} role="tooltip" aria-label={detail.title} data-depth={depth} style:z-index={150 + depth * 2}
  class="stat-explanation" class:locked={active} class:interactive class:leaf-explanation={leaf}
  class:compact-explanation={leaf && terms.length + conditions.length <= 3} class:value-only={valueOnly}
  inert={!active && !interactive}>
  <div class="explain-heading"><span>{detail.title}</span>{#if valueOnly}<b>{detail.result}</b>{/if}</div>
  {#if lockable}<div class="explain-lock">{active ? t('explanation.locked') : t('explanation.dwell')}</div>{/if}
  {#if detail.interactive}{@render detail.interactive()}{/if}
  {#if terms.length}<div class="explain-terms">{@render lines(terms)}</div>{/if}
  {#if !valueOnly}<div class="explain-result"><span>{t('explanation.result')}</span><b>{detail.result}</b></div>{/if}
  {#if detail.deferred && !loaded?.rows}
    <div class="explain-conditions" role="status">{!loaded ? t('explanation.loading') : loaded.expired ? t('explanation.expired') : t('explanation.failed')}</div>
  {:else if conditions.length}
    <div class="explain-conditions">{@render lines(conditions)}</div>
  {/if}
</section>
{#if lockable && box}
  <LockAura {...box} z={151 + depth * 2} complete={active} onlock={() => { locked = true }} />
{/if}

<style>
  .stat-explanation { position: fixed; width: 340px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; background: var(--panel); border: 1px solid var(--explain-border); box-shadow: 0 8px 32px var(--shadow); color: var(--text); font-size: 12px; line-height: 1.85; overflow-wrap: anywhere; }
  .stat-explanation[data-depth="0"] { width: 350px; }
  .stat-explanation.locked { border-color: var(--explain-locked); }
  .explain-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; background: var(--row); font-weight: 600; border-bottom: 1px solid var(--line); }
  .explain-lock { font-size: 10px; color: var(--muted); padding: 3px 14px 5px; border-bottom: 1px solid var(--line); }
  .locked .explain-lock { color: var(--explain-lock-text); }
  .explain-terms { padding: 9px 14px; }
  .explain-line { display: flex; justify-content: space-between; gap: 16px; padding: 4px 0; font-size: 11px; align-items: baseline; }
  .explain-line > span { color: var(--muted); }
  .explain-line > b { font-weight: 500; text-align: right; font-variant-numeric: tabular-nums; }
  .explain-source { border-bottom: 1px solid var(--line); margin-top: 5px; }
  .explain-source > span { color: var(--text); }
  .explain-result { display: flex; justify-content: space-between; padding: 10px 14px; border-block: 1px solid var(--line); color: var(--accent); background: var(--row); }
  .explain-result b { font-variant-numeric: tabular-nums; }
  .explain-conditions { padding: 8px 14px; }
  .explain-conditions .explain-line { font-size: 10px; }
  .explain-conditions b { color: var(--muted); }
  .explain-bridge { position: fixed; background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .has-detail { cursor: help; border-bottom: 1px dotted var(--line); }
  .has-detail:hover, .has-detail:focus { background: var(--row); outline-color: var(--accent); }
  .detail-arrow { color: var(--accent); margin-left: 4px; }
  .stat-explanation:not(.locked):not(.interactive), .explain-bridge:not(.locked):not(.interactive) { pointer-events: none; }
  .explain-bridge:not(.locked):not(.interactive) { visibility: hidden; }
  .stat-explanation.leaf-explanation { border-color: var(--line); }
  .stat-explanation.compact-explanation { width: max-content; max-width: min(300px, 100vw - 16px); line-height: 1.5; }
  .compact-explanation .explain-heading { padding: 7px 10px; font-size: 11px; gap: 20px; }
  .compact-explanation .explain-terms, .compact-explanation .explain-conditions { padding: 4px 10px; }
  .compact-explanation .explain-result { padding: 6px 10px; }
  .value-only .explain-heading { border: 0; background: transparent; }
  .value-only .explain-heading > b { color: var(--accent); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
</style>
