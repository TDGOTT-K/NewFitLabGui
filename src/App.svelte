<script lang="ts">
  import { language, t } from "./lib/settings/language.svelte"
  import identity from './lib/ui/public-identity.json'
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
  import Library from './lib/ui/Library.svelte'
  import Workbench from './lib/ui/workbench/Workbench.svelte'
  import Characters from './lib/ui/characters/Characters.svelte'
  import { onMount } from 'svelte'
  import { personalLibrary } from './lib/library/personal.svelte'
  import { workbench } from './lib/workbench/store.svelte'

  onMount(() => { void personalLibrary.load().then(loaded => {
    const selected = personalLibrary.fits.find(fit => fit.id === personalLibrary.selectedId)
    if (loaded && selected) { workbench.openPersonal(selected); location.hash = '#fitting' }
  }) })

  $effect(() => {
    document.documentElement.lang = language.current
    const section = route.current === 'library' ? t('shell.library') : route.current === 'characters'
      ? t('shell.characters') : route.current === 'fitting' ? t('shell.fitting') : t('shell.sandbox')
    document.title = t('shell.documentTitle', { application: identity.application, section })
  })
</script>

<AppHeader />
<Library hidden={route.current !== 'library'} />
<Characters hidden={route.current !== 'characters'} />
{#if route.current === 'fitting'}
  <Workbench />
{:else if route.current === 'sandbox'}
  <main>
    {#if route.current === 'sandbox'}
      <p class="kicker">{t('shell.sandboxKicker')}</p>
      <h1>{t('shell.sandbox')}</h1>
    {/if}
  </main>
{/if}

<style>
  main { padding: 14px 14px 0; }
  .kicker { margin: 0; font-size: var(--font-size-tiny); letter-spacing: 1px; color: var(--muted); }
</style>
