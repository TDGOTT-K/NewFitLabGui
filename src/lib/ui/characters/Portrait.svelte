<script lang="ts">
  import { t } from "../../settings/language.svelte"
  let { level = 0, custom = false }: { level?: number; custom?: boolean } = $props()
  const levels = ['0', 'I', 'II', 'III', 'IV', 'V']
</script>
<svg viewBox="0 0 36 36" role="img" aria-label={custom ? t('characters.custom') : level === 5 ? t('characters.allFivePortrait') : t('workbenchTitle.noSkills')}>
  {#if custom}
    <circle cx="18" cy="12" r="6" fill="none" stroke="currentColor" />
    <path d="M6 32v-4c0-12 24-12 24 0v4" fill="none" stroke="currentColor" />
  {:else}
    <path d="M5 3h26v23l-13 7L5 26Z" fill="currentColor" fill-opacity=".08" stroke="currentColor" />
    <text x="18" y="19" text-anchor="middle" font-size="15" font-family="Segoe UI" fill="currentColor">{levels[level]}</text>
    {#each [0,1,2,3,4] as i}<rect x={8+i*4} y="23" width="3" height="4" fill="currentColor" fill-opacity={i < level ? 1 : .15} />{/each}
  {/if}
</svg>
<style>svg { width:100%; height:100%; }</style>
