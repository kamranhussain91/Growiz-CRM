import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { gateway } from "@/lib/growiz/gateway.mjs"
import { exceedsBodyLimit, exceedsContentLength } from "@/lib/growiz/request-size.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

async function handle(request: Request) {
  if (request.method !== "GET" && request.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "GET, POST" } })
  }

  if (request.method === "POST" && exceedsContentLength(request.headers.get("content-length"))) {
    return Response.json({ error: "Request too large." }, { status: 413 })
  }

  try {
    const db = await getRuntimeDatabase()
    const url = new URL(request.url)
    const query = Object.fromEntries(url.searchParams.entries())
    const headers = Object.fromEntries(request.headers.entries())

    const route = query.route || "crm"
    let body: string | undefined
    if (request.method === "POST") {
      body = await request.text()
      if (exceedsBodyLimit(body)) return Response.json({ error: "Request too large." }, { status: 413 })
    }

    let status = 200
    let responseHeaders = new Headers()
    let responseBody: string | Uint8Array = ""
    const responseShim = {
      writeHead(nextStatus: number, nextHeaders: Record<string, string | string[]> = {}) {
        status = nextStatus
        responseHeaders = new Headers()
        for (const [name, values] of Object.entries(nextHeaders)) {
          for (const value of Array.isArray(values) ? values : [values]) responseHeaders.append(name, value)
        }
      },
      end(nextBody: string | Uint8Array = "") {
        responseBody = nextBody
      },
    }

    await gateway({
      method: request.method,
      url: request.url,
      query,
      headers,
      body,
    }, responseShim, db)

    const payload = typeof responseBody === "string" ? responseBody : new Uint8Array(responseBody)
    return new Response(status === 204 ? null : payload, { status, headers: responseHeaders })
  } catch (error) {
    console.error("[Growiz CRM] Request failed.", error)
    const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" && [400, 401, 403, 404, 409, 413].includes(error.status) ? error.status : 500
    const message = status < 500 && error instanceof Error ? error.message : "Unable to process request."
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } })
  }
}

export const GET = handle
export const POST = handle
