import { expect, test, type Page } from '@playwright/test'
import { languages, type Language } from '../../src/lib/i18n/languages'
import { catalogs, t } from '../../src/lib/i18n/keyed/messages'

test.beforeEach(({}, info) => test.skip(info.project.name !== 'new', 'Isolated renderer task source'))

const active = ['downloading', 'paused', 'interrupted', 'checking', 'available', 'preparing', 'installing', 'downloaded']
const finished = ['handed', 'completed', 'error', 'cancelled', 'blocked']
const rows = [...active, ...finished].map((status, index) => ({
  id: status, status, name: 'Fit ' + status, time: 1700000000000 - index * 1000,
  kind: status === 'handed' ? 'export' : ['checking', 'available', 'preparing', 'installing', 'downloaded', 'blocked'].includes(status) ? 'update' : 'file',
  ...(status === 'downloaded' && { notes: ['<test>'], size: 1048576 }),
  ...(status === 'completed' && { path: 'synthetic/HiddenName', size: 1024 }),
  ...(status === 'error' && { error: 'Synthetic failure' }),
}))

type Source = {
  pushes: ((value: unknown) => void)[]
  reads: { resolve: (value: unknown) => void; reject: () => void }[]
  detached: number
}

// The public list/subscribe surface only. No storage, filesystem, engine or updater.
async function fixture(page: Page, delayed = false) {
  await page.addInitScript(initial => {
    const source: Source = { pushes: [], reads: [], detached: 0 }
    const downloads = {
      subscribe(receive: (value: unknown) => void) {
        source.pushes.push(receive)
        return () => { source.detached++ }
      },
      list: () => new Promise<unknown>((resolve, reject) => {
        source.reads.push({ resolve, reject })
        if (initial) resolve(initial)
      }),
    }
    Object.assign(window, { source, fitlabDesktop: { downloads } })
  }, delayed ? null : [...rows].reverse())
  await page.goto('/#library')
}

async function push(page: Page, tasks: unknown) {
  await page.evaluate(tasks => (window as unknown as { source: Source }).source.pushes.at(-1)!(tasks), tasks)
}

async function open(page: Page) {
  await page.locator('#download-entry').click()
  await page.locator('.download-center-link').click()
  await expect(page.locator('#download-popover')).not.toBeVisible()
  await expect(page.locator('#download-center input')).toBeFocused()
  return page.locator('#download-center')
}

test('recent → full keeps one ordered snapshot; literal name search intersects status but never changes the total', async ({ page }) => {
  await fixture(page)
  const start = await page.evaluate(() => [location.href, history.length])
  const entry = page.locator('#download-entry')
  await entry.press('Enter')
  await expect(page.locator('#download-popover article strong')).toHaveText(rows.slice(0, 4).map(row => row.name))
  await page.locator('.download-center-link').press('Enter')
  const center = page.getByRole('region', { name: '下载中心', exact: true })
  const query = center.getByRole('searchbox', { name: '搜索下载名称' })
  const filter = center.getByRole('combobox', { name: '筛选下载' })
  const titles = center.locator('article strong')
  await expect(query).toBeFocused()
  await expect(center).not.toHaveAttribute('aria-modal', 'true')
  await expect(center.locator('[data-count]')).toHaveText('13 项下载事务')
  await expect(titles).toHaveText(rows.map(row => row.name))
  await expect(center.locator('article').first()).toContainText('下载中 · 大小未知')
  await expect(center.locator('progress')).not.toHaveAttribute('value', /.*/)
  await expect(center.locator('article').first()).not.toContainText('%')
  await expect(center.locator('article').first().locator('small')).not.toBeEmpty()
  await expect(center).toContainText('已交给浏览器保存')
  await expect(center).toContainText('已完成 · 1.0 KB')
  await expect(center).toContainText('等待安装 · 1.0 MB')
  await expect(center).toContainText('失败 · 大小未知 · Synthetic failure')
  await center.locator('summary').click()
  await expect(center.locator('details p')).toHaveText('<test>')
  await expect(center.locator('article button')).toHaveCount(0)

  await filter.selectOption('active')
  await expect(titles).toHaveText(active.map(status => 'Fit ' + status))
  await filter.selectOption('finished')
  await expect(titles).toHaveText(finished.map(status => 'Fit ' + status))
  await query.fill('HiddenName')
  await expect(center.getByRole('status')).toHaveText('没有匹配的下载任务')
  await query.fill(' FiT ')
  await expect(titles).toHaveCount(0)
  await query.fill('iT c')
  await expect(titles).toHaveText(['Fit completed', 'Fit cancelled'])
  await expect(center.locator('[data-count]')).toHaveText('13 项下载事务')

  await entry.click()
  await page.locator('.download-center-link').click()
  await expect(center).toHaveCount(1)
  await expect(query).not.toBeFocused()
  await expect(query).toHaveValue('iT c')
  expect(await page.evaluate(() => (window as unknown as { source: Source }).source.reads.length)).toBe(1)
  await push(page, [{ ...rows[0], percent: 32.2 }, { ...rows[1], name: 'Fit copy', status: 'completed' }])
  await expect(titles).toHaveText(['Fit copy'])
  await expect(center.locator('[data-count]')).toHaveText('2 项下载事务')
  await expect(filter).toHaveValue('finished')
  await center.getByRole('button', { name: '返回' }).click()
  await expect(entry).toBeFocused()
  await open(page)
  await expect(query).toHaveValue('iT c')
  await expect(filter).toHaveValue('finished')
  await query.fill('')
  await filter.selectOption('all')
  await page.keyboard.press('Escape')
  await expect(center).toBeVisible()
  await push(page, [{ ...rows[0], percent: 32.2 }])
  await expect(center.locator('progress')).toHaveAttribute('value', '32.2')
  await expect(center).toContainText('32%')
  await push(page, [])
  await expect(center.locator('[data-count]')).toHaveText('0 项下载事务')
  await expect(center.getByRole('status')).toHaveText('暂无下载任务')
  await filter.selectOption('active')
  await expect(center.getByRole('status')).toHaveText('没有匹配的下载任务')
  expect(await page.evaluate(() => [location.href, history.length])).toEqual(start)
  await page.reload()
  await open(page)
  await expect(filter).toHaveValue('all')
})

test('pending, late and failed reads cannot replace a newer session, result or dialog', async ({ page }) => {
  await fixture(page, true)
  const center = await open(page)
  const status = center.getByRole('status')
  await expect(status).toHaveText('正在读取下载任务…')
  await expect(center.locator('[data-count]')).toHaveCount(0)
  await center.locator('button').click()
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.locator('[data-update-center]').click()
  await expect(center.locator('input')).toBeFocused()
  await page.evaluate(rows => {
    const { source } = window as unknown as { source: Source }
    source.reads[0].resolve(rows)
    source.pushes[0](rows)
  }, rows)
  await expect(status).toHaveText('正在读取下载任务…')
  await page.evaluate(() => (window as unknown as { source: Source }).source.reads[1].reject())
  await expect(status).toHaveText('下载任务读取失败')
  await expect(center.locator('[data-count]')).toHaveCount(0)
  await push(page, [rows[0], rows[0]])
  await expect(status).toHaveText('下载任务读取失败')
  await push(page, rows)
  await expect(center.locator('article')).toHaveCount(rows.length)
  await page.getByRole('link', { name: '设置', exact: true }).click()
  await expect(center).toHaveCount(0)
  await expect(page.locator('#flow-dialog .flow-head button')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('link', { name: '设置', exact: true })).toBeFocused()
  await open(page)
  await push(page, [rows[0]])
  await page.evaluate(() => (window as unknown as { source: Source }).source.reads[2].resolve([]))
  await expect(center.locator('[data-count]')).toHaveText('1 项下载事务')
  await page.locator('header a[href="#characters"]').click()
  await expect(page).toHaveURL(/#characters$/)
  expect(await page.evaluate(() => {
    const { source } = window as unknown as { source: Source }
    source.pushes[2]([])
    return source.detached
  })).toBe(3)
  await expect(center).toHaveCount(0)
})

async function draftState(page: Page) {
  return page.evaluate(async () => {
    const store = '/src/lib/workbench/store.svelte.ts'
    const plans = '/src/lib/loadouts/draft.svelte.ts'
    const { workbench: fit } = await import(/* @vite-ignore */ store)
    const { loadoutDrafts } = await import(/* @vite-ignore */ plans)
    return JSON.parse(JSON.stringify({
      url: location.href, history: history.length, fit: fit.snapshot(), owner: fit.viewOwner, dirty: fit.dirty,
      revision: fit.revision, baseline: fit.baselines.get(fit.fit.id), inputs: fit.computation.inputVersion,
      past: fit.past, future: fit.future, selected: fit.selectedTarget,
      plans: [loadoutDrafts.fitting.sessionSnapshot(), loadoutDrafts.characters.sessionSnapshot()],
      local: { ...localStorage }, session: { ...sessionStorage },
      character: document.querySelector('.character-person[aria-pressed="true"]')?.getAttribute('data-id'),
    }))
  })
}

for (const owner of ['fitting', 'character', 'plan']) {
  test('opening and typing over a dirty ' + owner + ' preserves the exact owner and history', async ({ page }) => {
    await fixture(page)
    if (owner === 'fitting') {
      await page.locator('.library-row').first().click()
      await expect(page.locator('#editor-page')).toBeVisible()
      await page.evaluate(async () => {
        const path = '/src/lib/workbench/store.svelte.ts'
        const { workbench } = await import(/* @vite-ignore */ path)
        const next = workbench.snapshot()
        next.fitting.cargo = [{ typeId: 34, count: 1 }]
        workbench.commit(next, { key: 'fitting.initial', params: {} })
      })
    } else {
      await page.locator('header a[href="#characters"]').click()
      if (owner === 'character') {
        await page.getByRole('button', { name: '新增角色或文件夹' }).click()
        await page.getByRole('menuitem', { name: '新建自定义角色', exact: true }).click()
        await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('Draft pilot')
        await page.getByRole('button', { name: '创建', exact: true }).click()
        await expect(page.locator('.character-edit-footer')).toContainText('Draft pilot')
      } else {
        await page.locator('#plans-tab').click()
        const panel = page.locator('#plans-panel')
        await panel.getByRole('button', { name: t('zh-CN', 'loadouts.createPlan'), exact: true }).click()
        const name = panel.getByRole('textbox', { name: t('zh-CN', 'loadouts.name'), exact: true })
        await name.fill('Draft plan')
        await name.press('Enter')
        await expect(panel.locator('.plan-name-row h2')).toHaveText('Draft plan')
      }
    }
    const before = await draftState(page)
    if (owner === 'fitting') expect(before.dirty).toBe(true)
    if (owner === 'plan') expect(before.plans).toContainEqual(expect.objectContaining({ plan: expect.objectContaining({ name: 'Draft plan' }) }))
    const center = await open(page)
    await center.locator('input').fill('Fit')
    await center.locator('select').selectOption('active')
    await center.locator('select').press('Control+z')
    await push(page, [rows[0]])
    await expect(center.locator('article')).toHaveCount(1)
    await center.locator('button').press('Enter')
    await expect(page.locator('#download-entry')).toBeFocused()
    expect(await draftState(page)).toEqual(before)
    if (owner === 'character') await expect(page.locator('.character-edit-footer')).toContainText('Draft pilot')
    if (owner === 'fitting') {
      await page.keyboard.press('Control+z')
      expect((await draftState(page)).past.length).toBe(before.past.length - 1)
    }
  })
}

for (const theme of ['dark', 'light']) {
  test('localized named section, long task wrapping and independent scrolling: ' + theme, async ({ page }, info) => {
    await fixture(page)
    const center = page.locator('#download-center')
    for (const locale of Object.keys(languages) as Language[]) {
      await page.locator('header a[aria-haspopup=dialog]').first().click()
      await page.locator('#settings-language').selectOption(locale)
      await page.locator('#settings-theme').selectOption(theme)
      await page.locator('[data-update-center]').click()
      const copy = catalogs[locale]
      await expect(center).toHaveAccessibleName(copy['header.downloadCenter'])
      await expect(center.locator('input')).toBeFocused()
      await expect(center.locator('input')).toHaveAccessibleName(copy['downloads.search'])
      await expect(center.locator('select')).toHaveAccessibleName(copy['downloads.filter'])
      await expect(center.locator('option')).toHaveText([copy['downloads.all'], copy['downloads.active'], copy['downloads.finished']])
      await expect(center.locator('[data-count]')).toHaveText(t(locale, 'downloads.total', { count: rows.length }))
      await expect(center).toContainText(copy['downloads.handed'])
      await expect(center.locator('button')).toHaveText(copy['downloads.back'])
      await expect(center).toHaveCSS('top', '68px')
      await expect(center).toHaveCSS('padding-left', '195px')
      await expect(center.locator('h1')).toHaveCSS('font-size', '26px')
      if (locale === 'zh-CN') {
        await info.attach('download-center-' + theme, { body: await center.screenshot(), contentType: 'image/png' })
      }
      await page.setViewportSize({ width: 960, height: 600 })
      await push(page, [{ ...rows[0], name: 'Long'.repeat(160), path: 'path'.repeat(160) }, ...rows.slice(1)])
      await expect(center.locator('strong').first()).toHaveText('Long'.repeat(160))
      expect(await center.evaluate(node => {
        node.scrollTop = node.scrollHeight
        return node.scrollTop > 0 && node.scrollWidth === node.clientWidth
      })).toBe(true)
      await center.locator('button').click()
      await page.setViewportSize({ width: 1440, height: 900 })
    }
  })
}
