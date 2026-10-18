<script lang="ts">
  import { t, language, renderMessage } from '../settings/language.svelte'
  import { defaultCatalogClient } from '../catalog/adapter'
  import type { CatalogResults } from '../catalog/types'
  import { workbench } from '../workbench/store.svelte'
  import type { Message } from '../i18n/keyed/messages'
  let dialog: HTMLDialogElement
  let search: HTMLInputElement
  let opened = $state(false), query = $state(''), busy = $state(false)
  let result = $state<CatalogResults>({ items: [], source: 'unavailable' })
  let error = $state<Message | null>(null)
  $effect(() => {
    if (!opened) return
    const controller = new AbortController(), current = query
    busy = true; error = null
    const timer = setTimeout(() => {
      void defaultCatalogClient.search({ query: current, filter: { path: ['Category 6'] }, signal: controller.signal }).then(value => {
        if (!controller.signal.aborted) { result = value; busy = false }
      }).catch(() => { if (!controller.signal.aborted) { error = { key: 'personal.failure', params: { code: 'ENGINE_CATALOG' } }; busy = false } })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  })
</script>

<button id="new-personal-fit" onclick={() => { opened = true; dialog.showModal(); search.focus() }}>{t('personal.new')}</button>
<dialog bind:this={dialog} aria-label={t('personal.pick')} onclose={() => { opened = false }}>
  <div class="heading"><h2>{t('personal.pick')}</h2><button aria-label={t('personal.cancel')} onclick={() => dialog.close()}>×</button></div>
  <input bind:this={search} bind:value={query} aria-label={t('personal.search')} placeholder={t('personal.search')} />
  {#if error}<p role="alert">{renderMessage(error)}</p>{/if}
  <div class="ships" aria-busy={busy}>
    {#each result.items as ship (ship.typeId)}
      <button data-ship-id={ship.typeId} disabled={busy} onclick={async () => {
        if (await workbench.newPersonal(ship.typeId, t('personal.defaultName'))) { dialog.close(); location.hash = '#fitting' }
      }}>{language.item(ship)}</button>
    {/each}
  </div>
</dialog>

<style>
  dialog { width: min(520px, calc(100vw - 40px)); max-height: calc(100vh - 60px); background: var(--panel); color: var(--text); border: 1px solid var(--line); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  .heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 { font-size: 16px; }
  input { width: 100%; padding: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--text); box-sizing: border-box; }
  .ships { display: flex; flex-direction: column; max-height: 400px; overflow: auto; padding-top: 10px; }
  .ships button { text-align: left; overflow-wrap: anywhere; }
</style>
