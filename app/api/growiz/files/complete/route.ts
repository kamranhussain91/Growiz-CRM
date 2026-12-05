import { get } from "@vercel/blob"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { csrfDenial } from "@/lib/growiz/csrf.mjs"
import { authorizeFileRequest, authorizedUploadDescriptor, normalizeUploadDescriptor, persistUploadedFile, recordForUser, uploadPath } from "@/lib/growiz/file-access.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const denial = csrfDenial(request.headers, request.url)
  if (denial) return Response.json(denial, { status: 403, headers: { "Cache-Control": "no-store" } })

  try {
    const context = await authorizeFileRequest(request, getRuntimeDatabase)
    if (!context) return Response.json({ error: "Sign in to finish this upload." }, { status: 401, headers: { "Cache-Control": "no-store" } })

    const body = await request.json() as { descriptor?: unknown; pathname?: string }
    const submitted = normalizeUploadDescriptor(body.descriptor)
    if (submitted.kind === "invoice" && context.user.role === "client") submitted.visibility = "client"
    const pathname = uploadPath(submitted)
    if (body.pathname !== pathname) return Response.json({ error: "The upload path is not authorized." }, { status: 403, headers: { "Cache-Control": "no-store" } })
    const descriptor = await authorizedUploadDescriptor(context.db, context.user, pathname)
    if (!descriptor || JSON.stringify(descriptor) !== JSON.stringify(submitted)) return Response.json({ error: "The upload is not authorized." }, { status: 403, headers: { "Cache-Control": "no-store" } })
    const record = await recordForUser(context.db, context.user, descriptor.recordId, descriptor.kind)
    if (!record) return Response.json({ error: "Record unavailable." }, { status: 404, headers: { "Cache-Control": "no-store" } })

    const stored = await get(pathname, { access: "private" })
    if (!stored) return Response.json({ error: "The uploaded file is not available yet." }, { status: 409, headers: { "Cache-Control": "no-store" } })

    const attachment = await persistUploadedFile(context.db, context.user, descriptor, {
      pathname: stored.blob.pathname,
      contentType: stored.blob.contentType,
      size: stored.blob.size,
    })
    const latest = await recordForUser(context.db, context.user, descriptor.recordId, descriptor.kind)
    return Response.json({ attachment: { ...attachment, pathname: undefined }, version: Number(latest?.version || record.version) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[Growiz CRM] File upload could not be finalized.", error)
    const invalid = error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError
    return Response.json({ error: invalid ? "Invalid upload request." : "The file could not be uploaded." }, { status: invalid ? 400 : 500, headers: { "Cache-Control": "no-store" } })
  }
}
