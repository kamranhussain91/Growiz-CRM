"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Check, ChevronLeft, ChevronRight, ExternalLink, ImagePlus, LayoutGrid, List, MessageSquare, Pencil, Plus, Send, Trash2, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { uploadGrowizFile } from "./file-upload"
import { clientCan, clientRoleOf, isAdminRole, isTeamRole } from "./roles"
import "./leads.css"
import "./portal.css"

type PostFile = { id: string; name: string; type: string; size: number; version?: number }
type PostComment = { id: string; author: string; side: "client" | "agency"; text: string; created: number }
export type Post = {
  id: string; version: number; client: string; clientName: string; name: string
  data: { platform: string; format: string; publishDate: string; publishTime?: string; caption: string; hashtags?: string; notes?: string; status: string; link?: string; publishedOn?: string; approvedBy?: string; comments?: PostComment[]; attachments?: PostFile[]; activity?: Array<{ id: string; text: string; actor: string; created: number }> }
}
type ListResult = { posts: Post[]; platforms: string[]; formats: string[] }

const STATUS_CLASS: Record<string, string> = { Draft: "is-draft", "Waiting for approval": "is-waiting", "Changes requested": "is-changes", Approved: "is-approved", Published: "is-published" }
const PLATFORM_CLASS: Record<string, string> = { Facebook: "pf-facebook", Instagram: "pf-instagram", LinkedIn: "pf-linkedin", TikTok: "pf-tiktok", YouTube: "pf-youtube", X: "pf-x", "Google Business": "pf-google" }
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const pad = (value: number) => String(value).padStart(2, "0")
const monthKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
// Calendar dates are plain days: format them in UTC so a client's own time zone never shifts the day.
const monthTitle = (key: string) => { const [y, m] = key.split("-").map(Number); return new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1))) }
const dayTitle = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Intl.DateTimeFormat("en", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d))) }
const fileUrl = (post: Post, file: PostFile) => `/api/growiz/files?record=${encodeURIComponent(post.id)}&kind=post&file=${encodeURIComponent(file.id)}`
const clientStatus = (status: string) => status === "Approved" ? "Approved · scheduled" : status

export function ContentCalendarPage({ state }: { state: CrmState }) {
  const agency = isAdminRole(state.user.role) || isTeamRole(state.user.role)
  const canApprove = clientCan(state.user, "approve") && clientRoleOf(state.user) !== "viewer"
  const [data, setData] = useState<ListResult | null>(null)
  const [error, setError] = useState("")
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [client, setClient] = useState(() => { try { return localStorage.getItem("growiz-content-client") || "" } catch { return "" } })
  const [view, setView] = useState<"calendar" | "list">("calendar")
  const [statusFilter, setStatusFilter] = useState("")
  const [openId, setOpenId] = useState("")
  const [editing, setEditing] = useState<Post | "new" | null>(null)
  const [newDate, setNewDate] = useState("")
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])

  const load = useCallback(async () => {
    try { setData(await crmAction<ListResult>({ action: "postsList" })); setError("") }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The content calendar could not be loaded.") }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { try { localStorage.setItem("growiz-content-client", client) } catch { /* private mode */ } }, [client])

  const replace = (post: Post) => setData((current) => current ? { ...current, posts: current.posts.some((item) => item.id === post.id) ? current.posts.map((item) => item.id === post.id ? post : item) : [post, ...current.posts] } : current)
  const posts = useMemo(() => (data?.posts || []).filter((post) => (!client || post.client === client) && (!statusFilter || post.data.status === statusFilter)), [data, client, statusFilter])
  const monthPosts = posts.filter((post) => post.data.publishDate.startsWith(month))
  const open = data?.posts.find((post) => post.id === openId) || null
  const count = (status: string) => monthPosts.filter((post) => post.data.status === status).length

  const days = useMemo(() => {
    const [y, m] = month.split("-").map(Number)
    const first = new Date(y, m - 1, 1)
    const offset = (first.getDay() + 6) % 7
    const total = new Date(y, m, 0).getDate()
    const cells: Array<string | null> = Array.from({ length: offset }, () => null)
    for (let day = 1; day <= total; day++) cells.push(`${month}-${pad(day)}`)
    while (cells.length % 7) cells.push(null)
    return cells
  }, [month])
  const shift = (delta: number) => { const [y, m] = month.split("-").map(Number); setMonth(monthKey(new Date(y, m - 1 + delta, 1))) }

  if (error && !data) return <div className="portal-page"><PageHeader eyebrow="CONTENT" title="Content Calendar" /><EmptyState title="The calendar could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void load()}>Try again</button>} /></div>

  return <div className="portal-page content-page">
    <PageHeader eyebrow="CONTENT" title="Content Calendar" description={agency ? "Plan posts, send them to the client for approval and mark them published with the live link." : canApprove ? "Every post we plan for you. Approve it, or tell us what to change, before it goes live." : "Every post planned and published for your business."}
      actions={agency ? <button className="button-primary" type="button" onClick={() => { setNewDate(""); setEditing("new") }}><Plus aria-hidden="true" /> Plan a post</button> : null} />
    <div className="stat-grid portal-stat-row">
      <StatCard label={`Planned in ${monthTitle(month).split(" ")[0]}`} value={monthPosts.length} detail="All statuses" onClick={() => setStatusFilter("")} />
      <StatCard label="Waiting for approval" value={count("Waiting for approval")} detail={agency ? "With the client" : "Needs your review"} tone={count("Waiting for approval") && !agency ? "warning" : "default"} onClick={() => setStatusFilter("Waiting for approval")} />
      <StatCard label="Approved · scheduled" value={count("Approved")} detail="Ready to publish" onClick={() => setStatusFilter("Approved")} />
      <StatCard label="Published" value={count("Published")} detail="Live this month" tone="success" onClick={() => setStatusFilter("Published")} />
    </div>
    <section className="overview-panel content-panel">
      <div className="overview-panel-heading portal-toolbar">
        <div className="content-month-nav"><button className="icon-button" type="button" aria-label="Previous month" onClick={() => shift(-1)}><ChevronLeft aria-hidden="true" /></button><h2>{monthTitle(month)}</h2><button className="icon-button" type="button" aria-label="Next month" onClick={() => shift(1)}><ChevronRight aria-hidden="true" /></button><button className="inline-action" type="button" onClick={() => setMonth(monthKey(new Date()))}>Today</button></div>
        <div className="portal-toolbar-right">
          {agency && clients.length > 1 ? <select className="portal-select" aria-label="Client" value={client} onChange={(event) => setClient(event.target.value)}><option value="">All clients</option>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
          <select className="portal-select" aria-label="Status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{["Draft", "Waiting for approval", "Changes requested", "Approved", "Published"].filter((status) => agency || status !== "Draft").map((status) => <option key={status} value={status}>{clientStatus(status)}</option>)}</select>
          <div className="view-toggle" role="group" aria-label="Calendar view"><button type="button" aria-pressed={view === "calendar"} onClick={() => setView("calendar")}><LayoutGrid aria-hidden="true" /> Month</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden="true" /> List</button></div>
        </div>
      </div>
      {!data ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /><span /></div> : view === "calendar" ? <div className="content-grid" role="grid" aria-label={monthTitle(month)}>
        {WEEKDAYS.map((day) => <div key={day} className="content-weekday" role="columnheader">{day}</div>)}
        {days.map((day, index) => day ? <div key={day} role="gridcell" className={`content-day ${day === todayKey() ? "is-today" : ""}`}>
          <div className="content-day-head"><span>{Number(day.slice(8))}</span>{agency ? <button type="button" className="content-day-add" aria-label={`Plan a post on ${dayTitle(day)}`} onClick={() => { setNewDate(day); setEditing("new") }}><Plus aria-hidden="true" /></button> : null}</div>
          {posts.filter((post) => post.data.publishDate === day).sort((a, b) => String(a.data.publishTime || "").localeCompare(String(b.data.publishTime || ""))).map((post) => <button key={post.id} type="button" className={`content-chip ${STATUS_CLASS[post.data.status] || ""}`} onClick={() => setOpenId(post.id)} title={`${post.name} · ${post.data.status}`}>
            <i className={`pf-dot ${PLATFORM_CLASS[post.data.platform] || ""}`} aria-hidden="true" /><span>{post.data.publishTime ? `${post.data.publishTime} · ` : ""}{post.name}</span>
          </button>)}
        </div> : <div key={`empty-${index}`} className="content-day is-empty" aria-hidden="true" />)}
      </div> : monthPosts.length ? <ul className="content-list">{[...monthPosts].sort((a, b) => a.data.publishDate.localeCompare(b.data.publishDate)).map((post) => <li key={post.id}><button type="button" onClick={() => setOpenId(post.id)}>
        <span className="content-list-date"><b>{Number(post.data.publishDate.slice(8))}</b><small>{dayTitle(post.data.publishDate).split(" ")[0]}</small></span>
        <span className="request-main"><strong>{post.name}</strong><small>{agency && !client ? `${post.clientName} · ` : ""}<i className={`pf-dot ${PLATFORM_CLASS[post.data.platform] || ""}`} aria-hidden="true" /> {post.data.platform} · {post.data.format}{post.data.publishTime ? ` · ${post.data.publishTime}` : ""}</small></span>
        <span className={`post-status ${STATUS_CLASS[post.data.status] || ""}`}>{agency ? post.data.status : clientStatus(post.data.status)}</span>
      </button></li>)}</ul> : <EmptyState title="Nothing planned this month" description={agency ? "Plan a post to start this month's calendar." : "Posts appear here once the team sends them for your approval."} />}
    </section>
    {open ? <PostDrawer key={open.id} post={open} agency={agency} canApprove={canApprove} admin={isAdminRole(state.user.role)} onClose={() => setOpenId("")} onChange={replace} onEdit={() => { setEditing(open); setOpenId("") }} onDeleted={() => { setOpenId(""); void load() }} /> : null}
    {editing ? <PostDialog state={state} post={editing === "new" ? null : editing} defaultClient={client} defaultDate={newDate || (month === monthKey(new Date()) ? todayKey() : `${month}-01`)} platforms={data?.platforms || []} formats={data?.formats || []} onClose={() => setEditing(null)} onSaved={(post) => { replace(post); setEditing(null); setOpenId(post.id) }} /> : null}
  </div>
}

function PostDialog({ state, post, defaultClient, defaultDate, platforms, formats, onClose, onSaved }: { state: CrmState; post: Post | null; defaultClient: string; defaultDate: string; platforms: string[]; formats: string[]; onClose: () => void; onSaved: (post: Post) => void }) {
  const clients = state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name))
  const [form, setForm] = useState({ client: post?.client || defaultClient || (clients.length === 1 ? clients[0].id : ""), name: post?.name || "", platform: post?.data.platform || "Instagram", format: post?.data.format || "Image", publishDate: post?.data.publishDate || defaultDate, publishTime: post?.data.publishTime || "", caption: post?.data.caption || "", hashtags: post?.data.hashtags || "", notes: post?.data.notes || "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))
  async function save() {
    setBusy(true); setError("")
    try { const result = await crmAction<{ post: Post }>({ action: "postSave", ...(post ? { id: post.id, version: post.version } : {}), ...form }); showToast(post ? "Post updated." : "Post planned. Add the visuals, then send it for approval."); onSaved(result.post) }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The post could not be saved.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="post-dialog-title">
      <div className="lead-modal-head"><h2 id="post-dialog-title">{post ? "Edit post" : "Plan a post"}</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      {post && ["Approved", "Waiting for approval"].includes(post.data.status) ? <p className="lead-modal-note">Changing the caption, date or platform sends this post back to draft so the client approves the final version.</p> : null}
      <div className="lead-edit-grid">
        {!post ? <label>Client<select value={form.client} onChange={(event) => set("client", event.target.value)}><option value="">Choose a client</option>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : null}
        <label className={post ? "is-full" : ""}>Title<input maxLength={180} value={form.name} placeholder="e.g. Winter offer carousel" onChange={(event) => set("name", event.target.value)} /></label>
        <label>Platform<select value={form.platform} onChange={(event) => set("platform", event.target.value)}>{platforms.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Format<select value={form.format} onChange={(event) => set("format", event.target.value)}>{formats.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Publish date<input type="date" value={form.publishDate} onChange={(event) => set("publishDate", event.target.value)} /></label>
        <label>Time (optional)<input type="time" value={form.publishTime} onChange={(event) => set("publishTime", event.target.value)} /></label>
        <label className="is-full">Caption<textarea rows={6} maxLength={5000} value={form.caption} placeholder="The text that goes with the post" onChange={(event) => set("caption", event.target.value)} /></label>
        <label className="is-full">Hashtags<input maxLength={600} value={form.hashtags} placeholder="#solar #lahore" onChange={(event) => set("hashtags", event.target.value)} /></label>
        <label className="is-full">Notes for the team<textarea rows={2} maxLength={2000} value={form.notes} placeholder="Internal notes, references, sizes" onChange={(event) => set("notes", event.target.value)} /></label>
      </div>
      {error ? <p className="lead-modal-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || !form.name.trim() || (!post && !form.client)} onClick={() => void save()}>{busy ? "Saving…" : post ? "Save changes" : "Plan post"}</button></div>
    </div>
  </div>
}

function PostDrawer({ post, agency, canApprove, admin, onClose, onChange, onEdit, onDeleted }: { post: Post; agency: boolean; canApprove: boolean; admin: boolean; onClose: () => void; onChange: (post: Post) => void; onEdit: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState("")
  const [comment, setComment] = useState("")
  const [link, setLink] = useState(post.data.link || "")
  const [publishing, setPublishing] = useState(false)
  const [upload, setUpload] = useState<number | null>(null)
  const status = post.data.status
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey) }, [onClose])
  async function run(action: string, extra: Record<string, unknown> = {}, done?: string) {
    setBusy(action)
    try { const result = await crmAction<{ post: Post }>({ action, id: post.id, version: post.version, ...extra }); onChange(result.post); if (done) showToast(done); return true }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "That did not work. Try again."); return false }
    finally { setBusy("") }
  }
  async function addFiles(list: FileList | null) {
    if (!list?.length) return
    for (const file of Array.from(list)) {
      try { setUpload(0); await uploadGrowizFile(file, { target: "record", recordId: post.id, kind: "post", visibility: "client" }, (value) => setUpload(value)) }
      catch (reason) { showToast(reason instanceof Error ? reason.message : "Upload failed.") }
    }
    setUpload(null)
    try { const result = await crmAction<ListResult>({ action: "postsList", client: post.client }); const fresh = result.posts.find((item) => item.id === post.id); if (fresh) onChange(fresh) } catch { /* refresh on next open */ }
  }
  async function remove() {
    if (!await confirmAction({ title: `Delete "${post.name}"?`, message: "The post and its files are removed from the calendar.", confirmLabel: "Delete", tone: "danger" })) return
    try { await crmAction({ action: "postDelete", id: post.id }); showToast("Post deleted."); onDeleted() } catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not delete.") }
  }
  const files = post.data.attachments || []
  return <div className="portal-drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="portal-drawer" role="dialog" aria-modal="true" aria-labelledby="post-title">
      <header className="portal-drawer-head">
        <div><p className="page-eyebrow"><i className={`pf-dot ${PLATFORM_CLASS[post.data.platform] || ""}`} aria-hidden="true" /> {post.data.platform} · {post.data.format}{agency ? ` · ${post.clientName}` : ""}</p><h2 id="post-title">{post.name}</h2><p className="portal-drawer-sub">{dayTitle(post.data.publishDate)}{post.data.publishTime ? ` at ${post.data.publishTime}` : ""}</p></div>
        <button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button>
      </header>
      <div className="portal-drawer-body">
        <div className="post-status-line"><span className={`post-status ${STATUS_CLASS[status] || ""}`}>{agency ? status : clientStatus(status)}</span>{post.data.approvedBy && status !== "Draft" ? <small>Approved by {post.data.approvedBy}</small> : null}{status === "Published" && post.data.link ? <a href={post.data.link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden="true" /> View live post</a> : null}</div>
        {files.length ? <div className="post-media">{files.map((file) => file.type.startsWith("image/") ? <a key={file.id} href={fileUrl(post, file)} target="_blank" rel="noreferrer"><img src={fileUrl(post, file)} alt={file.name} loading="lazy" /></a> : file.type.startsWith("video/") ? <video key={file.id} src={fileUrl(post, file)} controls preload="metadata" /> : <a key={file.id} className="post-file" href={fileUrl(post, file)} target="_blank" rel="noreferrer">{file.name}</a>)}</div> : <div className="post-media-empty">{agency ? "No visuals yet. Add the image or video for this post." : "Visuals will appear here."}</div>}
        {agency && status !== "Published" ? <label className="button-secondary attach-control post-upload"><ImagePlus aria-hidden="true" /> {upload !== null ? `Uploading ${Math.round(upload)}%` : "Add images or video"}<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,application/pdf" disabled={upload !== null} onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = "" }} /></label> : null}
        <section className="post-caption"><h3>Caption</h3><p>{post.data.caption || <em>No caption yet.</em>}</p>{post.data.hashtags ? <p className="post-hashtags">{post.data.hashtags}</p> : null}</section>
        {agency && post.data.notes ? <section className="post-caption"><h3>Team notes</h3><p>{post.data.notes}</p></section> : null}

        {canApprove && status === "Waiting for approval" ? <section className="post-decision">
          <h3>Your decision</h3>
          <textarea rows={3} maxLength={2000} value={comment} placeholder="Optional for approval. Required if you want changes: say exactly what to change." onChange={(event) => setComment(event.target.value)} />
          <div><button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("postReview", { decision: "changes", comment }, "Sent to the team.").then((ok) => ok && setComment(""))}>Request changes</button><button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void run("postReview", { decision: "approve", comment }, "Approved. Thank you!").then((ok) => ok && setComment(""))}><Check aria-hidden="true" /> Approve</button></div>
        </section> : null}

        {agency && publishing ? <section className="post-decision">
          <h3>Mark as published</h3>
          <input type="url" value={link} placeholder="https://www.instagram.com/p/…" onChange={(event) => setLink(event.target.value)} />
          <div><button className="button-secondary" type="button" onClick={() => setPublishing(false)}>Cancel</button><button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void run("postPublish", { link }, "Marked as published.").then((ok) => ok && setPublishing(false))}>Save</button></div>
        </section> : null}

        <section className="post-comments"><h3><MessageSquare aria-hidden="true" /> Comments</h3>
          {(post.data.comments || []).length ? <ul>{(post.data.comments || []).map((item) => <li key={item.id} className={item.side === "client" ? "is-client" : ""}><strong>{item.author}</strong><span>{item.text}</span><small>{new Date(item.created).toLocaleString()}</small></li>)}</ul> : <p className="portal-muted">No comments yet.</p>}
          {(agency || (canApprove && status !== "Draft")) ? <form onSubmit={(event) => { event.preventDefault(); if (comment.trim() && !(canApprove && status === "Waiting for approval")) void run("postComment", { text: comment }).then((ok) => ok && setComment("")) }}>
            {!(canApprove && status === "Waiting for approval") ? <><input value={comment} maxLength={2000} placeholder="Write a comment" onChange={(event) => setComment(event.target.value)} /><button className="button-secondary" type="submit" disabled={!comment.trim() || Boolean(busy)}>Send</button></> : null}
          </form> : null}
        </section>
      </div>
      {agency ? <footer className="portal-drawer-foot">
        {status !== "Published" ? <button className="button-secondary" type="button" onClick={onEdit}><Pencil aria-hidden="true" /> Edit</button> : null}
        {(status !== "Published" || admin) ? <button className="finance-danger-button" type="button" onClick={() => void remove()}><Trash2 aria-hidden="true" /> Delete</button> : null}
        <span className="portal-foot-spacer" />
        {["Draft", "Changes requested"].includes(status) ? <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void run("postSubmit", {}, "Sent to the client for approval.")}><Send aria-hidden="true" /> Send for approval</button> : null}
        {status === "Approved" && !publishing ? <button className="button-primary" type="button" onClick={() => setPublishing(true)}><Check aria-hidden="true" /> Mark published</button> : null}
        {status === "Published" ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("postUnpublish", {}, "Moved back to approved.")}>Undo published</button> : null}
      </footer> : null}
    </aside>
  </div>
}
