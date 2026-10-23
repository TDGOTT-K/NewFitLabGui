import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  // Electron loads dist/index.html from disk, so asset URLs must be relative.
  base: './',
  server: { port: 5310, strictPort: true },
  test: {
    include: ['src/**/*.test.ts'],
    poolOptions: { forks: { minForks: 1, maxForks: 2 } },
  },
})
