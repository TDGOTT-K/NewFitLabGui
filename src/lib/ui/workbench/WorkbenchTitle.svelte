<script lang="ts">
  import { language, t, renderMessage } from "../../settings/language.svelte"
  import { tick } from 'svelte'
  import type { Message } from '../../i18n/keyed/messages'
  import { workbench } from '../../workbench/store.svelte'
  import { metadata } from '../../workbench/drafts'
  import ShareDialog from '../ShareDialog.svelte'
  import { shareImage } from '../../share/image.svelte'
  import { personalLibrary } from '../../library/personal.svelte'
  import PersonalFitActions from '../PersonalFitActions.svelte'
  import LoadoutPlans from '../loadouts/LoadoutPlans.svelte'
  import PilotDialog from './PilotDialog.svelte'
  import PlanPicker from './PlanPicker.svelte'
  import EquipmentPreview from './EquipmentPreview.svelte'

  let renaming = $state(false)
  let name = $state('')
  let notes = $state('')
  let tagIndex = $state<number | null>(null)
  let tag = $state('')
  let nameInput = $state<HTMLInputElement>()
  let tagInput = $state<HTMLInputElement>()
  let renameButton = $state<HTMLButtonElement>()
  let addTagButton: HTMLButtonElement
  let notesDialog: HTMLDialogElement
  let notesInput: HTMLTextAreaElement
  let unavailableDialog: HTMLDialogElement
  type Feature = 'pilot' | 'implants' | 'scenario'
  let unavailable = $state<Feature>('pilot')
  let shareOpen = $state(false)
  let exportButton: HTMLButtonElement
  let exportMenu: HTMLDivElement
  let exportOpen = $state(false)

  $effect(() => {
    const menu = exportMenu
    const sync = () => { exportOpen = menu.matches(':popover-open') }
    menu.addEventListener('toggle', sync)
    return () => menu.removeEventListener('toggle', sync)
  })
  function openExport(last = false) {
    exportMenu.showPopover()
    exportOpen = true
    const anchor = exportButton.getBoundingClientRect()
    const width = exportMenu.offsetWidth, height = exportMenu.offsetHeight
    exportMenu.style.left = Math.max(0, Math.min(anchor.left, innerWidth - width)) + 'px'
    exportMenu.style.top = Math.max(0, anchor.bottom + height <= innerHeight ? anchor.bottom : anchor.top - height) + 'px'
    exportMenu.querySelector<HTMLButtonElement>(last ? 'button:last-child' : 'button')?.focus()
  }
  function closeExport() {
    exportMenu.hidePopover()
    exportOpen = false
    if (exportButton.isConnected) exportButton.focus({ preventScroll: true })
  }
  function exportKeys(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.target === exportButton && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault()
      openExport(event.key === 'ArrowUp')
    } else if (event.target instanceof Node && exportMenu.contains(event.target)) {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation() }
        closeExport()
      } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const items = exportMenu.querySelectorAll('button')
        const last = event.key === 'End' || (event.key !== 'Home' && items[0] === event.target)
        items[last ? 1 : 0]?.focus()
      }
    }
  }
  let loadoutDialog: HTMLDialogElement
  let loadoutOpen = $state(false)
  let loadoutButton = $state<HTMLButtonElement>()
  let planPicker: { toggle(): void }
  let planPickerOpen = $state(false)
  let planPickerBusy = $state(false)
  function openLoadouts() { loadoutOpen = true; loadoutDialog.showModal() }
  function closeLoadouts(event: Event) {
    // The native close event can arrive after navigation unbinds this dialog.
    if (!loadoutDialog || loadoutDialog !== event.currentTarget || loadoutDialog.open) return
    loadoutOpen = false
    if (!planPickerOpen) loadoutButton?.focus()
  }
  let pilotOpen = $state(false)
  let pilotButton = $state<HTMLButtonElement>()
  let pilotPicker: { toggle(): void }

  async function rename() {
    name = workbench.fit.name; renaming = true
    await tick(); nameInput?.focus(); nameInput?.select()
  }
  function finishName(commit: boolean) {
    if (!renaming) return
    if (commit && name.trim()) workbench.edit({ ...metadata(workbench.fit), name: name.trim() }, { key: 'workbenchTitle.nameChanged', params: {} } satisfies Message)
    renaming = false
  }
  async function editTag(index: number) {
    tagIndex = index; tag = workbench.fit.tags[index] ?? ''
    await tick(); tagInput?.focus(); tagInput?.select()
  }
  function finishTag(commit: boolean) {
    if (tagIndex === null) return
    if (commit) {
      const tags = [...workbench.fit.tags]
      const value = tag.trim()
      if (!value) tags.splice(tagIndex, 1)
      else tags[tagIndex] = value
      workbench.edit({ ...metadata(workbench.fit), tags: [...new Set(tags)] }, { key: 'workbenchTitle.tagsChanged', params: {} } satisfies Message)
    }
    tagIndex = null
  }
  function editNotes() {
    notes = workbench.fit.notes
    // Native dialog dismissal restores its opener synchronously. Its later
    // close notification must not reclaim focus from a newer picker action.
    notesDialog.showModal(); notesInput.focus()
  }
  function applyNotes(event: SubmitEvent) {
    event.preventDefault()
    workbench.edit({ ...metadata(workbench.fit), notes: notes.trim() }, { key: 'workbenchTitle.notesChanged', params: {} } satisfies Message)
    notesDialog.close()
  }
  function explain(feature: Feature) {
    unavailable = feature
    unavailableDialog.showModal()
  }
  function shortcut(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable], dialog')) return
    const key = event.key.toLowerCase()
    if (key === 'z') { event.preventDefault(); event.shiftKey ? workbench.redo() : workbench.undo() }
    else if (key === 'y') { event.preventDefault(); workbench.redo() }
    else if (key === 's') { event.preventDefault(); workbench.retain(true) }
  }
</script>

<svelte:window onkeydown={event => { exportKeys(event); shortcut(event) }} />

{#snippet pencil()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15Z" /></svg>
{/snippet}

<div class="title" class:personal={!!personalLibrary.bridge} class:localized={language.current !== 'zh-CN'}>
  <div>
    <div class="fit-breadcrumb"><small>{t('workbenchTitle.kicker')}</small><a id="fit-library" href="#library">{t('workbenchTitle.library')}</a></div>
    <div class="fit-name-row">
      {#if renaming}
        <input class="fit-name-input" aria-label={t('workbenchTitle.name')} maxlength="120" bind:value={name} bind:this={nameInput}
          onblur={() => finishName(true)} onkeydown={event => {
            if (event.isComposing) return
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation(); finishName(event.key === 'Enter')
              tick().then(() => renameButton?.focus())
            }
          }} />
      {:else}
        <h1 translate="no">{workbench.fit.name}</h1>
        <button id="rename-fit" class="edit-name-icon" aria-label={t('workbenchTitle.editName')} title={t('workbenchTitle.editNameHint')} bind:this={renameButton} onclick={rename}>{@render pencil()}</button>
      {/if}
    </div>
    <div id="fit-tags" class="fit-tags-row" aria-label={t('workbenchTitle.tags')}>
      {#each workbench.fit.tags as label, index}
        {#if tagIndex !== index}<button class="fit-tag" title={t('workbenchTitle.editTag')} onclick={() => editTag(index)}>{label}</button>{/if}
      {/each}
      {#if tagIndex !== null}
        <input class="fit-tag-input" aria-label={t('workbenchTitle.tags')} maxlength="40" bind:value={tag} bind:this={tagInput}
          onblur={() => finishTag(true)} onkeydown={event => {
            if (event.isComposing) return
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault(); event.stopPropagation(); finishTag(event.key === 'Enter')
              tick().then(() => addTagButton.focus())
            }
          }} />
      {/if}
      <button class="add-fit-tag" aria-label={t('workbenchTitle.addTag')} title={t('workbenchTitle.addTag')} bind:this={addTagButton}
        disabled={workbench.fit.tags.length >= 30} onclick={() => editTag(workbench.fit.tags.length)}>＋</button>
    </div>
  </div>
  <section class="fit-notes" aria-label={t('workbenchTitle.notes')}>
    <div class="fit-notes-heading"><span>{t('workbenchTitle.notesLabel')}</span><button id="edit-fit-notes" class="edit-name-icon" aria-label={t('workbenchTitle.editNotes')} title={t('workbenchTitle.editNotesHint')} onclick={editNotes}>{@render pencil()}</button></div>
    <div id="fit-notes-text" class:is-empty={!workbench.fit.notes}>{workbench.fit.notes || t('workbenchTitle.noNotes')}</div>
  </section>
  <div class="fit-actions">
    <button id="pilot" bind:this={pilotButton} class="pilot-identity" aria-haspopup="dialog" aria-controls="pilot-dialog" aria-expanded={pilotOpen} aria-label={t('workbenchTitle.switchPilot', { name: workbench.fit.characterName })} title={workbench.fit.characterName} onclick={() => pilotPicker.toggle()}>
      <span class="pilot-portrait">
        <svg viewBox="0 0 36 36" aria-hidden="true"><path d="M5 3h26v23l-13 7L5 26Z" fill="currentColor" fill-opacity=".08" stroke="currentColor" />{#if workbench.input.skills.defaultLevel === 0 && Object.values(workbench.input.skills.levels).every(level => level === 0)}<text x="18" y="19" text-anchor="middle" font-size="15" font-family="Segoe UI" fill="currentColor">{language.number(0)}</text>{:else}<circle cx="18" cy="11" r="4" fill="currentColor" /><path d="M11 21a7 7 0 0 1 14 0" fill="currentColor" />{/if}{#each [8, 12, 16, 20, 24] as x}<rect {x} y="23" width="3" height="4" fill="currentColor" fill-opacity=".15" />{/each}</svg>
      </span>
      <span class="pilot-copy"><span class="pilot-caption">{t('workbenchTitle.pilot')}</span><span class="pilot-name">{workbench.fit.characterName}</span></span>
      <svg class="pilot-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button>
    <button id="implant-config" bind:this={loadoutButton} aria-haspopup="menu" aria-controls="plan-picker" aria-expanded={planPickerOpen} disabled={planPickerBusy} aria-label={t('workbenchTitle.implants')} title={t('workbenchTitle.implantPlan')} onclick={() => planPicker.toggle()}>
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M20 27h-9v-5l-4-2 3-5v-4a9 9 0 0 1 18 0v7l-5 5v4" /><rect x="14" y="9" width="8" height="8" rx="2" /><path d="M16 6v3m4-3v3m-4 8v3m4-3v3M11 11h3m-3 4h3m8-4h3m-3 4h3" /></svg>
      <span class="pilot-copy"><span class="pilot-caption">{t('workbenchTitle.implants')}</span>
        {#if workbench.fitting.appliedPlan}
          <span class="pilot-name" translate="no" title={workbench.fitting.appliedPlan.plan.name}>{workbench.fitting.appliedPlan.plan.name}</span>
        {:else}
          <span class="pilot-name">{workbench.input.implants.length + workbench.input.boosters.length ? t('loadouts.installed', { count: workbench.input.implants.length + workbench.input.boosters.length }) : t('workbenchTitle.noPlan')}</span>
        {/if}
      </span>
    </button>
    <span id="save">{personalLibrary.bridge && workbench.personalStatus ? renderMessage(workbench.personalStatus) : renderMessage(workbench.saveLabel)}</span>
    <div id="fit-action-bottom">
      <div class="fit-edit-tools" role="group" aria-label={t('workbenchTitle.editActions')}>
        <button id="undo" disabled={!workbench.past.length} title={t('workbenchTitle.undoHint')} onclick={() => workbench.undo()}>{t('workbenchTitle.undo')}</button>
        <button id="redo" disabled={!workbench.future.length} title={t('workbenchTitle.redoHint')} onclick={() => workbench.redo()}>{t('workbenchTitle.redo')}</button>
        <button id="save-fit" disabled={workbench.saving} title={personalLibrary.bridge ? t('personal.save') : t('workbenchTitle.saveHint')} onclick={() => workbench.retain(true)}>{t('workbenchTitle.save')}</button>
        <button id="export-fit" bind:this={exportButton} aria-haspopup="menu" aria-expanded={exportOpen}
          aria-controls="fit-export-menu" popovertarget="fit-export-menu"
          onclick={event => { event.preventDefault(); if (exportMenu.matches(':popover-open')) closeExport(); else openExport() }}>{t('workbenchTitle.export')}</button>
      </div>
      <button class="scenario-context" aria-haspopup="dialog" title={personalLibrary.bridge ? t('fit.scenarioUnavailable') : t('workbenchTitle.scenarioHint')} onclick={() => explain('scenario')}>{personalLibrary.bridge ? t('fit.scenarioControls') : t('workbenchTitle.scenario')}</button>
    </div>
    {#if personalLibrary.bridge}<div class="personal-actions"><PersonalFitActions /></div>{/if}
    <EquipmentPreview />
  </div>
</div>

<dialog class="notes-dialog" bind:this={notesDialog} aria-labelledby="notes-title">
  <div class="dialog-heading"><b id="notes-title">{t('workbenchTitle.notes')}</b><button aria-label={t('workbenchTitle.closeNotes')} onclick={() => notesDialog.close()}>×</button></div>
  <form id="fit-notes-form" onsubmit={applyNotes}>
    <label for="notes-input">{t('workbenchTitle.notesLabel')}</label>
    <textarea id="notes-input" aria-label={t('workbenchTitle.notes')} maxlength="4000" rows="7" placeholder={t('workbenchTitle.notesPlaceholder')} bind:value={notes} bind:this={notesInput}></textarea>
    <button type="submit">{t('workbenchTitle.apply')}</button><button type="button" onclick={() => notesDialog.close()}>{t('workbenchTitle.cancel')}</button>
  </form>
</dialog>
<dialog class="title-unavailable-dialog" bind:this={unavailableDialog} aria-label={t('workbenchTitle.unavailable')}><p>{personalLibrary.bridge ? unavailable === 'scenario' ? t('fit.scenarioUnavailable') : t('personal.selectionUnavailable')
  : unavailable === 'pilot' ? t('workbenchTitle.pilotUnavailable') : unavailable === 'implants' ? t('workbenchTitle.implantsUnavailable') : t('workbenchTitle.scenarioUnavailable')}</p><button onclick={() => unavailableDialog.close()}>{t('workbenchTitle.close')}</button></dialog>
<div id="fit-export-menu" class="fit-export-menu" bind:this={exportMenu} popover="auto" role="menu"
  aria-label={t('workbenchTitle.export')}>
  <button id="export-text" role="menuitem" aria-haspopup="dialog" onclick={() => { closeExport(); shareOpen = true }}>{t('shareImage.text')}</button>
  <button id="export-image" role="menuitem" aria-haspopup="dialog" onclick={() => { closeExport(); shareImage.editor(exportButton) }}>{t('shareImage.image')}</button>
</div>
<ShareDialog bind:open={shareOpen} mode="export" />
<dialog class="loadout-dialog" bind:this={loadoutDialog} aria-label={t('workbenchTitle.implantPlan')} onclose={closeLoadouts}>
  <div class="dialog-heading"><b>{t('workbenchTitle.implantPlan')}</b><button aria-label={t('workbenchTitle.close')} onclick={() => loadoutDialog.close()}>×</button></div>
  <LoadoutPlans active={loadoutOpen} onapplied={() => loadoutDialog.close()} />
</dialog>
<PilotDialog bind:this={pilotPicker} bind:open={pilotOpen} anchor={pilotButton} />
<PlanPicker bind:this={planPicker} bind:open={planPickerOpen} bind:busy={planPickerBusy} anchor={loadoutButton} onmanage={() => workbench.catalogClient.loadout ? openLoadouts() : explain('implants')} />

<style>
  .title { display: grid; grid-template-columns: minmax(270px, 1fr) minmax(180px, 1fr) 360px; gap: 12px; align-items: center; margin-bottom: 12px; flex-shrink: 0; }
  .title > div:first-child { min-width: 0; }
  .title small { font-size: 10px; letter-spacing: 2px; color: var(--accent); }
  .fit-breadcrumb { display: flex; align-items: center; gap: 16px; min-height: 30px; }
  .fit-breadcrumb small { white-space: nowrap; }
  #fit-library { font-size: 11px; padding: 5px 7px; white-space: nowrap; color: var(--text); text-decoration: none; border: 1px solid var(--line); }
  #fit-library:hover { background: var(--row); border-color: var(--accent); }
  #fit-library:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
  .fit-name-row { display: flex; align-items: center; gap: 7px; min-height: 32px; }
  h1 { margin: 0; font-size: 20px; overflow-wrap: anywhere; }
  .edit-name-icon { display: grid; place-items: center; width: 25px; height: 25px; padding: 4px; border-color: transparent; color: var(--muted); flex-shrink: 0; }
  .edit-name-icon svg { width: 16px; height: 16px; }
  .edit-name-icon:hover { color: var(--accent); border-color: var(--line); }
  .fit-name-input { font: inherit; font-size: 18px; max-width: 100%; width: 340px; background: var(--bg); border: 1px solid var(--accent); color: var(--text); padding: 3px 6px; }
  .fit-tags-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-height: 22px; margin-top: 2px; }
  .fit-tag { font-size: 10px; padding: 2px 7px; color: var(--muted); background: color-mix(in srgb, var(--accent) 5%, transparent); line-height: 16px; }
  .add-fit-tag { font-size: 15px; line-height: 16px; padding: 1px 5px; border-color: transparent; color: var(--muted); }
  .add-fit-tag:hover { color: var(--accent); border-color: var(--line); }
  .fit-tag-input { width: 170px; max-width: 100%; font: inherit; font-size: 11px; padding: 3px 6px; background: var(--bg); color: var(--text); border: 1px solid var(--accent); }
  .fit-notes { min-width: 0; align-self: stretch; padding: 3px 8px; display: flex; flex-direction: column; max-height: 108px; }
  .fit-notes-heading { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 10px; }
  .fit-notes-heading .edit-name-icon { width: 24px; height: 24px; padding: 3px; }
  #fit-notes-text { font-size: 12px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; overflow: auto; scrollbar-width: thin; min-height: 0; }
  #fit-notes-text.is-empty { color: var(--muted); }
  .fit-actions { display: flex; gap: 8px 10px; align-items: center; flex-wrap: wrap; justify-content: flex-end; position: relative; }
  .personal-actions { display: flex; width: 100%; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
  #save { width: 100%; text-align: right; font-size: 11px; color: var(--muted); }
  .pilot-identity { display: flex; align-items: center; gap: 10px; border: 0; padding: 5px 8px; text-align: left; background: transparent; max-width: 100%; min-width: 0; }
  .pilot-identity:hover { background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .pilot-portrait { width: 36px; height: 38px; display: grid; place-items: center; color: var(--accent); background: linear-gradient(145deg, color-mix(in srgb, var(--accent) 10%, transparent), transparent); flex-shrink: 0; }
  .pilot-portrait svg { width: 36px; height: 36px; }
  .pilot-copy { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .pilot-caption { font-size: 10px; letter-spacing: 2px; color: var(--muted); }
  .pilot-name { font-size: 13px; color: var(--text); white-space: normal; overflow-wrap: anywhere; }
  .pilot-chevron { width: 14px; height: 14px; color: var(--muted); margin-left: 7px; flex-shrink: 0; }
  #pilot[aria-expanded=true] .pilot-chevron { transform: rotate(180deg); }
  #implant-config { display: inline-flex; align-items: center; font-size: 11px; color: var(--accent); width: auto; max-width: 195px; min-height: 46px; gap: 8px; padding: 5px 8px; border: 0; text-align: left; justify-content: flex-start; }
  #implant-config > svg { width: 28px; height: 28px; flex: 0 0 28px; }
  #implant-config .pilot-caption { letter-spacing: 1px; white-space: nowrap; }
  #fit-action-bottom { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
  .fit-edit-tools { display: flex; align-items: center; justify-content: center; gap: 3px; flex-shrink: 0; }
  .fit-edit-tools button { white-space: nowrap; font-size: 11px; padding: 4px 6px; }
  .scenario-context { font-size: 11px; color: var(--accent); padding: 3px 8px; max-width: 240px; white-space: normal; overflow-wrap: anywhere; }
  .title.localized .fit-breadcrumb { flex-wrap: wrap; gap: 4px 16px; }
  .title.localized .fit-breadcrumb small { white-space: normal; overflow-wrap: anywhere; }
  .title.localized #implant-config { max-width: 100%; }
  .title.localized #implant-config .pilot-caption { white-space: normal; overflow-wrap: anywhere; }
  .title.localized #fit-action-bottom { flex-wrap: wrap; }
  .title.localized .fit-edit-tools { min-width: 0; max-width: 100%; flex-wrap: wrap; }
  .title.localized .fit-edit-tools button { white-space: normal; overflow-wrap: anywhere; }
  .title.personal #fit-action-bottom { flex-wrap: wrap; }
  .title.personal .fit-edit-tools { min-width: 0; max-width: 100%; flex-wrap: wrap; }
  .title.personal .fit-edit-tools button { white-space: normal; overflow-wrap: anywhere; }
  .title.personal .scenario-context { white-space: normal; overflow: visible; overflow-wrap: anywhere; max-width: 100%; }
  dialog { width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 18px; border: 1px solid var(--accent); background: var(--panel); color: var(--text); box-shadow: 0 18px 60px var(--shadow); }
  .fit-export-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 90px; max-width: 100vw; max-height: 100vh; background: var(--panel); border: 1px solid var(--accent); box-shadow: 0 8px 25px var(--shadow); color: var(--text); }
  .fit-export-menu button { display: block; width: 100%; text-align: left; border: 0; padding: 9px 16px; overflow-wrap: anywhere; }
  .notes-dialog { padding: 0; }
  .loadout-dialog { width: 1050px; height: 85vh; padding: 0; overflow: hidden; }
  .loadout-dialog[open] { display: flex; flex-direction: column; }
  .loadout-dialog > .dialog-heading { flex-shrink: 0; }
  .loadout-dialog > :global(.loadout-plans) { flex: 1; height: auto; min-height: 0; }
  dialog::backdrop { background: var(--shadow); }
  .dialog-heading { display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; background: var(--row); border-bottom: 1px solid var(--line); }
  .dialog-heading button { padding: 0 6px; font-size: 22px; border-color: transparent; }
  form { padding: 20px; }
  textarea { display: block; width: 100%; resize: vertical; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 10px; font: inherit; margin: 8px 0 12px; }
  form > button + button { margin-left: 8px; }
  @media (max-width: 900px) { .title { grid-template-columns: minmax(240px, 1fr) 360px; } .fit-notes { grid-column: 1; grid-row: 2; max-height: 90px; } .fit-actions { grid-column: 2; grid-row: 1 / 3; } }
  @media (max-width: 650px) { .title { grid-template-columns: minmax(0, 1fr); } .fit-notes { grid-column: 1; grid-row: 2; } .fit-actions { grid-column: 1; grid-row: 3; width: 100%; } #fit-action-bottom { justify-content: flex-start; flex-wrap: wrap; } }
</style>
