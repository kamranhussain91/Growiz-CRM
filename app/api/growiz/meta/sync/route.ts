import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { runDueMetaSync } from "@/lib/growiz/meta-sync.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

/**
 * Meta Ads auto-sync for an external scheduler (e.g. cron-job.org every 30–60 minutes).
 * Send "Authorization: Bearer <CRON_SECRET>". It only syncs when the timer set in Settings is due.
 */
async function handle(request: Request) {
  if (!authorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } })
  try {
    const result = await runDueMetaSync(await getRuntimeDatabase(), { META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }, { source: "scheduler" })
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] Meta auto-sync failed.", error)
    return Response.json({ error: "Meta auto-sync failed." }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}

export const GET = handle
export const POST = handle
