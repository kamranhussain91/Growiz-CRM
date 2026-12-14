// "Continue with Google": verifies the Google ID token on the server and signs in ONLY people who are
// already active members in People & Access. A Google account that is not a member never gets an account.
import { createPublicKey, createVerify } from 'node:crypto'

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com'])
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
let certCache = { at: 0, keys: [] }

const b64url = (value) => Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64')

async function googleKeys(fetchImpl, now) {
  if (certCache.keys.length && now - certCache.at < 3600000) return certCache.keys
  const response = await fetchImpl(CERTS_URL)
  if (!response.ok) throw new Error(`Google keys unavailable (${response.status}).`)
  const body = await response.json()
  certCache = { at: now, keys: Array.isArray(body.keys) ? body.keys : [] }
  return certCache.keys
}

/** Returns the verified email, or throws with a reason (never trusts the browser's claims). */
export async function verifyGoogleIdToken(credential, clientId, { fetchImpl = fetch, now = Date.now(), keys } = {}) {
  if (!clientId) throw new Error('Google sign-in is not configured.')
  const parts = String(credential || '').split('.')
  if (parts.length !== 3) throw new Error('Invalid Google credential.')
  let header, payload
  try { header = JSON.parse(b64url(parts[0]).toString('utf8')); payload = JSON.parse(b64url(parts[1]).toString('utf8')) } catch { throw new Error('Invalid Google credential.') }
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid Google credential.')
  const jwk = (keys || await googleKeys(fetchImpl, now)).find((key) => key.kid === header.kid)
  if (!jwk) { certCache = { at: 0, keys: [] }; throw new Error('Google signing key not found. Try again.') }
  const verifier = createVerify('RSA-SHA256')
  verifier.update(`${parts[0]}.${parts[1]}`)
  if (!verifier.verify(createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]))) throw new Error('Invalid Google signature.')
  if (!ISSUERS.has(payload.iss)) throw new Error('Invalid Google issuer.')
  if (payload.aud !== clientId) throw new Error('This Google credential is for another app.')
  if (!Number(payload.exp) || Number(payload.exp) * 1000 < now - 60000) throw new Error('Google sign-in expired. Try again.')
  if (payload.email_verified !== true && payload.email_verified !== 'true') throw new Error('Your Google email is not verified.')
  const email = String(payload.email || '').trim().toLowerCase()
  if (!email) throw new Error('Google did not share an email address.')
  return { email, name: String(payload.name || '') }
}
