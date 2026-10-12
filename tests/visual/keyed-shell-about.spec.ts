import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'
import { languages, type Language } from '../../src/lib/i18n/languages'
import identity from '../../src/lib/ui/public-identity.json' with { type: 'json' }

const locales = Object.keys(languages) as Language[]

async function setLocale(page: Page, locale: Language) {
  // Exercise retained descriptors without dismissing the modal or repeating an action.
  await page.evaluate(async value => {
    const path = '/src/lib/settings/language.svelte.ts'
    const { language } = await import(/* @vite-ignore */ path)
    language.set(value)
  }, locale)
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
}

async function noOverflow(root: Locator) {
  const failures = await root.evaluate(root => {
    const bounds = root.getBoundingClientRect()
    const failures: string[] = []
    const elements = [root, ...root.querySelectorAll<HTMLElement>('*')]
      .filter(element => element instanceof HTMLElement && element.getBoundingClientRect().width > 0)
    for (const element of elements) {
      const rect = element.getBoundingClientRect()
      // Navigation scrollWidth includes its intentionally skewed decorative
      // pseudo-elements. Actual text/control geometry is checked independently.
      const layoutBounds = element.closest('nav')?.getBoundingClientRect() ?? bounds
      if ((!element.closest('nav') && element.clientWidth > 0 && element.scrollWidth > element.clientWidth) ||
        rect.left < layoutBounds.left || rect.right > layoutBounds.right ||
        rect.left < bounds.left || rect.right > bounds.right) {
        failures.push(`element: ${element.id || element.className || element.tagName}`)
      }
      // Integer scroll metrics alone miss text painted beyond a control. Check
      // every text fragment against its own parent, with exactly zero slack.
      for (const child of element.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE || !child.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(child)
        for (const text of range.getClientRects()) {
          if (text.left < rect.left || text.right > rect.right || text.left < bounds.left || text.right > bounds.right) {
            failures.push(`text: ${child.textContent.trim()}`)
          }
        }
      }
      if (element instanceof HTMLInputElement) {
        // Native single-line inputs clip by design; require the complete fixed
        // address to fit their actual content width, not a CSS overflow override.
        const style = getComputedStyle(element)
        const canvas = document.createElement('canvas').getContext('2d')!
        canvas.font = style.font
        if (canvas.measureText(element.value).width > element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) {
          failures.push(`input value: ${element.id}`)
        }
      }
      if (element.matches('button, a') &&
        ['hidden', 'clip'].includes(getComputedStyle(element).overflowX)) failures.push(`clipped control: ${element.id}`)
    }
    return failures
  })
  expect(failures, 'strict zero horizontal text/control overflow; no clipping or +1 allowance').toEqual([])
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

for (const locale of locales) {
  for (const theme of ['dark', 'light'] as const) {
    test(`keyed shell About ${locale}/${theme}: full copy, strict overflow, retained statuses and navigation`, async ({ page, context }, info) => {
      test.skip(info.project.name !== 'new', 'Review evidence is not a frozen reference')
      await page.addInitScript(({ locale, theme }) => {
        localStorage.setItem('fitlab-language', locale)
        localStorage.setItem('fitlab.theme', theme)
      }, { locale, theme })
      await page.goto('/#library')
      const catalog = catalogs[locale]
      const header = page.locator('header')
      const about = page.getByRole('link', { name: catalog['header.about'], exact: true })
      await expect(header.locator('.main-navigation').first()).toHaveAttribute('aria-label', catalog['header.navigation'])
      await expect(header.locator('.utility-navigation')).toHaveAttribute('aria-label', catalog['header.utilities'])
      await expect(header.locator('.download-entry')).toHaveAttribute('aria-label', catalog['header.downloadCenter'])
      await expect(header.locator('.download-entry')).toHaveAttribute('title', catalog['header.downloadCenter'])
      await expect(header.locator('.official-site span').first()).toHaveText(catalog['header.download'])
      await expect(header.locator('.official-site')).toHaveAttribute('href', identity.website)
      await expect(header.locator('.official-site')).toHaveAttribute('rel', 'noopener noreferrer')
      await expect(header.locator('.head-actions button')).toHaveText(catalog[theme === 'light' ? 'header.dark' : 'header.light'])
      await expect(header.locator('.web-window-controls')).toHaveAttribute('aria-label', catalog['window.group'])
      for (const [index, key] of ['window.browserMinimize', 'window.browserMaximize', 'window.browserClose'].entries()) {
        const button = header.locator('.web-window-controls button').nth(index)
        await expect(button).toHaveAttribute('aria-label', catalog[key as keyof typeof catalog])
        await expect(button).toHaveAttribute('title', catalog[key as keyof typeof catalog])
        await expect(button).toHaveAttribute('aria-disabled', 'true')
        await button.click({ force: true })
      }
      await noOverflow(header)
      await screenshot(page, info, `shell-${locale}-${theme}`)

      // All route titles are keyed; the sandbox now delivers its fixture-only shell.
      for (const [route, key] of [['characters', 'shell.characters'], ['sandbox', 'shell.sandbox'], ['library', 'shell.library']] as const) {
        await header.getByRole('link', { name: catalog[key], exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`#${route}$`))
        await expect(page).toHaveTitle(t(locale, 'shell.documentTitle', { application: identity.application, section: catalog[key] }))
        await expect(header.locator(`a[href="#${route}"][aria-current="page"]`)).toHaveCount(1)
        if (route === 'sandbox') {
          await expect(page.locator('main:visible h1 > span')).toHaveText(catalog['shell.sandbox'])
          await expect(page.locator('main:visible .kicker')).toHaveText(catalog['shell.sandboxKicker'])
        }
      }
      await page.locator('.library-row').click()
      await expect(page).toHaveTitle(t(locale, 'shell.documentTitle', { application: identity.application, section: catalog['shell.fitting'] }))
      await expect(header.locator('a[href="#library"]')).toHaveAttribute('aria-current', 'page')
      await page.locator('#rename-fit').click()
      const name = '设置 <script>{name} $&</script> draft'
      await page.locator('.fit-name-input').fill(name)
      await page.locator('.fit-name-input').press('Enter')
      const modelBefore = await page.evaluate(async () => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        return JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting, past: workbench.past, future: workbench.future })
      })
      const storageBefore = await page.evaluate(() => ({ ...localStorage }))
      await about.click()
      const dialog = page.locator('#flow-dialog[open]')
      const body = dialog.locator('.flow-body')
      const close = dialog.locator('.flow-head button')
      await expect(dialog).toHaveAttribute('aria-labelledby', 'about-title')
      await expect(dialog.locator('#about-title')).toHaveText(catalog['about.title'])
      await expect(close).toHaveAttribute('aria-label', catalog['about.close'])
      await expect(close).toBeFocused()
      await expect(dialog.locator('h2')).toHaveText(identity.developer)
      await expect(dialog.locator('h2')).toHaveAttribute('translate', 'no')
      await expect(dialog.locator('.developer-game-id')).toHaveText(t(locale, 'about.gameId', { name: identity.gameId }))
      const copySelectors = {
        'about.download': '.developer-download span', 'about.thanks': '.developer-intro > p:last-of-type',
        'about.invitation': '.developer-contact > p', 'about.email': '.developer-contact dt >> nth=0',
        'about.tools': '.developer-contact dt >> nth=2', 'about.please': '.developer-plea small',
        'about.support': '.developer-support h3', 'about.supportNote': '.developer-support p >> nth=0',
        'about.address': 'label[for=developer-address]', 'about.copy': '#copy-developer-address',
        'about.scan': 'figcaption', 'about.play': '#developer-play-game',
      } as const
      for (const [key, selector] of Object.entries(copySelectors)) {
        await expect(dialog.locator(selector)).toHaveText(catalog[key as keyof typeof copySelectors])
      }
      await expect(dialog.locator('.developer-plea > p')).toHaveText(catalog['about.plea'] + catalog['about.please'])
      await expect(dialog.locator('.developer-plea svg')).toHaveAttribute('aria-label', catalog['about.illustration'])
      await expect(dialog.locator('.developer-support img')).toHaveAttribute('alt', t(locale, 'about.qr', { name: identity.developer }))
      await expect(dialog.locator('.developer-support img')).toHaveAttribute('src', 'developer-tron-qr.png')
      await expect(dialog.locator('.support-network')).toHaveText(identity.network)
      await expect(dialog.locator('.developer-contact dd').nth(1)).toHaveText(identity.qq)
      await expect(dialog.locator('.developer-contact dd').nth(2)).toHaveText(identity.tools)
      await expect(dialog.locator('#developer-address')).toHaveValue(identity.address)
      await expect(dialog.locator('#developer-address')).toHaveAttribute('readonly', '')
      await noOverflow(dialog)
      await screenshot(page, info, `about-${locale}-${theme}-initial`)
      const scroll = await body.evaluate(body => ({ height: body.clientHeight, max: body.scrollHeight - body.clientHeight }))
      let position = 0, frame = 0
      while (position < scroll.max) {
        position = Math.min(scroll.max, position + Math.floor(scroll.height * .8))
        await body.evaluate((body, top) => { body.scrollTop = top }, position)
        await noOverflow(dialog)
        await screenshot(page, info, `about-${locale}-${theme}-scroll-${++frame}`)
      }

      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await dialog.locator('#copy-developer-address').click()
      await expect(dialog.locator('#developer-copy-status')).toHaveText(catalog['about.copied'])
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(identity.address)
      const alternate = locale === 'en' ? 'ru' : 'en'
      await setLocale(page, alternate)
      await expect(dialog.locator('#developer-copy-status')).toHaveText(catalogs[alternate]['about.copied'])
      await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => { throw Error('denied') } }))
      await dialog.locator('#copy-developer-address').click()
      await expect(dialog.locator('#developer-copy-status')).toHaveText(catalogs[alternate]['about.copySelected'])
      await expect(dialog.locator('#developer-address')).toBeFocused()
      expect(await dialog.locator('#developer-address').evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe(identity.address)
      await setLocale(page, locale)
      await expect(dialog.locator('#developer-copy-status')).toHaveText(catalog['about.copySelected'])
      await noOverflow(dialog)

      const requests: string[] = []
      page.on('request', request => { if (/^(https:|mailto:)/.test(request.url())) requests.push(request.url()) })
      for (const [selector, url] of [['.developer-download a', identity.website], ['.developer-contact a', identity.emailUrl]]) {
        const link = dialog.locator(selector!)
        await expect(link).toHaveAttribute('href', url!)
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
        await link.click()
        await expect(dialog.locator('#flow-error')).toHaveText(catalog['about.externalUnavailable'])
        await setLocale(page, alternate)
        await expect(dialog.locator('#flow-error')).toHaveText(catalogs[alternate]['about.externalUnavailable'])
        await setLocale(page, locale)
      }
      expect(requests).toEqual([])
      expect(context.pages()).toHaveLength(1)
      await dialog.locator('#developer-play-game').click()
      await expect(dialog.locator('#flow-error')).toHaveText(catalog['about.gameUnavailable'])
      await setLocale(page, alternate)
      await expect(dialog.locator('#flow-error')).toHaveText(catalogs[alternate]['about.gameUnavailable'])
      await expect(dialog.locator('h2')).toHaveText(identity.developer)
      await expect(dialog.locator('.developer-contact a')).toHaveText(identity.email)
      await expect(dialog.locator('#developer-address')).toHaveValue(identity.address)
      await setLocale(page, locale)
      await noOverflow(dialog)
      await screenshot(page, info, `about-${locale}-${theme}-status`)

      await close.focus()
      await page.keyboard.press('Shift+Tab')
      await expect(dialog.locator('#developer-play-game')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(close).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(about).toBeFocused()
      await expect(page).toHaveURL(/#fitting$/)
      await expect(page.locator('.fit-name-row h1')).toHaveText(name)
      const modelAfter = await page.evaluate(async () => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        return JSON.stringify({ fit: workbench.fit, fitting: workbench.fitting, past: workbench.past, future: workbench.future })
      })
      expect(modelAfter).toBe(modelBefore)
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(storageBefore)
      await about.click()
      expect(await body.evaluate(body => body.scrollTop)).toBe(0)
      await expect(dialog.locator('#developer-version')).toBeInViewport()
      await expect(dialog.locator('#developer-copy-status')).toBeEmpty()
      await expect(dialog.locator('#flow-error')).toBeEmpty()
      await expect(close).toBeFocused()
      await close.click()
      await expect(about).toBeFocused()
      await header.getByRole('link', { name: catalog['header.settings'], exact: true }).click()
      await expect(page.locator('#settings-title')).toHaveText(catalog['settings.title'])
      await expect(page).toHaveURL(/#fitting$/)
    })
  }
}

test('desktop window controls use whole reactive labels and only the existing trusted bridge operations', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI bridge-label regression')
  const calls: string[] = []
  await page.exposeFunction('recordWindowOperation', (operation: string) => { calls.push(operation) })
  await page.addInitScript(() => {
    const record = (operation: string) => (window as unknown as { recordWindowOperation(operation: string): void }).recordWindowOperation(operation)
    ;(window as unknown as { fitlabWindow: { minimize(): void; toggleMaximize(): void; close(): void } }).fitlabWindow =
      { minimize: () => record('minimize'), toggleMaximize: () => record('toggleMaximize'), close: () => record('close') }
  })
  await page.goto('/#library')
  for (const locale of locales) {
    await setLocale(page, locale)
    for (const [index, key] of ['window.minimize', 'window.maximize', 'window.close'].entries()) {
      const button = page.locator('.web-window-controls button').nth(index)
      await expect(button).toHaveAttribute('title', catalogs[locale][key as keyof typeof catalogs.en])
      await expect(button).toHaveAttribute('aria-label', catalogs[locale][key as keyof typeof catalogs.en])
      await expect(button).toHaveAttribute('aria-disabled', 'false')
      await button.click()
    }
  }
  expect(calls).toEqual(locales.flatMap(() => ['minimize', 'toggleMaximize', 'close']))
})

test('locale changes in About preserve an unsaved character draft and do not write personal content', async ({ page }, info) => {
  test.skip(info.project.name !== 'new', 'GUI draft regression')
  await page.goto('/#characters')
  await page.locator('#character-add').click()
  await page.getByRole('menuitem').first().click()
  const name = '设置 <script>{name}</script> unsaved'
  await page.locator('.character-action-dialog input').fill(name)
  await page.locator('.character-action-dialog button[type=submit]').click()
  const before = await page.evaluate(() => ({ ...localStorage }))
  await page.getByRole('link', { name: catalogs['zh-CN']['header.about'], exact: true }).click()
  await page.locator('#developer-play-game').click()
  for (const locale of locales) {
    await setLocale(page, locale)
    await expect(page.locator('#flow-error')).toHaveText(catalogs[locale]['about.gameUnavailable'])
  }
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#characters$/)
  await expect(page.locator('.character-edit-footer')).toContainText(name)
  await expect(page.locator('#character-save')).toBeEnabled()
  const after = await page.evaluate(() => ({ ...localStorage }))
  expect({ ...after, 'fitlab-language': before['fitlab-language'] }).toEqual(before)
})
