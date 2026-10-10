<script lang="ts">
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
</script>

<AppHeader />
<main>
  {#if route.current === 'library'}
    <p class="kicker">FIT LIBRARY / 装配库</p>
    <h1>装配库</h1>
  {:else if route.current === 'characters'}
    <p class="kicker">CHARACTERS / 角色管理</p>
    <h1>角色管理</h1>
  {:else if route.current === 'sandbox'}
    <p class="kicker">COMBAT SANDBOX / 战斗沙盒</p>
    <h1>战斗沙盒</h1>
  {:else}
    <p class="kicker">FITTING WORKBENCH / 装配工作台</p>
    <h1>装配工作台</h1>
  {/if}
</main>

<style>
  main { padding: 14px 14px 0; }
  .kicker { margin: 0; font-size: var(--font-size-tiny); letter-spacing: 1px; color: var(--muted); }
</style>
