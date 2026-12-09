"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { FormEvent } from "react"
import { Activity, ArrowUpRight, Check, FileText, Image as ImageIcon, Link2, MessageSquare, Paperclip, Send, Upload, Video, X } from "lucide-react"
import { crmAction, refreshCrm } from "./client-api"
import { uploadGrowizFile } from "./file-upload"
import { CrmRecord, CrmState, recordText } from "./types"
import { EmptyState, StatusBadge } from "./design-system"
import { canSeeCampaigns, isTeamRole } from "./roles"

type AssetFile = { id: string; name: string; type: string; size: number; version?: number; uploadedAt?: number; uploader?: string; visibility?: string; purpose?: "comment" | "version" }
type AssetComment = { id: string; text: string; author: string; role: string; created: number; pinned?: boolean; notifyTeam?: boolean; attachmentId?: string; attachmentName?: string }
type ActivityItem = { id: string; text: string; actor?: string; role?: string; created?: number }

export function assetFiles(record: CrmRecord): AssetFile[] {
  return Array.isArray(record.data.attachments) ? (record.data.attachments as AssetFile[]).filter((file) => file.purpose !== "comment") : []
}

export function assetFileHref(record: CrmRecord, file: AssetFile) {
  return `/api/growiz/files?record=${encodeURIComponent(record.id)}&kind=${encodeURIComponent(record.kind)}&file=${encodeURIComponent(file.id)}`
}

function safeHttps(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.toString() : ""
  } catch {
    return ""
  }
}

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value?: number | string) {
  if (typeof value === "number" && Number.isFinite(value)) return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(value))
  if (typeof value === "string" && value) return new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(`${value.slice(0, 10)}T12:00:00`))
  return "—"
}

export async function uploadAssetFile(record: CrmRecord, file: File, purpose: "version" | "comment", onProgress: (value: number) => void) {
  const result = await uploadGrowizFile(file, { target: "record", recordId: record.id, kind: record.kind, visibility: "client", purpose }, onProgress)
  return result.attachment as AssetFile
}


export function validateAssetFile(file: File) {
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm", "application/pdf", "text/plain"]
  if (!allowed.includes(file.type)) return "Choose a JPG, PNG, WebP, GIF, MP4, WebM, PDF, or text file."
  if (file.size <= 0 || file.size > 50 * 1024 * 1024) return "Choose a file up to 50 MB."
  return ""
}

function FilePreview({ record, file, mockPreview }: { record: CrmRecord; file: AssetFile | null; mockPreview?: { url: string; name: string; type: string } | null }) {
  const external = safeHttps(recordText(record, "url"))
  const url = mockPreview?.url || (file ? assetFileHref(record, file) : external)
  if (!url) return <div className="asset-preview-empty"><ImageIcon aria-hidden="true" /><strong>No preview available</strong><span>Upload a file or add an HTTPS link.</span></div>
  const type = mockPreview?.type || file?.type || ""
  const externalVideo = Boolean(external && /\.(mp4|webm)(?:$|[?#])/i.test(external))
  if (type.startsWith("image/") || (!type && /\.(png|jpe?g|webp|gif)(?:$|[?#])/i.test(url))) return <img className="asset-preview-image" src={url} alt={mockPreview?.name || file?.name || record.name} />
  if (type.startsWith("video/") || externalVideo) return <video className="asset-preview-video" src={url} poster={safeHttps(recordText(record, "poster")) || undefined} controls playsInline preload="none" aria-label={`Preview of ${mockPreview?.name || file?.name || record.name}`} />
  if (type === "application/pdf" && !mockPreview) return <iframe className="asset-preview-pdf" src={url} loading="lazy" title={`Preview of ${file?.name || record.name}`} />
  return <div className="asset-preview-empty"><FileText aria-hidden="true" /><strong>{mockPreview?.name || file?.name || record.name}</strong>{external ? <a href={external} target="_blank" rel="noopener noreferrer">Open linked file <ArrowUpRight aria-hidden="true" /></a> : null}</div>
}

export function AssetDetailDrawer({ record, state, onClose, onEdit, mockPreview }: {
  record: CrmRecord
  state: CrmState
  onClose: () => void
  onEdit: (record: CrmRecord) => void
  mockPreview?: { url: string; name: string; type: string; size?: number }
}) {
  const current = state.records.find((item) => item.id === record.id) || record
  const isClient = state.user.role === "client"
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const canManage = isAdmin || isTeamRole(state.user.role)
  const client = state.records.find((item) => item.id === current.client && item.kind === "client")
  const campaign = state.records.find((item) => item.id === recordText(current, "campaign") && item.kind === "campaign")
  const linkedTask = state.records.find((item) => item.id === recordText(current, "task") && item.kind === "task")
  const files = useMemo(() => [...assetFiles(current)].sort((a, b) => (a.version || a.uploadedAt || 0) - (b.version || b.uploadedAt || 0)), [current])
  const latest = files[files.length - 1] || null
  const comments = (Array.isArray(current.data.comments) ? current.data.comments as AssetComment[] : []).slice().sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.created - a.created)
  const activity = (Array.isArray(current.data.activity) ? current.data.activity as ActivityItem[] : []).slice().sort((a, b) => Number(b.created || 0) - Number(a.created || 0))
  const [commentText, setCommentText] = useState("")
  const [commentFile, setCommentFile] = useState<File | null>(null)
  const [reviewStatus, setReviewStatus] = useState<"Approved" | "Changes requested" | "">("")
  const [reviewReason, setReviewReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [localPreview, setLocalPreview] = useState<{ url: string; name: string; type: string; size?: number } | undefined>()
  const fileInput = useRef<HTMLInputElement>(null)
  const commentInput = useRef<HTMLInputElement>(null)
  const assetInReview = recordText(current, "status") === "In review"

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", closeOnEscape)
    return () => document.removeEventListener("keydown", closeOnEscape)
  }, [onClose])

  async function replaceFile(file?: File) {
    if (!file) return
    const validationError = validateAssetFile(file)
    if (validationError) { setError(validationError); return }
    setBusy(true)
    setProgress(0)
    setError("")
    setMessage("")
    try {
      // BACKEND: bytes are stored in private Vercel Blob, and the existing files route persists the version metadata in the record. The local preview fallback is memory-only.
      await uploadAssetFile(current, file, "version", setProgress)
      setLocalPreview(undefined)
      await refreshCrm()
      setMessage("New version uploaded.")
    } catch (cause) {
      if (window.GROWIZ_DEMO_MODE) {
        const localUrl = URL.createObjectURL(file)
        setLocalPreview({ url: localUrl, name: file.name, type: file.type, size: file.size })
        setMessage("Storage is unavailable; showing an in-session demo preview only.")
      } else {
        setError(cause instanceof Error ? cause.message : "The file could not be uploaded.")
      }
    } finally {
      setBusy(false)
      setProgress(0)
      if (fileInput.current) fileInput.current.value = ""
    }
  }

  async function postComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!commentText.trim()) return
    setBusy(true)
    setProgress(0)
    setError("")
    setMessage("")
    try {
      let attachment: AssetFile | null = null
      if (commentFile) attachment = await uploadAssetFile(current, commentFile, "comment", setProgress)
      await crmAction({ action: "assetComment", id: current.id, version: (current.version || 1) + (attachment ? 1 : 0), text: commentText, ...(attachment ? { attachmentId: attachment.id } : {}) })
      await refreshCrm()
      setCommentText("")
      setCommentFile(null)
      if (commentInput.current) commentInput.current.value = ""
      setMessage("Comment posted to the discussion thread.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The comment could not be posted.")
    } finally {
      setBusy(false)
      setProgress(0)
    }
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!reviewStatus) return
    setBusy(true)
    setError("")
    setMessage("")
    try {
      await crmAction({ action: "reviewAsset", id: current.id, version: current.version, status: reviewStatus, reason: reviewReason })
      await refreshCrm()
      setMessage(reviewStatus === "Approved" ? "Approval posted and the team has been notified." : "Change request posted and the team has been notified.")
      setReviewStatus("")
      setReviewReason("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The review could not be submitted.")
    } finally {
      setBusy(false)
    }
  }

  async function submitForReview() {
    setBusy(true)
    setError("")
    setMessage("")
    try {
      await crmAction({ action: "submitAssetForReview", id: current.id, version: current.version })
      await refreshCrm()
      setMessage("Submitted for client review.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The item could not be submitted for review.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="drawer-layer asset-drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <aside className="entity-drawer asset-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="asset-drawer-title">
        <div className="entity-drawer-header">
          <div><p className="page-eyebrow">CREATIVES & ASSETS / DETAIL</p><h2 id="asset-drawer-title">{current.name}</h2></div>
          <button className="icon-button" type="button" aria-label="Close asset details" onClick={onClose}><X aria-hidden="true" /></button>
        </div>
        <div className="entity-drawer-status"><StatusBadge status={recordText(current, "status") || "Draft"} /><span className="asset-type-pill">{current.kind === "creative" ? "Creative" : "Business asset"}</span></div>
        <div className="asset-detail-preview"><FilePreview record={current} file={latest} mockPreview={mockPreview || localPreview} /></div>
        {canManage ? <div className="asset-detail-actions">
          <input ref={fileInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,application/pdf,text/plain" onChange={(event) => void replaceFile(event.currentTarget.files?.[0])} />
          <button className="button-secondary" type="button" disabled={busy} onClick={() => fileInput.current?.click()}><Upload aria-hidden="true" /> Replace file / upload new version</button>
          <button className="button-primary" type="button" disabled={busy || recordText(current, "status") === "In review"} onClick={() => void submitForReview()}>{busy ? "Saving…" : "Submit for review"}</button>
          <button className="button-secondary" type="button" onClick={() => onEdit(current)}><FileText aria-hidden="true" /> Edit metadata</button>
        </div> : null}
        {busy && progress > 0 ? <div className="asset-upload-progress" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div> : null}
        <div className="asset-detail-content">
          <section className="asset-detail-section"><div className="asset-section-heading"><h3>Metadata</h3><span>Current version {latest ? `v${latest.version || files.length}` : safeHttps(recordText(current, "url")) ? "v1 · external link" : "—"}</span></div>
            <dl className="asset-metadata-grid">
              <div><dt>Client</dt><dd>{client?.name || current.clientName || "—"}</dd></div>
              <div><dt>Type</dt><dd>{latest?.type || (safeHttps(recordText(current, "url")) ? "HTTPS link" : current.kind === "creative" ? "Creative" : "Business asset")}</dd></div>
              <div><dt>Size</dt><dd>{latest ? humanSize(latest.size) : safeHttps(recordText(current, "url")) ? "External link" : "—"}</dd></div>
              <div><dt>Uploader</dt><dd>{latest?.uploader || current.workerName || current.assignee || "Workspace"}</dd></div>
              <div><dt>Updated</dt><dd>{formatDate(latest?.uploadedAt || (typeof current.data.updatedAt === "number" ? current.data.updatedAt : recordText(current, "date")))}</dd></div>
              {canSeeCampaigns(state.user.role) ? <div><dt>Linked campaign</dt><dd>{campaign?.name || "—"}</dd></div> : null}
              <div><dt>Linked task</dt><dd>{linkedTask?.name || "—"}</dd></div>
              {safeHttps(recordText(current, "url")) ? <div className="asset-metadata-link"><dt>External URL</dt><dd><a href={safeHttps(recordText(current, "url"))} target="_blank" rel="noopener noreferrer">Open HTTPS link <ArrowUpRight aria-hidden="true" /></a></dd></div> : null}
              <div className="asset-metadata-notes"><dt>Notes</dt><dd>{recordText(current, "notes") || "No notes"}</dd></div>
            </dl>
          </section>
          <section className="asset-detail-section"><div className="asset-section-heading"><h3>Version history</h3><span>{files.length} file version{files.length === 1 ? "" : "s"}</span></div>
            {files.length || mockPreview || localPreview ? <ol className="asset-version-list">{[...files].reverse().map((file, index) => <li key={file.id} className={file.id === latest?.id ? "is-current" : ""}><span className="asset-version-icon">{file.type.startsWith("video/") ? <Video aria-hidden="true" /> : file.type.startsWith("image/") ? <ImageIcon aria-hidden="true" /> : <FileText aria-hidden="true" />}</span><span className="asset-version-copy"><strong>v{file.version || files.length - index} · {file.name}</strong><small>{humanSize(file.size)} · {file.uploader || "Workspace"} · {formatDate(file.uploadedAt)}</small></span><a href={assetFileHref(current, file)} download={file.name} aria-label={`Download ${file.name}`}><ArrowUpRight aria-hidden="true" /></a></li>)}{(mockPreview || localPreview) ? <li className="is-current"><span className="asset-version-icon"><ImageIcon aria-hidden="true" /></span><span className="asset-version-copy"><strong>Demo preview · {(mockPreview || localPreview)?.name}</strong><small>{(mockPreview || localPreview)?.size !== undefined ? `${humanSize((mockPreview || localPreview)?.size || 0)} · ` : ""}This preview is only stored in this browser session.</small></span></li> : null}</ol> : safeHttps(recordText(current, "url")) ? <div className="asset-external-version"><Link2 aria-hidden="true" /><span><strong>v1 · External HTTPS link</strong><small>{recordText(current, "url")}</small></span><a href={safeHttps(recordText(current, "url"))} target="_blank" rel="noopener noreferrer" aria-label="Open external link"><ArrowUpRight aria-hidden="true" /></a></div> : <EmptyState title="No file versions" description="Upload a file or add a secure external link." />}
          </section>
          {isClient && assetInReview ? <section className="asset-detail-section asset-review-section"><div className="asset-section-heading"><h3>Review this item</h3><span>Submitting notifies the team.</span></div>
            {reviewStatus ? <form className="asset-review-form" onSubmit={(event) => void submitReview(event)}><label htmlFor="asset-review-reason">{reviewStatus === "Approved" ? "Approval note" : "Reason for requested changes"}<textarea id="asset-review-reason" required minLength={3} maxLength={2000} value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} placeholder={reviewStatus === "Approved" ? "Add a short approval note" : "Describe what should be changed"} /></label><div><button type="button" className="button-secondary" onClick={() => { setReviewStatus(""); setReviewReason("") }}>Cancel</button><button type="submit" className="button-primary" disabled={busy}>{busy ? "Sending…" : reviewStatus === "Approved" ? "Confirm approval" : "Send change request"}</button></div></form> : <div className="asset-review-buttons"><button className="button-primary" type="button" disabled={busy} onClick={() => setReviewStatus("Approved")}><Check aria-hidden="true" /> Approve</button><button className="button-secondary" type="button" disabled={busy} onClick={() => setReviewStatus("Changes requested")}>Request changes</button></div>}
          </section> : null}
          <section className="asset-detail-section"><div className="asset-section-heading"><h3><MessageSquare aria-hidden="true" /> Discussion</h3><span>{comments.length} comment{comments.length === 1 ? "" : "s"}</span></div>
            {comments.length ? <div className="asset-comment-thread" aria-live="polite">{comments.map((comment) => <article className={`asset-comment ${comment.pinned ? "is-pinned" : ""}`} key={comment.id}>{comment.pinned ? <span className="asset-pinned-label">Pinned review</span> : null}<div className="asset-comment-heading"><strong>{comment.author}</strong><span>{comment.role} · {formatDate(comment.created)}</span></div><p>{comment.text}</p>{comment.attachmentId ? <a className="asset-comment-attachment" href={`/api/growiz/files?record=${encodeURIComponent(current.id)}&kind=${encodeURIComponent(current.kind)}&file=${encodeURIComponent(comment.attachmentId)}`} download>{comment.attachmentName || "Download attachment"}<ArrowUpRight aria-hidden="true" /></a> : null}</article>)}</div> : <EmptyState title="No discussion yet" description="Add a comment to start a pinned review thread." />}
            <form className="asset-comment-form" onSubmit={(event) => void postComment(event)}><label htmlFor="asset-comment">Add a comment<textarea id="asset-comment" required maxLength={2000} value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Share feedback or context" /></label><input ref={commentInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,application/pdf,text/plain" onChange={(event) => setCommentFile(event.currentTarget.files?.[0] || null)} /><div className="asset-comment-actions"><button type="button" className="button-secondary" onClick={() => commentInput.current?.click()} disabled={busy}><Paperclip aria-hidden="true" /> {commentFile ? commentFile.name : "Attach file"}</button><button type="submit" className="button-primary" disabled={busy || !commentText.trim()}><Send aria-hidden="true" /> {busy ? "Posting…" : "Post comment"}</button></div></form>
          </section>
          <section className="asset-detail-section"><div className="asset-section-heading"><h3><Activity aria-hidden="true" /> Activity</h3><span>{activity.length} event{activity.length === 1 ? "" : "s"}</span></div>
            {activity.length ? <ol className="asset-activity-list">{activity.map((item) => <li key={item.id}><span className="asset-activity-dot" /><div><p>{item.text}</p><small>{item.actor || "Workspace"} · {formatDate(item.created)}</small></div></li>)}</ol> : <EmptyState title="No activity yet" description="Uploads, reviews, and folder changes will be recorded here." />}
          </section>
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
          {message ? <p className="campaign-action-notice" role="status">{message}</p> : null}
        </div>
      </aside>
    </div>
  )
}
