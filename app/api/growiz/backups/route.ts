import { del, get, put } from '@vercel/blob'
import { getRuntimeDatabase } from '@/lib/growiz/runtime'
import { backupRequest } from '@/lib/growiz/backups.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300
const handle = (request: Request) => backupRequest(request, { getDatabase: getRuntimeDatabase, putBlob: put, deleteBlob: del, getBlob: get })
export const GET = handle
export const POST = handle
