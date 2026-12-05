import { del, get, put } from '@vercel/blob'
import { getRuntimeDatabase } from '@/lib/growiz/runtime'
import { backupRequest } from '@/lib/growiz/backups.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  return backupRequest(request, { getDatabase: getRuntimeDatabase, putBlob: put, deleteBlob: del, getBlob: get })
}
