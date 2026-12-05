import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { sendDueTaskNotifications } from "@/lib/growiz/email-notifications.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!authorizedCronRequest(request, process.env.CRON_SECRET)) return Response.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } })
  try {
    const result = await sendDueTaskNotifications(await getRuntimeDatabase(), {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN,
      GROWIZ_APP_URL: process.env.GROWIZ_APP_URL,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    })
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] Daily notification job failed.", error)
    return Response.json({ error: "The daily notification job failed." }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}
