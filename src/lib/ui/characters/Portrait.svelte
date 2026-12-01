<script lang="ts">
  import { renderMessage, t } from "../../settings/language.svelte"
  import { BUILTIN_AVATARS, type Avatar } from '../../characters/avatars'
  let { level = 0, custom = false, avatar }: { level?: number; custom?: boolean; avatar?: Avatar } = $props()
  const levels = ['0', 'I', 'II', 'III', 'IV', 'V']
  const choice = $derived(BUILTIN_AVATARS.find(choice => choice.id === avatar))
  const shownLevel = $derived(typeof avatar === 'string' && avatar.startsWith('level-') ? Number(avatar.slice(6)) : level)
</script>
{#if avatar && typeof avatar !== 'string'}
  <img src={avatar.png} data-avatar="custom" alt={t('avatars.customImage')} />
{:else}
<svg viewBox="0 0 36 36" role="img" data-avatar={typeof avatar === 'string' ? avatar : undefined} aria-label={choice ? renderMessage(choice.label) : custom ? t('characters.custom') : level === 5 ? t('characters.allFivePortrait') : t('workbenchTitle.noSkills')}>
  {#if choice?.path}
    <path d={choice.path} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />
  {:else if custom && !choice}
    <circle cx="18" cy="12" r="6" fill="none" stroke="currentColor" />
    <path d="M6 32v-4c0-12 24-12 24 0v4" fill="none" stroke="currentColor" />
  {:else}
    <path d="M5 3h26v23l-13 7L5 26Z" fill="currentColor" fill-opacity=".08" stroke="currentColor" />
    <text x="18" y="19" text-anchor="middle" font-size="15" font-family="Segoe UI" fill="currentColor">{levels[shownLevel]}</text>
    {#each [0,1,2,3,4] as i}<rect x={8+i*4} y="23" width="3" height="4" fill="currentColor" fill-opacity={i < shownLevel ? 1 : .15} />{/each}
  {/if}
</svg>
{/if}
<style>
  svg, img { width:100%; height:100%; }
  img { display:block; object-fit:contain; }
</style>
