export async function responseError(response, fallback) {
  const body = await response.json().catch(() => null)
  return typeof body?.error === 'string' && body.error ? body.error : fallback
}
