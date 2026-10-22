<script lang="ts">
  import { t, renderMessage } from '../settings/language.svelte'
  import { personalLibrary } from '../library/personal.svelte'
  import { workbench } from '../workbench/store.svelte'
  let dialog: HTMLDialogElement
  let deleting = $state(false), id = $state(''), name = $state('')
  async function remove() {
    deleting = true
    const current = workbench.fit.id === id
    if (await workbench.deletePersonal(id)) {
      if (current) location.hash = '#library'
      dialog.close()
    }
    deleting = false
  }
</script>
<button id="duplicate-fit" disabled={workbench.saving} onclick={() => { void workbench.savePersonal(true) }}>{t('personal.duplicate')}</button>
{#if personalLibrary.fits.some(fit => fit.id === workbench.fit.id)}
  <button id="delete-personal-fit" disabled={workbench.saving} onclick={() => {
    id = workbench.fit.id; name = workbench.fit.name; dialog.showModal()
  }}>{t('personal.delete')}</button>
{/if}
<dialog bind:this={dialog} aria-label={t('personal.delete')}>
  <p>{t('personal.confirm', { name })}</p>
  {#if personalLibrary.error}<p role="alert">{renderMessage(personalLibrary.error)}</p>{/if}
  <button disabled={deleting} onclick={remove}>{t('personal.delete')}</button>
  <button disabled={deleting} onclick={() => dialog.close()}>{t('personal.cancel')}</button>
</dialog>
<style>
  button { font-size: 10px; overflow-wrap: anywhere; white-space: normal; }
  dialog { max-width: min(480px, calc(100vw - 40px)); border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  p { overflow-wrap: anywhere; }
</style>
