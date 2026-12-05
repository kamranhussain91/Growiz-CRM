import { del, put } from '@vercel/blob'
import { authorizedCronRequest } from '@/lib/growiz/cron-auth.mjs'
import { createBackup } from '@/lib/growiz/backups.mjs'
import { getRuntimeDatabase } from '@/lib/growiz/runtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' }
  if (!authorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: 'Unauthorized.' }, { status: 401, headers })
  try {
    const run = await createBackup(await getRuntimeDatabase(), { trigger: 'auto', putBlob: put, deleteBlob: del })
    if (run.busy) return Response.json({ error: 'A backup is already running.' }, { status: 429, headers })
    if (run.failed) return Response.json({ error: 'The daily backup failed.' }, { status: 500, headers })
    return Response.json({ ok: true, ...run }, { headers })
  } catch (error) {
    console.error('[Growiz CRM] Daily backup job failed.', error)
    return Response.json({ error: 'The daily backup failed.' }, { status: 500, headers })
  }
}
