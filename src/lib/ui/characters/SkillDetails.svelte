<script lang="ts">
  import { language, t } from '../../settings/language.svelte'
  import type { HostNames } from '../../catalog/metadata'
  import { SkillDetailsController, restoreSkillDetailsFocus, type SkillDetailsRequest, type SkillDetailsState } from '../../characters/details'

  let { request, onclosed }: { request: SkillDetailsRequest | null; onclosed: (request: SkillDetailsRequest) => void } = $props()
  let panel: HTMLDialogElement
  let closeButton: HTMLButtonElement
  let body: HTMLDivElement
  let shown: SkillDetailsRequest | null = null
  let detailState = $state.raw<SkillDetailsState | null>(null)
  const controller = new SkillDetailsController(value => { detailState = value })
  const reading = $derived(detailState?.request === request ? detailState?.reading : null)
  const description = $derived(reading?.status === 'received' && reading.value.description !== null
    ? language.official(reading.value.description as HostNames) : undefined)
  const displayState = $derived(!reading ? 'loading' : reading.status === 'unavailable'
    ? reading.diagnostic ? 'error' : 'unavailable' : reading.value.description === null ? 'absent'
      : description === undefined ? 'unavailable' : 'available')

  $effect(() => {
    const current = request
    if (!current) return
    void controller.open(current)
    shown = current
    if (!panel.open) panel.showModal()
    body.scrollTop = 0; closeButton.focus({ preventScroll: true })
    return () => {
      controller.close(current)
      if (shown === current) {
        shown = null
        if (panel.open) panel.close()
        onclosed(current)
      }
    }
  })
  function dismiss() {
    const current = shown
    if (!current) return
    shown = null; controller.close(current)
    if (panel.open) panel.close()
    onclosed(current)
    restoreSkillDetailsFocus(current.origin, panel, document)
  }
</script>

<dialog id="character-skill-details" class="skill-details-dialog" bind:this={panel}
  aria-labelledby="character-skill-details-title" aria-describedby="character-skill-details-note"
  aria-busy={displayState === 'loading'} data-state={displayState} data-type-id={request?.skill.typeId}
  oncancel={event => { event.preventDefault(); dismiss() }} onclose={() => { if (!panel.open) dismiss() }}>
  <div class="flow-head"><b id="character-skill-details-title">{request ? language.item(request.skill) : ''}</b>
    <button type="button" bind:this={closeButton} aria-label={t('characters.closeSkillDetails')} onclick={dismiss}>×</button>
  </div>
  <div class="flow-body" bind:this={body}>
    <div role="status">
      {#if displayState === 'loading'}<p>{t('characters.skillDetailsLoading')}</p>
      {:else if displayState === 'error'}<p>{t('characters.skillDetailsFailed')}</p>
      {:else if displayState === 'absent'}<p>{t('characters.skillDetailsAbsent')}</p>
      {:else if displayState === 'unavailable'}<p>{t('characters.infoUnavailable')}</p>
      {:else}<p data-description-state={description === '' ? 'empty' : 'present'}>{description}</p>{/if}
    </div>
    <small id="character-skill-details-note">{t('characters.skillDetailsNote')}</small>
  </div>
</dialog>

<style>
  /* Active public character-manager.js:74 and style.css:14/313, not fixture stubs. */
  dialog, dialog :global(*) { box-sizing:border-box; }
  .skill-details-dialog { padding:0; width:410px; max-width:calc(100vw - 30px); color:var(--text); background:var(--panel); border:1px solid var(--line); }
  .skill-details-dialog::backdrop { background:var(--dialog-backdrop); }
  .flow-head { display:flex; justify-content:space-between; align-items:center; padding:12px 18px; border-bottom:1px solid var(--line); }
  .flow-head b { min-width:0; overflow-wrap:anywhere; }
  .flow-head button { flex-shrink:0; }
  .flow-body { padding:16px; max-height:65vh; overflow:auto; scrollbar-width:thin; overflow-wrap:anywhere; }
  p { white-space:pre-wrap; }
</style>
