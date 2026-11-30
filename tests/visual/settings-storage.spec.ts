import { expect, test, type Page } from '@playwright/test'
import { t } from '../../src/lib/i18n/keyed/messages'

type Request = { operation: 'location' | 'open'; args: unknown[]; resolve(value: unknown): void; reject(error: Error): void }
type FixtureWindow = Window & { storageFixture: Request[] }
const directory = 'D:\\SyntheticGuiFixture\\' + 'NestedFixture\\'.repeat(14) + 'newfitlab-gui'
const settings = (page: Page) => page.getByRole('link', { name: t('en', 'header.settings'), exact: true })
const dialog = (page: Page) => page.locator('#flow-dialog')
const status = (page: Page) => page.locator('#storage-status')
const open = (page: Page) => page.locator('#storage-open')
const field = (page: Page) => page.locator('#storage-directory')

async function setup(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('fitlab-language', 'en')
    const requests: Request[] = []
    const request = (operation: Request['operation'], args: unknown[]) => new Promise<unknown>((resolve, reject) => {
      requests.push({ operation, args, resolve, reject })
    })
    Object.assign(window, { storageFixture: requests, fitlabGuiStorage: {
      location: (...args: unknown[]) => request('location', args),
      openFolder: (...args: unknown[]) => request('open', args),
    } })
  })
  await page.goto('/#library')
}

const calls = (page: Page) => page.evaluate(() => (window as FixtureWindow).storageFixture.map(({ operation, args }) => [operation, args]))
async function settle(page: Page, index: number, value: unknown, denied = false) {
  await page.evaluate(({ index, value, denied }) => {
    const request = (window as FixtureWindow).storageFixture[index]!
    if (denied) request.reject(new Error('synthetic private OS error'))
    else request.resolve(value)
  }, { index, value, denied })
}

test.beforeEach(({}, info) => { test.skip(info.project.name !== 'new', 'New GUI desktop bridge presentation') })

test('renders the configured GUI folder and reflects only acknowledged keyboard Open results', async ({ page }) => {
  await setup(page)
  expect(await calls(page)).toEqual([])
  await page.getByRole('link', { name: t('en', 'shell.characters'), exact: true }).click()
  await page.locator('#character-add').click()
  await page.getByRole('menuitem', { name: t('en', 'characters.newCustom'), exact: true }).click()
  await page.locator('.character-action-dialog input').fill('Synthetic Storage Draft')
  await page.getByRole('button', { name: t('en', 'characters.create'), exact: true }).click()
  await expect(page.locator('#character-save')).toBeEnabled()
  const storageBefore = await page.evaluate(() => ({ ...localStorage }))
  await settings(page).press('Enter')
  await expect(status(page)).toHaveText(t('en', 'settings.storage.loading'))
  await expect(open(page)).toBeDisabled()
  await settle(page, 0, directory)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.available'))
  await expect(field(page)).toHaveValue(directory)
  await expect(field(page)).not.toBeEditable()
  await expect(page.locator('#storage-choose')).toBeDisabled()
  await expect(page.locator('#storage-migrate')).toBeDisabled()
  expect(await field(page).evaluate(element => {
    const body = element.closest('.flow-body')!
    return element.getBoundingClientRect().right <= body.getBoundingClientRect().right && body.scrollWidth <= body.clientWidth
  })).toBe(true)

  await open(page).press('Enter')
  await expect(status(page)).toHaveText(t('en', 'settings.storage.opening'))
  await expect(open(page)).toBeDisabled()
  await open(page).evaluate(button => (button as HTMLButtonElement).click())
  expect(await calls(page)).toEqual([['location', []], ['open', []]])
  await settle(page, 1, true)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.openAccepted'))
  await expect(open(page)).toBeFocused()
  await open(page).press('Space')
  await settle(page, 2, false)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.openFailed'))
  await open(page).press('Enter')
  await settle(page, 3, null, true)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.openFailed'))
  await expect(dialog(page)).not.toContainText('synthetic private OS error')
  await page.keyboard.press('Escape')
  await expect(settings(page)).toBeFocused()
  await expect(page).toHaveURL(/#characters$/)
  await expect(page.locator('#character-save')).toBeEnabled()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(storageBefore)
})

test('read denial and language changes keep the unavailable folder action inert', async ({ page }) => {
  await setup(page)
  await settings(page).click()
  await settle(page, 0, null, true)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.readFailed'))
  await expect(field(page)).toHaveValue(t('en', 'settings.unavailable'))
  await expect(open(page)).toBeDisabled()
  await page.locator('#settings-language').selectOption('de')
  await expect(status(page)).toHaveText(t('de', 'settings.storage.readFailed'))
  await expect(open(page)).toBeDisabled()
  await open(page).evaluate(button => (button as HTMLButtonElement).click())
  expect(await calls(page)).toEqual([['location', []]])
})

test('late location and Open results cannot change a reopened or navigated Settings session', async ({ page }) => {
  await setup(page)
  await settings(page).click()
  await expect(status(page)).toHaveText(t('en', 'settings.storage.loading'))
  await page.keyboard.press('Escape')
  await settings(page).click()
  await settle(page, 0, 'D:\\ObsoleteSyntheticFixture\\newfitlab-gui')
  await expect(status(page)).toHaveText(t('en', 'settings.storage.loading'))
  await expect(open(page)).toBeDisabled()
  await settle(page, 1, directory)
  await open(page).press('Enter')
  await expect(status(page)).toHaveText(t('en', 'settings.storage.opening'))
  await page.evaluate(() => { location.hash = '#characters' })
  await expect(dialog(page)).not.toBeVisible()
  await expect(page).toHaveURL(/#characters$/)
  await settings(page).click()
  await settle(page, 3, directory)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.available'))
  await open(page).press('Enter')
  await expect(status(page)).toHaveText(t('en', 'settings.storage.opening'))
  await settle(page, 2, true)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.opening'))
  await expect(open(page)).toBeFocused()
  await settle(page, 4, false)
  await expect(status(page)).toHaveText(t('en', 'settings.storage.openFailed'))
  expect(await calls(page)).toEqual([['location', []], ['location', []], ['open', []], ['location', []], ['open', []]])
})
