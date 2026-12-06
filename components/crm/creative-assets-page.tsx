"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Image from "next/image"
import { RecordPager } from "./record-pager"
import type { FormEvent } from "react"
import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, FileText, Folder, FolderPlus, Image as ImageIcon, Link2, List, Download, Search, Trash2, Upload, Video, X } from "lucide-react"
import { crmAction, refreshCrm, type CrmActionResult } from "./client-api"
import { AssetDetailDrawer, assetFileHref, assetFiles, validateAssetFile, uploadAssetFile } from "./asset-detail-drawer"
import { CrmRecord, CrmState, recordText } from "./types"
import { EmptyState, PageHeader, StatusBadge } from "./design-system"

type CreativeAssetsPageProps = {
  state: CrmState
  onEdit: (record: CrmRecord) => void
  clientFilterId?: string
}
type FolderEntry = { name: string; kind: "asset" | "creative" | "campaign" | "social" | "video" | "document" | "custom"; description: string }
type LocalPreview = { url: string; name: string; type: string; size?: number; uploader: string; uploadedAt: number }

const defaultFolders: FolderEntry[] = [
  { name: "Business Assets", kind: "asset", description: "Logo, brand guide, fonts, and documents" },
  { name: "Creatives", kind: "creative", description: "Images, videos, and ad designs" },
  { name: "Campaign Creatives", kind: "campaign", description: "Creative files grouped by campaign" },
  { name: "Social Posts", kind: "social", description: "Approved posts and social content" },
  { name: "Videos", kind: "video", description: "Video assets and edits" },
  { name: "Documents", kind: "document", description: "Briefs, PDFs, and reference files" },
]
const assetStatuses = ["Draft", "In review", "Approved", "Changes requested", "Active", "Archived"]
const tabs = ["All", "Creatives", "Business assets", "Pending approval"] as const

type AssetTab = (typeof tabs)[number]

function clientInitials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "C"
}

function cleanName(value: string) {
  return value.replace(/\.[^.]+$/, "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 180) || "Untitled file"
}

function safeHttps(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.toString() : ""
  } catch {
    return ""
  }
}

function displayDate(value?: number | string) {
  const date = typeof value === "number" ? new Date(value) : value ? new Date(`${value.slice(0, 10)}T12:00:00`) : null
  return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(date) : "No updates yet"
}

function updatedAt(record: CrmRecord) {
  const activity = Array.isArray(record.data.activity) ? record.data.activity as Array<{ created?: number }> : []
  const files = assetFiles(record)
  const latestFile = Math.max(0, ...files.map((file) => file.uploadedAt || 0))
  const latestActivity = Math.max(0, ...activity.map((item) => item.created || 0))
  const updated = typeof record.data.updatedAt === "number" ? record.data.updatedAt : 0
  return Math.max(latestFile, latestActivity, updated)
}

function latestFile(record: CrmRecord) {
  return [...assetFiles(record)].sort((a, b) => (a.version || a.uploadedAt || 0) - (b.version || b.uploadedAt || 0)).at(-1) || null
}

function isVideoRecord(record: CrmRecord) {
  const file = latestFile(record)
  return Boolean(file?.type.startsWith("video/") || /\.(mp4|webm|mov)(?:$|\?)/i.test(recordText(record, "url")))
}

function effectiveFolder(record: CrmRecord) {
  const custom = recordText(record, "folder")
  if (custom) return custom
  if (record.kind === "asset") {
    const type = latestFile(record)?.type || ""
    return type === "application/pdf" || type === "text/plain" ? "Documents" : "Business Assets"
  }
  if (recordText(record, "campaign")) return "Campaign Creatives"
  if (isVideoRecord(record)) return "Videos"
  return "Creatives"
}

function matchesTab(record: CrmRecord, tab: AssetTab) {
  const status = recordText(record, "status").toLowerCase()
  if (tab === "Creatives") return record.kind === "creative"
  if (tab === "Business assets") return record.kind === "asset"
  if (tab === "Pending approval") return ["in review", "changes requested"].includes(status)
  return true
}

function matchesFolder(record: CrmRecord, folder: FolderEntry) {
  if (folder.kind === "campaign") return record.kind === "creative" && Boolean(recordText(record, "campaign"))
  if (folder.kind === "asset") return effectiveFolder(record) === "Business Assets"
  if (folder.kind === "creative") return record.kind === "creative" && effectiveFolder(record) === "Creatives"
  if (folder.kind === "video") return effectiveFolder(record) === "Videos"
  if (folder.kind === "document") return effectiveFolder(record) === "Documents"
  if (folder.kind === "social") return effectiveFolder(record) === "Social Posts"
  return effectiveFolder(record) === folder.name
}

function mimeLabel(record: CrmRecord) {
  const file = latestFile(record)
  if (file?.type) return file.type.startsWith("image/") ? file.type.split("/")[1].toUpperCase() : file.type.startsWith("video/") ? file.type.split("/")[1].toUpperCase() : file.type === "application/pdf" ? "PDF" : file.type === "text/plain" ? "TXT" : file.type
  const external = safeHttps(recordText(record, "url"))
  const externalType = external.match(/\.(jpg|jpeg|png|webp|gif|mp4|webm|pdf|txt)(?:$|[?#])/i)?.[1]
  return externalType ? externalType.toUpperCase() : external ? "HTTPS link" : record.kind === "creative" ? "Creative" : "Business asset"
}

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function Thumbnail({ record, mockPreview }: { record: CrmRecord; mockPreview?: LocalPreview }) {
  const file = latestFile(record)
  const url = mockPreview?.url || (file ? assetFileHref(record, file) : safeHttps(recordText(record, "url")))
  const type = mockPreview?.type || file?.type || ""
  if (url && type.startsWith("video/")) {
    const poster = safeHttps(recordText(record, "poster"))
    return poster ? <img src={poster} alt="" loading="lazy" decoding="async" /> : <span className="asset-video-poster"><Video aria-hidden="true" /></span>
  }
  if (url && (type.startsWith("image/") || (!type && /\.(png|jpe?g|webp|gif)(?:$|\?)/i.test(url)))) return url.startsWith("/growiz/") ? <Image src={url} fill sizes="(max-width: 700px) 100vw, 300px" alt="" /> : <img src={url} alt="" loading="lazy" decoding="async" />
  if (type === "application/pdf") return <span className="asset-thumbnail-icon"><FileText aria-hidden="true" /></span>
  if (safeHttps(recordText(record, "url"))) return <span className="asset-thumbnail-icon"><Link2 aria-hidden="true" /></span>
  if (isVideoRecord(record)) return <span className="asset-thumbnail-icon"><Video aria-hidden="true" /></span>
  return <span className="asset-thumbnail-icon">{record.kind === "creative" ? <ImageIcon aria-hidden="true" /> : <BriefcaseBusiness aria-hidden="true" />}</span>
}

function getLocalPreview(recordId: string, previews: Record<string, LocalPreview>, record?: CrmRecord) {
  if (previews[recordId]) return previews[recordId]
  const candidate = String(record?.data.previewImage || (recordId === "creative-northstar" ? "/growiz/northstar-wellness-dropper.png" : ""))
  const demoImage = typeof window !== "undefined" && window.GROWIZ_DEMO_MODE && candidate.startsWith("/growiz/") && !candidate.split("/").includes("..") ? candidate : ""
  return demoImage ? { url: demoImage, name: record?.name || "Demo creative", type: "image/png", uploader: "Demo preview", uploadedAt: 0 } : undefined
}

export function CreativeAssetsPage({ state, onEdit, clientFilterId = "" }: CreativeAssetsPageProps) {
  const isClient = state.user.role === "client"
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const isTeam = state.user.role === "team"
  const canUpload = isAdmin || isTeam
  const canManage = isAdmin || isTeam
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [selectedClientId, setSelectedClientId] = useState(clientFilterId || (isClient ? state.user.client || "" : ""))
  const [folderName, setFolderName] = useState("")
  const [campaignFolderId, setCampaignFolderId] = useState("")
  const [activeTab, setActiveTab] = useState<AssetTab>("All")
  const [view, setView] = useState<"grid" | "list">("grid")
  const [selectedRecordId, setSelectedRecordId] = useState("")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [moveFolder, setMoveFolder] = useState("")
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [newFolderOpen, setNewFolderOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{ type: "files"; ids: string[] } | { type: "folder"; names: string[] } | null>(null)
  const [selectedFolderNames, setSelectedFolderNames] = useState<string[]>([])
  const [newFolderName, setNewFolderName] = useState("")
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkKind, setLinkKind] = useState<"creative" | "asset">("creative")
  const [linkName, setLinkName] = useState("")
  const [linkUrl, setLinkUrl] = useState("")
  const [linkCampaignId, setLinkCampaignId] = useState("")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [uploadName, setUploadName] = useState("")
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [mockPreviews, setMockPreviews] = useState<Record<string, LocalPreview>>({})
  const uploadInput = useRef<HTMLInputElement>(null)
  const currentClient = state.records.find((record) => record.id === selectedClientId && record.kind === "client") || null
  const clientRecords = state.records.filter((record) => record.client === selectedClientId && ["creative", "asset"].includes(record.kind))
  const clientRecordIdsKey = clientRecords.map((record) => record.id).join("|")
  const campaigns = state.records.filter((record) => record.kind === "campaign" && record.client === selectedClientId)
  const assignedClientIds = new Set((state.assignments || []).filter((assignment) => assignment.member_email === state.user.email).map((assignment) => assignment.client_id))
  const allClients = state.records.filter((record) => record.kind === "client")
  const visibleClients = useMemo(() => allClients.filter((client) => {
    if (isClient && client.id !== state.user.client) return false
    if (isTeam && !assignedClientIds.has(client.id)) return false
    const text = `${client.name} ${recordText(client, "contact")} ${recordText(client, "email")}`.toLowerCase()
    return text.includes(query.trim().toLowerCase()) && (!status || recordText(client, "status") === status)
  }), [allClients, assignedClientIds, isClient, isTeam, query, state.user.client, status])
  const selectedCampaign = campaigns.find((campaign) => campaign.id === campaignFolderId) || null
  const selectedFolder = defaultFolders.find((folder) => folder.name === folderName) || { name: folderName, kind: "custom" as const, description: "Custom client folder" }
  const customFolders = Array.isArray(currentClient?.data.assetFolders) ? (currentClient.data.assetFolders as string[]).filter((name) => typeof name === "string") : []
  const hiddenFolderNames = Array.isArray(currentClient?.data.hiddenFolders) ? (currentClient.data.hiddenFolders as string[]).filter((name) => typeof name === "string").map((name) => name.toLowerCase()) : []
  const folderEntries = [...defaultFolders.filter((folder) => !hiddenFolderNames.includes(folder.name.toLowerCase()) || clientRecords.some((record) => matchesFolder(record, folder))), ...customFolders.filter((name) => !defaultFolders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())).map((name) => ({ name, kind: "custom" as const, description: "Custom client folder" }))]
  const filteredRecords = clientRecords.filter((record) => matchesTab(record, activeTab))
  const currentFolderRecords = filteredRecords.filter((record) => matchesFolder(record, selectedFolder) && (!campaignFolderId || recordText(record, "campaign") === campaignFolderId))
  const selectedRecord = clientRecords.find((record) => record.id === selectedRecordId) || null
  const pendingCount = clientRecords.filter((record) => ["in review", "changes requested"].includes(recordText(record, "status").toLowerCase())).length
  const statusOptions = Array.from(new Set(allClients.map((client) => recordText(client, "status")).filter(Boolean))).sort()
  const detailUrl = (record: CrmRecord) => {
    const file = latestFile(record)
    return file ? assetFileHref(record, file) : safeHttps(recordText(record, "url"))
  }

  useEffect(() => {
    if (clientFilterId) {
      setSelectedClientId(clientFilterId)
      setFolderName("")
      setCampaignFolderId("")
    }
  }, [clientFilterId])

  useEffect(() => {
    const visibleIds = new Set(clientRecordIdsKey ? clientRecordIdsKey.split("|") : [])
    setSelectedIds((current) => {
      const next = current.filter((id) => visibleIds.has(id))
      return next.length === current.length ? current : next
    })
  }, [clientRecordIdsKey])

  function openClient(client: CrmRecord) {
    setSelectedClientId(client.id)
    setFolderName("")
    setCampaignFolderId("")
    setActiveTab("All")
    setSelectedIds([])
    setError("")
  }

  function goToClientCards() {
    if (isClient) return
    setSelectedClientId("")
    setFolderName("")
    setCampaignFolderId("")
    setSelectedIds([])
  }

  function openFolder(folder: FolderEntry) {
    setFolderName(folder.name)
    setCampaignFolderId("")
    setSelectedIds([])
    setError("")
  }

  function backToFolders() {
    setFolderName("")
    setCampaignFolderId("")
    setSelectedIds([])
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentClient || !newFolderName.trim()) return
    setBusy(true)
    setError("")
    setMessage("")
    try {
      await crmAction({ action: "assetFolder", id: currentClient.id, version: currentClient.version, name: newFolderName.trim() })
      await refreshCrm()
      setFolderName(newFolderName.trim())
      setNewFolderName("")
      setNewFolderOpen(false)
      setMessage("Folder created.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The folder could not be created.")
    } finally {
      setBusy(false)
    }
  }

  function chooseUploadKind() {
    if (activeTab === "Business assets" || folderName === "Business Assets" || folderName === "Documents") return "asset"
    return "creative"
  }

  async function uploadFiles(files: FileList | null) {
    if (!files?.length || !currentClient) return
    setBusy(true)
    setError("")
    setMessage("")
    const kind = chooseUploadKind()
    const folder = folderName || (kind === "asset" ? "Business Assets" : "Creatives")
    let usedMockFallback = false
    try {
      for (const file of Array.from(files)) {
        const validationError = validateAssetFile(file)
        if (validationError) throw new Error(`${file.name}: ${validationError}`)
        setUploadName(file.name)
        setProgress(0)
        const data = { status: "Draft", folder, ...(campaignFolderId ? { campaign: campaignFolderId } : {}) }
        const created = await crmAction({ kind, name: cleanName(file.name), client: currentClient.id, assignee: "", data })
        if (!created.id) throw new Error("The new file record could not be identified.")
        const newRecord: CrmRecord = { id: created.id, kind, name: cleanName(file.name), client: currentClient.id, assignee: "", version: 1, data }
        try {
          await uploadAssetFile(newRecord, file, "version", setProgress)
        } catch (cause) {
          if (!window.GROWIZ_DEMO_MODE) throw cause
          usedMockFallback = true
          const url = URL.createObjectURL(file)
          setMockPreviews((current) => ({ ...current, [created.id as string]: { url, name: file.name, type: file.type, size: file.size, uploader: state.user.display_name || state.user.email, uploadedAt: Date.now() } }))
          setMessage("Storage is unavailable; the in-session demo preview is not persisted.")
        }
      }
      await refreshCrm()
      if (!usedMockFallback) setMessage("File upload complete.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be uploaded.")
      await refreshCrm().catch(() => undefined)
    } finally {
      setBusy(false)
      setProgress(0)
      setUploadName("")
      if (uploadInput.current) uploadInput.current.value = ""
    }
  }

  async function saveExternalLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!currentClient) return
    const url = safeHttps(linkUrl.trim())
    if (!url) { setError("Enter a valid HTTPS URL."); return }
    if (!linkName.trim()) { setError("Enter a file name."); return }
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const folder = folderName || (linkKind === "asset" ? "Business Assets" : "Creatives")
      await crmAction({ kind: linkKind, name: linkName.trim(), client: currentClient.id, assignee: "", data: { status: linkKind === "asset" ? "Active" : "Draft", url, folder, ...(linkCampaignId ? { campaign: linkCampaignId } : {}), notes: "" } })
      await refreshCrm()
      setLinkOpen(false)
      setLinkName("")
      setLinkUrl("")
      setLinkCampaignId("")
      setMessage("HTTPS link added.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The link could not be added.")
    } finally {
      setBusy(false)
    }
  }

  async function moveSelected() {
    if (!moveFolder || !selectedIds.length) return
    setBusy(true)
    setError("")
    setMessage("")
    try {
      for (const id of selectedIds) {
        const record = clientRecords.find((item) => item.id === id)
        if (record) await crmAction({ action: "moveAsset", id: record.id, version: record.version, folder: moveFolder })
      }
      await refreshCrm()
      setSelectedIds([])
      setMessage(`Moved selected items to ${moveFolder}.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The selected items could not be moved.")
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setBusy(true)
    setError("")
    setMessage("")
    try {
      if (deleteTarget.type === "files") {
        const result = await crmAction<CrmActionResult & { deleted?: number; filesNotRemoved?: number }>({ action: "deleteAssets", ids: deleteTarget.ids })
        setSelectedIds((current) => current.filter((id) => !deleteTarget.ids.includes(id)))
        setSelectedRecordId("")
        setMessage(`Deleted ${result.deleted ?? deleteTarget.ids.length} item${(result.deleted ?? deleteTarget.ids.length) === 1 ? "" : "s"} permanently.${result.filesNotRemoved ? " Some stored files could not be removed from storage and will need cleanup." : ""}`)
      } else if (currentClient) {
        const result = await crmAction<CrmActionResult & { deleted?: number; filesNotRemoved?: number }>({ action: "deleteAssetFolder", id: currentClient.id, version: currentClient.version, names: deleteTarget.names })
        setSelectedIds([])
        setFolderName("")
        setCampaignFolderId("")
        setSelectedFolderNames([])
        setMessage(`${deleteTarget.names.length} folder${deleteTarget.names.length === 1 ? "" : "s"} and ${result.deleted ?? 0} item${result.deleted === 1 ? "" : "s"} deleted permanently.`)
      }
      setDeleteTarget(null)
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The delete could not be completed.")
      setDeleteTarget(null)
    } finally {
      setBusy(false)
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  function selectAllVisible() {
    const visible = currentFolderRecords.map((record) => record.id)
    setSelectedIds((current) => visible.every((id) => current.includes(id)) ? current.filter((id) => !visible.includes(id)) : Array.from(new Set([...current, ...visible])))
  }

  function folderCount(folder: FolderEntry) {
    return filteredRecords.filter((record) => matchesFolder(record, folder)).length
  }

  function openCampaignFolder(campaign: CrmRecord) {
    setCampaignFolderId(campaign.id)
    setSelectedIds([])
  }

  const folderCards = folderEntries.filter((folder) => activeTab === "All" || folderCount(folder) > 0 || (activeTab === "Pending approval" && folder.name === "Campaign Creatives"))
  const inCampaignSubfolders = folderName === "Campaign Creatives" && !campaignFolderId
  const levelOne = !currentClient
  const levelThree = Boolean(folderName && !inCampaignSubfolders)
  const lastUpdatedForClient = (client: CrmRecord) => {
    const records = state.records.filter((record) => record.client === client.id)
    const latest = Math.max(0, ...records.map(updatedAt))
    return latest ? displayDate(latest) : recordText(client, "date") ? displayDate(recordText(client, "date")) : "No updates yet"
  }
  const headingActions = !levelOne && currentClient ? <div className="assets-header-actions">
    {canUpload ? <>
      <input ref={uploadInput} className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,application/pdf,text/plain" onChange={(event) => void uploadFiles(event.currentTarget.files)} />
      <button className="button-secondary" type="button" disabled={busy} onClick={() => uploadInput.current?.click()}><Upload aria-hidden="true" /> Upload</button>
      <button className="button-secondary" type="button" onClick={() => { setError(""); setLinkOpen(true) }}><Link2 aria-hidden="true" /> Add HTTPS link</button>
      <button className="button-secondary" type="button" onClick={() => { setError(""); setNewFolderOpen(true) }}><FolderPlus aria-hidden="true" /> New folder</button>
    </> : null}
    <div className="view-toggle" role="group" aria-label="Asset library view"><button type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}>Grid</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden="true" /> List</button></div>
  </div> : undefined

  return (
    <div className="overview-page workflow-page creative-assets-page">
      <PageHeader eyebrow="GROWIZ MEDIA / DELIVERY" title="Creatives & Assets" description="Keep every client’s brand files and campaign-ready creative in one reviewable library." actions={headingActions} />
      {!levelOne && currentClient ? <nav className="asset-breadcrumbs" aria-label="Asset library breadcrumb">
        {!isClient ? <button type="button" onClick={goToClientCards}>Creatives & Assets</button> : <span>Creatives & Assets</span>}
        <span aria-hidden="true">/</span>
        <button type="button" onClick={backToFolders}>{currentClient.name}</button>
        {folderName ? <><span aria-hidden="true">/</span><button type="button" onClick={() => { setCampaignFolderId(""); if (folderName === "Campaign Creatives") setFolderName("") }}>{folderName}</button></> : null}
        {selectedCampaign ? <><span aria-hidden="true">/</span><strong>{selectedCampaign.name}</strong></> : null}
      </nav> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {message ? <p className="asset-status-message" role="status">{message}</p> : null}
      {busy && uploadName ? <div className="asset-global-upload-progress"><div><span>Uploading {uploadName}</span><strong>{progress}%</strong></div><span className="asset-upload-progress" role="progressbar" aria-label={`Upload progress for ${uploadName}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></span></div> : null}
      {levelOne ? <section className="overview-panel asset-client-panel">
        <div className="overview-panel-heading"><div><h2>Client libraries</h2><p>{isTeam ? "Assigned clients only" : "Browse client creative and business files"}</p></div><span className="asset-client-count">{visibleClients.length} client{visibleClients.length === 1 ? "" : "s"}</span></div>
        <div className="asset-client-filters">
          <label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search asset clients</span><input type="search" aria-label="Search clients" placeholder="Search clients and contacts" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <label className="filter-select"><span className="sr-only">Filter clients by status</span><select aria-label="Filter clients by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{statusOptions.map((value) => <option key={value}>{value}</option>)}</select></label>
        </div>
        {visibleClients.length ? <div className="asset-client-grid">{visibleClients.map((client) => {
          const items = state.records.filter((record) => record.client === client.id && ["creative", "asset"].includes(record.kind))
          const pending = items.filter((record) => ["in review", "changes requested"].includes(recordText(record, "status").toLowerCase())).length
          return <button className="asset-client-card" key={client.id} type="button" onClick={() => openClient(client)}>
            <span className="asset-client-card-top"><span className="asset-client-avatar">{clientInitials(client.name)}</span><StatusBadge status={recordText(client, "status") || "Active"} /></span>
            <strong>{client.name}</strong><span className="asset-client-contact">{recordText(client, "contact") || recordText(client, "email") || "Client workspace"}</span>
            <span className="asset-client-counts"><span><strong>{items.filter((item) => item.kind === "creative").length}</strong> Creatives</span><span><strong>{items.filter((item) => item.kind === "asset").length}</strong> Assets</span></span>
            <span className="asset-client-card-footer"><span className={pending ? "has-pending" : ""}>{pending} pending approval{pending === 1 ? "" : "s"}</span><small>Updated {lastUpdatedForClient(client)}</small></span>
          </button>
        })}</div> : <EmptyState title={isTeam ? "No assigned client libraries" : "No client libraries found"} description={isTeam ? "A client will appear here after an administrator assigns your team account." : "Try another search or status filter."} />}
      </section> : null}
      {!levelOne && currentClient ? <>
        <div className="asset-library-tabs" role="tablist" aria-label="Filter client library">
          {tabs.map((name) => <button key={name} type="button" role="tab" aria-selected={activeTab === name} onClick={() => setActiveTab(name)}>{name}{name === "Pending approval" ? <span>{pendingCount}</span> : null}</button>)}
        </div>
        {!folderName ? <section className="overview-panel asset-folder-panel">
          <div className="overview-panel-heading"><div><h2>{currentClient.name} folders</h2><p>Choose a folder to browse files, links, and reviews.</p></div><div className="asset-selection-actions">{isAdmin && selectedFolderNames.length ? <><span>{selectedFolderNames.length} selected</span><button className="button-secondary asset-danger-button" type="button" disabled={busy} onClick={() => setDeleteTarget({ type: "folder", names: selectedFolderNames })}><Trash2 aria-hidden="true" /> Delete</button></> : null}<span className="asset-client-count">{clientRecords.length} items</span></div></div>
          {folderCards.length ? <div className={`asset-folder-grid ${view === "list" ? "is-list" : ""}`}>{folderCards.map((folder) => {
            const count = folderCount(folder)
            const Icon = folder.kind === "asset" ? BriefcaseBusiness : folder.kind === "campaign" || folder.kind === "custom" ? Folder : folder.kind === "document" ? FileText : folder.kind === "video" ? Video : ImageIcon
            return <div className={`asset-folder-wrap ${selectedFolderNames.includes(folder.name) ? "is-selected" : ""}`} key={folder.name}>{isAdmin ? <label className="asset-folder-select"><input type="checkbox" checked={selectedFolderNames.includes(folder.name)} onChange={() => setSelectedFolderNames((current) => current.includes(folder.name) ? current.filter((item) => item !== folder.name) : [...current, folder.name])} aria-label={`Select folder ${folder.name}`} /></label> : null}<button className="asset-folder-card" type="button" onClick={() => openFolder(folder)}><span className="asset-folder-icon"><Icon aria-hidden="true" /></span><span className="asset-folder-copy"><strong>{folder.name}</strong><small>{folder.description}</small></span><span className="asset-folder-item-count">{count} item{count === 1 ? "" : "s"}</span></button></div>
          })}</div> : <EmptyState title="No folders match this tab" description="Switch to All or adjust the selected library filter." />}
        </section> : null}
        {inCampaignSubfolders ? <section className="overview-panel asset-folder-panel">
          <div className="asset-subfolder-heading"><button className="button-secondary" type="button" onClick={backToFolders}><ArrowLeft aria-hidden="true" /> All folders</button><div><h2>Campaign Creatives</h2><p>Each campaign has its own creative folder.</p></div></div>
          {campaigns.length ? <div className={`asset-folder-grid ${view === "list" ? "is-list" : ""}`}>{campaigns.map((campaign) => {
            const count = clientRecords.filter((record) => record.kind === "creative" && recordText(record, "campaign") === campaign.id).length
            return <button className="asset-folder-card" key={campaign.id} type="button" onClick={() => openCampaignFolder(campaign)}><span className="asset-folder-icon"><Folder aria-hidden="true" /></span><span className="asset-folder-copy"><strong>{campaign.name}</strong><small>{recordText(campaign, "platform") || "Campaign"} · Campaign creatives</small></span><span className="asset-folder-item-count">{count} item{count === 1 ? "" : "s"}</span></button>
          })}</div> : <EmptyState title="No campaigns yet" description="Campaign-specific creatives will be grouped here." />}
        </section> : null}
        {levelThree ? <section className="overview-panel asset-items-panel">
          <div className="overview-panel-heading"><div><h2>{selectedCampaign?.name || folderName}</h2><p>{currentFolderRecords.length} item{currentFolderRecords.length === 1 ? "" : "s"} in this folder{selectedCampaign ? ` · ${recordText(selectedCampaign, "platform") || "Campaign"}` : ""}</p></div><div className="asset-selection-actions">
            {canManage && selectedIds.length ? <>
              <span>{selectedIds.length} selected</span>
              <label className="filter-select"><span className="sr-only">Destination folder</span><select aria-label="Move selected items to folder" value={moveFolder} onChange={(event) => setMoveFolder(event.target.value)}><option value="">Move to…</option>{folderEntries.filter((folder) => folder.name !== folderName).map((folder) => <option key={folder.name} value={folder.name}>{folder.name}</option>)}</select></label>
              <button className="button-secondary" type="button" disabled={busy || !moveFolder} onClick={() => void moveSelected()}>Move</button>
              <button className="button-secondary" type="button" disabled={busy} onClick={() => setDownloadOpen((value) => !value)}>Download</button>
              {isAdmin ? <button className="button-secondary asset-danger-button" type="button" disabled={busy} onClick={() => setDeleteTarget({ type: "files", ids: selectedIds })}><Trash2 aria-hidden="true" /> Delete</button> : null}
            </> : null}
            {isAdmin && !selectedCampaign ? <button className="button-secondary asset-danger-button" type="button" disabled={busy} onClick={() => setDeleteTarget({ type: "folder", names: [folderName] })}><Trash2 aria-hidden="true" /> Delete folder</button> : null}
          </div></div>
          <div className="asset-items-toolbar"><label className="asset-select-all"><input type="checkbox" checked={currentFolderRecords.length > 0 && currentFolderRecords.every((record) => selectedIds.includes(record.id))} onChange={selectAllVisible} aria-label="Select all files in folder" /> Select all</label><span>File name · type · size · version · status · uploader · date · campaign</span></div>
          {downloadOpen && selectedIds.length ? <div className="asset-download-menu" role="region" aria-label="Selected download links"><div><strong>Download selected files</strong><button type="button" aria-label="Close download list" onClick={() => setDownloadOpen(false)}><X aria-hidden="true" /></button></div>{clientRecords.filter((record) => selectedIds.includes(record.id)).map((record) => { const url = detailUrl(record); return url ? <a key={record.id} href={url} download={latestFile(record)?.name || record.name} target={safeHttps(recordText(record, "url")) ? "_blank" : undefined} rel={safeHttps(recordText(record, "url")) ? "noopener noreferrer" : undefined}><span className="asset-download-name">{record.name}</span><span className="button-primary asset-download-button"><Download aria-hidden="true" /> Download</span></a> : <span key={record.id}>{record.name} · no file attached</span> })}</div> : null}
          {currentFolderRecords.length ? <RecordPager key={`${currentClient.id}:${folderName}:${campaignFolderId}:${activeTab}`} records={currentFolderRecords}>{(page) => <div className={`asset-item-grid ${view === "list" ? "is-list" : ""}`}>{page.map((record) => {
            const file = latestFile(record)
            const campaign = campaigns.find((item) => item.id === recordText(record, "campaign"))
            const preview = getLocalPreview(record.id, mockPreviews, record)
            const size = preview?.size ?? file?.size
            const versionCount = assetFiles(record).filter((item) => item.version).length || assetFiles(record).length + (safeHttps(recordText(record, "url")) ? 1 : 0)
            return <article className={`asset-item-card ${selectedIds.includes(record.id) ? "is-selected" : ""}`} key={record.id}>
              <label className="asset-item-select"><input type="checkbox" checked={selectedIds.includes(record.id)} onChange={() => toggleSelected(record.id)} aria-label={`Select ${record.name}`} /></label>
              <button className="asset-item-open" type="button" onClick={() => setSelectedRecordId(record.id)} aria-label={`Open ${record.name} details`}><span className="asset-item-thumbnail"><Thumbnail record={record} mockPreview={preview} /></span><span className="asset-item-name"><strong>{record.name}</strong><small>{mimeLabel(record)}{size !== undefined ? ` · ${humanSize(size)}` : ""} · v{versionCount || 1}</small></span><span className="asset-item-status"><StatusBadge status={recordText(record, "status") || "Draft"} /></span><span className="asset-item-meta"><span>{preview?.uploader || file?.uploader || record.workerName || record.assignee || "Workspace"}</span><span>{displayDate(preview?.uploadedAt || file?.uploadedAt || updatedAt(record) || recordText(record, "date"))}</span><span>{campaign?.name || "No campaign"}</span></span></button>
              <div className="asset-item-download">{detailUrl(record) ? <a href={detailUrl(record)} download={file?.name || record.name} target={safeHttps(recordText(record, "url")) ? "_blank" : undefined} rel={safeHttps(recordText(record, "url")) ? "noopener noreferrer" : undefined} aria-label={`Download ${record.name}`}><ArrowUpRight aria-hidden="true" /></a> : null}</div>
            </article>
          })}</div>}</RecordPager> : <EmptyState title="This folder is empty" description="Upload a file, add an HTTPS link, or move an existing item here." />}
        </section> : null}
      </> : null}
      {newFolderOpen ? <div className="asset-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setNewFolderOpen(false) }}><section className="asset-form-modal" role="dialog" aria-modal="true" aria-labelledby="new-folder-title"><div><h2 id="new-folder-title">Create a folder</h2><button type="button" aria-label="Close folder form" onClick={() => setNewFolderOpen(false)}><X aria-hidden="true" /></button></div><form onSubmit={(event) => void createFolder(event)}><label htmlFor="new-folder-name">Folder name<input id="new-folder-name" required minLength={2} maxLength={60} value={newFolderName} onChange={(event) => setNewFolderName(event.target.value)} placeholder="e.g. Seasonal campaigns" /></label><p>Custom folders are saved to this client library.</p><button className="button-primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create folder"}</button></form></section></div> : null}
      {deleteTarget ? <div className="asset-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDeleteTarget(null) }}><section className="asset-form-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-assets-title" aria-describedby="delete-assets-text"><div><h2 id="delete-assets-title">{deleteTarget.type === "folder" ? `Delete ${deleteTarget.names.length === 1 ? `folder “${deleteTarget.names[0]}”` : `${deleteTarget.names.length} folders`}?` : `Delete ${deleteTarget.ids.length} item${deleteTarget.ids.length === 1 ? "" : "s"} permanently?`}</h2><button type="button" aria-label="Close" disabled={busy} onClick={() => setDeleteTarget(null)}><X aria-hidden="true" /></button></div><p id="delete-assets-text" className="asset-delete-copy">{deleteTarget.type === "folder" ? "This removes the selected folder(s) and every file inside from the CRM database and from file storage." : "The selected items are removed from the CRM database and their files are removed from storage."} This cannot be undone and clients will lose access immediately.</p><div className="asset-delete-actions"><button className="button-secondary" type="button" disabled={busy} onClick={() => setDeleteTarget(null)}>Cancel</button><button className="button-secondary asset-danger-solid" type="button" disabled={busy} onClick={() => void confirmDelete()}>{busy ? "Deleting…" : "Delete permanently"}</button></div></section></div> : null}
      {linkOpen && currentClient ? <div className="asset-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setLinkOpen(false) }}><section className="asset-form-modal" role="dialog" aria-modal="true" aria-labelledby="external-link-title"><div><h2 id="external-link-title">Add an HTTPS link</h2><button type="button" aria-label="Close link form" onClick={() => setLinkOpen(false)}><X aria-hidden="true" /></button></div><form onSubmit={(event) => void saveExternalLink(event)}><label htmlFor="link-name">File name<input id="link-name" required maxLength={180} value={linkName} onChange={(event) => setLinkName(event.target.value)} placeholder="Northstar logo" /></label><label htmlFor="link-url">HTTPS URL<input id="link-url" type="url" required value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="https://example.com/file.png" /></label><label htmlFor="link-kind">Type<select id="link-kind" value={linkKind} onChange={(event) => setLinkKind(event.target.value as "creative" | "asset")}><option value="creative">Creative</option><option value="asset">Business asset</option></select></label>{linkKind === "creative" ? <label htmlFor="link-campaign">Campaign<select id="link-campaign" value={linkCampaignId} onChange={(event) => setLinkCampaignId(event.target.value)}><option value="">No campaign</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label> : null}<p>External links must use HTTPS. Links appear alongside uploaded files in the same library.</p><button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Add link"}</button></form></section></div> : null}
      {selectedRecord ? <AssetDetailDrawer key={selectedRecord.id} record={selectedRecord} state={state} onClose={() => setSelectedRecordId("")} onEdit={(record) => { setSelectedRecordId(""); onEdit(record) }} mockPreview={getLocalPreview(selectedRecord.id, mockPreviews, selectedRecord)} /> : null}
    </div>
  )
}
