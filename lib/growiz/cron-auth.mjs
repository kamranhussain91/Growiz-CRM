import { timingSafeEqual } from 'node:crypto'

/**
 * Scheduler requests must send the CRON_SECRET. Common copy-paste slips are tolerated: extra spaces or a
 * trailing line break, "bearer" in any case, or the bare secret without "Bearer". The secret itself must match exactly.
 */
export function authorizedCronRequest(request, secret) {
  const expectedSecret = String(secret || '').trim()
  if (!expectedSecret) return false
  const header = String(request.headers.get('authorization') || '').trim()
  const token = header.replace(/^bearer\s+/i, '').trim()
  const expected = Buffer.from(expectedSecret)
  const received = Buffer.from(token)
  return expected.length === received.length && timingSafeEqual(expected, received)
}
