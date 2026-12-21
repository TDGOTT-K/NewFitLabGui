import { expect, test, type Page } from '@playwright/test'
import fixture from '../../reference/fixture.json' with { type: 'json' }
import { catalogs } from '../../src/lib/i18n/keyed/messages'

test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'Browser header regression'))

for (const locale of ['zh-CN', 'zh-TW', 'de', 'ru'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    test(`shared header breakpoints: ${locale}/${theme}`, async ({ page }, info) => {
      await page.addInitScript(({ locale, theme }) => {
        localStorage.setItem('fitlab-language', locale)
        localStorage.setItem('fitlab.theme', theme)
      }, { locale, theme })
      await page.goto('/#library')
      const header = page.locator('header')
      const copy = catalogs[locale]
      await expect(header.locator('a[aria-current="page"]')).toHaveText(copy['shell.library'])
      await expect(header.locator('.head-actions button')).toHaveText(copy[theme === 'dark' ? 'header.light' : 'header.dark'])
      await page.evaluate(async () => { await document.fonts.ready })

      // Frozen style.css:328–352,796–798. Both navs share the locale override,
      // including zh-TW, even when the compact rule comes later in the file.
      for (const width of [1046, 1045, 1024, 821, 820, 701, 700, 550]) {
        await page.setViewportSize({ width, height: 900 })
        const actual = await header.evaluate(root => {
          const css = getComputedStyle(root)
          const rect = root.getBoundingClientRect()
          const primary = getComputedStyle(root.querySelector('nav')!)
          const utility = getComputedStyle(root.querySelector('.utility-navigation')!)
          const controls = [...root.querySelectorAll('a, button')]
          return {
            height: rect.height, minHeight: css.minHeight, wrap: css.flexWrap, gap: css.gap,
            padding: css.padding, overflow: css.overflowX,
            utilityWrap: utility.flexWrap, utilityMin: utility.minWidth,
            primaryMargin: primary.marginLeft, shrink: [primary.flexShrink, utility.flexShrink],
            links: [...root.querySelectorAll('nav a')].map(a => getComputedStyle(a).padding),
            outside: controls.filter(control => {
              const box = control.getBoundingClientRect()
              return !box.width || !box.height || box.left < rect.left || box.right > rect.right ||
                box.top < rect.top || box.bottom > rect.bottom
            }).map(control => control.textContent || control.getAttribute('aria-label')),
          }
        })
        const compact = width <= 1045
        const wrapped = width <= 820
        const primary = locale === 'zh-CN' ? (compact ? 6 : 20) : 9
        const utility = locale === 'zh-CN' ? (compact ? 6 : 12) : 9
        expect(actual, `${width}px`).toMatchObject({
          links: [primary, primary, primary, utility, utility].map(px => `0px ${px}px`),
          utilityWrap: compact ? 'wrap' : 'nowrap', utilityMin: '0px',
          wrap: wrapped ? 'wrap' : 'nowrap', gap: wrapped ? '4px 8px' : '0px',
          padding: wrapped ? '6px 0px 6px 16px' : '0px 0px 0px 16px',
          overflow: width <= 700 ? 'auto' : 'visible',
          primaryMargin: width <= 700 ? '12px' : '32px', outside: [],
        })
        if (wrapped) {
          expect(actual.minHeight).toBe('68px')
          expect(actual.height).toBeGreaterThanOrEqual(68)
          if (width <= 700 || locale === 'de' || locale === 'ru') expect(actual.height).toBeGreaterThan(68)
        } else expect(actual.height).toBe(68)
        if (width <= 700) expect(actual.shrink).toEqual(['0', '0'])
        if ([1045, 821, 820, 700].includes(width)) {
          await info.attach(`header-${width}`, { body: await header.screenshot(), contentType: 'image/png' })
        }
      }
    })
  }
}

async function draft(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/workbench/store.svelte.ts'
    const { workbench } = await import(/* @vite-ignore */ path)
    return {
      dirty: workbench.dirty, fit: workbench.snapshot(), past: workbench.past, future: workbench.future,
      writes: (window as unknown as { headerWrites: number }).headerWrites,
    }
  })
}

test('narrow header scroll, dialogs and return navigation retain an independent dirty fit', async ({ page }) => {
  // A plain browser rename is auto-retained. Use an isolated personal record
  // so the real editor owns an unsaved draft and both history stacks.
  await page.addInitScript(hullTypeId => {
    localStorage.setItem('fitlab-language', 'ru')
    const fit = {
      id: 'personal-12345678-1234-1234-1234-123456789abc', name: 'Header fixture',
      characterName: '', notes: '原文 <b>{notes}</b>', tags: ['$&'],
      request: { schemaVersion: 'fit-eval-v1', hullTypeId, modules: [], drones: [], cargo: null,
        implants: [], boosters: [], skills: { defaultLevel: 0, levels: {} } },
    }
    const harness = window as unknown as { fitlabPersonalFits: unknown; headerWrites: number }
    harness.headerWrites = 0
    const rejectWrite = async () => { harness.headerWrites++; return { ok: false, code: 'LIBRARY_IO' } }
    harness.fitlabPersonalFits = {
      list: async () => ({ ok: true, library: { version: 1, fits: [fit], selectedId: fit.id } }),
      save: rejectWrite, delete: rejectWrite, select: rejectWrite,
    }
  }, fixture.fits[0]!.shipId)
  await page.goto('/#library')
  const title = page.locator('#editor-page h1')
  await expect(title).toHaveText('Header fixture')
  const name = 'Черновик {name} <b>$&</b>'
  for (const value of [name, 'Later edit']) {
    await page.locator('#rename-fit').click()
    await page.locator('.fit-name-input').fill(value)
    await page.locator('.fit-name-input').press('Enter')
  }
  await page.locator('#undo').click()
  await expect(title).toHaveText(name)
  const before = await draft(page)
  expect(before).toMatchObject({ dirty: true, writes: 0,
    fit: { metadata: { name, notes: '原文 <b>{notes}</b>', tags: ['$&'] } } })

  const header = page.locator('header')
  const link = (name: string) => header.getByRole('link', { name, exact: true })
  const copy = catalogs.ru
  const characters = link(copy['shell.characters'])
  const library = link(copy['shell.library'])
  await page.setViewportSize({ width: 1024, height: 900 })
  await characters.click()
  await expect(characters).toHaveAttribute('aria-current', 'page')
  await expect(library).toHaveAttribute('href', '#fitting')

  const dialog = page.locator('#flow-dialog[open]')
  await page.setViewportSize({ width: 820, height: 900 })
  const settings = link(copy['header.settings'])
  await settings.press('Enter')
  await expect(dialog).toHaveAttribute('aria-labelledby', 'settings-title')
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await page.setViewportSize({ width: 700, height: 900 })
  const about = link(copy['header.about'])
  await about.click()
  await expect(dialog).toHaveAttribute('aria-labelledby', 'about-title')
  await dialog.locator('.flow-head button').click()
  await expect(about).toBeFocused()
  const theme = header.locator('.head-actions button')
  await theme.click()
  await expect(theme).toHaveText(copy['header.dark'])
  expect(await page.evaluate(() => localStorage.getItem('fitlab.theme'))).toBe('light')
  await expect(page).toHaveURL(/#characters$/)
  expect(await draft(page)).toEqual(before)

  await page.setViewportSize({ width: 320, height: 900 })
  await characters.focus()
  await page.keyboard.press('Tab')
  await expect(library).toBeFocused()
  await page.keyboard.press('Tab')
  const sandbox = link(copy['shell.sandbox'])
  await expect(sandbox).toBeFocused()
  await expect(sandbox).toBeInViewport()
  expect(await header.evaluate(root => root.scrollLeft)).toBeGreaterThan(0)
  await page.keyboard.press('Shift+Tab')
  await expect(library).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#fitting$/)
  await expect(library).toHaveAttribute('aria-current', 'page')
  await expect(title).toHaveText(name)
  expect(await draft(page)).toEqual(before)
  await page.setViewportSize({ width: 1046, height: 900 })
  await page.locator('#redo').click()
  await expect(title).toHaveText('Later edit')
})
