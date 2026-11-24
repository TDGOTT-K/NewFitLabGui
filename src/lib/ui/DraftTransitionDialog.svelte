<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { t, renderMessage } from '../settings/language.svelte'
  import { workbench, type DraftChoice } from '../workbench/store.svelte'
  import { loadoutDrafts, type LoadoutDraft } from '../loadouts/draft.svelte'
  import { validPlan } from '../loadouts/model'
  import type { Message } from '../i18n/keyed/messages'
  let dialog: HTMLDialogElement
  let cancel: HTMLButtonElement
  let origin: HTMLElement | null = null
  let planDialog: HTMLDialogElement
  let planCancel: HTMLButtonElement
  let pendingPlan = $state<LoadoutDraft | null>(null)
  let planError = $state<Message | null>(null)
  let planSaveAcknowledged = $state(false)
  let quitSessionFailed = $state(false)
  let planQueue: LoadoutDraft[] = []
  let planAnswer: ((approved: boolean) => void) | null = null
  const revokePlans = () => { for (const draft of Object.values(loadoutDrafts)) draft.revokeQuitApproval() }
  $effect(() => {
    for (const draft of Object.values(loadoutDrafts)) {
      if (!draft.sessionReady) continue
      const snapshot = draft.sessionSnapshot()
      untrack(() => draft.cacheSession(snapshot))
    }
  })

  $effect(() => {
    if ((pendingPlan || quitSessionFailed) && !planDialog.open) { planDialog.showModal(); planCancel.focus() }
    else if (!pendingPlan && !quitSessionFailed && planDialog.open) planDialog.close()
  })
  function requestPlans() {
    revokePlans()
    quitSessionFailed = false; planError = null; planSaveAcknowledged = false
    planQueue = Object.values(loadoutDrafts).filter(draft => draft.dirty || draft.busy)
    if (!planQueue.length) return Promise.resolve(true)
    pendingPlan = planQueue.shift()!
    return new Promise<boolean>(resolve => { planAnswer = resolve })
  }
  function choosePlan(choice: DraftChoice) {
    if (!pendingPlan) { quitSessionFailed = false; planError = null; planSaveAcknowledged = false; return }
    if (choice === 'cancel') {
      revokePlans(); pendingPlan = null; planQueue = []; planSaveAcknowledged = false; planAnswer?.(false); planAnswer = null
      return
    }
    if (pendingPlan.busy) return
    if (choice === 'save') {
      planSaveAcknowledged = false
      const result = pendingPlan.save({ getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) })
      if (!result.ok) {
        planError = { key: result.reason === 'conflict' ? 'loadouts.conflict' : result.reason === 'corrupt' ? 'loadouts.libraryCorrupt'
          : result.reason === 'unavailable' ? 'loadouts.libraryUnavailable' : result.reason === 'invalid' ? 'loadouts.invalid'
          : result.reason === 'session-failed' ? 'loadouts.sessionFailed' : 'loadouts.storageFailed', params: {} }
        return
      }
      if ('sessionRetirementFailed' in result && result.sessionRetirementFailed) {
        // The saved library is already acknowledged. Keep the close decision
        // open with separate saved/cache feedback, never roll that write back.
        planSaveAcknowledged = true; planError = { key: 'loadouts.sessionFailed', params: {} }
        return
      }
    }
    // Discard consents to this exact snapshot, without destroying the draft if
    // fitting consent or another editor later cancels the native close.
    pendingPlan.approveQuit(); planError = null; planSaveAcknowledged = false; pendingPlan = planQueue.shift() ?? null
    if (!pendingPlan) { planAnswer?.(true); planAnswer = null }
  }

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
    const session = { getItem: (key: string) => sessionStorage.getItem(key), setItem: (key: string, value: string) => sessionStorage.setItem(key, value),
      removeItem: (key: string) => sessionStorage.removeItem(key) }
    const library = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
    for (const owner of ['fitting', 'characters'] as const) loadoutDrafts[owner].connectSession(owner, session, library)
    const bridge = window.fitlabDraftClose
    let active: string | null = null
    const unsubscribe = bridge?.subscribe(request => {
      active = request.id
      void requestPlans().then(approved => approved && active === request.id ? workbench.requestQuit() : false).then(approved => {
        if (active !== request.id) { workbench.revokeQuitApproval(); revokePlans(); return }
        // Retire only after ALL owners consent. A subsequent native veto restores
        // the same dirty caches via revokePlans; a document reload never retires.
        if (approved && !Object.values(loadoutDrafts).every(draft => draft.retireForQuit())) {
          approved = false; quitSessionFailed = true; planError = { key: 'loadouts.sessionFailed', params: {} }
        }
        if (!approved) { workbench.revokeQuitApproval(); revokePlans() }
        if (active === request.id) bridge.reply(request.id, approved)
      }).catch(() => { workbench.revokeQuitApproval(); revokePlans(); if (active === request.id) bridge.reply(request.id, false) })
    }, id => { if (id === active) { active = null; workbench.revokeQuitApproval(); revokePlans() } })
    // Subscription exists before readiness. Main blocks close until this point.
    bridge?.ready()
    const beforeUnload = (event: BeforeUnloadEvent) => {
      for (const draft of Object.values(loadoutDrafts)) draft.cacheSession()
      if ((workbench.dirty && !workbench.quitApproved) || Object.values(loadoutDrafts).some(draft => draft.blocksUnload)) {
        event.preventDefault(); event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => { unsubscribe?.(); planAnswer?.(false); revokePlans(); window.removeEventListener('beforeunload', beforeUnload) }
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

<dialog id="loadout-quit-dialog" bind:this={planDialog} aria-labelledby="loadout-quit-title" aria-busy={pendingPlan?.busy ?? false}
  oncancel={event => { event.preventDefault(); choosePlan('cancel') }}>
  <h2 id="loadout-quit-title">{t('loadouts.draft')}</h2>
  <p>{t('draftGuard.message', { name: pendingPlan?.plan?.name ?? t('loadouts.new') })}</p>
  {#if planSaveAcknowledged}<p role="status">{t('loadouts.saved')}</p>{/if}
  {#if planError}<p role="alert">{renderMessage(planError)}</p>{/if}
  <div class="choices">
    <button data-loadout-quit-choice="save" disabled={!pendingPlan || pendingPlan.busy || !validPlan(pendingPlan.plan)} onclick={() => choosePlan('save')}>{t('draftGuard.save')}</button>
    <button data-loadout-quit-choice="discard" disabled={!pendingPlan || pendingPlan.busy} onclick={() => choosePlan('discard')}>{t('draftGuard.discard')}</button>
    <button data-loadout-quit-choice="cancel" bind:this={planCancel} onclick={() => choosePlan('cancel')}>{t('draftGuard.cancel')}</button>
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
