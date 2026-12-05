import { timingSafeEqual } from 'node:crypto'

export function authorizedCronRequest(request, secret) {
  if (!secret) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const received = Buffer.from(request.headers.get('authorization') || '')
  return expected.length === received.length && timingSafeEqual(expected, received)
}
