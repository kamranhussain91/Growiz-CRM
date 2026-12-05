import test from 'node:test'
import assert from 'node:assert/strict'
import { authorizedCronRequest } from './cron-auth.mjs'

test('scheduled jobs require the configured bearer secret', () => {
  const request = new Request('https://example.com', { headers: { authorization: 'Bearer secret' } })
  assert.equal(authorizedCronRequest(request, undefined), false)
  assert.equal(authorizedCronRequest(request, 'incorrect'), false)
  assert.equal(authorizedCronRequest(request, 'secret'), true)
})
