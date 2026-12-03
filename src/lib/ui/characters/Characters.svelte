<script lang="ts">
  import { language, renderMessage, t } from "../../settings/language.svelte"
  import { accountDiagnostic } from '../../providers/accounts'
  import type { Message } from '../../i18n/keyed/messages'
  import { onMount, tick, untrack } from 'svelte'
  import Portrait from './Portrait.svelte'
  import AvatarPicker from './AvatarPicker.svelte'
  import { avatarFor, sameAvatarOwner, readAvatarPreferences, writeAvatarPreference, moveDraftAvatarPreference, type Avatar, type AvatarOwner, type AvatarPreferences, type AvatarReadProblem } from '../../characters/avatars'
  import SkillInspector from './SkillInspector.svelte'
  import { SkillInspectorController, type SkillInspection } from '../../characters/inspector'
  import SkillDetails from './SkillDetails.svelte'
  import type { SkillDetailsRequest } from '../../characters/details'
  import LoadoutPlans from '../loadouts/LoadoutPlans.svelte'
  import PlanItemBrowser from '../loadouts/PlanItemBrowser.svelte'
  import { planBrowserNavigation } from '../../loadouts/browser.svelte'
  import { workbench } from '../../workbench/store.svelte'
  import { providerClient } from '../../providers/client'
  import { matchesName } from '../../i18n/translator'
  import { matchesOfficialName } from '../../catalog/localization'
  import { ALL_FIVE, NO_SKILLS, type SkillProfile } from '../../engine/types'
  import { defaultCharacterSkillClient, SKILLS_UNAVAILABLE, type CharacterAvailability, type CharacterSkillClient, type ProfileSelection, type SkillCatalog, type SkillEntry } from '../../characters/adapter'
  import { compareSkillNames } from '../../characters/skill-order'
  import { comparisonLevelLabel, createComparisonCharacters, type ComparisonLevel } from '../../characters/comparison'
  import { decodeCharacterClipboard } from '../../characters/clipboard'
  import { prepareCharacterPaste, commitCharacterPaste } from '../../characters/paste-save'
  import { connectCharacterDraft, writeCharacterDraft, clearCharacterDraft, commitCharacterDraft } from '../../characters/session-draft'
  import type { DraftStorage } from '../../workbench/drafts'
  import type { SkillAdjustment } from '../../engine/skill-adjustment'
  import { ALL_FIVE_NAME, NO_SKILLS_NAME, DEFAULT_FOLDER_NAME, COPY_SUFFIX, CHARACTER_KEY, copyProfile, createCharacterDraft, readCharacters, writeCharacters, reorderCharacters, validProfile, type GuiCharacter, type CharacterStorage, type CharacterReadProblem } from '../../characters/model'
  import { mergeFolderPreferences } from '../../characters/folder-preferences'
  import { captureFolderContext, folderContextMatches, characterMenuPosition, type FolderContext } from '../../characters/folder-context'

  type OwnedFolderContext = FolderContext & { epoch: number }
  type PointReading = { status: 'pending' | 'unavailable' | 'error' } | { status: 'available'; value: number }
  const pointsPending = { status: 'pending' } as const

  let { hidden = false, client = defaultCharacterSkillClient }: { hidden?: boolean; client?: CharacterSkillClient } = $props()
  const builtins: GuiCharacter[] = [
    { id: 'all5', name: ALL_FIVE_NAME, folder: 'default', profile: ALL_FIVE },
    { id: 'none', name: NO_SKILLS_NAME, folder: 'default', profile: NO_SKILLS },
  ]
  let data = $state<CharacterStorage>({ characters: [], folders: [] })
  let storageProblem = $state<CharacterReadProblem | null>(null)
  const storageError = $derived(storageProblem === 'corrupt'
    ? ({ key: 'characters.libraryCorrupt', params: {} } satisfies Message)
    : storageProblem === 'unavailable'
      ? ({ key: 'characters.libraryUnavailable', params: {} } satisfies Message) : null)
  let catalog = $state<SkillCatalog | null>(null)
  const clipboardSkillIds = $derived(catalog?.source === 'engine' ? new Set(catalog.items.map(skill => skill.typeId)) : null)
  let catalogNotice = $state<Message | null>(null)
  let catalogPending = $state(true)
  let selectedId = $state('none')
  let draft = $state<GuiCharacter | null>(null)
  let draftOriginal: GuiCharacter | null = null
  let sessionOwner: DraftStorage | null = null
  let sessionNotice = $state<Message | null>(null)
  let folderDraftId: string | null = null
  let pasteFolder = ''
  let dirty = $state(false)
  let busy = $state(false)
  let avatars = $state<AvatarPreferences>({ version: 1, entries: [] })
  let avatarProblem = $state<AvatarReadProblem | null>(null)
  let avatarSaveFailed = $state(false)
  let avatarTarget = $state<{ owner: AvatarOwner; trigger: HTMLButtonElement } | null>(null)
  let adjustPrerequisites = $state(false)
  let adjustment = $state.raw<SkillAdjustment | null>(null)
  let editVersion = 0
  let status = $state<Message | null>(null)
  let search = $state('')
  let skillSearch = $state('')
  let learned = $state(true)
  let view = $state<'skills' | 'plans'>('skills')
  let preview = $state<{ typeId: number; level: number } | null>(null)
  let skillDetails = $state.raw<{ request: SkillDetailsRequest; owner: GuiCharacter; profile: SkillProfile;
    skills: CharacterSkillClient; catalog: SkillCatalog } | null>(null)
  let inspection = $state.raw<SkillInspection | null>(null)
  let skillAnchor = $state.raw<HTMLElement | null>(null)
  let skillOwner = $state.raw<{ client: CharacterSkillClient; character: GuiCharacter; catalog: SkillCatalog | null } | null>(null)
  const inspectedSkill = $derived(catalog?.items.find(skill => skill.typeId === inspection?.typeId))
  const skillInspector = new SkillInspectorController(value => { inspection = value })
  function showSkill(anchor: HTMLElement, typeId: number, level: number | null) {
    if (hidden || view !== 'skills' || skillAnchor === anchor && inspection) return
    skillAnchor = anchor
    skillOwner = { client, character: current, catalog }
    void skillInspector.show(client, typeId, level)
  }
  function hideSkill(anchor?: HTMLElement) {
    // A late leave/blur from the previous entry cannot close a new anchor's inspector.
    if (anchor && anchor !== skillAnchor) return
    skillAnchor = null; skillOwner = null; skillInspector.hide()
  }
  let openGroups = $state<string[]>([])
  let menu = $state<{ character?: GuiCharacter; folderId?: string; target?: OwnedFolderContext | null; anchor?: HTMLElement; x: number; y: number } | null>(null)
  let menuElement = $state<HTMLDivElement | null>(null)
  let menuEpoch = 0
  let folderOwnerEpoch = 0
  let dialog: HTMLDialogElement
  let dialogTitle = $state<Message>({ key: 'characters.confirm', params: {} })
  let dialogMessage = $state<Message>({ key: 'characters.confirm', params: {} })
  let dialogValue = $state<string | null>(null)
  let dialogAccept = $state<Message>({ key: 'characters.confirm', params: {} })
  let answer: (value: string | boolean | null) => void = () => {}
  let roster: HTMLDivElement
  let draggedId: string | null = null
  let dropTarget = $state<{ id: string; after: boolean } | null>(null)
  const people = $derived([...builtins, ...data.characters])
  const current = $derived(draft ?? people.find(c => c.id === selectedId) ?? builtins[1]!)
  const pointRequest = $derived(hidden || view !== 'skills' ? null : {
    source: client, profile: copyProfile(current.profile), entries: catalog?.items ?? [],
  })
  let pointReadings = $state.raw<{ owner: NonNullable<typeof pointRequest>; total: PointReading;
    groups: ReadonlyMap<string, PointReading> } | null>(null)
  // Don't render the old owner even before the new effect runs.
  const activePoints = $derived(pointReadings?.owner === pointRequest ? pointReadings : null)
  const totalPoints = $derived(activePoints?.total ?? pointsPending)
  const pointsNote = $derived(client.pointSemantics ? t('catalog.minimumPointsNote') : t('characters.pointsHint'))
  const detailRequest = $derived(skillDetails && !hidden && view === 'skills' && skillDetails.owner === current &&
    skillDetails.profile === current.profile && skillDetails.skills === client && skillDetails.catalog === catalog &&
    skillDetails.request.client === workbench.catalogClient ? skillDetails.request : null)
  const levelOf = (profile: SkillProfile, id: number) => profile.levels[id] ?? profile.defaultLevel
  const skillLabel = (id: number) => {
    const skill = catalog?.items.find(item => item.typeId === id)
    return skill ? language.item(skill) : t('catalog.itemIdentity', { typeId: id })
  }
  const count = (c: GuiCharacter): number | null => catalog
    ? catalog.items.filter(s => levelOf(c.profile, s.typeId) > 0).length
    : c.profile.defaultLevel === 0 ? Object.values(c.profile.levels).filter(n => n > 0).length : null
  function skillCount(c: GuiCharacter, toolbar = false): Message {
    const value = count(c)
    if (toolbar) return value === null ? { key: 'characters.learnedUnknown', params: {} } satisfies Message
      : { key: 'characters.learnedCount', params: { count: value } } satisfies Message
    if (builtin(c)) return value === null ? { key: 'characters.builtinUnknown', params: {} } satisfies Message
      : { key: 'characters.builtinSummary', params: { count: value } } satisfies Message
    return value === null ? { key: 'characters.customUnknown', params: {} } satisfies Message
      : { key: 'characters.customSummary', params: { count: value } } satisfies Message
  }
  const query = $derived(skillSearch.trim().toLocaleLowerCase())
  const visibleSkills = $derived((catalog?.items ?? []).slice().sort(compareSkillNames).filter(s =>
    (!query || (s.names ? matchesOfficialName(s.names, s.englishName, query) : matchesName(s.name, s.englishName, query)) || String(s.typeId).includes(query)) &&
    (!learned || !!query || levelOf(current.profile, s.typeId) > 0)))
  const groups = $derived([...new Set(visibleSkills.map(s => s.group))])
  const folders = $derived([{ id: 'default', name: DEFAULT_FOLDER_NAME, open: true }, ...data.folders])
  const matches = (c: GuiCharacter, folderName = '') => (c.name + ' ' + (characterName(c)) + ' ' + folderName + ' ' + (c.folder === 'default' ? t('characters.defaultFolder') : '')).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  const characterName = (c: GuiCharacter) => c.id === 'all5' ? t('characters.allFive') : c.id === 'none' ? t('characters.none') : c.name
  const builtin = (c: GuiCharacter) => ['none','all5'].includes(c.id)
  const pointValue = (reading: PointReading) => reading.status === 'available' ? language.number(reading.value) : '—'
  function pointStatus(reading: PointReading) {
    if (reading.status === 'pending') return t('characters.pointsLoading')
    if (reading.status === 'unavailable') return t('characters.pointsUnavailable')
    if (reading.status === 'error') return t('characters.pointsFailed')
    return ''
  }
  function pointTitle(reading: PointReading) {
    const explanation = pointStatus(reading)
    return explanation ? `${pointsNote}\n${explanation}` : pointsNote
  }
  const pixels = (value: number) => value + 'px'
  // Acquire storage lazily inside the model's guarded read/write, including denied getters.
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key,value) }
  const session = { getItem: (key: string) => sessionStorage.getItem(key), setItem: (key: string, value: string) => sessionStorage.setItem(key, value) }
  const sessionFailed = { key: 'characters.sessionFailed', params: {} } satisfies Message
  const recoveryValue = (character: GuiCharacter) => ({ version: 1 as const, selectedId, draft: character, original: draftOriginal })

  function cacheDraft() {
    if (!draft || !dirty) return
    const cached = !storageProblem && sessionOwner && writeCharacterDraft(sessionOwner, data, recoveryValue(draft)).ok
    sessionNotice = cached ? null : sessionFailed
  }

  function retireDraft() {
    const retired = !storageProblem && sessionOwner && clearCharacterDraft(sessionOwner).ok
    sessionNotice = retired ? null : sessionFailed
    return retired
  }

  function commitDraft(write: () => boolean) {
    if (!draft || !sessionOwner) {
      sessionNotice = sessionFailed
      return false
    }
    const result = commitCharacterDraft(sessionOwner, data, recoveryValue(draft), write)
    sessionNotice = result.status === 'session-failed' || result.status === 'save-failed' && !result.recovered ? sessionFailed : null
    return result.status === 'saved'
  }

  onMount(() => {
    const loaded = readCharacters(storage)
    if (loaded.status === 'empty' || loaded.status === 'ok') {
      data = loaded.data
      const { restored, owner, retirementFailed } = connectCharacterDraft(session, data)
      sessionOwner = owner
      if (restored.status === 'ok') {
        const value = restored.value
        selectedId = value.selectedId
        pasteFolder = data.characters.find(c => c.id === value.selectedId)?.folder ?? ''
        draft = value.draft
        draftOriginal = value.original
        folderDraftId = !value.original && value.draft.folder ? value.draft.id : null
        dirty = true; learned = false; status = { key: 'characters.sessionRestored', params: {} } satisfies Message
        if (retirementFailed) sessionNotice = sessionFailed
      } else if (!owner) sessionNotice = sessionFailed
    }
    else storageProblem = loaded.status
    const loadedAvatars = readAvatarPreferences(storage)
    if (loadedAvatars.status === 'ok' || loadedAvatars.status === 'empty') avatars = loadedAvatars.data
    else avatarProblem = loadedAvatars.status
    let mounted = true
    void client.catalog().then(result => {
      if (!mounted) return
      if (result.status === 'available') catalog = result.value
      else catalogNotice = result.reason
    }).catch(() => { if (mounted) catalogNotice = { key: 'characters.catalogFailed', params: {} } satisfies Message })
      .finally(() => { if (mounted) catalogPending = false })
    const navigate = (event: MouseEvent) => {
      if (hidden || !dirty || event.defaultPrevented || event.button !== 0) return
      const link = (event.target as Element).closest('a[href^="#"]') as HTMLAnchorElement | null
      if (!link || link.hash.startsWith('#characters')) return
      event.preventDefault()
      void guard().then(ok => { if (ok) location.hash = link.hash })
    }
    const unload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    document.addEventListener('click', navigate, true)
    document.addEventListener('scroll', closeInspector, true)
    window.addEventListener('beforeunload', unload)
    function closeInspector() { hideSkill() }
    return () => {
      mounted = false; editVersion++; hideSkill()
      document.removeEventListener('scroll', closeInspector, true)
      document.removeEventListener('click', navigate, true)
      window.removeEventListener('beforeunload', unload)
    }
  })
  $effect(() => {
    if (hidden) { editVersion++; busy = false }
  })
  $effect(() => {
    if (hidden) return
    // Characters stays mounted while the fitting picker writes the shared library.
    // Refresh preferences on reentry without replacing an independent editor draft.
    untrack(() => {
      if (storageProblem) return
      const loaded = readCharacters(storage)
      if ('data' in loaded) data = { ...data, folders: mergeFolderPreferences(data.folders, loaded.data.folders) }
      else storageProblem = loaded.status
    })
  })
  $effect(() => {
    // Hidden page/tab, new profile, filters or a replaced connection own a new lifetime.
    hidden; view; current.id; current.profile; client; query; learned; catalog
    hideSkill()
  })
  $effect(() => {
    const owner = pointRequest
    if (!owner) { pointReadings = null; return }
    const { source, profile, entries } = owner
    let cancelled = false
    let snapshot: NonNullable<typeof pointReadings> = { owner, total: pointsPending, groups: new Map() }
    pointReadings = snapshot
    const groupIds = new Map<string, number[]>()
    for (const { group, typeId } of entries) {
      const ids = groupIds.get(group)
      if (ids) ids.push(typeId)
      else groupIds.set(group, [typeId])
    }
    async function read(group?: string, ids?: number[]) {
      let reading: PointReading
      try {
        const result = await source.points(profile, ids)
        reading = result.status === 'unavailable' ? { status: 'unavailable' }
          : Number.isFinite(result.value) && result.value >= 0 ? { status: 'available', value: result.value }
          : { status: 'error' }
      } catch {
        // Transport errors and unavailability reasons are not trusted UI copy.
        reading = { status: 'error' }
      }
      if (cancelled || pointRequest !== owner) return
      snapshot = group === undefined ? { ...snapshot, total: reading }
        : { ...snapshot, groups: new Map(snapshot.groups).set(group, reading) }
      pointReadings = snapshot
    }
    void read()
    for (const [group, ids] of groupIds) void read(group, ids)
    return () => { cancelled = true }
  })
  async function ask(title: Message, message: Message, value: string | null = null, accept: Message = { key: 'characters.confirm', params: {} } satisfies Message) {
    menu = null
    dialogTitle = title; dialogMessage = message; dialogValue = value; dialogAccept = accept
    const result = new Promise<string | boolean | null>(resolve => { answer = resolve })
    // Like the old ask handler, open only after the prompt exists, then put
    // keyboard input on its fully selected name rather than the close button.
    await tick()
    dialog.showModal()
    const input = dialog.querySelector('input')
    input?.focus(); input?.select()
    return result
  }
  function finish(value: string | boolean | null) { dialog.close(); answer(value) }
  async function confirmDiscard() {
    return !dirty || !!await ask({ key: 'characters.discardTitle', params: {} } satisfies Message,
      { key: 'characters.discardPrompt', params: {} } satisfies Message, null,
      { key: 'characters.discard', params: {} } satisfies Message)
  }
  function clearDraft() {
    draft = null; draftOriginal = null; folderDraftId = null; dirty = false; adjustPrerequisites = false; adjustment = null
  }
  async function guard() {
    if (busy || dialog?.open) return false
    if (dirty) {
      const owner = draft, version = ++editVersion, epoch = folderOwnerEpoch
      busy = true
      try {
        if (!await confirmDiscard() || draft !== owner || editVersion !== version || folderOwnerEpoch !== epoch || hidden) return false
        if (!retireDraft()) return false
      } finally {
        if (editVersion === version) busy = false
      }
    }
    clearDraft(); status = null; return true
  }
  function persist(next: CharacterStorage, expected?: string | null) {
    // Keep a failed initial read blocked for this page lifetime. Navigation and
    // in-memory drafts must not clear the error or implicitly reset the library.
    let changed = false
    const owner = expected === undefined ? storage : {
      ...storage,
      getItem(key: string) {
        const actual = storage.getItem(key)
        const checked = readCharacters({ ...storage, getItem: () => actual })
        if ('data' in checked && actual !== expected) {
          changed = true
          throw new Error('Saved character library changed')
        }
        return actual
      },
    }
    const result = storageProblem ? { ok: false as const, reason: storageProblem } : writeCharacters(owner, next)
    if (!result.ok) {
      if (!changed && (result.reason === 'corrupt' || result.reason === 'unavailable')) storageProblem = result.reason
      status = { key: 'characters.storageFailed', params: {} } satisfies Message; return false
    }
    data = next; return true
  }
  function toggleFolder(id: string, element: HTMLDetailsElement) {
    const folder = data.folders.find(f => f.id === id)
    // Search opens a temporary result view, not the user's saved preference.
    // Ignore initial/programmatic toggles and detached search results as in the old handler.
    if (!folder || !element.isConnected || search.trim() || (folder.open !== false) === element.open) return
    persist({ ...data, folders: data.folders.map(f => f.id === id ? { ...f, open: element.open } : f) })
  }
  function cancelDrag() { draggedId = null; dropTarget = null }
  function startDrag(event: DragEvent, c: GuiCharacter) {
    cancelDrag()
    if (builtin(c) || busy || storageProblem || !event.dataTransfer) { event.preventDefault(); return }
    draggedId = c.id
    event.dataTransfer.setData('text/plain', c.id)
    event.dataTransfer.effectAllowed = 'move'
  }
  function dragOver(event: DragEvent, c: GuiCharacter) {
    const source = data.characters.find(p => p.id === draggedId)
    if (!source || busy || source.id === c.id || source.folder !== c.folder || builtin(c)) { dropTarget = null; return }
    event.preventDefault(); event.stopPropagation()
    const row = event.currentTarget as HTMLButtonElement
    dropTarget = { id: c.id, after: event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2 }
  }
  function drop(event: DragEvent, c: GuiCharacter) {
    const id = draggedId
    cancelDrag()
    if (id === null || busy || !(event.currentTarget as HTMLElement).isConnected) return
    event.preventDefault(); event.stopPropagation()
    const row = event.currentTarget as HTMLButtonElement
    const next = reorderCharacters(data, id, c.id, event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2)
    // Ordering is roster metadata, not a character edit: never select/discard/save a draft.
    if (next) persist(next)
  }
  async function select(c: GuiCharacter) {
    menu = null
    if (!await guard()) return
    selectedId = c.id; skillSearch = ''; learned = true
    pasteFolder = builtin(c) ? '' : c.folder
    roster?.focus({ preventScroll: true })
  }
  async function create(copy?: GuiCharacter, target?: OwnedFolderContext) {
    if (target && !ownsFolder(target)) return
    if (!await guard()) return
    if (target && !ownsFolder(target)) return
    const selected = current
    const name = await ask(copy ? { key: 'characters.copyTitle', params: {} } satisfies Message : { key: 'characters.newTitle', params: {} } satisfies Message, copy ? { key: 'characters.copyName', params: {} } satisfies Message : { key: 'characters.name', params: {} } satisfies Message, copy ? (copy.name+COPY_SUFFIX).slice(0,80) : '', copy ? { key: 'characters.copy', params: {} } satisfies Message : { key: 'characters.create', params: {} } satisfies Message)
    if (typeof name !== 'string') return
    if (target && !ownsFolder(target)) return
    draft = createCharacterDraft(crypto.randomUUID(), name, selected, copy, target?.folder.id)
    folderDraftId = target ? draft.id : null
    dirty = true; learned = false; skillSearch = ''; search = ''; status = { key: 'characters.draftNotice', params: {} } satisfies Message
    cacheDraft()
  }
  async function createComparisonSet() {
    if (busy || dialog?.open || hidden || view !== 'skills') return
    const source = client, selected = selectedId, folder = pasteFolder, owner = draft
    const version = ++editVersion, epoch = folderOwnerEpoch
    let expectedData = data
    const owns = () => dialog.isConnected && !hidden && view === 'skills' && version === editVersion &&
      epoch === folderOwnerEpoch && client === source && selectedId === selected && pasteFolder === folder &&
      draft === owner && data === expectedData
    const append = (level: ComparisonLevel, profile: SkillProfile) => {
      if (storageProblem || folder && !data.folders.some(entry => entry.id === folder)) return false
      let original: string | null = null
      const stored = readCharacters({ ...storage, getItem: key => original = storage.getItem(key) })
      const memory = readCharacters({ ...storage, getItem: () => JSON.stringify(data) })
      if (!('data' in stored) || !('data' in memory) || JSON.stringify(stored.data) !== JSON.stringify(memory.data)) return false
      const character = { id: crypto.randomUUID(), name: t('characters.comparisonName', { level: comparisonLevelLabel[level] }),
        folder, profile }
      if (!persist({ ...data, characters: [...data.characters, character] }, original)) return false
      expectedData = data
      return true
    }
    const adjust = source.adjustPreset
    busy = true
    try {
      const result = await createComparisonCharacters({
        confirm: async () => await ask({ key: 'characters.comparisonCreate', params: {} } satisfies Message,
          { key: 'characters.comparisonPrompt', params: {} } satisfies Message, null,
          { key: 'characters.comparisonConfirm', params: {} } satisfies Message) === true,
        owns, dirty: () => dirty,
        adjustPreset: adjust ? level => adjust.call(source, level) : undefined, append,
      })
      if (!owns() || result.status === 'cancelled' || result.status === 'stale') return
      if (result.status === 'write-failed') status = { key: 'characters.comparisonWriteFailed', params: { count: result.count } } satisfies Message
      else if (result.status === 'dirty') status = { key: 'characters.comparisonDirty', params: {} } satisfies Message
      else if (result.status === 'unavailable') status = { key: 'characters.comparisonUnavailable', params: {} } satisfies Message
      else status = { key: 'characters.comparisonCreated', params: {} } satisfies Message
    } finally {
      if (editVersion === version) busy = false
    }
  }
  async function edit(c: GuiCharacter) {
    if (builtin(c) || !await guard()) return
    selectedId = c.id; draft = { ...c, profile: copyProfile(c.profile) }; learned = false; skillSearch = ''
    draftOriginal = { ...c, profile: copyProfile(c.profile) }
    pasteFolder = c.folder
  }
  function save() {
    if (!draft || busy) return
    if (draft.id === folderDraftId && !captureFolder(draft.folder)) {
      status = { key: 'characters.storageFailed', params: {} } satisfies Message
      return
    }
    const saved = { ...draft, profile: copyProfile(draft.profile) }
    const exists = data.characters.some(c => c.id === saved.id)
    if (storageProblem) { status = { key: 'characters.storageFailed', params: {} } satisfies Message; return }
    let original: string | null = null
    const stored = readCharacters({ ...storage, getItem: key => original = storage.getItem(key) })
    const memory = readCharacters({ ...storage, getItem: () => JSON.stringify(data) })
    if (!('data' in stored) || !('data' in memory) || JSON.stringify(stored.data) !== JSON.stringify(memory.data)) {
      if (!('data' in stored)) storageProblem = stored.status
      status = { key: 'characters.storageFailed', params: {} } satisfies Message
      return
    }
    const next = { ...data, characters: exists ? data.characters.map(c => c.id === saved.id ? saved : c) : [...data.characters, saved] }
    if (!commitDraft(() => persist(next, original))) return
    avatarSaveFailed = false
    // The profile write is final. A separate preference rejection must not undo it or retire the draft choice.
    if (!exists) {
      const result = avatarProblem ? { ok: false as const, reason: avatarProblem }
        : moveDraftAvatarPreference(storage, saved.name, saved.id)
      if (result.ok) avatars = result.data
      else {
        if (result.reason === 'corrupt' || result.reason === 'unavailable') avatarProblem = result.reason
        avatarSaveFailed = avatarFor(avatars, { kind: 'draft', name: saved.name }) !== undefined
      }
    }
    selectedId = saved.id; pasteFolder = saved.folder; clearDraft(); learned = true
    status = { key: 'characters.saved', params: {} } satisfies Message
  }
  async function rename(c: GuiCharacter) {
    if (builtin(c) || !await guard()) return
    const name = await ask({ key: 'characters.renameTitle', params: {} } satisfies Message, { key: 'characters.name', params: {} } satisfies Message, c.name, { key: 'characters.save', params: {} } satisfies Message)
    if (typeof name === 'string' && persist({ ...data, characters: data.characters.map(p => p.id === c.id ? { ...p, name } : p) })) status = { key: 'characters.renamed', params: {} } satisfies Message
  }
  async function remove(c: GuiCharacter) {
    if (builtin(c) || !await guard() || !await ask({ key: 'characters.delete', params: {} } satisfies Message, { key: 'characters.deletePrompt', params: { name: c.name } } satisfies Message, null, { key: 'characters.delete', params: {} } satisfies Message)) return
    if (persist({ ...data, characters: data.characters.filter(p => p.id !== c.id) })) { selectedId = 'none'; pasteFolder = ''; status = { key: 'characters.deleted', params: {} } satisfies Message }
  }
  async function folder() {
    const name = await ask({ key: 'characters.newFolder', params: {} } satisfies Message, { key: 'characters.folderName', params: {} } satisfies Message, '', { key: 'characters.create', params: {} } satisfies Message)
    if (typeof name === 'string') {
      const id = crypto.randomUUID()
      if (persist({ ...data, folders: [...data.folders, { id, name: name.slice(0,40) }] })) pasteFolder = id
    }
  }
  async function editFolder(id: string, deleting = false, target?: OwnedFolderContext) {
    if (target && !ownsFolder(target)) return
    const f = data.folders.find(f => f.id === id)
    if (!f || !await guard()) return
    if (target && !ownsFolder(target)) return
    const result = await ask(deleting ? { key: 'characters.deleteFolder', params: {} } satisfies Message : { key: 'characters.renameFolder', params: {} } satisfies Message, deleting ? { key: 'characters.deleteFolderPrompt', params: {} } satisfies Message : { key: 'characters.folderName', params: {} } satisfies Message, deleting ? null : f.name)
    if (!result) return
    if (target && !ownsFolder(target)) return
    if (persist({ folders: deleting ? data.folders.filter(f => f.id !== id) : data.folders.map(f => f.id === id ? { ...f, name: String(result).slice(0,40) } : f),
      characters: deleting ? data.characters.map(c => c.folder === id ? { ...c, folder: '' } : c) : data.characters }) &&
      deleting && pasteFolder === id) pasteFolder = ''
  }
  async function move(c: GuiCharacter, folder: string) {
    if (!await guard()) return
    if (persist({ ...data, characters: data.characters.map(p => p.id === c.id ? { ...p, folder } : p) }) && selectedId === c.id) {
      pasteFolder = folder
    }
    menu = null
  }
  async function changeSkill(typeId: number, level: number) {
    if (!draft || busy) return
    const profile = copyProfile(draft.profile)
    const next = levelOf(profile, typeId) === level ? 0 : level
    const adjusted = adjustPrerequisites && next > 0
    await applySkillEdit(() => adjusted ? client.adjustSelection?.(profile, typeId, next) : client.select(profile, typeId, next),
      { key: 'characters.invalidSelection', params: {} } satisfies Message,
      { key: 'characters.selectionFailed', params: {} } satisfies Message)
  }
  async function preset(level: number) {
    if (!draft || busy) return
    // Clearing is an explicit GUI selection, not a calculated engine result.
    if (level === 0) { adjustment = null; draft.profile = copyProfile(NO_SKILLS); dirty = true; status = { key: 'characters.unsaved', params: {} } satisfies Message; cacheDraft(); return }
    await applySkillEdit(() => adjustPrerequisites ? client.adjustPreset?.(level) : client.preset(level),
      { key: 'characters.invalidPreset', params: {} } satisfies Message,
      { key: 'characters.presetFailed', params: {} } satisfies Message)
  }
  async function applySkillEdit(run: () => Promise<CharacterAvailability<ProfileSelection>> | undefined,
    invalid: Message, failed: Message) {
    if (!draft || hidden || busy) return
    const owner = draft, source = client, version = ++editVersion
    const currentEdit = () => version === editVersion && draft === owner && source === client && !hidden
    busy = true
    adjustment = null
    try {
      const result = await run()
      if (!currentEdit()) return
      if (!result) { status = SKILLS_UNAVAILABLE; return }
      if (result.status === 'available' && validProfile(result.value.profile)) {
        owner.profile = copyProfile(result.value.profile)
        dirty = true
        adjustment = result.value.adjustment ?? null
        status = result.value.notice ?? ({ key: 'characters.unsaved', params: {} } satisfies Message)
        cacheDraft()
      } else if (result.status === 'unavailable') status = result.reason
      else status = invalid
    } catch {
      if (currentEdit()) status = failed
    } finally {
      if (version === editVersion) busy = false
    }
  }
  function ownsFolder(target: OwnedFolderContext) {
    if (target.epoch !== folderOwnerEpoch || hidden || view !== 'skills' || busy || dialog?.open) return false
    try {
      if (!storageProblem && folderContextMatches(target, data, storage.getItem(CHARACTER_KEY))) return true
    } catch { /* A denied getter cannot grant permission to overwrite the roster. */ }
    status = { key: 'characters.storageFailed', params: {} } satisfies Message
    return false
  }
  function captureFolder(id: string): OwnedFolderContext | null {
    if (storageProblem) return null
    try {
      const target = captureFolderContext(data, id, storage.getItem(CHARACTER_KEY))
      return target && { ...target, epoch: folderOwnerEpoch }
    } catch { return null }
  }
  function closeMenu(focus = false) {
    if (!menu) return
    const anchor = menu?.anchor
    menuEpoch++
    menu = null
    if (focus && anchor?.isConnected) anchor.focus({ preventScroll: true })
  }
  function context(event: MouseEvent, character?: GuiCharacter) {
    if (busy || dialog?.open) return
    if (!character && event.currentTarget === roster) pasteFolder = ''
    event.preventDefault(); menu = { character, x: Math.max(8,Math.min(event.clientX, innerWidth-220)), y: Math.max(8,Math.min(event.clientY,innerHeight-350)) }
  }
  async function openFolderContext(event: MouseEvent | KeyboardEvent, folderId: string) {
    event.preventDefault(); event.stopPropagation()
    if (hidden || view !== 'skills' || busy || dialog?.open) return
    if (!data.folders.some(folder => folder.id === folderId)) { closeMenu(); return }
    const anchor = event.currentTarget as HTMLElement, rect = anchor.getBoundingClientRect()
    const epoch = ++menuEpoch
    const pointer = event instanceof MouseEvent
    const opened = { folderId, target: captureFolder(folderId), anchor, x: pointer ? event.clientX : rect.left, y: pointer ? event.clientY : rect.bottom }
    menu = opened
    await tick()
    if (epoch !== menuEpoch || menu?.anchor !== anchor || !menuElement || !anchor.isConnected) return
    Object.assign(menu, characterMenuPosition(opened.x, opened.y, menuElement.offsetWidth, menuElement.offsetHeight, innerWidth, innerHeight))
    const first = menuElement.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menuElement
    first.focus({ preventScroll: true })
  }
  function menuKeys(event: KeyboardEvent) {
    if (!menu?.folderId || !menuElement || event.isComposing) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true); return }
    if (event.key === 'Tab') { closeMenu(true); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    const buttons = [...menuElement.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
  async function folderCommand(command: 'paste' | 'new' | 'import' | 'rename' | 'delete') {
    const target = menu?.target, anchor = menu?.anchor
    closeMenu(true)
    const epoch = menuEpoch
    if (!target || !ownsFolder(target)) return
    try {
      if (command === 'new') await create(undefined, target)
      else if (command === 'rename' || command === 'delete') await editFolder(target.folder.id, command === 'delete', target)
      else if (command === 'import') { if (await guard() && ownsFolder(target)) await importFromEve(target) }
      else {
        // The folder lease remains tied to the explicit clipboard action.
        const selected = selectedId, owner = draft, ownerContent = JSON.stringify(draft)
        const version = ++editVersion
        let text: string
        busy = true
        try { text = await navigator.clipboard.readText() }
        catch {
          if (version === editVersion && target.epoch === folderOwnerEpoch && !hidden && view === 'skills') {
            status = { key: 'characters.clipboardReadFailed', params: {} } satisfies Message
          }
          return
        } finally {
          if (version === editVersion) busy = false
        }
        if (version !== editVersion || selectedId !== selected || draft !== owner ||
          JSON.stringify(draft) !== ownerContent || !ownsFolder(target)) return
        await pasteText(text, target)
      }
    } finally {
      const active = document.activeElement
      if (target.epoch === folderOwnerEpoch && epoch === menuEpoch && !hidden && view === 'skills' && !dialog?.open && anchor?.isConnected &&
        (active === document.body || active === anchor || !!active && dialog?.contains(active))) anchor.focus({ preventScroll: true })
    }
  }
  $effect(() => {
    if (hidden || view !== 'skills') {
      folderOwnerEpoch++
      if (menu?.folderId) closeMenu()
    }
  })
  function keys(event: KeyboardEvent) {
    const rows = [...roster.querySelectorAll<HTMLButtonElement>('.character-person')]
    const index = rows.findIndex(row => row.dataset.id === selectedId)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = rows[Math.max(0,Math.min(rows.length-1,index+(event.key === 'ArrowDown' ? 1 : -1)))]
      const c = people.find(c => c.id === next?.dataset.id)
      if (c) void select(c)
    }
  }
  function copy(event: ClipboardEvent) {
    if (draft || !event.clipboardData || (event.target as Element).closest('input')) return
    event.clipboardData.setData('text/plain', JSON.stringify({ format: 'newfitlab-gui-character', version: 1, name: current.name, profile: copyProfile(current.profile) })); event.preventDefault()
    status = { key: 'characters.copied', params: {} } satisfies Message
  }
  async function paste(event: ClipboardEvent) {
    if (hidden || view !== 'skills' || busy || dialog?.open || (event.target as Element).closest('input,textarea,select,[contenteditable="true"]')) return
    event.preventDefault()
    await pasteText(event.clipboardData?.getData('text/plain') ?? '')
  }
  async function pasteText(text: string, target?: OwnedFolderContext) {
    if (hidden || view !== 'skills' || busy || dialog?.open || (target && !ownsFolder(target))) return
    const value = decodeCharacterClipboard(text, clipboardSkillIds)
    if (value.status !== 'valid') {
      if (value.status === 'catalog-unavailable') {
        if (catalogNotice) status = catalogNotice
        else status = SKILLS_UNAVAILABLE
      } else {
        status = value.status === 'empty' ? { key: 'characters.clipboardEmpty', params: {} } satisfies Message
          : { key: 'characters.clipboardInvalid', params: {} } satisfies Message
      }
      return
    }
    if (storageProblem) { status = { key: 'characters.storageFailed', params: {} } satisfies Message; return }
    const prepared = prepareCharacterPaste(storage, data, value, crypto.randomUUID(), target?.folder.id ?? pasteFolder)
    if (!prepared.ok) {
      if (prepared.reason === 'corrupt' || prepared.reason === 'unavailable') storageProblem = prepared.reason
      status = { key: 'characters.storageFailed', params: {} } satisfies Message; return
    }
    if (target && prepared.candidate.original !== target.raw) {
      status = { key: 'characters.storageFailed', params: {} } satisfies Message
      return
    }
    const version = ++editVersion, epoch = folderOwnerEpoch
    const ownsPaste = () => version === editVersion && epoch === folderOwnerEpoch && !hidden && view === 'skills'
    const owner = { selected: selectedId, draft, dirty, data, folder: pasteFolder, draftContent: JSON.stringify(draft) }
    busy = true
    closeMenu()
    try {
      // Consent does not clear the existing edit until the actual storage write acknowledges success.
      if (!await confirmDiscard() || !ownsPaste() || dialog?.open || storageProblem ||
        selectedId !== owner.selected || draft !== owner.draft || dirty !== owner.dirty || data !== owner.data ||
        pasteFolder !== owner.folder || JSON.stringify(draft) !== owner.draftContent) return
      const write = () => {
        const result = commitCharacterPaste(storage, prepared.candidate)
        if (result.ok) return true
        if (result.reason === 'corrupt' || result.reason === 'unavailable') storageProblem = result.reason
        status = { key: 'characters.storageFailed', params: {} } satisfies Message
        return false
      }
      if (!(dirty ? commitDraft(write) : write())) return
      const saved = prepared.candidate.character
      data = prepared.candidate.data; selectedId = saved.id; pasteFolder = saved.folder; clearDraft()
      learned = true; search = ''; skillSearch = ''; status = { key: 'characters.pasted', params: { name: saved.name } } satisfies Message
      await tick()
      if (ownsPaste() && selectedId === saved.id && !draft) {
        roster?.focus({ preventScroll: true })
        roster?.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(saved.id)}"]`)?.scrollIntoView({ block: 'nearest' })
      }
    } finally {
      if (version === editVersion) busy = false
    }
  }
  async function switchView(next: 'skills' | 'plans') { if (!busy && await guard()) view = next }
  async function importFromEve(target?: OwnedFolderContext) {
    menu = null
    const result = await providerClient.sso()
    if (target && !ownsFolder(target)) return
    status = accountDiagnostic(result.reason === 'PROVIDER_UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : 'HOST_UNAVAILABLE')!
  }
  function avatarOwner(c: GuiCharacter): AvatarOwner {
    return builtin(c) || data.characters.some(saved => saved.id === c.id)
      ? { kind: 'saved', id: c.id } : { kind: 'draft', name: c.name }
  }
  function openAvatar(trigger: HTMLButtonElement) {
    if (hidden || view !== 'skills' || avatarTarget) return
    menu = null
    avatarTarget = { owner: avatarOwner(current), trigger }
  }
  function closeAvatar() {
    const trigger = avatarTarget?.trigger
    avatarTarget = null
    if (!hidden && view === 'skills' && trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  function chooseAvatar(avatar: Avatar | null): Message | null {
    if (!avatarTarget || hidden || view !== 'skills' || !sameAvatarOwner(avatarTarget.owner, avatarOwner(current)))
      return { key: 'avatars.saveFailed', params: {} } satisfies Message
    const result = avatarProblem ? { ok: false as const, reason: avatarProblem }
      : writeAvatarPreference(storage, avatarTarget.owner, avatar)
    if (!result.ok) {
      if (result.reason === 'corrupt' || result.reason === 'unavailable') avatarProblem = result.reason
      return { key: 'avatars.saveFailed', params: {} } satisfies Message
    }
    avatars = result.data
    return null
  }
  $effect(() => {
    if (avatarTarget && (hidden || view !== 'skills' || !sameAvatarOwner(avatarTarget.owner, avatarOwner(current)))) avatarTarget = null
  })
  function showSkillDetails(origin: HTMLElement, skill: SkillEntry) {
    if (hidden || view !== 'skills' || !catalog?.items.includes(skill)) return
    // Native buttons supply pointer/Enter/Space activation without a second key handler.
    // This is a read, not guard()/selection/edit/save, even for an unsaved profile.
    skillDetails = { request: { skill, origin, client: workbench.catalogClient }, owner: current,
      profile: current.profile, skills: client, catalog }
  }
  function tabKeys(event: KeyboardEvent) {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'skills' : event.key === 'End' ? 'plans' : view === 'skills' ? 'plans' : 'skills'
    void switchView(next).then(() => document.getElementById(view+'-tab')?.focus())
  }
</script>

<svelte:window
  onpointerdown={(event) => { if (!(event.target as Element).closest('.character-context-menu')) closeMenu() }}
  onkeydown={(event) => { if (event.key === 'Escape') { if (!dialog?.open) closeMenu(!!menu?.folderId); cancelDrag(); hideSkill() } }}
  onkeyupcapture={(event) => {
    // Chromium can emit its own contextmenu on key release after focus moves.
    if (!event.isComposing && event.key === 'ContextMenu' && menu?.folderId) event.preventDefault()
  }}
  ondragend={cancelDrag}
  onblur={() => { cancelDrag(); if (menu?.folderId) closeMenu(); hideSkill() }}
  onhashchange={() => { folderOwnerEpoch++; cancelDrag(); if (menu?.folderId) closeMenu(); hideSkill() }}
  onresize={() => hideSkill()}
/>
<SkillDetails request={detailRequest} onclosed={closed => { if (skillDetails?.request === closed) skillDetails = null }} />
{#if inspection && skillAnchor && inspectedSkill && !hidden && view === 'skills' && skillOwner?.client === client && skillOwner.character === current && skillOwner.catalog === catalog}
  <SkillInspector {inspection} anchor={skillAnchor} name={language.item(inspectedSkill)} />
{/if}
<main id="characters-page" {hidden}>
  <div class="character-heading"><div><small>{t('characters.kicker')}</small>{#if !hidden}<h1>{t('shell.characters')}</h1>{/if}</div></div>
  {#if storageError}<p id="character-storage-error" role="alert">{renderMessage(storageError)}</p>{/if}
  <div class="character-tabs" role="tablist" tabindex="-1" aria-label={t('characters.views')} onkeydown={tabKeys}>
    <button id="skills-tab" role="tab" tabindex={view === 'skills' ? 0 : -1} aria-controls="skills-panel" aria-selected={view === 'skills'} onclick={() => switchView('skills')}>{t('characters.skillsTab')}</button>
    <button id="plans-tab" role="tab" tabindex={view === 'plans' ? 0 : -1} aria-controls="plans-panel" aria-selected={view === 'plans'} onclick={() => switchView('plans')}>{t('workbenchTitle.implants')}</button>
  </div>
  <div id="skills-panel" role="tabpanel" aria-labelledby="skills-tab" class="character-workspace" hidden={view !== 'skills'}>
    <aside class="character-roster" oncopy={copy} onpaste={paste}>
      <div class="character-tree-title"><span>{t('characters.roster')}</span><button id="character-add" aria-label={t('characters.add')} onclick={(event) => context(event)}>＋</button></div>
      <input id="character-search" aria-label={t('characters.searchCharacters')} placeholder={t('characters.searchRoster')} bind:value={search} />
      <div id="character-list" bind:this={roster} tabindex="0" role="listbox" aria-label={t('characters.list')} onkeydown={keys} oncontextmenu={(event) => context(event)}>
        {#each folders as f (f.id)}
          {#if people.some(c => c.folder === f.id && matches(c, f.name)) || f.name.includes(search)}
            <!-- Old search redraws the result tree, restoring preferences after temporary search toggles. -->
            {#key search}
            <details class="character-folder" data-folder-id={f.id} open={!!search.trim() || f.open !== false} ontoggle={(event) => toggleFolder(f.id, event.currentTarget)}>
              <summary aria-haspopup={f.id !== 'default' ? 'menu' : undefined}
                onclick={() => { if (!busy) pasteFolder = f.id === 'default' ? '' : f.id }}
                oncontextmenu={(event) => { if (f.id !== 'default') void openFolderContext(event, f.id) }}
                onkeydown={(event) => {
                  if (f.id !== 'default' && !event.isComposing &&
                    (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) void openFolderContext(event, f.id)
                }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 6h7l2 3h9v12H3Z" /></svg><span>{f.id === 'default' ? t('characters.defaultFolder') : f.name}</span><small>{people.filter(c => c.folder === f.id).length}</small></summary>
              {#each people.filter(c => c.folder === f.id && matches(c,f.name)) as c (c.id)}{@render row(c)}{/each}
              {#if f.id !== 'default'}<div class="folder-actions"><button onclick={() => editFolder(f.id)}>{t('characters.renameFolder')}</button><button onclick={() => editFolder(f.id,true)}>{t('characters.deleteFolder')}</button></div>{/if}
            </details>
            {/key}
          {/if}
        {/each}
        <div class="character-root"><div class="character-root-label">{t('characters.ungrouped')}</div>{#each people.filter(c => !c.folder && matches(c)) as c (c.id)}{@render row(c)}{/each}</div>
      </div>
      <div class="character-tree-footer">{t('characters.shortcuts')}</div>
    </aside>
    <section class="character-editor" aria-label={t('characters.editor')}>
      <div id="character-status" role="status">{status ? renderMessage(status) : ''}{#if status?.key === 'characters.saved' && avatarSaveFailed}{' '}{t('avatars.saveFailed')}{/if}</div>
      {#if sessionNotice}<p id="character-session-error" role="alert">{renderMessage(sessionNotice)}</p>{/if}
      <div id="character-detail">
        <div class="character-skill-toolbar">
          <b id="character-skill-count">{renderMessage(skillCount(current, true))}</b>
          <button id="character-avatar" aria-label={t('characters.avatar')} onclick={(event) => openAvatar(event.currentTarget)}><Portrait level={current.id === 'all5' ? 5 : 0} custom={!builtin(current)} avatar={avatarFor(avatars, avatarOwner(current))} /></button>
          {#if draft}<button disabled={busy} onclick={() => preset(0)}>{t('characters.clear')}</button><span id="skill-presets">{#each [1,2,3,4,5] as n}<button disabled={busy || !catalog} onclick={() => preset(n)}>{t('characters.preset', { level: ['','I','II','III','IV','V'][n]! })}</button>{/each}</span>{/if}
          <output id="character-skill-points" title={pointTitle(totalPoints)} aria-describedby="character-points-description"><span>{client.pointSemantics ? t('catalog.minimumSkillPoints') : t('characters.totalPoints')}</span><strong>{pointValue(totalPoints)}</strong><small>{t('characters.sp')}</small></output>
          <!-- Referenced descriptions are accessible without creating layout boxes. -->
          <span id="character-points-description" hidden>{pointStatus(totalPoints) || pointsNote}</span>
        </div>
        {#if client.pointSemantics}<p class="profile-note">{t('catalog.minimumPointsNote')}</p>{/if}
        {#if draft && catalog?.source === 'engine' && client.adjustSelection && client.adjustPreset}
          <label class="profile-note"><input id="skill-adjust-prerequisites" type="checkbox" disabled={busy} bind:checked={adjustPrerequisites} />{t('characters.prerequisiteMode')}</label>
        {/if}
        {#if adjustment}
          <details id="skill-adjustment" class="profile-note">
            <summary>{t('characters.prerequisiteReceipt', { raised: adjustment.raisedSkills.length, unavailable: adjustment.unavailable.length })}</summary>
            <ul>
              {#each adjustment.raisedSkills as item}
                <li>{t('characters.prerequisiteRaise', { name: skillLabel(item.typeId), from: item.fromLevel, to: item.toLevel })}</li>
              {/each}
              {#each adjustment.unavailable as item}
                <li>{t('characters.prerequisiteUnavailable', {
                  name: skillLabel(item.typeId),
                  reason: item.slot === null ? item.reason : `${item.reason} #${language.number(item.slot)}`,
                })}</li>
              {/each}
            </ul>
          </details>
        {/if}
        <div class="character-skill-filters"><input id="skill-search" aria-label={t('characters.searchSkills')} placeholder={t('characters.searchSkills')} bind:value={skillSearch} /><label><input id="skills-learned" type="checkbox" bind:checked={learned} />{t('characters.learnedOnly')}</label></div>
        <div id="character-skills" aria-busy={catalogPending}>
          {#if catalogPending}<p class="pilot-empty" role="status">{t('catalog.loading')}</p>
          {:else if catalogNotice}<p class="pilot-empty">{renderMessage(catalogNotice)}</p>
          {:else}
          {#each groups as group, index (group)}
            {@const reading = activePoints?.groups.get(group) ?? pointsPending}
            {@const descriptionId = `character-group-points-description-${index}`}
            <details class="character-skill-group" data-skill-group={group} open={!!query || openGroups.includes(group)} ontoggle={(event) => { if (!event.currentTarget.open) hideSkill(); if (!query) openGroups = event.currentTarget.open ? [...new Set([...openGroups,group])] : openGroups.filter(g => g !== group) }}>
              <summary aria-describedby={descriptionId}><span>{language.branch({ name: group, names: catalog?.groupNames?.[group] })}</span><span class="group-skill-sp" title={pointTitle(reading)}>{t('characters.groupPoints', { points: pointValue(reading) })}</span><small>{t('characters.groupCount', { count: visibleSkills.filter(s => s.group === group).length })}</small></summary>
              <span id={descriptionId} hidden>{pointStatus(reading) || pointsNote}</span>
              {#each visibleSkills.filter(s => s.group === group) as skill (skill.typeId)}
                <div class="character-skill" data-skill-type-id={skill.typeId}><span><button class="character-skill-info" aria-describedby={inspection?.typeId === skill.typeId && inspection.level === null ? 'character-skill-inspector' : undefined}
                  onmouseenter={event => showSkill(event.currentTarget, skill.typeId, null)} onmouseleave={event => hideSkill(event.currentTarget)}
                  onfocus={event => showSkill(event.currentTarget, skill.typeId, null)} onblur={event => hideSkill(event.currentTarget)}
                  aria-haspopup="dialog" onclick={event => showSkillDetails(event.currentTarget, skill)}>{language.item(skill)}</button></span><div class="skill-level-boxes" role="group" aria-label={t('characters.levels', { name: language.item(skill) })} onmouseleave={() => preview = null}>
                  {#each [1,2,3,4,5] as n}<button class="skill-level-box" class:lit={n <= levelOf(current.profile,skill.typeId)} class:preview-lit={preview?.typeId === skill.typeId && n <= preview.level} aria-label={t('characters.level', { name: language.item(skill), level: n })} aria-pressed={n <= levelOf(current.profile,skill.typeId)} aria-disabled={!draft || busy}
                    aria-describedby={inspection?.typeId === skill.typeId && inspection.level === n ? 'character-skill-inspector' : undefined}
                    onmouseenter={event => { preview = {typeId:skill.typeId,level:n}; showSkill(event.currentTarget, skill.typeId, n) }} onmouseleave={event => hideSkill(event.currentTarget)}
                    onfocus={event => showSkill(event.currentTarget, skill.typeId, n)} onblur={event => hideSkill(event.currentTarget)}
                    onclick={() => changeSkill(skill.typeId,n)}></button>{/each}
                </div></div>
              {/each}
            </details>
          {:else}<p class="pilot-empty">{t('characters.empty')}</p>{/each}
          {/if}
        </div>
        {#if draft}<div class="character-edit-footer"><span>{t('characters.editing', { name: draft.name })}</span><button disabled={busy} onclick={() => guard()}>{t('characters.endEdit')}</button><button id="character-save" disabled={busy} onclick={save}>{t('characters.saveChanges')}</button></div>{/if}
        {#if catalog?.source === 'display-fixture' && (draft || current.id !== 'none' || visibleSkills.length > 0)}<small class="source-note">{t('characters.sourceNote')}</small>{/if}
        {#if catalog?.source === 'engine' && !adjustPrerequisites}<small class="source-note">{t('characters.manualNotice')}</small>{/if}
      </div>
    </section>
  </div>
  <div id="plans-panel" role="tabpanel" aria-labelledby="plans-tab" class="loadout-management" hidden={view !== 'plans'}>
    <div class="connected-plans" hidden={!workbench.catalogClient.loadout}>
      <LoadoutPlans workspace="characters" active={!hidden && view === 'plans' && !!workbench.catalogClient.loadout} onapplied={() => { location.hash = '#fitting' }} />
    </div>
    {#if !workbench.catalogClient.loadout}
    <div class="plan-workspace"><aside class="plan-library"><b>{t('characters.planLibrary')}</b><input aria-label={t('characters.searchPlans')} placeholder={t('characters.searchPlansPlaceholder')} disabled /><small>{t('characters.planUngrouped')}</small></aside><PlanItemBrowser navigation={planBrowserNavigation.characters} active={!hidden && view === 'plans'} /><section class="plan-editor"><p role="status">{t('characters.plansUnavailable')}</p><p>{t('characters.plansBoundary')}</p></section></div>
    {/if}
  </div>
</main>

{#snippet row(c: GuiCharacter)}
  <button class="character-person" data-id={c.id} aria-pressed={selectedId === c.id} draggable={!builtin(c) && !busy && !storageProblem}
    class:drop-target={dropTarget?.id === c.id} class:drop-after={dropTarget?.id === c.id && dropTarget.after}
    ondragstart={(event) => startDrag(event,c)} ondragend={cancelDrag} ondragover={(event) => dragOver(event,c)} ondragleave={() => dropTarget = null} ondrop={(event) => drop(event,c)}
    onclick={() => select(c)} oncontextmenu={(event) => { event.stopPropagation(); context(event,c) }} onkeydown={(event) => { if (busy || dialog?.open) return; if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); menu = { character: c, x: r.left, y: r.top } } }}>
    <span class="portrait"><Portrait level={c.id === 'all5' ? 5 : 0} custom={!builtin(c)} avatar={avatarFor(avatars, { kind: 'saved', id: c.id })} /></span><span>{characterName(c)}<small>{renderMessage(skillCount(c))}</small><small class="character-row-sp">{t('characters.groupPoints', { points: '—' })}</small></span>
  </button>
{/snippet}
{#if menu}
  <div class="character-context-menu" bind:this={menuElement} role="menu" tabindex="-1" onkeydown={menuKeys} aria-label={t('characters.menu')} data-folder-target={menu.folderId} style:left={pixels(menu.x)} style:top={pixels(menu.y)}>
    {#if menu.folderId}
      <button role="menuitem" disabled={busy || !!storageProblem || !menu.target} onclick={() => folderCommand('paste')}>{t('characters.folderPaste')}</button>
      <button role="menuitem" disabled={busy || !!storageProblem || !menu.target} onclick={() => folderCommand('new')}>{t('characters.newHere')}</button>
      <button role="menuitem" disabled={busy || !!storageProblem || !menu.target} onclick={() => folderCommand('import')}>{t('characters.import')}</button>
      <button role="menuitem" disabled={busy || !!storageProblem || !menu.target} onclick={() => folderCommand('rename')}>{t('characters.renameFolder')}</button>
      <button role="menuitem" disabled={busy || !!storageProblem || !menu.target} onclick={() => folderCommand('delete')}>{t('characters.deleteFolderAndUngroup')}</button>
    {:else if menu.character}{@const c = menu.character}
      <button role="menuitem" disabled={builtin(c)} onclick={() => rename(c)}>{t('characters.rename')}</button><button role="menuitem" onclick={() => create(c)}>{t('characters.copyAction')}</button><button role="menuitem" disabled={builtin(c)} onclick={() => edit(c)}>{t('characters.edit')}</button><button role="menuitem" disabled={builtin(c)} onclick={() => remove(c)}>{t('characters.delete')}</button>
      {#if !builtin(c)}<button role="menuitem" onclick={() => move(c,'')}>{t('characters.moveRoot')}</button>{#each data.folders as f}<button role="menuitem" onclick={() => move(c,f.id)}>{t('characters.moveFolder', { name: f.name })}</button>{/each}{/if}
    {:else}
      <button role="menuitem" onclick={() => create()}>{t('characters.newCustom')}</button>
      <button role="menuitem" onclick={createComparisonSet}>{t('characters.comparisonCreate')}</button>
      <button role="menuitem" onclick={folder}>{t('characters.newFolder')}</button>
      <button role="menuitem" onclick={() => importFromEve()}>{t('characters.import')}</button>
    {/if}
  </div>
{/if}
{#if avatarTarget && !hidden}
  <AvatarPicker selected={avatarFor(avatars, avatarTarget.owner)} problem={avatarProblem} onchoose={chooseAvatar} onclose={closeAvatar} />
{/if}
<dialog class="character-action-dialog" bind:this={dialog} oncancel={(event) => { event.preventDefault(); finish(null) }}>
  <form onsubmit={(event) => { event.preventDefault(); if (dialogValue !== null && !dialogValue.trim()) return; finish(dialogValue === null ? true : dialogValue.trim()) }}>
    <div class="flow-head"><b>{renderMessage(dialogTitle)}</b><button type="button" aria-label={t('workbenchTitle.close')} onclick={() => finish(null)}>×</button></div><div class="flow-body"><p>{renderMessage(dialogMessage)}</p>
      {#if dialogValue !== null}<input aria-label={t('characters.name')} maxlength="80" required bind:value={dialogValue} />{/if}
      <div class="character-dialog-actions"><button type="button" onclick={() => finish(null)}>{t('workbenchTitle.cancel')}</button><button type="submit">{renderMessage(dialogAccept)}</button></div>
    </div>
  </form>
</dialog>

<style>
  #characters-page { padding:12px 14px 10px; height:calc(100vh - 68px); box-sizing:border-box; display:flex; flex-direction:column; }
  #characters-page :global(*) { box-sizing:border-box; }
  [hidden] { display:none !important; }
  .character-heading { display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; }
  .character-heading small { font-size:10px; letter-spacing:2px; color:var(--accent); }
  .character-tabs { display:flex; gap:4px; border-bottom:1px solid var(--line); margin-bottom:12px; flex-shrink:0; }
  .character-tabs button { border:0; border-radius:0; background:transparent; padding:10px 18px; color:var(--character-tab); border-bottom:2px solid transparent; }
  .character-tabs button[aria-selected=true] { color:var(--accent); border-bottom-color:var(--accent); background:var(--character-tab-active); }
  .character-workspace { display:grid; grid-template-columns:280px minmax(0,1fr); border:1px solid var(--line); background:var(--panel); flex:1; min-height:450px; }
  .character-roster { border-right:1px solid var(--line); min-height:0; display:flex; flex-direction:column; overflow:hidden; }
  .character-tree-title { display:flex; align-items:center; justify-content:space-between; padding:12px 14px; border-bottom:1px solid var(--line); font-weight:600; }
  .character-tree-title button { padding:0 6px; font-size:20px; border:0; color:var(--accent); }
  input:not([type=checkbox]) { background:var(--bg); color:var(--text); border:1px solid var(--line); padding:8px; min-width:0; font:inherit; box-sizing:border-box; }
  #character-search { width:calc(100% - 24px); margin:12px; flex-shrink:0; }
  #character-list { flex:1; min-height:0; overflow:auto; padding:0 8px 12px; scrollbar-width:thin; }
  .character-tree-footer { border-top:1px solid var(--line); padding:8px 12px; color:var(--muted); font-size:10px; }
  .character-folder { margin:3px 0; }
  summary { cursor:pointer; }
  .character-folder summary { display:flex; align-items:center; gap:7px; padding:9px 5px; font-size:12px; color:var(--muted); }
  summary::before { content:'▸'; font-size:10px; }
  details[open]>summary::before { content:'▾'; }
  summary::-webkit-details-marker { display:none; }
  summary:hover { color:var(--text); background:var(--row); }
  .character-folder summary svg { width:17px; height:17px; flex-shrink:0; }
  .character-folder summary span { flex:1; overflow-wrap:anywhere; }
  .character-folder summary small { font-size:10px; }
  .character-folder .character-person { width:calc(100% - 18px); margin-left:18px; }
  .character-person { display:flex; align-items:center; gap:10px; width:100%; text-align:left; border-color:transparent; margin:3px 0; padding:7px 6px; }
  .character-person[aria-pressed=true] { background:var(--row); border-color:var(--accent); }
  .character-person.drop-target { box-shadow:inset 0 2px var(--accent); }
  .character-person.drop-target.drop-after { box-shadow:inset 0 -2px var(--accent); }
  .portrait { width:26px; height:26px; flex-shrink:0; color:var(--accent); }
  .character-person span { overflow-wrap:anywhere; font-size:12px; }
  .character-person small { display:block; color:var(--muted); font-size:10px; margin-top:3px; }
  .character-person small.character-row-sp { color:var(--accent); font-variant-numeric:tabular-nums; margin-top:2px; }
  .character-root { min-height:70px; }
  .character-root-label { padding:10px 6px 5px; color:var(--muted); font-size:10px; }
  .character-editor { min-width:0; min-height:0; display:flex; flex-direction:column; padding:18px 22px; }
  #character-status { color:var(--hot); font-size:12px; }
  #character-status:not(:empty) { padding-bottom:12px; }
  #character-storage-error,#character-session-error { color:var(--hot); font-size:12px; margin:0 0 12px; overflow-wrap:anywhere; }
  #character-detail { display:flex; flex-direction:column; min-height:0; flex:1; }
  .character-skill-toolbar { display:flex; align-items:center; gap:8px; margin:12px 0; flex-wrap:wrap; }
  .character-skill-toolbar b { font-weight:400; color:var(--muted); font-size:12px; margin-right:auto; }
  .character-skill-toolbar button { font-size:10px; padding:4px 8px; }
  #character-avatar { width:48px; height:48px; flex-shrink:0; padding:5px; color:var(--accent); margin:0 16px; border:1px solid var(--line); }
  #character-skill-points { display:inline-flex; align-items:baseline; gap:7px; margin-left:auto; white-space:nowrap; font-variant-numeric:tabular-nums; }
  #character-skill-points>span,#character-skill-points>small { font-size:10px; color:var(--muted); }
  #character-skill-points>strong { font-size:18px; font-weight:500; color:var(--accent); }
  .character-skill-filters { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
  .character-skill-filters>input { flex:1; width:140px; }
  .character-skill-filters label { display:flex; align-items:center; gap:4px; font-size:11px; color:var(--muted); }
  input[type=checkbox] { appearance:none; display:inline-grid; place-content:center; flex:0 0 15px; width:15px; height:15px; margin:0; padding:0; border:1px solid var(--muted); border-radius:3px; background:var(--bg); color:var(--bg); cursor:pointer; }
  input[type=checkbox]::before { content:''; width:9px; height:7px; background:currentColor; clip-path:polygon(0 43%,18% 24%,39% 53%,82% 0,100% 17%,39% 100%); transform:scale(0); }
  input[type=checkbox]:checked { background:var(--accent); border-color:var(--accent); }
  input[type=checkbox]:checked::before { transform:scale(1); }
  #character-skills { overflow:auto; min-height:120px; flex:1; scrollbar-width:thin; }
  .pilot-empty { padding:15px; color:var(--muted); font-size:11px; }
  .character-skill-group { border-bottom:1px solid var(--line); }
  .character-skill-group summary { display:flex; align-items:center; gap:8px; padding:11px 5px; font-size:12px; color:var(--text); }
  .character-skill-group summary::before { color:var(--muted); }
  .character-skill-group summary span { flex:1; }
  .character-skill-group summary small { font-size:10px; color:var(--muted); }
  .group-skill-sp { margin-left:36px; margin-right:auto; color:var(--accent); font-size:12px; }
  .character-skill { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-left:18px; border:0; padding:5px 4px; }
  .character-skill span { font-size:12px; }
  .character-skill-info { border:0; background:transparent; color:inherit; text-align:left; padding:0; cursor:pointer; }
  .character-skill-info:hover { color:var(--accent); text-decoration:underline; }
  .skill-level-boxes { display:flex; align-items:center; gap:5px; flex-shrink:0; padding:4px 0; }
  .skill-level-box { width:16px; height:16px; min-width:16px; padding:0; background:var(--bg); border:1px solid var(--muted); }
  .skill-level-box.lit { background:var(--accent); border-color:var(--accent); box-shadow:0 0 4px color-mix(in srgb,var(--accent) 35%,transparent); }
  .skill-level-box[aria-disabled=true] { cursor:default; }
  .skill-level-box:hover { border-color:var(--text); }
  .skill-level-box.preview-lit { background:var(--skill-preview); box-shadow:0 0 8px var(--skill-preview-glow); transform:translateY(-1px); }
  .skill-level-box:not([aria-disabled=true]):hover { box-shadow:0 0 6px color-mix(in srgb,var(--accent) 55%,transparent); }
  #skill-presets { display:inline-flex; gap:4px; flex-wrap:wrap; }
  .character-edit-footer { display:flex; align-items:center; gap:8px; border-top:1px solid var(--line); padding-top:12px; }
  .character-edit-footer span { margin-right:auto; font-size:11px; color:var(--muted); }
  .character-edit-footer button { font-size:11px; padding:6px 10px; }
  #character-save { border-color:var(--accent); color:var(--accent); }
  .source-note { color:var(--muted); font-size:10px; margin-top:8px; }
  .folder-actions button { font-size:10px; padding:3px 6px; }
  .character-context-menu { position:fixed; z-index:220; background:var(--panel); border:1px solid var(--line); box-shadow:0 8px 28px var(--shadow); padding:5px; min-width:175px; max-height:calc(100vh - 16px); overflow:auto; }
  .character-context-menu button { display:block; width:100%; border:0; text-align:left; font-size:12px; padding:8px 10px; }
  .character-action-dialog { padding:0; width:410px; max-width:calc(100vw - 30px); color:var(--text); background:var(--panel); border:1px solid var(--line); }
  .character-action-dialog,.character-action-dialog :global(*) { box-sizing:border-box; }
  .character-action-dialog::backdrop { background:var(--dialog-backdrop); }
  .character-action-dialog input { width:100%; padding:9px; margin:0 0 12px; }
  .flow-head { display:flex; align-items:center; justify-content:space-between; padding:12px 18px; border-bottom:1px solid var(--line); }
  .flow-body { padding:16px; max-height:65vh; overflow:auto; scrollbar-width:thin; }
  .character-dialog-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:20px; }
  .loadout-management { flex:1; min-height:0; }
  .connected-plans { height:100%; }
  .plan-workspace { display:grid; grid-template-columns:280px minmax(0,1fr); grid-template-rows:auto minmax(0,1fr); height:100%; background:var(--panel); border:1px solid var(--line); }
  .plan-library { grid-column:1/-1; border-bottom:1px solid var(--line); padding:12px; display:flex; flex-wrap:wrap; gap:12px; align-items:center; }
  .plan-library input { width:260px; max-width:100%; min-width:0; }
  .plan-editor { min-width:0; min-height:0; padding:18px; overflow:auto; }
  .plan-workspace p,.plan-library small { color:var(--muted); font-size:11px; }
  @media(max-width:1000px) { .plan-workspace { grid-template-columns:260px minmax(0,1fr); } }
  @media(max-width:800px) { .character-workspace { grid-template-columns:220px minmax(0,1fr); } .character-editor { padding:12px; } }
  @media(max-width:650px) { .plan-workspace { grid-template-columns:200px minmax(0,1fr); } }
  @media(max-width:550px) { #characters-page { height:auto; } .character-workspace { display:flex; flex-direction:column; } .character-roster { max-height:320px; border-right:0; border-bottom:1px solid var(--line); } #character-skills { max-height:460px; } }
  @media(max-width:550px) { .loadout-management { flex:none; height:max(360px, 70vh); } }
  @media(max-width:500px) { .plan-workspace { grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr) auto; } }
</style>
