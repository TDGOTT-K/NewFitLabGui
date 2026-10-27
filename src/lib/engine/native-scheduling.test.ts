import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { resolveConfig } from 'vitest/node'

it('runs the complete native suite one file at a time without extending its deadlines', async () => {
  const { vitestConfig } = await resolveConfig({ config: resolve('vitest.host.config.ts'), watch: false })

  // Exercise Vitest's resolved scheduler, not just the shape of our config.
  expect(vitestConfig.fileParallelism).toBe(false)
  expect(vitestConfig.maxWorkers).toBe(1)
  expect(vitestConfig.include).toEqual(['src/**/*.integration.ts'])
  expect(vitestConfig.testTimeout).toBe(30000)
  expect(vitestConfig.hookTimeout).toBe(30000)
  expect(vitestConfig.retry ?? 0).toBe(0)
})
