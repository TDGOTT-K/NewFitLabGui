import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => {
  const worker = 'worker-0123456789abcdef0123456789abcdef'
  const cwd = 'D:\\FitLabData\\local-active\\sibling'
  const lease = `D:\\FitLabData\\local-active\\${worker}`
  return {
    worker, cwd, lease, output: `${lease}\\playwright`,
    configFile: 'D:\\checkout\\playwright.config.ts',
    defaultOutput: 'D:\\checkout\\test-results',
    exists: vi.fn<(path: string) => boolean>(),
    realpath: vi.fn<(path: string) => string>(),
  }
})

// Load the real config, but never a Playwright runner or a real output directory.
vi.mock('@playwright/test', () => ({ defineConfig: (config: unknown) => config }))
vi.mock('node:fs', () => ({
  existsSync: fixture.exists,
  realpathSync: { native: fixture.realpath },
}))
vi.mock('node:url', () => ({ fileURLToPath: () => fixture.configFile }))
vi.mock('node:path', async importOriginal => {
  const { win32 } = await importOriginal<typeof import('node:path')>()
  return {
    dirname: win32.dirname,
    join: win32.join,
    resolve: (...paths: string[]) => win32.resolve(fixture.cwd, ...paths),
  }
})

const originalArgv = process.argv

beforeEach(() => {
  vi.resetModules()
  fixture.exists.mockReset().mockReturnValue(false)
  fixture.realpath.mockReset().mockImplementation(path => path)
})
afterEach(() => {
  process.argv = originalArgv
  vi.unstubAllEnvs()
})

async function config(lease?: string, args: string[] = []) {
  vi.stubEnv('FITLAB_LOCAL_TEMP', lease)
  process.argv = ['node', 'playwright', 'test', ...args]
  return (await import('../../playwright.config')).default
}

async function outputDir(lease?: string, args: string[] = []) {
  return (await config(lease, args)).outputDir
}

describe('Playwright visual origin', () => {
  beforeEach(() => {
    vi.stubEnv('PW_NO_SERVER', undefined)
  })

  it('keeps the default new-project origin and server reuse', async () => {
    vi.stubEnv('FITLAB_VISUAL_PORT', undefined)
    const resolved = await config()
    expect(resolved.projects?.find(project => project.name === 'new')?.use?.baseURL)
      .toBe('http://127.0.0.1:5310')
    expect(resolved.webServer).toMatchObject({ url: 'http://127.0.0.1:5310', reuseExistingServer: true })
  })

  it('points both Playwright and its own Vite process at the private port', async () => {
    vi.stubEnv('FITLAB_VISUAL_PORT', '15354')
    const resolved = await config()
    expect(resolved.projects?.find(project => project.name === 'new')?.use?.baseURL)
      .toBe('http://127.0.0.1:15354')
    expect(resolved.webServer).toMatchObject({
      command: 'npm run dev -- --host 127.0.0.1 --port 15354',
      url: 'http://127.0.0.1:15354',
      reuseExistingServer: false,
    })
  })

  it('keeps the private baseURL when automatic server startup is disabled', async () => {
    vi.stubEnv('FITLAB_VISUAL_PORT', '15354')
    vi.stubEnv('PW_NO_SERVER', '1')
    const resolved = await config()
    expect(resolved.projects?.find(project => project.name === 'new')?.use?.baseURL)
      .toBe('http://127.0.0.1:15354')
    expect(resolved.webServer).toBeUndefined()
  })

  it.each(['', '0', '65536', '15354\n', '15354 & echo extra'])('rejects invalid ports: %j', async port => {
    vi.stubEnv('FITLAB_VISUAL_PORT', port)
    await expect(config()).rejects.toThrow('FITLAB_VISUAL_PORT must be a port from 1 to 65535')
  })
})

describe('Playwright config output confinement', () => {
  it.each([fixture.lease, `..\\${fixture.worker}`])(
    'uses the validated absolute output with cwd different from config dir: %s',
    async lease => {
      await expect(outputDir(lease)).resolves.toBe(fixture.output)
      expect(fixture.realpath).toHaveBeenCalledWith(fixture.lease)
    },
  )

  it('keeps the managed CI test-results directory when no local lease is supplied', async () => {
    await expect(outputDir()).resolves.toBe(fixture.defaultOutput)
  })

  it.each([
    { args: ['--output', 'D:\\outside'] },
    { args: ['--output=D:\\outside'] },
  ])('refuses a mismatching output override: $args', async ({ args }) => {
    await expect(outputDir(fixture.lease, args)).rejects.toThrow('Unsafe FitLab visual test output directory')
  })

  it('accepts the existing wrapper’s exact absolute output override', async () => {
    await expect(outputDir(fixture.lease, ['--output', fixture.output])).resolves.toBe(fixture.output)
  })

  it('does not select a lease outside the designated root', async () => {
    await expect(outputDir(`D:\\outside\\${fixture.worker}`)).resolves.toBe(fixture.defaultOutput)
    expect(fixture.realpath).not.toHaveBeenCalled()
  })

  it('does not select a linked lease', async () => {
    fixture.realpath.mockReturnValue('D:\\outside')
    await expect(outputDir(fixture.lease)).resolves.toBe(fixture.defaultOutput)
  })

  it('refuses a linked output directory before returning the config', async () => {
    fixture.exists.mockImplementation(path => path === fixture.output)
    fixture.realpath.mockImplementation(path => path === fixture.output ? 'D:\\outside' : path)
    await expect(outputDir(fixture.lease)).rejects.toThrow('Linked FitLab visual test output directory')
  })
})
