import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { runDueMetaSync } from "@/lib/growiz/meta-sync.mjs"
import { syncDueLeadSources } from "@/lib/growiz/leads.mjs"
import { capiCatchUp } from "@/lib/growiz/capi.mjs"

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
    const db = await getRuntimeDatabase()
    // Heartbeat: Settings shows when the scheduler last called, so a stopped cron job is noticed.
    await db.prepare("INSERT INTO workspace_settings(key,value) VALUES('scheduler_last_call',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(Date.now())).run().catch(() => undefined)
    const result = await runDueMetaSync(db, { META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }, { source: "scheduler" })
    // Client lead sheets ride on the same scheduler: each sheet syncs when its 10-minute timer is due.
    const leads = await syncDueLeadSources(db, { GOOGLE_SERVICE_ACCOUNT_JSON: process.env.GOOGLE_SERVICE_ACCOUNT_JSON, META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN, RESEND_API_KEY: process.env.RESEND_API_KEY, RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN, GROWIZ_APP_URL: process.env.GROWIZ_APP_URL, VERCEL_URL: process.env.VERCEL_URL }, { limit: 30 }).catch((error) => { console.error("[Growiz CRM] Lead sheet sync failed.", error); return { error: true } })
    // Conversions API: report new Meta leads ("Lead") and unsent stage changes, retry failed sends.
    const capi = await capiCatchUp(db, { META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }).catch((error) => { console.error("[Growiz CRM] Conversions API catch-up failed.", error); return { clients: 0, sent: 0, failed: 0 } })
    console.log(`[Growiz CRM] Scheduler: meta ${result.ran ? "synced" : "not due"} · lead sheets synced ${"synced" in leads ? leads.synced : 0}, new leads ${"added" in leads ? leads.added ?? 0 : 0} · CAPI events sent ${capi.sent}, failed ${capi.failed}`)
    return Response.json({ ok: true, ...result, leads, capi }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] Meta auto-sync failed.", error)
    return Response.json({ error: "Meta auto-sync failed." }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}

export const GET = handle
export const POST = handle
