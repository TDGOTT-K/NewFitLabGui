import { _electron } from '@playwright/test'

// Native fixtures use the existing isolated data roots and never query the public feed.
export function fixtureElectronEnvironment(env = process.env): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    FITLAB_TEST_OFFLINE_ANNOUNCEMENTS: '1',
  }
}

export const fixtureElectron = {
  launch(options: NonNullable<Parameters<typeof _electron.launch>[0]> = {}) {
    return _electron.launch({ ...options, env: fixtureElectronEnvironment(options.env) })
  },
}
