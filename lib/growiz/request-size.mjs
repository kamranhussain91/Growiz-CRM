export const MAX_REQUEST_BYTES = 65536

export function exceedsContentLength(value) {
  return typeof value === 'string' && /^\d+$/.test(value) && BigInt(value) > BigInt(MAX_REQUEST_BYTES)
}

export function exceedsBodyLimit(body) {
  return Buffer.byteLength(body, 'utf8') > MAX_REQUEST_BYTES
}
