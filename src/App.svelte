<script lang="ts">
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
  import Library from './lib/ui/Library.svelte'
  import Workbench from './lib/ui/workbench/Workbench.svelte'
  import Characters from './lib/ui/characters/Characters.svelte'
</script>

<AppHeader />
<Library hidden={route.current !== 'library'} />
<Characters hidden={route.current !== 'characters'} />
{#if route.current === 'fitting'}
  <Workbench />
{:else if route.current === 'sandbox'}
  <main>
    {#if route.current === 'sandbox'}
      <p class="kicker">COMBAT SANDBOX / 战斗沙盒</p>
      <h1>战斗沙盒</h1>
    {/if}
  </main>
{/if}

<style>
  main { padding: 14px 14px 0; }
  .kicker { margin: 0; font-size: var(--font-size-tiny); letter-spacing: 1px; color: var(--muted); }
</style>
