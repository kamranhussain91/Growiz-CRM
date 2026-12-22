import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { tick } from "@/lib/growiz/automation-engine.mjs"
import { HANDLERS } from "@/lib/growiz/automation-workflows.mjs"
import { adsReport, metaConfigured, normalizeAccountId } from "@/lib/growiz/meta-ads.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * One automation tick. No scheduler calls this yet. It answers "off" until AUTOMATION_SCHEDULER=on is set on the server,
 * and every workflow is also switched off until an owner turns it on in the CRM. Nothing in the URL or body is read.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" }
  if (!authorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401, headers })
  if (process.env.AUTOMATION_SCHEDULER !== "on") return Response.json({ state: "off" }, { headers })
  try {
    const result = await tick({ db: await getRuntimeDatabase(), env: process.env, now: Date.now(), handlers: HANDLERS, deps: { adsReport, metaConfigured, normalizeAccountId } }, { budgetMs: 40000 })
    return Response.json({ ok: true, ...result }, { headers })
  } catch (error) {
    console.error("[Growiz CRM] Automation tick failed.", error instanceof Error ? error.name : "Error")
    return Response.json({ error: "The automation tick failed." }, { status: 500, headers })
  }
}
