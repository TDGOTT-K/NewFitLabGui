<script lang="ts">
  import { onMount } from 'svelte'
  import { t, renderMessage } from '../settings/language.svelte'
  import { workbench, type DraftChoice } from '../workbench/store.svelte'
  let dialog: HTMLDialogElement
  let cancel: HTMLButtonElement
  let origin: HTMLElement | null = null

  $effect(() => {
    if (workbench.transition && !dialog.open) {
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
      dialog.showModal(); cancel.focus()
    } else if (!workbench.transition && dialog.open) {
      dialog.close(); if (origin?.isConnected) origin.focus()
    }
  })
  function choose(choice: DraftChoice) { void workbench.resolveTransition(choice) }
  onMount(() => {
    const bridge = window.fitlabDraftClose
    let active: string | null = null
    const unsubscribe = bridge?.subscribe(request => {
      active = request.id
      void workbench.requestQuit().then(approved => {
        if (active === request.id) bridge.reply(request.id, approved)
      }).catch(() => { if (active === request.id) bridge.reply(request.id, false) })
    }, id => { if (id === active) { active = null; workbench.revokeQuitApproval() } })
    // Subscription exists before readiness. Main blocks close until this point.
    bridge?.ready()
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (workbench.dirty && !workbench.quitApproved) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => { unsubscribe?.(); window.removeEventListener('beforeunload', beforeUnload) }
  })
</script>

<dialog id="draft-transition-dialog" bind:this={dialog} aria-labelledby="draft-transition-title"
  aria-describedby="draft-transition-description" aria-busy={workbench.transitionBusy}
  oncancel={event => { event.preventDefault(); choose('cancel') }}>
  <h2 id="draft-transition-title">{t('draftGuard.title')}</h2>
  <p id="draft-transition-description">{t('draftGuard.message', { name: workbench.transition?.name ?? '' })}</p>
  {#if !workbench.canSaveFullDraft}<p id="draft-save-unavailable">{t('draftGuard.saveUnavailable')}</p>{/if}
  {#if workbench.transitionError}<p role="alert">{renderMessage(workbench.transitionError)}</p>{/if}
  <div class="choices">
    <button data-draft-choice="save" disabled={!workbench.canSaveFullDraft || workbench.transitionBusy || workbench.saving}
      aria-describedby={!workbench.canSaveFullDraft ? 'draft-save-unavailable' : undefined} onclick={() => choose('save')}>{t('draftGuard.save')}</button>
    <button data-draft-choice="discard" disabled={workbench.transitionBusy} onclick={() => choose('discard')}>{t('draftGuard.discard')}</button>
    <button data-draft-choice="cancel" bind:this={cancel} disabled={workbench.transitionBusy} onclick={() => choose('cancel')}>{t('draftGuard.cancel')}</button>
  </div>
</dialog>

<style>
  dialog, dialog :global(*) { box-sizing: border-box; }
  dialog { width: min(520px, calc(100vw - 40px)); max-height: calc(100vh - 40px); overflow: auto; padding: 20px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  h2 { font-size: 16px; margin-top: 0; overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.7; white-space: break-spaces; overflow-wrap: anywhere; }
  .choices { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
  button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
</style>
