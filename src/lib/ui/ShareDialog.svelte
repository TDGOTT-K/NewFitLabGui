<script lang="ts">
  import { t, renderMessage } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import { onDestroy, tick } from 'svelte'
  import { decodeFitCodes, parsedShareMessage, exportV2 } from '../share/codec'
  import { shareDiagnostic } from '../share/diagnostics'
  import { splitCodes } from '../share/frames'
  import type { PortableFit } from '../share/types'
  import { workbench } from '../workbench/store.svelte'
  import { personalLibrary } from '../library/personal.svelte'

  let { open = $bindable(false), mode = 'import' }: { open?: boolean; mode?: 'import' | 'export' } = $props()
  let dialog: HTMLDialogElement
  let textarea: HTMLTextAreaElement
  let origin: HTMLElement | null = null
  let codes = $state('')
  let status = $state<Message | null>(null)
  let candidate = $state.raw<PortableFit | null>(null)
  let busy = $state(false)
  let generation = 0
  let importing: AbortController | null = null
  function invalidate() {
    generation++; importing?.abort(); importing = null; candidate = null; busy = false
  }
  onDestroy(invalidate)
  $effect(() => {
    if (open && !dialog.open) {
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
      invalidate(); codes = ''; status = null
      dialog.showModal()
      if (mode === 'export') void generate()
      const current = generation
      void tick().then(() => { if (current === generation && open && dialog?.open) textarea?.focus() })
    } else if (!open && dialog.open) close()
  })
  function close(restoreFocus = true) {
    invalidate(); open = false
    if (dialog.open) dialog.close()
    if (restoreFocus && origin?.isConnected) origin.focus()
  }
  // close events are queued: an old event must not cancel a newly opened dialog.
  function closed() { if (open && dialog?.isConnected && !dialog.open) close() }
  function reset() { invalidate(); status = { key: 'share.changed', params: {} } satisfies Message }
  async function parse() {
    const current = ++generation; candidate = null; busy = true; status = { key: 'share.parsing', params: {} } satisfies Message
    try {
      const fit = await decodeFitCodes(splitCodes(codes))
      if (current !== generation || !dialog.open) return
      candidate = fit
      status = parsedShareMessage(fit)
    } catch (error) { if (current === generation) status = shareDiagnostic(error, { key: 'share.errorInvalid', params: {} } satisfies Message) }
    finally { if (current === generation) busy = false }
  }
  async function generate() {
    const current = ++generation; busy = true
    try {
      const result = await exportV2($state.snapshot(workbench.fit), $state.snapshot(workbench.fitting), workbench.fit.characterName)
      if (current === generation && dialog.open) { codes = result.join('\n'); status = { key: 'share.exportGenerated', params: {} } satisfies Message }
    } catch (error) { if (current === generation) status = shareDiagnostic(error, { key: 'share.errorExport', params: {} } satisfies Message) }
    finally { if (current === generation) busy = false }
  }
  async function accept(save: boolean) {
    if (!candidate || busy) return
    const current = ++generation, controller = new AbortController()
    importing = controller; busy = true
    const ownsDialog = () => current === generation && !controller.signal.aborted && open && dialog.open
    try {
      if (!await workbench.importShare(candidate, { signal: controller.signal }) || !ownsDialog()) return
      if (save) {
        const saved = await workbench.savePersonal()
        if (!ownsDialog()) return
        if (!saved) { status = personalLibrary.error; return }
      }
      close(); window.location.hash = '#fitting'
    } finally { if (ownsDialog()) { busy = false; importing = null } }
  }
</script>

<svelte:window onhashchange={() => { if (open) close(false) }} />

<dialog class="share-dialog" bind:this={dialog} aria-label={mode === 'import' ? t('share.importTitle') : t('share.exportTitle')}
  onclose={closed} oncancel={event => { event.preventDefault(); close() }}>
  <div class="heading"><b>{mode === 'import' ? t('share.importTitle') : t('share.exportTitle')}</b><button aria-label={t('share.close')} onclick={() => close()}>×</button></div>
  {#if mode === 'import'}
    <p>{t('share.importNote')}</p>
    <p>{personalLibrary.bridge ? t('personal.importSafety') : t('share.importSafety')}</p>
  {:else}
    <p>{t('share.exportNote')}</p>
  {/if}
  <textarea aria-label={t('share.codeLabel')} maxlength="60000" spellcheck="false" readonly={mode === 'export'} bind:this={textarea} bind:value={codes} oninput={reset}></textarea>
  {#if mode === 'import'}<button disabled={busy || !codes.trim()} onclick={parse}>{t('share.parse')}</button>{/if}
  <p role="status">{status ? renderMessage(status) : t('share.ephemeral')}</p>
  {#if candidate}
    <section aria-label={t('share.previewTitle')}><h3 translate="no">{candidate.name}</h3><p data-share-counts>{candidate.cargo
      ? t('share.preview', { hull: candidate.hullTypeId, modules: candidate.slots.filter(s => s.typeId !== null).length, drones: candidate.drones.length, cargo: candidate.cargo.length })
      : t('share.previewMissingCargo', { hull: candidate.hullTypeId, modules: candidate.slots.filter(s => s.typeId !== null).length, drones: candidate.drones.length })}</p><p translate="no">{candidate.notes}</p></section>
    <button disabled={busy} onclick={() => accept(false)}>{t('share.apply')}</button>
    {#if personalLibrary.bridge}<button disabled={busy} onclick={() => accept(true)}>{t('personal.import')}</button>{/if}
  {/if}
</dialog>

<style>
  dialog, dialog :global(*) { box-sizing: border-box; }
  dialog { width: min(640px, calc(100vw - 40px)); max-height: calc(100vh - 60px); overflow: auto; padding: 20px; border: 1px solid var(--line); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--dialog-backdrop); }
  .heading { display: flex; justify-content: space-between; align-items: center; }
  .heading b { min-width: 0; overflow-wrap: anywhere; }
  .heading button { flex-shrink: 0; }
  button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  h3 { overflow-wrap: anywhere; }
  p { font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }
  textarea { display: block; width: 100%; min-height: 180px; margin: 12px 0; padding: 10px; border: 1px solid var(--line); color: var(--text); background: var(--bg); resize: vertical; }
  section { border-top: 1px solid var(--line); }
</style>
