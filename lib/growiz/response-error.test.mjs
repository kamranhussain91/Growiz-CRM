import test from 'node:test'
import assert from 'node:assert/strict'
import { responseError } from './response-error.mjs'

test('API error messages are shown with a fallback for non-JSON responses', async () => {
  assert.equal(await responseError(Response.json({error:'Ledger access denied.'},{status:403}),'Unavailable'), 'Ledger access denied.')
  assert.equal(await responseError(new Response('error',{status:500}),'Unavailable'), 'Unavailable')
})
