<script lang="ts">
  import { language } from "./lib/settings/language.svelte"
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
    const title = { library: '装配库', characters: '角色管理', fitting: '装配工作台', sandbox: '战斗沙盒' }[route.current]
    document.title = 'EVE FitLab · ' + language.text(title)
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
      <p class="kicker">{language.text("COMBAT SANDBOX / 战斗沙盒")}</p>
      <h1>{language.text("战斗沙盒")}</h1>
    {/if}
  </main>
{/if}

<style>
  main { padding: 14px 14px 0; }
  .kicker { margin: 0; font-size: var(--font-size-tiny); letter-spacing: 1px; color: var(--muted); }
</style>
