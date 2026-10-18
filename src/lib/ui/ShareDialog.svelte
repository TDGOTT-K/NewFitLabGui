<script lang="ts">
  import { t, renderMessage } from '../settings/language.svelte'
  import type { Message } from '../i18n/keyed/messages'
  import { tick } from 'svelte'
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
  $effect(() => {
    if (open && !dialog.open) {
      origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
      codes = ''; candidate = null; status = null; busy = false; generation++
      dialog.showModal()
      void tick().then(() => textarea.focus())
      if (mode === 'export') void generate()
    } else if (!open && dialog.open) dialog.close()
  })
  function close() { generation++; busy = false; candidate = null; open = false; origin?.focus() }
  function reset() { generation++; candidate = null; busy = false; status = { key: 'share.changed', params: {} } satisfies Message }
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
  async function apply() {
    if (!candidate || busy) return
    busy = true
    const approved = await workbench.importShare(candidate)
    busy = false
    if (approved) { dialog.close(); open = false; window.location.hash = '#fitting' }
  }
  async function importPersonal() {
    if (!candidate || busy) return
    busy = true
    if (!await workbench.importShare(candidate)) { busy = false; return }
    const saved = await workbench.savePersonal()
    busy = false
    if (!saved) { status = personalLibrary.error; return }
    dialog.close(); open = false; window.location.hash = '#fitting'
  }
</script>

<dialog class="share-dialog" bind:this={dialog} aria-label={mode === 'import' ? t('share.importTitle') : t('share.exportTitle')} onclose={close}>
  <div class="heading"><b>{mode === 'import' ? t('share.importTitle') : t('share.exportTitle')}</b><button aria-label={t('share.close')} onclick={() => dialog.close()}>×</button></div>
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
    <button disabled={busy} onclick={apply}>{t('share.apply')}</button>
    {#if personalLibrary.bridge}<button disabled={busy} onclick={importPersonal}>{t('personal.import')}</button>{/if}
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
