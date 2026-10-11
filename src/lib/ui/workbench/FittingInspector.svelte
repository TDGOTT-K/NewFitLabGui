<script lang="ts">
  import { tick } from 'svelte'
  import { defaultEngineClient, type EngineClient } from '../../engine/client'
  import { desktopHost } from '../../engine/host-contract'
  import type { FitInput } from '../../engine/types'
  import { hullIndex } from '../../library/model'
  import { evaluateInspector, type InspectorEvaluation } from '../../workbench/inspector'

  let { input, client = defaultEngineClient }: { input: FitInput; client?: EngineClient } = $props()
  let evaluation = $state<InspectorEvaluation | null>(null)
  let dialog: HTMLDialogElement
  let origin: HTMLElement | null = null
  let feature = $state('')
  let imageFailed = $state(false)
  const hull = $derived(hullIndex.get(input.hullTypeId))
  const status = $derived(!evaluation ? '计算中 · 当前数据不可用' : evaluation.status === 'received'
    ? '数值显示尚未验收' : '计算不可用 · 当前数据不可用')

  $effect(() => {
    const currentInput = structuredClone($state.snapshot(input))
    const currentClient = client
    let active = true
    evaluation = null
    imageFailed = false
    void evaluateInspector(currentClient, currentInput).then(value => { if (active) evaluation = value })
    return () => { active = false }
  })

  function explain(name: string) {
    origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    feature = name
    dialog.showModal()
    void tick().then(() => { if (dialog.open) dialog.querySelector<HTMLButtonElement>('button')?.focus() })
  }
</script>

<div id="ship" tabindex="0" role="button" aria-label={`${hull?.name ?? '舰船'} · 操作尚未接入`}
  onclick={() => explain('舰船信息与装备安装')}
  oncontextmenu={event => { event.preventDefault(); explain('舰船信息与装备安装') }}
  onkeydown={event => {
    if (event.key === 'Enter' || event.key === ' ' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); explain('舰船信息与装备安装')
    }
  }}>
  <div class="ship-label" translate="no">{hull?.en ?? 'Ship'}</div>
  {#if input.hullTypeId === 587 && !imageFailed}
    <img src="./rifter-render.png" alt={hull?.name ?? '舰船'} onerror={() => { imageFailed = true }} />
  {:else}
    <div class="image-unavailable">舰船图像不可用</div>
  {/if}
  <div class="ship-caption">{hull?.name ?? '舰船'}<small>装备安装与弹药装填暂不可用</small></div>
</div>
<div class="panel-title"><span>装配资源</span><small id="engine-status" role="status">{status}</small></div>
<!-- Preserve the empty resource area in the frozen unavailable-engine state.
     No meters, zero values, or speculative engine stat keys are rendered. -->
<div id="resources" aria-label="CPU、能量栅格与其他资源数值不可用"></div>
<div class="notice">{evaluation?.error ?? (evaluation?.status === 'received' ? '已收到引擎结果，正常数值显示尚未验收' : client === defaultEngineClient && import.meta.env.DEV && !desktopHost()
  ? '演示模式：尚未接入计算引擎，不会修改存档'
  : '尚未接入可用计算结果，不会修改存档')}</div>
<div id="ship-stats">
  <div class="stat-block profile-note" role="status">{evaluation?.status === 'received'
    ? '已收到结果，正常数值显示尚未验收' : '资源、属性与估价暂不可用'}</div>
  <section id="scenario-controls">
    <div class="panel-title scenario-heading"><span>情景设置</span><button id="edit-scenario" onclick={() => explain('情景设置')}>设置</button></div>
    <div class="scenario-inline">
      <select id="active-scenario" aria-label="应用情景" title="情景计算尚未接入" onchange={() => explain('情景计算')}>
        <option value="">不应用情景</option>
      </select>
      <small>仅本地 · {import.meta.env.DEV ? '演示样例' : '计算不可用'}</small>
    </div>
  </section>
</div>

<dialog bind:this={dialog} aria-labelledby="inspector-dialog-title" onclose={() => {
  // Native dialog focus restoration happens before the queued close event. Do not
  // steal focus back if the user has already moved to another workbench control.
  if (!dialog.open && (document.activeElement === document.body || dialog.contains(document.activeElement))) origin?.focus()
}}>
  <div class="dialog-title"><b id="inspector-dialog-title">功能尚未接入</b><button aria-label="关闭" onclick={() => dialog.close()}>×</button></div>
  <p>{feature}尚未接入。资源、属性与估价暂不可用；不会读取或修改个人存档。</p>
</dialog>

<style>
  #ship { position: relative; background: radial-gradient(ellipse, var(--ship-glow), var(--ship-bg) 70%); border-bottom: 1px solid var(--line); cursor: default; }
  #ship img { width: 100%; display: block; aspect-ratio: 1; object-fit: contain; }
  .image-unavailable { aspect-ratio: 1; display: grid; place-items: center; color: var(--muted); font-size: 11px; }
  .ship-label { position: absolute; top: 15px; left: 16px; font: 10px var(--font-brand); letter-spacing: 3px; color: var(--ship-label); }
  .ship-caption { position: absolute; bottom: 0; width: 100%; text-align: center; color: var(--ship-caption); font-size: 16px; padding: 25px 5px 13px; background: linear-gradient(transparent, var(--ship-caption-bg)); }
  .ship-caption small { display: block; font-size: 10px; color: var(--ship-hint); margin-top: 3px; }
  .panel-title { padding: 13px 16px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--line); font-weight: 600; letter-spacing: 1px; }
  .panel-title small { font-size: 10px; letter-spacing: 0; color: var(--muted); font-weight: 400; min-height: 2.8em; }
  #resources { padding: 16px; height: 79px; }
  .notice { font-size: 10px; color: var(--muted); padding: 0 16px 10px; line-height: 1.8; overflow-wrap: anywhere; }
  .stat-block { padding: 8px 16px 12px; }
  .profile-note { color: var(--muted); font-size: 10px; padding: 3px 0 9px; }
  .scenario-heading { gap: 8px; }
  .scenario-inline { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; }
  .scenario-inline select { min-width: 0; flex: 1; background: var(--bg); color: var(--text); border: 1px solid var(--line); padding: 8px; font: 13.3333px Arial, sans-serif; }
  .scenario-inline small { width: 100%; color: var(--muted); }
  dialog { width: 430px; max-width: calc(100vw - 30px); padding: 0; border: 1px solid var(--accent); background: var(--panel); color: var(--text); }
  dialog::backdrop { background: var(--shadow); }
  .dialog-title { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  dialog p { padding: 0 16px; color: var(--muted); }
  @media (max-width: 820px) {
    #ship { grid-column: 1; grid-row: 1 / 4; align-self: start; }
    .panel-title:not(.scenario-heading) { grid-column: 2; grid-row: 1; }
    #resources { grid-column: 2; grid-row: 2; }
    .notice { grid-column: 2; grid-row: 3; }
    #ship-stats { grid-column: 1 / -1; grid-row: 4; }
  }
</style>
