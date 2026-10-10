<script lang="ts">
  import AppHeader from './lib/ui/AppHeader.svelte'
  import { route } from './lib/router.svelte'
  import Library from './lib/ui/Library.svelte'
  import { librarySelection } from './lib/library/selection.svelte'
</script>

<AppHeader />
<Library hidden={route.current !== 'library'} />
{#if route.current !== 'library'}
  <main>
    {#if route.current === 'characters'}
      <p class="kicker">CHARACTERS / 角色管理</p>
      <h1>角色管理</h1>
    {:else if route.current === 'sandbox'}
      <p class="kicker">COMBAT SANDBOX / 战斗沙盒</p>
      <h1>战斗沙盒</h1>
    {:else}
      <p class="kicker">FITTING WORKBENCH / 装配工作台</p>
      <h1>装配工作台</h1>
      {#if librarySelection.fit}
        <h2>{librarySelection.fit.name}</h2>
        <p>{librarySelection.fit.notes}</p>
        <p>固定演示样例 · 工作台尚未实现，未接入计算引擎。</p>
        <a href="#library">← 装配库</a>
      {/if}
    {/if}
  </main>
{/if}

<style>
  main { padding: 14px 14px 0; }
  .kicker { margin: 0; font-size: var(--font-size-tiny); letter-spacing: 1px; color: var(--muted); }
</style>
