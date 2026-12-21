<script lang="ts">
  import { onMount } from 'svelte'

  let { x, y, width, height, z, complete, onlock }: {
    x: number; y: number; width: number; height: number; z: number; complete: boolean; onlock: () => void
  } = $props()
  const w = $derived(width + 12), h = $derived(height + 12)
  const outline = $derived(`M ${w/2} 6 H ${w-10} Q ${w-6} 6 ${w-6} 10 V ${h-10} Q ${w-6} ${h-6} ${w-10} ${h-6} H 10 Q 6 ${h-6} 6 ${h-10} V 10 Q 6 6 10 6 Z`)
  const id = $props.id()
  let orbit: SVGPathElement
  let head: SVGEllipseElement
  let tail: SVGGElement
  let aura: HTMLDivElement

  onMount(() => {
    if (complete) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    const drops = [...tail.querySelectorAll('ellipse')]
    function frame(time: number) {
      if (!aura?.isConnected || complete) return
      const progress = Math.min(1, Math.max(0, (time - start) / 800))
      aura.style.setProperty('--lock-progress', String(progress))
      if (!reduced) {
        const length = orbit.getTotalLength()
        const position = (element: SVGEllipseElement, distance: number) => {
          const point = orbit.getPointAtLength(distance), next = orbit.getPointAtLength((distance + 1) % length)
          const angle = Math.atan2(next.y - point.y, next.x - point.x) * 180 / Math.PI
          element.setAttribute('transform', `translate(${point.x} ${point.y}) rotate(${angle})`)
        }
        drops.forEach((drop, i) => {
          const width = 2.7 * (1 - i / drops.length) + 0.75
          drop.setAttribute('rx', String(width + 1))
          drop.setAttribute('ry', String(width * 0.65 + Math.sin(time * 0.025 - i * 0.8) * 0.35))
          drop.setAttribute('opacity', String(1 - i / drops.length * 0.85))
          position(drop, (progress * length - i * 3 + length) % length)
        })
        position(head, progress * length)
      }
      if (progress < 1) animation = requestAnimationFrame(frame)
      else onlock()
    }
    let animation = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(animation)
  })
</script>

<div bind:this={aura} class="lock-aura" class:complete aria-hidden="true" style:left={x - 6 + 'px'} style:top={y - 6 + 'px'}
  style:width={w + 'px'} style:height={h + 'px'} style:z-index={z}>
  <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`}>
    <defs><filter {id} x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="0.9" /><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 2.8 -0.55" />
    </filter></defs>
    <path bind:this={orbit} class="gold-orbit" d={outline} />
    <g bind:this={tail} class="liquid-tail" filter={`url(#${id})`}>{#each Array(15) as _}<ellipse />{/each}</g>
    <ellipse bind:this={head} class="liquid-head" rx="3" ry="1.4" />
  </svg>
</div>

<style>
  .lock-aura { position: fixed; pointer-events: none; overflow: visible; }
  svg { overflow: visible; }
  .gold-orbit { fill: none; stroke: var(--explain-orbit); stroke-width: 1; opacity: .65; }
  .liquid-tail { fill: var(--explain-tail); opacity: .78; }
  .liquid-head { fill: var(--explain-head); filter: drop-shadow(0 0 2px var(--explain-head-glow)); }
  .complete .liquid-tail, .complete .liquid-head { opacity: 0; transition: opacity .18s; }
  .complete .gold-orbit { stroke: var(--explain-lock-text); opacity: .95; filter: drop-shadow(0 0 3px var(--explain-orbit-glow)); }
  @media (prefers-reduced-motion: reduce) {
    .liquid-tail, .liquid-head { display: none; }
    .lock-aura:not(.complete) .gold-orbit { opacity: calc(.35 + var(--lock-progress, 0) * .6); }
  }
</style>
