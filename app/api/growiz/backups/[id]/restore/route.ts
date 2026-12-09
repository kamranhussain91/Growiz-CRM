import { gunzipSync } from 'node:zlib'
import { del, get, put } from '@vercel/blob'
import { getRuntimeDatabase } from '@/lib/growiz/runtime'
import { restoreRequest } from '@/lib/growiz/backups.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function POST(request: Request) {
  return restoreRequest(request, { getDatabase: getRuntimeDatabase, putBlob: put, deleteBlob: del, getBlob: get, gunzip: gunzipSync })
}
