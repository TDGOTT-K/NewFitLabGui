<script lang="ts">
  import { PLAN_LOCK_MS } from '../../loadouts/plan-explanation'

  let { left, top, width, height, locked }: {
    left: number; top: number; width: number; height: number; locked: boolean
  } = $props()
  const w = $derived(width + 12), h = $derived(height + 12)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const start = performance.now()
  let aura: SVGSVGElement

  $effect(() => {
    if (!width || !height) return
    const orbit = aura.querySelector('path')!
    const length = orbit.getTotalLength()
    const head = aura.querySelector<SVGEllipseElement>('.liquid-head')!
    const drops = aura.querySelectorAll<SVGEllipseElement>('.liquid-tail ellipse')
    let frame: number | undefined

    function place(dot: SVGEllipseElement, distance: number) {
      const p = orbit.getPointAtLength(distance)
      const next = orbit.getPointAtLength((distance + 1) % length)
      const angle = Math.atan2(next.y - p.y, next.x - p.x) * 180 / Math.PI
      dot.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${angle})`)
    }
    function draw(time: number) {
      // The dwell timer can finish between two animation frames.
      const progress = locked ? 1 : Math.min(1, Math.max(0, (time - start) / PLAN_LOCK_MS))
      if (reduced) aura.style.setProperty('--lock-progress', String(progress))
      else {
        const distance = progress * length
        place(head, distance)
        drops.forEach((drop, i) => {
          const size = 2.7 * (1 - i / drops.length) + .75
          const wave = Math.sin(time * .025 - i * .8)
          drop.setAttribute('rx', String(size + 1))
          drop.setAttribute('ry', String(size * .65 + wave * .35))
          drop.setAttribute('opacity', String(1 - i / drops.length * .85))
          place(drop, (distance - i * 3 + length) % length)
        })
      }
      if (progress < 1) frame = requestAnimationFrame(draw)
    }
    draw(performance.now())
    return () => { if (frame !== undefined) cancelAnimationFrame(frame) }
  })
</script>

<svg class="lock-aura" class:complete={locked} class:reduced aria-hidden="true"
  style:left={left - 6 + 'px'} style:top={top - 6 + 'px'} width={w} height={h} bind:this={aura}>
  <defs>
    <filter id="plan-lock-liquid" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="0.9" />
      <feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 2.8 -0.55" />
    </filter>
  </defs>
  <path class="gold-orbit" d={`M ${w / 2} 6 H ${w - 10} Q ${w - 6} 6 ${w - 6} 10 V ${h - 10}
    Q ${w - 6} ${h - 6} ${w - 10} ${h - 6} H 10 Q 6 ${h - 6} 6 ${h - 10} V 10 Q 6 6 10 6 Z`} />
  <g class="liquid-tail" filter="url(#plan-lock-liquid)">
    {#each Array(15) as _}<ellipse />{/each}
  </g>
  <ellipse class="liquid-head" rx="3" ry="1.4" />
</svg>

<style>
  .lock-aura { position: fixed; z-index: 2; pointer-events: none; overflow: visible; }
  .gold-orbit { fill: none; stroke: var(--plan-preview-orbit); stroke-width: 1; opacity: .65; }
  .liquid-tail { fill: var(--plan-preview-tail); opacity: .78; }
  .liquid-head { fill: var(--plan-preview-head); filter: drop-shadow(0 0 2px var(--plan-preview-head-glow)); }
  .complete .liquid-tail, .complete .liquid-head { opacity: 0; transition: opacity .18s; }
  .complete .gold-orbit {
    stroke: var(--plan-preview-orbit-locked); opacity: .95; filter: drop-shadow(0 0 3px var(--plan-preview-glow));
  }
  .reduced .liquid-tail, .reduced .liquid-head { display: none; }
  .reduced:not(.complete) .gold-orbit { opacity: calc(.35 + var(--lock-progress, 0) * .6); }
</style>
