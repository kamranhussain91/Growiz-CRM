import { get } from "@vercel/blob"
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client"
import { getRuntimeDatabase } from "@/lib/growiz/runtime"
import { csrfDenial } from "@/lib/growiz/csrf.mjs"
import { activeMemberByEmail, authorizeFileRequest, authorizeUploadDescriptor, authorizedUploadDescriptor, getGrowizFile, normalizeUploadDescriptor, persistUploadedFile, recordForUser, uploadPath } from "@/lib/growiz/file-access.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

class UploadAccessError extends Error {
  status: number
  constructor(message: string, status = 403) {
    super(message)
    this.status = status
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as HandleUploadBody
    const denial = csrfDenial(request.headers, request.url)
    if (denial && body.type !== "blob.upload-completed") return Response.json(denial, { status: 403, headers: { "Cache-Control": "no-store" } })
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const context = await authorizeFileRequest(request, getRuntimeDatabase)
        if (!context) throw new UploadAccessError("Sign in to upload this file.", 401)
        let descriptor
        try {
          descriptor = normalizeUploadDescriptor(JSON.parse(clientPayload || "{}"))
        } catch (error) {
          throw new UploadAccessError(error instanceof Error ? error.message : "Choose a valid file upload.", 400)
        }
        if (pathname !== uploadPath(descriptor)) throw new UploadAccessError("The upload path is not authorized.")
        const record = await recordForUser(context.db, context.user, descriptor.recordId, descriptor.kind, { write: true })
        if (!record) throw new UploadAccessError("Record unavailable.")
        if (descriptor.visibility === "internal" && context.user.role === "client" && !(descriptor.kind === "invoice" && record.client === context.user.client)) throw new UploadAccessError("Internal attachments are not available to clients.")
        if (["invoice", "payment", "expense"].includes(descriptor.kind) && !["owner", "admin"].includes(context.user.role) && !(descriptor.kind === "invoice" && context.user.role === "client" && record.client === context.user.client)) {
          throw new UploadAccessError("Finance upload access denied.")
        }
        if (descriptor.kind === "invoice" && context.user.role === "client") descriptor.visibility = "client"
        const validUntil = Date.now() + 60 * 60 * 1000
        await authorizeUploadDescriptor(context.db, context.user, descriptor, validUntil)
        return {
          allowedContentTypes: [descriptor.type],
          maximumSizeInBytes: descriptor.size,
          validUntil,
          tokenPayload: JSON.stringify({ descriptor, uploaderEmail: context.user.email }),
        }
      },
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        const payload = JSON.parse(tokenPayload || "{}") as { descriptor?: unknown; uploaderEmail?: string }
        const db = await getRuntimeDatabase()
        const user = await activeMemberByEmail(db, payload.uploaderEmail)
        if (!user || !payload.descriptor) throw new UploadAccessError("The uploader no longer has workspace access.")
        const descriptor = await authorizedUploadDescriptor(db, user, blob.pathname)
        if (!descriptor || JSON.stringify(descriptor) !== JSON.stringify(normalizeUploadDescriptor(payload.descriptor))) throw new UploadAccessError("The upload is not authorized.")
        const stored = await get(blob.pathname, { access: "private" })
        if (!stored) throw new UploadAccessError("The uploaded file is unavailable.", 409)
        await persistUploadedFile(db, user, descriptor, stored.blob)
      },
    })
    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    const status = error instanceof UploadAccessError ? error.status : error instanceof SyntaxError ? 400 : 500
    if (!(error instanceof UploadAccessError)) console.error("[Growiz CRM] Blob upload authorization failed.", error)
    const message = error instanceof UploadAccessError ? error.message : error instanceof SyntaxError ? "Invalid upload request." : "The file upload could not be authorized."
    return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } })
  }
}

export async function GET(request: Request) {
  return getGrowizFile(request, {
    getRuntimeDatabase,
    getBlob: (pathname: string, options: { access: "private"; ifNoneMatch?: string }) => get(pathname, options),
  })
}
