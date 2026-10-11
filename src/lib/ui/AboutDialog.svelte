<script lang="ts">
  import { language } from "../settings/language.svelte"
  import { version } from '../../../package.json'

  let dialog: HTMLDialogElement
  let body: HTMLDivElement
  let addressInput: HTMLInputElement
  let opener: HTMLElement | null = null
  let copyStatus = $state('')
  let error = $state('')
  const address = 'TYDiRLFWukWdHpiZKQdGLoX7ivH2PFtPBS'

  export function open(trigger: HTMLElement) {
    if (dialog.open) return
    opener = trigger
    copyStatus = ''
    error = ''
    dialog.showModal()
    dialog.querySelector('button')?.focus()
    body.scrollTop = 0
    dialog.scrollTop = 0
  }
  function restoreFocus() { opener?.focus() }
  function keepFocusInside(event: KeyboardEvent) {
    if (event.key !== 'Tab') return
    const controls = [...dialog.querySelectorAll<HTMLElement>('button, a[href], input')]
    const first = controls[0], last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
  async function openExternal(event: MouseEvent, destination: 'website' | 'email') {
    event.preventDefault()
    error = ''
    try {
      if (await window.fitlabExternal?.open(destination)) return
    } catch { /* Never fall back to renderer navigation. */ }
    error = '外部链接暂不可用；请在桌面版打开，或手动复制链接。'
  }
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address)
      copyStatus = '已复制'
    } catch {
      addressInput.focus()
      addressInput.select()
      copyStatus = '已选中地址，请手动复制'
    }
  }
</script>

<dialog bind:this={dialog} id="flow-dialog" aria-labelledby="about-title" onclose={restoreFocus} onkeydown={keepFocusInside}>
  <div class="flow-head">
    <b id="about-title">{language.text("开发者介绍")}</b>
    <button type="button" aria-label={language.text("关闭")} onclick={() => dialog.close()}>×</button>
  </div>
  <div class="flow-body" bind:this={body}>
    <section class="developer-intro">
      <p id="developer-version" class="developer-version" translate="no">EVE FitLab · v{version}</p>
      <p class="developer-download"><a href="https://imfishman.com/" target="_blank" rel="noopener noreferrer"
        onclick={event => openExternal(event, 'website')}><span>{language.text("官网下载")}</span> · <strong translate="no">imfishman.com</strong> ↗</a></p>
      <h2>{language.text("深海的鱼")}</h2>
      <p class="developer-game-id">{language.text("EVE 游戏 ID · ImFishMan")}</p>
      <p>{language.text("感谢你使用 EVE FitLab。希望它能让装配构思与搭配尝试变得更轻松。")}</p>
      <div class="developer-contact">
        <p>{language.text("欢迎建议，也欢迎来聊聊你的装配想法。")}</p>
        <dl>
          <div><dt>{language.text("邮箱")}</dt><dd><a href="mailto:wzx2377951590@gmail.com" target="_blank" rel="noopener noreferrer"
            onclick={event => openExternal(event, 'email')}>wzx2377951590@gmail.com</a></dd></div>
          <div><dt>QQ</dt><dd>2377951590</dd></div>
          <div><dt>{language.text("开发工具")}</dt><dd>GPT-6-Astra</dd></div>
        </dl>
      </div>
      <div class="developer-plea">
        <svg viewBox="0 0 180 140" role="img" aria-label={language.text("二次元小人跪拜求投喂")}>
          <ellipse cx="91" cy="124" rx="70" ry="8" fill="var(--about-art-shadow)" opacity=".1" />
          <g stroke="var(--about-art-outline)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M55 94Q40 105 48 119L75 121L84 109L98 122L121 119Q131 105 111 92" fill="var(--about-art-purple)" />
            <path d="M61 78Q48 88 46 108L70 114L89 98L109 114L133 106Q124 83 110 78" fill="var(--about-art-dress)" />
            <path d="M60 101L38 115Q30 124 44 125L66 122M115 101L135 115Q145 123 132 125L109 122" fill="var(--about-art-skin)" />
            <path d="M48 56Q42 21 78 18Q120 10 131 46L130 79L113 96L63 90Z" fill="var(--about-art-hair-shadow)" />
            <path d="M55 59Q51 97 88 106Q123 99 125 59" fill="var(--about-art-skin)" />
            <path d="M48 62L61 34L65 66L80 36L86 67L96 35L108 66L119 37L129 69Q137 28 108 19Q58 4 48 40Z" fill="var(--about-art-hair)" />
            <path d="M48 48L32 34L39 15L63 26M116 24L141 13L149 34L130 48" fill="var(--about-art-purple)" />
            <path d="M66 79l10 5l-10 3M110 79l-10 5l10 3" fill="none" />
            <path d="M81 96q7-8 14 0" fill="none" />
            <path d="M69 87q-8 13-3 15q7 0 8-13M108 87q8 13 3 15q-7 0-8-13" fill="var(--about-art-tears)" stroke="var(--about-art-tear-outline)" />
            <path d="M133 120h36q-2 13-18 13t-18-13Z" fill="var(--about-art-bowl)" />
            <path d="M143 118v-8m8 8v-12m8 12v-7" stroke="var(--about-art-gold)" />
            <path d="M23 63l-5-8m6 20l-10 1M152 60l7-7m-4 19l11 1" stroke="var(--about-art-gold)" />
          </g>
          <ellipse cx="59" cy="88" rx="7" ry="3" fill="var(--about-art-blush)" opacity=".65" />
          <ellipse cx="118" cy="88" rx="7" ry="3" fill="var(--about-art-blush)" opacity=".65" />
        </svg>
        <p>{language.text("Token太贵了，救救孩子吧！")}<small>{language.text("拜托拜托，求投喂～")}</small></p>
      </div>
      <div class="developer-support">
        <div>
          <h3>{language.text("支持开发")}</h3>
          <p>{language.text("如果这个工具对你有帮助，欢迎自愿赞助，支持后续开发与维护。感谢每一份支持。")}</p>
          <p class="support-network">USDT · TRON（TRC20）</p>
          <label for="developer-address">{language.text("赞助地址")}</label>
          <input bind:this={addressInput} id="developer-address" readonly value={address} spellcheck="false" />
          <button id="copy-developer-address" type="button" onclick={copyAddress}>{language.text("复制地址")}</button>
          <span id="developer-copy-status" role="status">{language.text(copyStatus)}</span>
        </div>
        <figure><img src="developer-tron-qr.png" alt={language.text("深海的鱼的 TRON 赞助地址二维码")} /><figcaption>{language.text("扫码赞助 · USDT / TRON")}</figcaption></figure>
      </div>
      <div class="developer-game-entry"><button id="developer-play-game" type="button"
        onclick={() => { error = '小游戏尚未接入；当前装配与角色草稿保持不变。' }}>{language.text("不，我是来玩游戏的")}</button></div>
    </section>
  </div>
  <p id="flow-error" role="status">{language.text(error)}</p>
</dialog>

<style>
  #flow-dialog, #flow-dialog * { box-sizing: border-box; }
  #flow-dialog {
    width: 620px; max-width: calc(100vw - 30px); max-height: 85vh; padding: 0;
    border: 1px solid var(--accent); background: var(--panel); color: var(--text);
    box-shadow: 0 20px 90px var(--dialog-shadow);
  }
  #flow-dialog::backdrop { background: var(--shadow); }
  .flow-head { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .flow-head b { min-width: 0; overflow-wrap: anywhere; }
  .flow-body { padding: 16px; max-height: 65vh; overflow: auto; scrollbar-width: thin; }
  .flow-body input { width: 100%; padding: 10px; margin: 0 0 12px; background: var(--bg); color: var(--text); border: 1px solid var(--line); }
  #flow-error { color: var(--danger); padding: 0 16px; }
  .developer-intro h2 { margin: 0; font-size: 23px; font-weight: 500; color: var(--accent); }
  .developer-game-id { margin: 5px 0 18px; color: var(--muted); font-size: 12px; }
  .developer-intro p { line-height: 1.8; }
  .developer-version { display: inline-block; margin: 0 0 12px; padding: 5px 10px; border: 1px solid var(--line); border-radius: 4px; color: var(--accent); font-size: 12px; letter-spacing: .5px; }
  .developer-download { margin: 0 0 18px; padding: 12px; border: 1px solid var(--accent); background: var(--row); }
  .developer-download a, .developer-contact a { color: var(--accent); text-decoration: none; }
  .developer-download a:hover, .developer-contact a:hover { text-decoration: underline; }
  a:focus-visible, input:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
  .developer-contact { margin: 16px 0; font-size: 12px; }
  .developer-contact dl { margin: 8px 0; }
  .developer-contact dl > div { display: flex; gap: 14px; margin: 7px 0; }
  .developer-contact dt { width: 60px; flex-shrink: 0; color: var(--muted); }
  .developer-contact dd { margin: 0; overflow-wrap: anywhere; }
  .developer-plea { display: flex; align-items: center; justify-content: center; gap: 16px; margin: 16px 0 0; padding: 10px; background: color-mix(in srgb, var(--accent) 4%, transparent); border: 1px solid var(--line); }
  .developer-plea svg { width: 130px; height: 102px; flex-shrink: 0; }
  .developer-plea p { color: var(--hot); font-size: 14px; margin: 0; }
  .developer-plea small { display: block; color: var(--muted); font-size: 11px; margin-top: 4px; }
  .developer-support { display: grid; grid-template-columns: minmax(0, 1fr) 180px; gap: 24px; border-top: 1px solid var(--line); margin-top: 20px; padding-top: 18px; }
  .developer-support h3 { margin: 0; font-size: 14px; font-weight: 500; }
  .developer-support p, .developer-support label { font-size: 12px; }
  .support-network { color: var(--accent); margin: 12px 0 8px; }
  .developer-support figure { margin: 0; align-self: center; }
  .developer-support img { display: block; width: 180px; height: 180px; background: var(--on-close-hover); padding: 10px; }
  .developer-support figcaption { font-size: 10px; color: var(--muted); text-align: center; margin-top: 7px; }
  .flow-body #developer-address { font-size: 10px; padding: 8px; margin: 6px 0 8px; }
  #copy-developer-address { font-size: 11px; }
  #developer-copy-status { font-size: 11px; color: var(--accent); margin-left: 8px; }
  .developer-game-entry { margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--line); text-align: center; }
  @media (max-width: 520px) {
    .developer-support { grid-template-columns: 1fr; }
    .developer-support figure { justify-self: center; }
  }
  @media (max-width: 450px) {
    .developer-plea { gap: 8px; }
    .developer-plea svg { width: 90px; height: 80px; }
    .developer-plea p { font-size: 12px; }
  }
</style>
