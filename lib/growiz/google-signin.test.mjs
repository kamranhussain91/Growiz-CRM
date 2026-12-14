import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createSign } from 'node:crypto'
import { verifyGoogleIdToken } from './google-signin.mjs'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
function token(claims, { kid = 'k1', key = privateKey } = {}) {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' }), body = b64(claims)
  const sign = createSign('RSA-SHA256'); sign.update(`${head}.${body}`)
  return `${head}.${body}.${sign.sign(key).toString('base64url')}`
}
const now = Date.now()
const good = { iss: 'https://accounts.google.com', aud: 'client-1', exp: Math.floor(now / 1000) + 600, email: 'Owner@Example.test', email_verified: true, name: 'Owner' }

test('Google ID token: valid token gives the lower-cased email', async () => {
  assert.deepEqual(await verifyGoogleIdToken(token(good), 'client-1', { keys: [jwk], now }), { email: 'owner@example.test', name: 'Owner' })
})

test('Google ID token: rejects wrong app, expired, unverified email, bad issuer, forged signature', async () => {
  await assert.rejects(verifyGoogleIdToken(token({ ...good, aud: 'other' }), 'client-1', { keys: [jwk], now }), /another app/)
  await assert.rejects(verifyGoogleIdToken(token({ ...good, exp: Math.floor(now / 1000) - 600 }), 'client-1', { keys: [jwk], now }), /expired/)
  await assert.rejects(verifyGoogleIdToken(token({ ...good, email_verified: false }), 'client-1', { keys: [jwk], now }), /not verified/)
  await assert.rejects(verifyGoogleIdToken(token({ ...good, iss: 'evil.example' }), 'client-1', { keys: [jwk], now }), /issuer/)
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  await assert.rejects(verifyGoogleIdToken(token(good, { key: other }), 'client-1', { keys: [jwk], now }), /signature/)
  await assert.rejects(verifyGoogleIdToken('nope', 'client-1', { keys: [jwk], now }), /Invalid/)
  await assert.rejects(verifyGoogleIdToken(token(good), '', { keys: [jwk], now }), /not configured/)
})
