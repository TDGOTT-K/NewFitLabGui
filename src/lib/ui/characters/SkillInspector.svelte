<script lang="ts">
  import { tick } from 'svelte'
  import { language, t } from '../../settings/language.svelte'
  import type { HostNames } from '../../catalog/metadata'
  import { skillInspectorPosition, type SkillInspection } from '../../characters/inspector'

  let { inspection, anchor, name }: { inspection: SkillInspection; anchor: HTMLElement; name: string } = $props()
  let tooltip: HTMLDivElement
  let left = $state(10), top = $state(10)
  const pixels = (value: number) => value + 'px'
  const description = $derived(inspection.status === 'available'
    ? language.official(inspection.description as HostNames) : undefined)
  const displayState = $derived(inspection.status === 'available' && description === undefined ? 'unavailable' : inspection.status)
  $effect(() => {
    inspection; name; language.current
    const origin = anchor
    let active = true
    void tick().then(() => {
      if (!active || !origin.isConnected || !tooltip) return
      const position = skillInspectorPosition(origin.getBoundingClientRect(), tooltip.getBoundingClientRect(),
        { width: innerWidth, height: innerHeight })
      left = position.left; top = position.top
    })
    return () => { active = false }
  })
</script>

<div id="character-skill-inspector" class="skill-hover" role="tooltip" bind:this={tooltip}
  aria-busy={inspection.status === 'loading'} data-state={displayState}
  data-inspected-skill-type-id={inspection.typeId} data-level={inspection.level ?? 'name'}
  style:left={pixels(left)} style:top={pixels(top)}>
  <strong>{inspection.level === null ? t('characters.skillInspectorName', { name })
    : t('characters.skillInspectorLevel', { name, level: inspection.level })}</strong>
  <div role="status">
    {#if inspection.status === 'loading'}<p>{t('characters.skillInspectorLoading')}</p>
    {:else if inspection.status === 'error'}<p>{t('characters.skillInspectorFailed')}</p>
    {:else if inspection.status === 'available' && description !== undefined}
      <!-- Raw official eve-markup remains inert text, never trusted HTML. Empty is not missing. -->
      <p data-description-state={description === '' ? 'empty' : 'present'}>{description}</p>
    {:else}<p>{t('characters.skillInspectorUnavailable')}</p>{/if}
  </div>
  <small>{t('characters.skillInspectorNote')}</small>
</div>

<style>
  /* Measured public skill-hover.js/style.css:819; colors stay in renderer tokens. */
  .skill-hover { position:fixed; z-index:2000; width:340px; max-width:calc(100vw - 20px); box-sizing:border-box; padding:16px; background:var(--panel); color:var(--text); border:1px solid var(--line); box-shadow:0 12px 36px var(--skill-inspector-shadow); pointer-events:none; overflow-wrap:anywhere; }
  .skill-hover p { white-space:pre-wrap; line-height:1.6; }
  .skill-hover small { opacity:.6; }
</style>
