import { createHmac, timingSafeEqual } from "node:crypto"
import { applyGatewayPayment } from "@/lib/growiz/api.mjs"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// BACKEND: Configure PAYMENT_WEBHOOK_SECRET and have the payment provider sign the raw request body with HMAC-SHA256 in x-growiz-signature.
export async function POST(request: Request) {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET
  if (!secret) return Response.json({ error: "Payment webhook is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } })

  try {
    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody, "utf8") > 65_536) return Response.json({ error: "Request too large." }, { status: 413 })

    const supplied = (request.headers.get("x-growiz-signature") || "").replace(/^sha256=/i, "").trim()
    if (!/^[a-f0-9]{64}$/i.test(supplied)) return Response.json({ error: "Invalid webhook signature." }, { status: 401 })
    const expected = createHmac("sha256", secret).update(rawBody).digest()
    const received = Buffer.from(supplied, "hex")
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      return Response.json({ error: "Invalid webhook signature." }, { status: 401 })
    }

    const payload = JSON.parse(rawBody) as {
      event?: string
      gatewayPaymentId?: string
      transactionId?: string
      invoiceId?: string
      amount?: number
      currency?: string
      date?: string
      reference?: string
    }
    if (payload.event !== "payment.succeeded") return Response.json({ error: "Unsupported payment event." }, { status: 400 })

    const result = await applyGatewayPayment(await getRuntimeDatabase(), {
      gatewayPaymentId: payload.gatewayPaymentId || payload.transactionId,
      invoiceId: payload.invoiceId,
      amount: payload.amount,
      currency: payload.currency,
      date: payload.date,
      reference: payload.reference,
    }, {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      RESEND_EMAIL_DOMAIN: process.env.RESEND_EMAIL_DOMAIN,
      GROWIZ_APP_URL: process.env.GROWIZ_APP_URL,
      VERCEL_URL: process.env.VERCEL_URL,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    })

    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : 400
    const message = error instanceof Error ? error.message : "Payment webhook failed."
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } })
  }
}
