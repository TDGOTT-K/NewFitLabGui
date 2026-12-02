import { expect, it } from 'vitest'
import { isSandboxRead } from '../../tests/helpers/sandbox-request'

const origin = 'http://127.0.0.1:15354'

it('allows GETs only on the configured HTTP(S) origin', () => {
  expect(isSandboxRead('GET', `${origin}/src/App.svelte?test=1`, origin)).toBe(true)
  expect(isSandboxRead('GET', 'https://localhost/fixture', 'https://localhost')).toBe(true)
})

it.each([
  ['POST', `${origin}/fixture`],
  ['GET', 'http://127.0.0.1:5310/fixture'],
  ['GET', 'http://localhost:15354/fixture'],
  ['GET', 'https://127.0.0.1:15354/fixture'],
  ['GET', 'http://127.0.0.1:15354@outside.invalid/fixture'],
  ['GET', `blob:${origin}/fixture`],
  ['GET', 'file:///fixture'],
  ['GET', 'not a URL'],
])('rejects %s %s', (method, url) => {
  expect(isSandboxRead(method, url, origin)).toBe(false)
})
