import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { authorizedCronRequest } from "@/lib/growiz/cron-auth.mjs"
import { sendDueTaskNotifications } from "@/lib/growiz/email-notifications.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: "Scheduled notification delivery is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } })
  if (!authorizedCronRequest(request, secret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } })
  }
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_EMAIL_DOMAIN) {
    return Response.json({ error: "Resend email delivery is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }

  try {
    const db = await getRuntimeDatabase()
    const result = await sendDueTaskNotifications(db, {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN,
      GROWIZ_APP_URL: process.env.GROWIZ_APP_URL,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    })
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] Scheduled notification run failed.", error)
    return Response.json({ error: "Scheduled notifications could not be processed." }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}
