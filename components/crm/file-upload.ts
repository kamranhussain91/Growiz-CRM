import { upload } from "@vercel/blob/client"

export type GrowizUploadTarget = {
  target: "task" | "client" | "record"
  recordId: string
  kind: string
  visibility?: "client" | "internal"
  purpose?: "comment" | "version" | "payment-proof" | "receipt" | "task"
}

export type UploadedAttachment = {
  id: string
  name: string
  type: string
  size: number
  visibility: "client" | "internal"
  uploadedAt: number
  uploader: string
  pathname?: string
  version?: number
  purpose?: string
}

const maximumFileSize = 50 * 1024 * 1024
const allowedTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "video/mp4",
  "video/webm",
])

function safeFilename(value: string) {
  return value.replace(/[\\/\u0000-\u001f\u007f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 180) || "attachment"
}

function uploadPath(target: GrowizUploadTarget, id: string, name: string) {
  const namespace = target.kind === "task" ? "tasks" : target.kind === "client" ? "clients" : target.kind === "invoice" ? "invoices" : target.kind === "payment" ? "payments" : target.kind === "expense" ? "expenses" : "assets"
  return `growiz/${namespace}/${target.recordId}/${id}-${name}`
}

export async function uploadGrowizFile(file: File, target: GrowizUploadTarget, onProgress?: (percentage: number) => void) {
  if (!allowedTypes.has(file.type)) throw new Error("Choose a JPG, PNG, WebP, GIF, MP4, WebM, PDF, or text file.")
  if (file.size <= 0 || file.size > maximumFileSize) throw new Error("Choose a file up to 50 MB.")
  if (!target.recordId || !["task", "client", "record"].includes(target.target)) throw new Error("Choose a valid file destination.")

  const descriptor = {
    ...target,
    id: crypto.randomUUID(),
    name: safeFilename(file.name),
    type: file.type,
    size: file.size,
  }
  const pathname = uploadPath(target, descriptor.id, descriptor.name)
  const blob = await upload(pathname, file, {
    access: "private",
    contentType: file.type,
    handleUploadUrl: "/api/growiz/files",
    clientPayload: JSON.stringify(descriptor),
    multipart: file.size > 5 * 1024 * 1024,
    onUploadProgress: ({ percentage }) => onProgress?.(percentage),
  })

  const response = await fetch("/api/growiz/files/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ descriptor, pathname: blob.pathname }),
  })
  const result = await response.json() as { error?: string; attachment?: UploadedAttachment; version?: number }
  if (!response.ok || !result.attachment) throw new Error(result.error || "The file could not be uploaded.")
  onProgress?.(100)
  return { attachment: result.attachment, version: Number(result.version || 0) }
}
