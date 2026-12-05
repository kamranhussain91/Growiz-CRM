import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidOwnerEmail } from './owner-email.mjs'

test('owner email accepts a normal address and rejects invalid addresses', () => {
  assert.equal(isValidOwnerEmail('owner@example.com'), true)
  assert.equal(isValidOwnerEmail('bad'), false)
  assert.equal(isValidOwnerEmail('a b@c.d'), false)
})
