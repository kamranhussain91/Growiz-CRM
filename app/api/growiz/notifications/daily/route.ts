import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { sendDueTaskNotifications } from "@/lib/growiz/email-notifications.mjs"
import { runDailyAutomations } from "@/lib/growiz/automations.mjs"
import { runDueMetaSync } from "@/lib/growiz/meta-sync.mjs"
import { ensureReportDrafts } from "@/lib/growiz/portal.mjs"
import { refreshAllHealth, runMonthlyWorkflows } from "@/lib/growiz/agency.mjs"
import { adsReport, metaConfigured, normalizeAccountId } from "@/lib/growiz/meta-ads.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 120

export async function GET(request: Request) {
  if (!authorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } })
  try {
    const db = await getRuntimeDatabase()
    const env = {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN,
      GROWIZ_APP_URL: process.env.GROWIZ_APP_URL,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    }
    // Recurring invoices, overdue invoice reminders, recurring expense and meeting reminders.
    const automations = await runDailyAutomations(db, env)
    const tasks = await sendDueTaskNotifications(db, env, new Date(), undefined, automations.today)
    // Meta Ads: daily safety net for the auto-sync timer (refreshes everything). A Meta outage must not fail the other jobs.
    const meta = await runDueMetaSync(db, { META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }, { force: true, source: "daily", limit: 120 }).catch((error) => { console.error("[Growiz CRM] Meta sync failed.", error); return { error: "meta-sync-failed" } })
    // Monthly client reports: from the 1st, a draft for last month is prepared for every active client to review and send.
    const reports = await ensureReportDrafts(db, { ...env, META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }, { adsReport, metaConfigured, normalizeAccountId }).catch((error) => { console.error("[Growiz CRM] Report drafts failed.", error); return { error: "report-drafts-failed" } })
    // Monthly workflow templates (1st–3rd of the month) and the client health score with at-risk alerts.
    const workflows = await runMonthlyWorkflows(db).catch((error) => { console.error("[Growiz CRM] Monthly workflows failed.", error); return { error: "workflows-failed" } })
    const health = await refreshAllHealth(db, { ...env, META_ACCESS_TOKEN: process.env.META_ACCESS_TOKEN }, { adsReport, metaConfigured, normalizeAccountId }).catch((error) => { console.error("[Growiz CRM] Client health failed.", error); return { error: "health-failed" } })
    return Response.json({ ok: true, ...tasks, automations, meta, reports, workflows, health }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] Daily notification job failed.", error)
    return Response.json({ error: "The daily notification job failed." }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}
