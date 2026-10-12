import { expect, test, type Page, type Locator } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import fixture from '../../reference/fixture.json' with { type: 'json' }

const locales = Object.keys(languages) as Language[]
async function setLocale(page: Page, locale: Language) {
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function noOverflow(root: Locator) {
  const failures = await root.evaluate(root => {
    const failures: string[] = []
    const bounds = root.getBoundingClientRect()
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const style = getComputedStyle(element)
      // Existing off-screen rack captions are accessibility-only, not painted UI.
      if (style.clipPath === 'inset(50%)') continue
      // The perspective grid intentionally paints beyond the scene viewport.
      // It has no text/controls; check every scene label independently below.
      if (element.matches('.tactical-grid[aria-hidden=true]')) continue
      const rect = element.getBoundingClientRect()
      // Source code is opaque, intentionally horizontally scrollable editor data.
      const containsGrid = element === root || element.id === 'viewport'
      if (!containsGrid && !(element instanceof HTMLTextAreaElement) && element.clientWidth > 0 && element.scrollWidth > element.clientWidth) failures.push(`scroll: ${element.id || element.className}`)
      if (rect.left < bounds.left || rect.right > bounds.right) failures.push(`bounds: ${element.id || element.className}`)
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) failures.push(`text: ${child.textContent.trim()}`)
        }
      }
      if (element instanceof HTMLSelectElement) {
        const context = document.createElement('canvas').getContext('2d')!
        context.font = style.font
        const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16
        if (context.measureText(element.selectedOptions[0]!.text).width > width) failures.push(`select: ${element.id}`)
      }
    }
    return failures
  })
  expect(failures, 'zero horizontal overflow for visible sandbox text/controls; no pixel slack').toEqual([])
}

for (const theme of ['dark', 'light'] as const) {
  for (const locale of locales) {
    test(`sandbox keyed ${locale}/${theme}: copy, opaque fixture, strict overflow and retained statuses`, async ({ page }, info) => {
      test.skip(info.project.name !== 'new', 'GUI review, never frozen baselines')
      await page.addInitScript(({ locale, theme }) => {
        localStorage.setItem('fitlab-language', locale)
        localStorage.setItem('fitlab.theme', theme)
      }, { locale, theme })
      await page.goto('/#sandbox')
      const catalog = catalogs[locale]
      const alternate: Language = locale === 'en' ? 'zh-CN' : 'en'
      const shell = page.locator('#sandbox-page')
      await expect(shell).toHaveAttribute('aria-label', catalog['sandbox.page'])
      await expect(shell.locator('h1 > span')).toHaveText(catalog['shell.sandbox'])
      await expect(shell.locator('.kicker')).toHaveText(catalog['shell.sandboxKicker'])
      await expect(page.locator('#session-status')).toHaveText(catalog['sandbox.initialNotice'])
      await setLocale(page, alternate)
      await expect(page.locator('#session-status')).toHaveText(catalogs[alternate]['sandbox.initialNotice'])
      await setLocale(page, locale)
      await expect(page.locator('#session-status')).toHaveText(catalog['sandbox.initialNotice'])
      for (const [selector, key] of [
        ['#play', 'sandbox.run'], ['#step', 'sandbox.step'], ['#restart', 'sandbox.reset'],
        ['#exit', 'sandbox.exit'], ['.hud-action', 'sandbox.navigationUnavailable'],
        ['.hud-caption small', 'sandbox.viewFixture'], ['#locked-targets span', 'sandbox.targetsUnavailable'],
        ['.hint', 'sandbox.hint'], ['#step-count', 'sandbox.paused'],
      ] as const) await expect(page.locator(selector)).toContainText(catalog[key])
      for (const [selector, key] of [
        ['.fleet', 'sandbox.overview'], ['.overview-tabs', 'sandbox.filter'],
        ['#ship-hud', 'sandbox.shipStatus'], ['#ship-hud > svg', 'sandbox.statsUnavailable'],
        ['#ship-modules', 'sandbox.modules'], ['#speed', 'sandbox.simulationSpeed'],
        ['#script', 'sandbox.script'], ['.window-fold', 'sandbox.fold'],
        ['#simulation-controls-toggle', 'sandbox.foldControls'],
      ] as const) await expect(page.locator(selector)).toHaveAttribute('aria-label', catalog[key])
      await expect(page.locator('.ship-row strong')).toHaveText(fixture.sandbox.contacts.map(contact => contact.name))
      await expect(page.locator('.ship-row small')).toHaveText(fixture.sandbox.contacts.map(contact => contact.type))
      await expect(page.locator('#clock')).toHaveText(fixture.sandbox.timeLabel)
      await expect(page.locator('.overview-status')).toHaveText(t(locale, 'sandbox.overviewStatus', { visible: 2, total: 2 }))
      await expect(page.locator('.overview-columns button')).toHaveText(['sandbox.distance', 'sandbox.name', 'sandbox.type', 'sandbox.speed'].map(key => catalog[key as keyof typeof catalog] + (key === 'sandbox.distance' ? ' ▴' : '')))
      await page.locator('.scope summary').click()
      await expect(page.locator('.scope p')).toHaveText(catalog['sandbox.provenance'])
      await noOverflow(shell)
      await page.locator('#battle-log-toggle').click()
      await expect(page.locator('#events p')).toHaveText(catalog['sandbox.pausedEvent'])
      await noOverflow(shell)
      await page.locator('#battle-log-toggle').click()
      await page.locator('.scope summary').click()
      await page.locator('#script').click()
      const source = page.locator('#source-code')
      await expect(source).toHaveValue(fixture.sandbox.script)
      await expect(source).toHaveAttribute('aria-label', catalog['sandbox.source'])
      await expect(page.locator('#watch-state')).toHaveText(catalog['sandbox.memoryEmpty'])
      await expect(page.locator('#decision-time')).toHaveText(catalog['sandbox.decision'])
      await expect(page.locator('#team-select option')).toHaveText([t(locale, 'sandbox.blueEditor', { id: 'blue' }), t(locale, 'sandbox.redEditor', { id: 'red' })])
      for (const [selector, key] of [
        ['#restore-script', 'sandbox.restore'], ['#expand-code', 'sandbox.api'],
        ['#apply-script', 'sandbox.apply'], ['#draft-state', 'sandbox.draft'],
        ['.editor-status span:last-child', 'sandbox.memoryOnly'],
        ['#debug-memory', 'sandbox.memory'], ['#debug-observation', 'sandbox.observation'],
        ['#debug-commands', 'sandbox.commands'], ['#debug-diagnostics', 'sandbox.diagnostics'],
      ] as const) await expect(page.locator(selector)).toContainText(catalog[key])
      await noOverflow(shell)
      // Reuse the existing keyed-settings review upload glob, without CI edits.
      // These locale-setting screenshots are attachments, never baselines.
      const path = info.outputPath(`settings-sandbox-${locale}-${theme}.png`)
      await page.screenshot({ path })
      await info.attach(`sandbox-${locale}-${theme}`, { path, contentType: 'image/png' })

      const draft = '// 设置 <script>{name} $&</script> opaque draft'
      await source.fill(draft)
      await source.press('Control+Enter')
      await expect(page.locator('#session-status')).toHaveText(catalog['sandbox.applyNotice'])
      await expect(page.locator('#draft-state')).toHaveText(catalog['sandbox.dirty'])
      await page.locator('#debug-commands').click()
      await setLocale(page, alternate)
      await expect(page.locator('#session-status')).toHaveText(catalogs[alternate]['sandbox.applyNotice'])
      await expect(page.locator('#draft-state')).toHaveText(catalogs[alternate]['sandbox.dirty'])
      await expect(page.locator('#watch-state')).toHaveText(catalogs[alternate]['sandbox.commandsEmpty'])
      await expect(source).toHaveValue(draft)
      await setLocale(page, locale)
      await expect(page.locator('#session-status')).toHaveText(catalog['sandbox.applyNotice'])
      await page.locator('#restart').click()
      await setLocale(page, alternate)
      await expect(page.locator('#session-status')).toHaveText(catalogs[alternate]['sandbox.resetNotice'])
      await setLocale(page, locale)
      await expect(page.locator('#session-status')).toHaveText(catalog['sandbox.resetNotice'])
      await expect(source).toHaveValue(draft)
      await page.locator('#debug-diagnostics').click()
      await expect(page.locator('#watch-state')).toHaveText(catalog['sandbox.diagnosticsEmpty'])
      await page.locator('#debug-observation').click()
      await expect(page.locator('#watch-state')).toHaveText(JSON.stringify({ mode: fixture.sandbox.mode, sceneId: fixture.sandbox.sceneId, timeLabel: fixture.sandbox.timeLabel, contacts: fixture.sandbox.contacts.filter(contact => contact.team === 'blue') }, null, 2))
      await noOverflow(shell)
      await page.locator('#expand-code').click()
      await expect(page.locator('#sandbox-api p')).toHaveText(catalog['sandbox.apiDescription'])
      await noOverflow(page.locator('#sandbox-api'))
      await page.keyboard.press('Escape')
      await expect(page.locator('#expand-code')).toBeFocused()
      for (const id of ['play', 'step', 'speed', 'apply-script']) await expect(page.locator(`#${id}`)).toBeDisabled()
      await page.locator('#team-select').selectOption('red')
      await expect(source).toHaveValue(fixture.sandbox.script)
      await page.locator('#team-select').selectOption('blue')
      await expect(source).toHaveValue(draft)
      expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /sandbox|battle|script/.test(key)))).toEqual([])
    })
  }
}
