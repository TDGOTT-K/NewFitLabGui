<script lang="ts">
  import { language, renderMessage } from "../../settings/language.svelte"
  import { accountDiagnostic } from '../../providers/accounts'
  import type { Message } from '../../i18n/keyed/messages'
  import { onMount } from 'svelte'
  import Portrait from './Portrait.svelte'
  import { providerClient } from '../../providers/client'
  import { matchesName, type Parameters } from '../../i18n/translator'
  import { ALL_FIVE, NO_SKILLS, type SkillProfile } from '../../engine/types'
  import { defaultCharacterSkillClient, type CharacterSkillClient, type SkillCatalog } from '../../characters/adapter'
  import { copyProfile, readCharacters, writeCharacters, validProfile, type GuiCharacter, type CharacterStorage } from '../../characters/model'

  let { hidden = false, client = defaultCharacterSkillClient }: { hidden?: boolean; client?: CharacterSkillClient } = $props()
  const builtins: GuiCharacter[] = [
    { id: 'all5', name: '全技能 V · 模拟角色', folder: 'default', profile: ALL_FIVE },
    { id: 'none', name: '无技能 · 基础对照', folder: 'default', profile: NO_SKILLS },
  ]
  let data = $state<CharacterStorage>({ characters: [], folders: [] })
  let catalog = $state<SkillCatalog | null>(null)
  let catalogNotice = $state('')
  let selectedId = $state('none')
  let draft = $state<GuiCharacter | null>(null)
  let dirty = $state(false)
  let busy = $state(false)
  let status = $state<string | Message>('')
  let search = $state('')
  let skillSearch = $state('')
  let learned = $state(true)
  let view = $state<'skills' | 'plans'>('skills')
  let points = $state<number | null>(null)
  let groupPoints = $state<Record<string, number | null>>({})
  let preview = $state<{ typeId: number; level: number } | null>(null)
  let openGroups = $state<string[]>([])
  let menu = $state<{ character?: GuiCharacter; x: number; y: number } | null>(null)
  let dialog: HTMLDialogElement
  let dialogTitle = $state('')
  let dialogMessage = $state('')
  let dialogParams = $state<Parameters>({})
  let dialogValue = $state<string | null>(null)
  let dialogAccept = $state('确定')
  let answer: (value: string | boolean | null) => void = () => {}
  let roster: HTMLDivElement
  const people = $derived([...builtins, ...data.characters])
  const current = $derived(draft ?? people.find(c => c.id === selectedId) ?? builtins[1]!)
  const levelOf = (profile: SkillProfile, id: number) => profile.levels[id] ?? profile.defaultLevel
  const count = (c: GuiCharacter): number | null => catalog
    ? catalog.items.filter(s => levelOf(c.profile, s.typeId) > 0).length
    : c.profile.defaultLevel === 0 ? Object.values(c.profile.levels).filter(n => n > 0).length : null
  const query = $derived(skillSearch.trim().toLocaleLowerCase())
  const visibleSkills = $derived((catalog?.items ?? []).slice().sort((a,b) => a.name.localeCompare(b.name, 'zh-CN')).filter(s =>
    (!query || matchesName(s.name, s.englishName, query) || String(s.typeId).includes(query)) &&
    (!learned || !!query || levelOf(current.profile, s.typeId) > 0)))
  const groups = $derived([...new Set(visibleSkills.map(s => s.group))])
  const folders = $derived([{ id: 'default', name: '默认' }, ...data.folders])
  const matches = (c: GuiCharacter, folderName = '') => (c.name + ' ' + (builtin(c) ? language.text(c.name) : c.name) + ' ' + folderName).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  const builtin = (c: GuiCharacter) => ['none','all5'].includes(c.id)
  const sp = (value: number | null) => value === null ? '—' : language.number(value)
  // Acquire storage lazily inside the model's guarded read/write, including denied getters.
  const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key,value) }

  onMount(() => {
    data = readCharacters(storage)
    let mounted = true
    void client.catalog().then(result => {
      if (!mounted) return
      if (result.status === 'available') catalog = result.value
      else catalogNotice = result.reason
    }).catch(() => { if (mounted) catalogNotice = '技能目录暂不可用' })
    const navigate = (event: MouseEvent) => {
      if (hidden || !dirty || event.defaultPrevented || event.button !== 0) return
      const link = (event.target as Element).closest('a[href^="#"]') as HTMLAnchorElement | null
      if (!link || link.hash.startsWith('#characters')) return
      event.preventDefault()
      void guard().then(ok => { if (ok) location.hash = link.hash })
    }
    const unload = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    document.addEventListener('click', navigate, true)
    window.addEventListener('beforeunload', unload)
    return () => { mounted = false; document.removeEventListener('click', navigate, true); window.removeEventListener('beforeunload', unload) }
  })
  $effect(() => {
    const profile = copyProfile(current.profile)
    const entries = catalog?.items ?? []
    let cancelled = false
    points = null
    groupPoints = {}
    void client.points(profile).then(r => { if (!cancelled) points = r.status === 'available' && Number.isFinite(r.value) && r.value >= 0 ? r.value : null }).catch(() => {})
    for (const group of new Set(entries.map(s => s.group))) {
      void client.points(profile, entries.filter(s => s.group === group).map(s => s.typeId)).then(r => {
        if (!cancelled) groupPoints[group] = r.status === 'available' && Number.isFinite(r.value) && r.value >= 0 ? r.value : null
      }).catch(() => {})
    }
    return () => { cancelled = true }
  })
  function ask(title: string, message: string, value: string | null = null, accept = '确定', params: Parameters = {}) {
    menu = null
    dialogTitle = title; dialogMessage = message; dialogParams = params; dialogValue = value; dialogAccept = accept
    dialog.showModal()
    return new Promise<string | boolean | null>(resolve => { answer = resolve })
  }
  function finish(value: string | boolean | null) { dialog.close(); answer(value) }
  async function guard() {
    if (busy) return false
    if (dirty && !await ask('未保存的修改', '尚有未保存的角色修改，是否放弃？', null, '放弃修改')) return false
    draft = null; dirty = false; status = ''; return true
  }
  function persist(next: CharacterStorage) {
    if (!writeCharacters(storage, next)) { status = '角色保存失败，请检查浏览器存储；修改仍保留在当前页面'; return false }
    data = next; return true
  }
  async function select(c: GuiCharacter) {
    menu = null
    if (!await guard()) return
    selectedId = c.id; skillSearch = ''; learned = true
    roster?.focus({ preventScroll: true })
  }
  async function create(copy?: GuiCharacter) {
    if (!await guard()) return
    const name = await ask(copy ? '复制角色' : '新建角色', '角色名称', copy ? (copy.name+' · 副本').slice(0,80) : '', copy ? '复制' : '创建')
    if (typeof name !== 'string') return
    draft = { id: crypto.randomUUID(), name, folder: copy && !builtin(copy) ? copy.folder : '', profile: copyProfile(copy?.profile ?? NO_SKILLS) }
    dirty = true; learned = false; skillSearch = ''; search = ''; status = '设置技能后保存。自定义角色仅保存在新 GUI 中。'
  }
  async function edit(c: GuiCharacter) {
    if (builtin(c) || !await guard()) return
    selectedId = c.id; draft = { ...c, profile: copyProfile(c.profile) }; learned = false; skillSearch = ''
  }
  function save() {
    if (!draft || busy) return
    const saved = { ...draft, profile: copyProfile(draft.profile) }
    if (!persist({ ...data, characters: [...data.characters.filter(c => c.id !== saved.id), saved] })) return
    selectedId = saved.id; draft = null; dirty = false; learned = true; status = '角色已保存 · 新 GUI 独立存储'
  }
  async function rename(c: GuiCharacter) {
    if (builtin(c) || !await guard()) return
    const name = await ask('修改角色名称', '角色名称', c.name, '保存')
    if (typeof name === 'string' && persist({ ...data, characters: data.characters.map(p => p.id === c.id ? { ...p, name } : p) })) status = '名称已更新'
  }
  async function remove(c: GuiCharacter) {
    if (builtin(c) || !await guard() || !await ask('删除角色', '删除「{name}」？', null, '删除角色', { name: c.name })) return
    if (persist({ ...data, characters: data.characters.filter(p => p.id !== c.id) })) { selectedId = 'none'; status = '角色已删除' }
  }
  async function folder() {
    const name = await ask('新建文件夹', '文件夹名称', '', '创建')
    if (typeof name === 'string') persist({ ...data, folders: [...data.folders, { id: crypto.randomUUID(), name: name.slice(0,40) }] })
  }
  async function editFolder(id: string, deleting = false) {
    const f = data.folders.find(f => f.id === id)
    if (!f || !await guard()) return
    const result = await ask(deleting ? '删除文件夹' : '重命名文件夹', deleting ? '角色将移到未分组。' : '文件夹名称', deleting ? null : f.name)
    if (!result) return
    persist({ folders: deleting ? data.folders.filter(f => f.id !== id) : data.folders.map(f => f.id === id ? { ...f, name: String(result).slice(0,40) } : f),
      characters: deleting ? data.characters.map(c => c.folder === id ? { ...c, folder: '' } : c) : data.characters })
  }
  async function move(c: GuiCharacter, folder: string) {
    if (!await guard()) return
    persist({ ...data, characters: data.characters.map(p => p.id === c.id ? { ...p, folder } : p) }); menu = null
  }
  async function changeSkill(typeId: number, level: number) {
    if (!draft || busy) return
    busy = true
    try {
      const result = await client.select(copyProfile(draft.profile), typeId, levelOf(draft.profile,typeId) === level ? 0 : level)
      if (result.status === 'available' && validProfile(result.value.profile)) { draft.profile = copyProfile(result.value.profile); dirty = true; status = result.value.notice ?? '有未保存的修改' }
      else status = result.status === 'unavailable' ? result.reason : '引擎技能选择结果无效'
    } catch { status = '技能选择服务暂不可用，未修改等级' }
    finally { busy = false }
  }
  async function preset(level: number) {
    if (!draft || busy) return
    // Clearing is an explicit GUI selection, not a calculated engine result.
    if (level === 0) { draft.profile = copyProfile(NO_SKILLS); dirty = true; status = '有未保存的修改'; return }
    busy = true
    try {
      const result = await client.preset(level)
      if (result.status === 'available' && validProfile(result.value.profile)) { draft.profile = copyProfile(result.value.profile); dirty = true; status = result.value.notice ?? '有未保存的修改' }
      else status = result.status === 'unavailable' ? result.reason : '引擎技能预设结果无效'
    } catch { status = '技能预设服务暂不可用，未修改等级' }
    finally { busy = false }
  }
  function context(event: MouseEvent, character?: GuiCharacter) {
    event.preventDefault(); menu = { character, x: Math.max(8,Math.min(event.clientX, innerWidth-220)), y: Math.max(8,Math.min(event.clientY,innerHeight-350)) }
  }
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
    status = '角色已复制 · Ctrl+V 粘贴为新角色'
  }
  async function paste(event: ClipboardEvent) {
    if ((event.target as Element).closest('input')) return
    event.preventDefault()
    let value: { format?: string; version?: number; name?: unknown; profile?: unknown }
    try { value = JSON.parse(event.clipboardData?.getData('text/plain') ?? '') }
    catch { status = '剪贴板中没有可粘贴的 GUI 角色'; return }
    if (!value || value.format !== 'newfitlab-gui-character' || value.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || !validProfile(value.profile)) { status = '角色剪贴板内容无效'; return }
    if (!await guard()) return
    draft = { id: crypto.randomUUID(), name: (value.name.slice(0,70)+' · 副本'), profile: copyProfile(value.profile), folder: '' }; dirty = true; learned = false; search = ''; status = '副本已准备，保存后加入角色列表。'
  }
  async function switchView(next: 'skills' | 'plans') { if (!busy && await guard()) view = next }
  async function importFromEve() {
    menu = null
    const result = await providerClient.sso()
    status = accountDiagnostic(result.reason === 'PROVIDER_UNAVAILABLE' ? 'PROVIDER_UNAVAILABLE' : 'HOST_UNAVAILABLE')!
  }
  function tabKeys(event: KeyboardEvent) {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'skills' : event.key === 'End' ? 'plans' : view === 'skills' ? 'plans' : 'skills'
    void switchView(next).then(() => document.getElementById(view+'-tab')?.focus())
  }
</script>

<svelte:window onpointerdown={(event) => { if (!(event.target as Element).closest('.character-context-menu')) menu = null }} onkeydown={(event) => { if (event.key === 'Escape') menu = null }} />
<main id="characters-page" {hidden}>
  <div class="character-heading"><div><small>{language.text("CHARACTER ROSTER / 角色管理")}</small>{#if !hidden}<h1>{language.text("角色管理")}</h1>{/if}</div></div>
  <div class="character-tabs" role="tablist" tabindex="-1" aria-label={language.text("角色管理视图")} onkeydown={tabKeys}>
    <button id="skills-tab" role="tab" tabindex={view === 'skills' ? 0 : -1} aria-controls="skills-panel" aria-selected={view === 'skills'} onclick={() => switchView('skills')}>{language.text("角色技能")}</button>
    <button id="plans-tab" role="tab" tabindex={view === 'plans' ? 0 : -1} aria-controls="plans-panel" aria-selected={view === 'plans'} onclick={() => switchView('plans')}>{language.text("脑插与增效剂")}</button>
  </div>
  <div id="skills-panel" role="tabpanel" aria-labelledby="skills-tab" class="character-workspace" hidden={view !== 'skills'}>
    <aside class="character-roster" oncopy={copy} onpaste={paste}>
      <div class="character-tree-title"><span>{language.text("角色")}</span><button id="character-add" aria-label={language.text("新增角色或文件夹")} onclick={(event) => context(event)}>＋</button></div>
      <input id="character-search" aria-label={language.text("搜索角色")} placeholder={language.text("搜索角色或文件夹")} bind:value={search} />
      <div id="character-list" bind:this={roster} tabindex="0" role="listbox" aria-label={language.text("角色列表")} onkeydown={keys} oncontextmenu={(event) => context(event)}>
        {#each folders as f (f.id)}
          {#if people.some(c => c.folder === f.id && matches(c, f.name)) || f.name.includes(search)}
            <details class="character-folder" open>
              <summary><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 6h7l2 3h9v12H3Z" /></svg><span>{f.id === 'default' ? language.text(f.name) : f.name}</span><small>{people.filter(c => c.folder === f.id).length}</small></summary>
              {#each people.filter(c => c.folder === f.id && matches(c,f.name)) as c (c.id)}{@render row(c)}{/each}
              {#if f.id !== 'default'}<div class="folder-actions"><button onclick={() => editFolder(f.id)}>{language.text("重命名文件夹")}</button><button onclick={() => editFolder(f.id,true)}>{language.text("删除文件夹")}</button></div>{/if}
            </details>
          {/if}
        {/each}
        <div class="character-root"><div class="character-root-label">{language.text("未分组")}</div>{#each people.filter(c => !c.folder && matches(c)) as c (c.id)}{@render row(c)}{/each}</div>
      </div>
      <div class="character-tree-footer">{language.text("Ctrl+C / V 复制粘贴 · 右键管理")}</div>
    </aside>
    <section class="character-editor" aria-label={language.text("角色技能编辑器")}>
      <div id="character-status" role="status">{typeof status === 'string' ? language.text(status) : renderMessage(status)}</div>
      <div id="character-detail">
        <div class="character-skill-toolbar">
          <b id="character-skill-count">{count(current) ?? '—'} {language.text("项已学技能")}</b>
          <button id="character-avatar" aria-label={language.text("角色头像")} onclick={() => { status = '内置头像仅作角色标识，不读取或上传个人头像' }}><Portrait level={current.id === 'all5' ? 5 : 0} custom={!builtin(current)} /></button>
          {#if draft}<button disabled={busy} onclick={() => preset(0)}>{language.text("全部未学习")}</button><span id="skill-presets">{#each [1,2,3,4,5] as n}<button disabled={busy || !catalog} onclick={() => preset(n)}>{language.text("全部")} {['','I','II','III','IV','V'][n]}</button>{/each}</span>{/if}
          <span id="character-skill-points" title={language.text("技能点由引擎提供；缺失时保持不可用")}><span>{language.text("总技能点")}</span><strong>{sp(points)}</strong><small>SP</small></span>
        </div>
        <div class="character-skill-filters"><input id="skill-search" aria-label={language.text("搜索技能")} placeholder={language.text("搜索技能")} bind:value={skillSearch} /><label><input id="skills-learned" type="checkbox" bind:checked={learned} />{language.text("仅已学习")}</label></div>
        <div id="character-skills">
          {#if catalogNotice}<p class="pilot-empty">{language.text(catalogNotice)}</p>{/if}
          {#each groups as group (group)}
            <details class="character-skill-group" open={!!query || openGroups.includes(group)} ontoggle={(event) => { if (!query) openGroups = event.currentTarget.open ? [...new Set([...openGroups,group])] : openGroups.filter(g => g !== group) }}>
              <summary><span>{language.text(group)}</span><span class="group-skill-sp">{sp(groupPoints[group] ?? null)} SP</span><small>{visibleSkills.filter(s => s.group === group).length} {language.text("项")}</small></summary>
              {#each visibleSkills.filter(s => s.group === group) as skill (skill.typeId)}
                <div class="character-skill"><span><button class="character-skill-info" onclick={() => { status = '官方技能说明尚未接入，不推算未提供的加成。' }}>{language.name(skill.name, skill.englishName)}</button></span><div class="skill-level-boxes" role="group" aria-label={language.name(skill.name, skill.englishName)+language.text("等级")} onmouseleave={() => preview = null}>
                  {#each [1,2,3,4,5] as n}<button class="skill-level-box" class:lit={n <= levelOf(current.profile,skill.typeId)} class:preview-lit={preview?.typeId === skill.typeId && n <= preview.level} aria-label={language.name(skill.name, skill.englishName)+' '+n+language.text(" 级")} aria-pressed={n <= levelOf(current.profile,skill.typeId)} aria-disabled={!draft || busy} onmouseenter={() => preview = {typeId:skill.typeId,level:n}} onclick={() => changeSkill(skill.typeId,n)}></button>{/each}
                </div></div>
              {/each}
            </details>
          {:else}{#if !catalogNotice}<p class="pilot-empty">{language.text("暂无已学技能。取消“仅已学习”或搜索技能以添加。")}</p>{/if}{/each}
        </div>
        {#if draft}<div class="character-edit-footer"><span>{language.text("正在编辑 ·")} {draft.name}</span><button disabled={busy} onclick={guard}>{language.text("结束编辑")}</button><button id="character-save" disabled={busy} onclick={save}>{language.text("保存修改")}</button></div>{/if}
        {#if catalog?.source === 'display-fixture' && (draft || current.id !== 'none' || visibleSkills.length > 0)}<small class="source-note">{language.text("开发演示目录 · 非实时引擎 · 前置需求与技能点不可用")}</small>{/if}
      </div>
    </section>
  </div>
  <div id="plans-panel" role="tabpanel" aria-labelledby="plans-tab" class="loadout-management" hidden={view !== 'plans'}>
    <div class="plan-workspace"><aside class="plan-library"><b>{language.text("方案库")}</b><input aria-label={language.text("搜索方案")} placeholder={language.text("搜索方案或分组")} disabled /><small>{language.text("未分组 · 0")}</small></aside><aside class="plan-browser"><b>{language.text("脑插与增效剂")}</b><p>{language.text("尚未接入 NewFitlab 方案目录")}</p></aside><section class="plan-editor"><p role="status">{language.text("脑插、增效剂与方案计算暂不可用；不读取旧方案或个人存档。")}</p><p>{language.text("此标签保留导航入口，不代表方案管理已完成。")}</p></section></div>
  </div>
</main>

{#snippet row(c: GuiCharacter)}
  <button class="character-person" data-id={c.id} aria-pressed={selectedId === c.id} onclick={() => select(c)} oncontextmenu={(event) => { event.stopPropagation(); context(event,c) }} onkeydown={(event) => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); menu = { character: c, x: r.left, y: r.top } } }}>
    <span class="portrait"><Portrait level={c.id === 'all5' ? 5 : 0} custom={!builtin(c)} /></span><span>{builtin(c) ? language.text(c.name) : c.name}<small>{builtin(c) ? language.text("内置") : language.text("自定义角色")} · {count(c) ?? '—'} {language.text("项技能")}</small><small class="character-row-sp">— SP</small></span>
  </button>
{/snippet}
{#if menu}
  <div class="character-context-menu" role="menu" aria-label={language.text("角色管理操作")} style:left={menu.x+'px'} style:top={menu.y+'px'}>
    {#if menu.character}{@const c = menu.character}
      <button role="menuitem" disabled={builtin(c)} onclick={() => rename(c)}>{language.text("修改名称")}</button><button role="menuitem" onclick={() => create(c)}>{language.text("创建副本")}</button><button role="menuitem" disabled={builtin(c)} onclick={() => edit(c)}>{language.text("编辑角色")}</button><button role="menuitem" disabled={builtin(c)} onclick={() => remove(c)}>{language.text("删除角色")}</button>
      {#if !builtin(c)}<button role="menuitem" onclick={() => move(c,'')}>{language.text("移到未分组")}</button>{#each data.folders as f}<button role="menuitem" onclick={() => move(c,f.id)}>{language.text("移到")} {f.name}</button>{/each}{/if}
    {:else}<button role="menuitem" onclick={() => create()}>{language.text("新建自定义角色")}</button><button role="menuitem" onclick={folder}>{language.text("新建文件夹")}</button><button role="menuitem" onclick={importFromEve}>{language.text("从 EVE 官网导入")}</button>{/if}
  </div>
{/if}
<dialog class="character-action-dialog" bind:this={dialog} oncancel={() => answer(null)}>
  <form onsubmit={(event) => { event.preventDefault(); if (dialogValue !== null && !dialogValue.trim()) return; finish(dialogValue === null ? true : dialogValue.trim()) }}>
    <div class="flow-head"><b>{language.text(dialogTitle)}</b><button type="button" aria-label={language.text("关闭")} onclick={() => finish(null)}>×</button></div><div class="flow-body"><p>{language.t(dialogMessage, dialogParams)}</p>
      {#if dialogValue !== null}<input aria-label={language.text("角色名称")} maxlength="80" required bind:value={dialogValue} />{/if}
      <div class="character-dialog-actions"><button type="button" onclick={() => finish(null)}>{language.text("取消")}</button><button type="submit">{language.text(dialogAccept)}</button></div>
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
  .portrait { width:26px; height:26px; flex-shrink:0; color:var(--accent); }
  .character-person span { overflow-wrap:anywhere; font-size:12px; }
  .character-person small { display:block; color:var(--muted); font-size:10px; margin-top:3px; }
  .character-person small.character-row-sp { color:var(--accent); font-variant-numeric:tabular-nums; margin-top:2px; }
  .character-root { min-height:70px; }
  .character-root-label { padding:10px 6px 5px; color:var(--muted); font-size:10px; }
  .character-editor { min-width:0; min-height:0; display:flex; flex-direction:column; padding:18px 22px; }
  #character-status { color:var(--hot); font-size:12px; }
  #character-status:not(:empty) { padding-bottom:12px; }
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
  .character-action-dialog::backdrop { background:var(--dialog-backdrop); }
  .character-action-dialog input { width:100%; padding:9px; }
  .flow-head { display:flex; align-items:center; justify-content:space-between; padding:12px 16px; border-bottom:1px solid var(--line); }
  .flow-head button { border:0; padding:0 5px; }
  .flow-body { padding:16px; }
  .character-dialog-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:20px; }
  .loadout-management { flex:1; min-height:0; }
  .plan-workspace { display:grid; grid-template-columns:280px minmax(0,1fr); grid-template-rows:auto minmax(0,1fr); height:100%; background:var(--panel); border:1px solid var(--line); }
  .plan-library { grid-column:1/-1; border-bottom:1px solid var(--line); padding:12px; display:flex; gap:12px; align-items:center; }
  .plan-library input { width:260px; }
  .plan-browser { border-right:1px solid var(--line); padding:12px; }
  .plan-editor { padding:18px; }
  .plan-workspace p,.plan-library small { color:var(--muted); font-size:11px; }
  @media(max-width:800px) { .character-workspace { grid-template-columns:220px minmax(0,1fr); } .character-editor { padding:12px; } }
  @media(max-width:550px) { #characters-page { height:auto; } .character-workspace { display:flex; flex-direction:column; } .character-roster { max-height:320px; border-right:0; border-bottom:1px solid var(--line); } #character-skills { max-height:460px; } }
</style>
