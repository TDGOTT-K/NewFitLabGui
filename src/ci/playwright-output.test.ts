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

async function outputDir(lease?: string, args: string[] = []) {
  vi.stubEnv('FITLAB_LOCAL_TEMP', lease)
  process.argv = ['node', 'playwright', 'test', ...args]
  return (await import('../../playwright.config')).default.outputDir
}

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
