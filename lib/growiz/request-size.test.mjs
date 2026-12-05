import test from 'node:test'
import assert from 'node:assert/strict'
import { exceedsBodyLimit, exceedsContentLength } from './request-size.mjs'

test('request limits count UTF-8 bytes and reject oversized content lengths', () => {
  assert.equal(exceedsContentLength('65536'), false)
  assert.equal(exceedsContentLength('65537'), true)
  assert.equal(exceedsContentLength('99999999999999999999'), true)
  assert.equal(exceedsBodyLimit('a'.repeat(65536)), false)
  assert.equal(exceedsBodyLimit('é'.repeat(32769)), true)
})
