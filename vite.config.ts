import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  // Electron loads dist/desktop.html from disk, so asset URLs must be relative.
  base: './',
  build: { rollupOptions: { input: {
    browser: fileURLToPath(new URL('./index.html', import.meta.url)),
    desktop: fileURLToPath(new URL('./desktop.html', import.meta.url)),
  } } },
  server: { port: 5310, strictPort: true },
  test: {
    include: ['src/**/*.test.ts'],
    poolOptions: { forks: { minForks: 1, maxForks: 2 } },
  },
})
