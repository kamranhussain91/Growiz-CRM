import { createHash } from "node:crypto"

const TEAM_ROLES = ["team", "marketer", "designer", "video_editor", "account_manager", "content_manager", "freelancer"]

const noStore = { "Cache-Control": "no-store" }

export async function authorizeFileRequest(request, getRuntimeDatabase) {
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-growiz_unlock=([a-f0-9]{64})(?:;|$)/)?.[1]
  if (!token) return null

  const db = await getRuntimeDatabase()
  const tokenHash = createHash("sha256").update(token).digest("hex")
  const session = await db.prepare(`SELECT m.email,m.role,m.client,m.display_name
    FROM workspace_sessions s JOIN members m ON m.email=s.email AND m.active=1
    WHERE s.token=? AND s.expires>? AND (COALESCE(m.access_until,0)=0 OR m.access_until>? OR m.role IN ('owner','admin'))`).bind(tokenHash, Date.now(), Date.now()).first()
  if (!session) return null
  return { db, user: session }
}

const financeFileKinds = new Set(["invoice", "payment", "expense"])
const allowedFileTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "video/mp4",
  "video/webm",
])
export const MAX_FILE_SIZE = 50 * 1024 * 1024

export function safeFilename(name) {
  return String(name || "").replace(/[\\/\u0000-\u001f\u007f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 180) || "attachment"
}

export function normalizeUploadDescriptor(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Choose one valid upload destination.")
  const target = input.target
  const kind = String(input.kind || "")
  const recordId = String(input.recordId || "")
  const id = String(input.id || "")
  const name = safeFilename(input.name)
  const type = String(input.type || "")
  const size = Number(input.size)
  const purpose = String(input.purpose || "")
  // Task files have one fixed audience (assignee, admins, the task's client), so there is no visibility choice.
  const visibility = kind === "task" ? "client" : input.visibility === "internal" ? "internal" : input.visibility === "client" ? "client" : financeFileKinds.has(kind) ? "internal" : "client"

  if (!recordId || recordId.length > 200 || !/^[a-zA-Z0-9-]{8,100}$/.test(id)) throw new TypeError("Choose one valid upload destination.")
  if (target === "task" && kind !== "task" || target === "client" && kind !== "client" || target === "record" && !["creative", "asset", "invoice", "payment", "expense", "post", "brandkit"].includes(kind) || !["task", "client", "record"].includes(target)) {
    throw new TypeError("Choose one valid upload destination.")
  }
  if (!allowedFileTypes.has(type)) throw new TypeError("Upload a JPG, PNG, WebP, GIF, MP4, WebM, PDF, or text file.")
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_SIZE) throw new RangeError("Files must be 50 MB or smaller.")
  if (purpose && !["comment", "version", "payment-proof", "receipt"].includes(purpose)) throw new TypeError("Choose a valid file purpose.")

  return { target, recordId, kind, id, name, type, size, visibility, purpose: purpose || undefined }
}

export function uploadPath(descriptor) {
  const namespace = descriptor.kind === "task" ? "tasks" : descriptor.kind === "client" ? "clients" : descriptor.kind === "invoice" ? "invoices" : descriptor.kind === "payment" ? "payments" : descriptor.kind === "expense" ? "expenses" : "assets"
  return `growiz/${namespace}/${descriptor.recordId}/${descriptor.id}-${descriptor.name}`
}

/** owner | manager | sales | accountant | viewer for client logins. */
export async function clientTeamRole(db, email) {
  try {
    const row = await db.prepare("SELECT role FROM client_staff WHERE email=?").bind(email).first()
    return row ? (["manager", "sales", "accountant", "viewer"].includes(row.role) ? row.role : "sales") : "owner"
  } catch { return "owner" }
}

export async function recordForUser(db, user, recordId, kind, { write = false } = {}) {
  const row = await db.prepare("SELECT * FROM records WHERE id=? AND kind=?").bind(recordId, kind).first()
  if (!row) return null
  const record = { ...row, data: JSON.parse(String(row.data || "{}")) }
  const admin = user.role === "owner" || user.role === "admin"
  if (financeFileKinds.has(kind)) {
    if (admin) return record
    // Account managers can open (never upload) the invoice and payment files of their assigned clients.
    if (user.role === "account_manager" && !write && kind !== "expense") return await db.prepare("SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?").bind(row.client, user.email).first() ? record : null
    if (!(kind === "invoice" && user.role === "client" && row.client === user.client)) return null
    return ["owner", "accountant"].includes(await clientTeamRole(db, user.email)) ? record : null
  }
  const clientId = kind === "client" ? recordId : row.client
  // Content posts and brand kits: admins, the client's assigned team, and the client's owner, managers and viewers
  // (viewers read only; only the agency uploads post media).
  // Brand kits: owner and admins only.
  if (kind === "brandkit") return admin ? record : null
  if (kind === "post") {
    if (admin) return record
    if (TEAM_ROLES.includes(user.role)) return await db.prepare("SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?").bind(clientId, user.email).first() ? record : null
    if (user.role !== "client" || row.client !== user.client) return null
    const role = await clientTeamRole(db, user.email)
    if (!["owner", "manager", "viewer"].includes(role)) return null
    if (write && (kind === "post" || role === "viewer")) return null
    if (kind === "post" && record.data.status === "Draft") return null
    return record
  }
  // A client's accountant only opens billing files; other team roles never open finance files.
  if (user.role === "client") {
    const role = await clientTeamRole(db, user.email)
    if (role === "accountant" || role === "sales") return null
    // Viewers can open files but never add them.
    if (write && role === "viewer") return null
  }
  const teamAssigned = TEAM_ROLES.includes(user.role) && Boolean(await db.prepare(
    "SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?",
  ).bind(clientId, user.email).first())
  const clientOwns = user.role === "client" && (kind === "client" ? row.id === user.client : row.client === user.client)
  if (admin) return record
  if (kind === "task") {
    // Internal-only tasks are never shared with the client.
    if (user.role === "client" && record.data.visibility === "internal") return null
    const assignee = String(row.assignee || "").trim()
    // Unassigned tasks are admin-only, except tasks a client requested for their own business.
    if (!assignee) return clientOwns && record.data.requestedByRole === "client" ? record : null
    // Among team roles, only the people on the task (lead or co-assignee) can open or upload its files.
    const coAssignees = Array.isArray(record.data.coAssignees) ? record.data.coAssignees : []
    if (TEAM_ROLES.includes(user.role)) return teamAssigned && (assignee === user.email || coAssignees.includes(user.email)) ? record : null
  }
  return teamAssigned || clientOwns ? record : null
}

export async function authorizeUploadDescriptor(db, user, input, expires) {
  const descriptor = normalizeUploadDescriptor(input)
  const pathname = uploadPath(descriptor)
  await db.prepare('INSERT INTO upload_authorizations(pathname,email,descriptor,expires) VALUES(?,?,?,?) ON CONFLICT(pathname) DO NOTHING')
    .bind(pathname, user.email, JSON.stringify(descriptor), expires).run()
  const saved = await authorizedUploadDescriptor(db, user, pathname)
  if (!saved || JSON.stringify(saved) !== JSON.stringify(descriptor)) throw new Error('Upload authorization unavailable.')
  return descriptor
}

export async function authorizedUploadDescriptor(db, user, pathname) {
  const row = await db.prepare('SELECT descriptor FROM upload_authorizations WHERE pathname=? AND email=? AND expires>?')
    .bind(pathname, user.email, Date.now()).first()
  return row ? normalizeUploadDescriptor(JSON.parse(row.descriptor)) : null
}

export async function persistUploadedFile(db, user, input, blob) {
  const descriptor = normalizeUploadDescriptor(input)
  const pathname = uploadPath(descriptor)
  const contentType = String(blob?.contentType || "")
  const size = Number(blob?.size)
  if (blob?.pathname !== pathname || contentType !== descriptor.type || !allowedFileTypes.has(contentType) || !Number.isSafeInteger(size) || size !== descriptor.size || size <= 0 || size > MAX_FILE_SIZE) {
    throw new TypeError("The uploaded file does not match its authorized upload.")
  }

  const record = await recordForUser(db, user, descriptor.recordId, descriptor.kind, { write: true })
  if (!record) throw new Error("Record unavailable.")
  const admin = user.role === "owner" || user.role === "admin"
  const financeKind = financeFileKinds.has(descriptor.kind)
  if (financeKind && !admin && !(descriptor.kind === "invoice" && user.role === "client" && record.client === user.client)) throw new Error("Finance upload access denied.")
  if (descriptor.visibility === "internal" && user.role === "client" && !(descriptor.kind === "invoice" && record.client === user.client)) throw new Error("Internal attachments are not available to clients.")

  const visibility = financeKind
    ? descriptor.kind === "invoice" && user.role === "client" ? "client" : descriptor.kind === "invoice" && descriptor.visibility === "client" ? "client" : "internal"
    : descriptor.visibility
  const priorAttachments = Array.isArray(record.data.attachments) ? record.data.attachments : []
  const existing = priorAttachments.find((file) => file.id === descriptor.id)
  if (existing) return existing
  const isComment = descriptor.purpose === "comment"
  const version = !isComment && descriptor.target === "record"
    ? priorAttachments.filter((file) => file.version && file.purpose !== "comment").length + 1
    : undefined
  const attachment = {
    id: descriptor.id,
    pathname,
    name: descriptor.name,
    type: contentType,
    size,
    visibility,
    uploadedAt: Date.now(),
    uploader: user.display_name || user.email,
    ...(descriptor.target === "record" ? { purpose: descriptor.purpose || (financeKind ? "receipt" : "version") } : {}),
    ...(version ? { version } : {}),
  }
  const data = { ...record.data, attachments: [...priorAttachments, attachment] }
  if (descriptor.kind === "payment") data.proof = { id: attachment.id, name: attachment.name, type: attachment.type, size: attachment.size, visibility }
  if (descriptor.kind === "expense") data.receipt = { id: attachment.id, name: attachment.name, type: attachment.type, size: attachment.size, visibility }
  if (version && !financeKind) {
    const activity = Array.isArray(data.activity) ? data.activity : []
    data.activity = [...activity, { id: crypto.randomUUID(), text: `Uploaded v${version}: ${descriptor.name}`, actor: user.display_name || user.email, role: user.role, created: attachment.uploadedAt }].slice(-100)
    data.updatedAt = attachment.uploadedAt
  }

  const result = await db.prepare("UPDATE records SET data=?,version=version+1 WHERE id=? AND kind=? AND version=?")
    .bind(JSON.stringify(data), descriptor.recordId, descriptor.kind, record.version).run()
  if (!result.meta.changes) {
    const latest = await recordForUser(db, user, descriptor.recordId, descriptor.kind)
    const duplicate = Array.isArray(latest?.data.attachments) && latest.data.attachments.find((file) => file.id === descriptor.id)
    if (duplicate) return duplicate
    throw new Error("Record changed while uploading.")
  }
  return attachment
}

export async function activeMemberByEmail(db, email) {
  return db.prepare("SELECT email,role,client,display_name FROM members WHERE email=? AND active=1").bind(String(email || "").toLowerCase()).first()
}

function attachmentFor(record, fileId) {
  const files = Array.isArray(record.data.attachments) ? record.data.attachments : []
  return files.find((file) => file.id === fileId) || null
}

export async function getGrowizFile(request, { getRuntimeDatabase, getBlob }) {
  try {
    const context = await authorizeFileRequest(request, getRuntimeDatabase)
    if (!context) return Response.json({ error: "Sign in to access this file." }, { status: 401, headers: noStore })

    const url = new URL(request.url)
    const taskId = url.searchParams.get("task") || ""
    const clientId = url.searchParams.get("client") || ""
    const recordId = url.searchParams.get("record") || ""
    const recordKind = url.searchParams.get("kind") || ""
    const fileId = url.searchParams.get("file") || ""
    const targets = [taskId, clientId, recordId].filter(Boolean)
    if (targets.length !== 1 || !fileId || (recordId && !["creative", "asset", "invoice", "payment", "expense", "post", "brandkit"].includes(recordKind))) {
      return Response.json({ error: "Choose one record and file." }, { status: 400, headers: noStore })
    }

    const kind = taskId ? "task" : clientId ? "client" : recordKind
    const parentId = taskId || clientId || recordId
    const record = await recordForUser(context.db, context.user, parentId, kind)
    const file = record && attachmentFor(record, fileId)
    if (!record || !file || (file.visibility === "internal" && context.user.role === "client")) {
      return new Response("Not found", { status: 404, headers: noStore })
    }

    const result = await getBlob(file.pathname, {
      access: "private",
      ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
    })
    if (!result) return new Response("Not found", { status: 404, headers: noStore })

    const baseHeaders = {
      ETag: result.blob.etag,
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": result.blob.contentType || file.type || "application/octet-stream",
    }
    if (result.statusCode === 304) return new Response(null, { status: 304, headers: baseHeaders })

    const disposition = file.type.startsWith("image/") || file.type.startsWith("video/") || file.type === "application/pdf" ? "inline" : "attachment"
    const encodedName = encodeURIComponent(file.name).replace(/[\'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    return new Response(result.stream, {
      headers: {
        ...baseHeaders,
        "Content-Disposition": `${disposition}; filename="attachment"; filename*=UTF-8''${encodedName}`,
      },
    })
  } catch (error) {
    console.error("[Growiz CRM] Task attachment could not be served.", error)
    return Response.json({ error: "The file could not be opened." }, { status: 500, headers: noStore })
  }
}
