"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Check, ChevronLeft, ChevronRight, Search, X } from "lucide-react"
import { CrmRecord, recordText } from "./types"

type PageHeaderProps = {
  eyebrow?: string
  title: ReactNode
  description?: string
  actions?: ReactNode
}

export function PageHeader({ eyebrow, title, description, actions }: PageHeaderProps) {
  return (
    <div className="page-header">
      <div className="page-heading-copy">
        {eyebrow ? <p className="page-eyebrow">{eyebrow}</p> : null}
        <h1>{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  )
}

type StatCardProps = {
  label: string
  value: ReactNode
  detail?: string
  tone?: "default" | "success" | "warning" | "danger" | "info"
  onClick?: () => void
}

export function StatCard({ label, value, detail, tone = "default", onClick }: StatCardProps) {
  const content = (
    <>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {detail ? <span className="stat-detail">{detail}</span> : null}
    </>
  )

  return onClick ? (
    <button className={`stat-card stat-card-${tone}`} type="button" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={`stat-card stat-card-${tone}`}>{content}</div>
  )
}

type StatusBadgeProps = { status: string; className?: string }

const statusTone: Record<string, string> = {
  active: "success",
  approved: "success",
  complete: "success",
  completed: "success",
  received: "success",
  paid: "success",
  won: "success",
  pending: "warning",
  scheduled: "warning",
  onboarding: "warning",
  "in review": "warning",
  "payment reported": "warning",
  "in progress": "info",
  contacted: "info",
  proposal: "info",
  "changes requested": "danger",
  overdue: "danger",
  lost: "danger",
  void: "neutral",
  draft: "neutral",
  paused: "neutral",
  archived: "neutral",
  closed: "neutral",
  new: "info",
}

export function StatusBadge({ status, className = "" }: StatusBadgeProps) {
  const tone = statusTone[status.trim().toLowerCase()] || "neutral"
  return <span className={`status-badge status-${tone} ${className}`.trim()}>{status || "Unassigned"}</span>
}

function dateDifference(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const [year, month, day] = date.split("-").map(Number)
  const due = new Date(year, month - 1, day)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((due.getTime() - today.getTime()) / 86400000)
}

export function DueBadge({ due, complete = false }: { due?: string; complete?: boolean }) {
  if (!due || complete) return null
  const difference = dateDifference(due)
  if (difference === null) return null
  const formattedDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(`${due}T12:00:00`))

  if (difference < 0) {
    const days = Math.abs(difference)
    return <span className="due-badge due-overdue">Overdue {days} {days === 1 ? "day" : "days"}</span>
  }
  if (difference === 0) return <span className="due-badge due-today">Due today</span>
  if (difference <= 7) return <span className="due-badge due-soon">Due in {difference}d</span>
  return <span className="due-badge due-date">Due {formattedDate}</span>
}

type EmptyStateProps = {
  title: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
}

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="empty-state">
      <span className="empty-state-icon" aria-hidden="true">{icon || <Check strokeWidth={1.6} />}</span>
      <strong>{title}</strong>
      {description ? <p>{description}</p> : null}
      {action ? <div className="empty-state-action">{action}</div> : null}
    </div>
  )
}

type FilterBarProps = {
  query: string
  onQueryChange: (query: string) => void
  statuses?: string[]
  status?: string
  onStatusChange?: (status: string) => void
  clients?: Array<{ id: string; name: string }>
  client?: string
  onClientChange?: (client: string) => void
}

export function FilterBar({ query, onQueryChange, statuses = [], status = "", onStatusChange, clients = [], client = "", onClientChange }: FilterBarProps) {
  const hasFilters = Boolean(query || status || client)

  function clearFilters() {
    onQueryChange("")
    onStatusChange?.("")
    onClientChange?.("")
  }

  return (
    <div className="filter-bar">
      <label className="filter-search">
        <Search aria-hidden="true" strokeWidth={1.6} />
        <span className="sr-only">Search records</span>
        <input aria-label="Search records" type="search" placeholder="Search records" value={query} onChange={(event) => onQueryChange(event.target.value)} />
      </label>
      {statuses.length > 0 ? (
        <div className="filter-chips" role="group" aria-label="Filter by status">
          <button className={status === "" ? "is-selected" : ""} type="button" aria-pressed={status === ""} onClick={() => onStatusChange?.("")}>All</button>
          {statuses.map((value) => (
            <button key={value} className={status === value ? "is-selected" : ""} type="button" aria-pressed={status === value} onClick={() => onStatusChange?.(value)}>{value}</button>
          ))}
        </div>
      ) : null}
      {clients.length > 0 ? (
        <label className="filter-select">
          <span className="sr-only">Filter by client</span>
          <select aria-label="Filter by client" value={client} onChange={(event) => onClientChange?.(event.target.value)}>
            <option value="">All clients</option>
            {clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      ) : null}
      {hasFilters ? <button className="filter-clear" type="button" onClick={clearFilters}><X aria-hidden="true" /> Clear filters</button> : null}
    </div>
  )
}

export type DataTableColumn<T> = {
  key: string
  label: string
  value?: (row: T) => string | number
  render: (row: T) => ReactNode
  mobileLabel?: string
}

type DataTableProps<T extends { id: string }> = {
  columns: DataTableColumn<T>[]
  rows: T[]
  onRowClick?: (row: T) => void
  rowLabel?: (row: T) => string
  emptyTitle?: string
  emptyDescription?: string
  pageSize?: number
}

export function DataTable<T extends { id: string }>({
  columns,
  rows,
  onRowClick,
  rowLabel = (row) => String((row as T & { name?: string }).name || "Open record"),
  emptyTitle = "No records found",
  emptyDescription = "Try adjusting your filters or search terms.",
  pageSize = 8,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState(columns[0]?.key || "")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const [page, setPage] = useState(0)
  const [compact, setCompact] = useState(false)
  const [selected, setSelected] = useState<string[]>([])

  const sortedRows = useMemo(() => {
    const column = columns.find((item) => item.key === sortKey)
    if (!column) return rows
    return [...rows].sort((left, right) => {
      const leftValue = column.value?.(left) ?? ""
      const rightValue = column.value?.(right) ?? ""
      const comparison = typeof leftValue === "number" && typeof rightValue === "number"
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: "base" })
      return sortDirection === "asc" ? comparison : -comparison
    })
  }, [columns, rows, sortDirection, sortKey])

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize))
  const currentPage = Math.min(page, pageCount - 1)
  const visibleRows = sortedRows.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const visibleIds = visibleRows.map((row) => row.id)
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id))

  function toggleSort(key: string) {
    if (sortKey === key) setSortDirection((current) => current === "asc" ? "desc" : "asc")
    else {
      setSortKey(key)
      setSortDirection("asc")
    }
    setPage(0)
  }

  function toggleRow(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  function toggleVisible() {
    setSelected((current) => allVisibleSelected
      ? current.filter((id) => !visibleIds.includes(id))
      : Array.from(new Set([...current, ...visibleIds])))
  }

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />
  }

  return (
    <div className={`data-table-wrap ${compact ? "is-compact" : ""}`}>
      <div className="data-table-toolbar">
        <span aria-live="polite">{selected.length ? `${selected.length} selected` : `${rows.length} records`}</span>
        <button className="density-toggle" type="button" aria-pressed={compact} onClick={() => setCompact((value) => !value)}>{compact ? "Comfortable rows" : "Compact rows"}</button>
      </div>
      <div className="data-table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th className="data-table-select"><input type="checkbox" checked={allVisibleSelected} onChange={toggleVisible} aria-label="Select visible rows" /></th>
              {columns.map((column) => (
                <th key={column.key} scope="col" aria-sort={sortKey === column.key ? sortDirection === "asc" ? "ascending" : "descending" : "none"}>
                  <button type="button" className="sort-button" onClick={() => toggleSort(column.key)}>{column.label}<span aria-hidden="true">{sortKey === column.key ? sortDirection === "asc" ? "↑" : "↓" : "↕"}</span></button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <tr key={row.id} className={onRowClick ? "is-clickable" : ""} tabIndex={onRowClick ? 0 : undefined} aria-label={onRowClick ? rowLabel(row) : undefined} onClick={() => onRowClick?.(row)} onKeyDown={(event) => {
                if (onRowClick && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault()
                  onRowClick(row)
                }
              }}>
                <td className="data-table-select" onClick={(event) => event.stopPropagation()}><input type="checkbox" checked={selected.includes(row.id)} onChange={() => toggleRow(row.id)} aria-label={`Select ${rowLabel(row)}`} /></td>
                {columns.map((column) => <td key={column.key} data-label={column.mobileLabel || column.label}>{column.render(row)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="data-table-pagination">
        <span>Page {currentPage + 1} of {pageCount}</span>
        <div>
          <button type="button" aria-label="Previous page" disabled={currentPage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}><ChevronLeft aria-hidden="true" /></button>
          <button type="button" aria-label="Next page" disabled={currentPage >= pageCount - 1} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}><ChevronRight aria-hidden="true" /></button>
        </div>
      </div>
    </div>
  )
}

type EntityDrawerProps = {
  record: CrmRecord | null
  role: string
  onClose: () => void
  onEdit?: (record: CrmRecord) => void
  canEdit?: boolean
}

const fieldLabels: Record<string, string> = {
  status: "Status",
  date: "Date",
  due: "Due date",
  platform: "Platform",
  objective: "Objective",
  contact: "Contact",
  email: "Email",
  phone: "Phone",
  website: "Website",
  amount: "Amount",
  spend: "Spend",
  impressions: "Impressions",
  clicks: "Clicks",
  results: "Results",
  assignee: "Assigned to",
  client: "Client",
  url: "Asset URL",
}

export function EntityDrawer({ record, role, onClose, onEdit, canEdit = false }: EntityDrawerProps) {
  const [tab, setTab] = useState<"overview" | "details" | "notes">("overview")
  const closeRef = useRef<HTMLButtonElement>(null)
  const isAdmin = role === "owner" || role === "admin"

  useEffect(() => {
    if (!record) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      previousFocus?.focus()
    }
  }, [record, onClose])

  useEffect(() => setTab("overview"), [record?.id])

  if (!record) return null

  const details = Object.entries(record.data).filter(([key, value]) => key !== "notes" && value !== "" && value !== null && value !== undefined && typeof value !== "object")
  const notes = recordText(record, "notes")

  return (
    <div className="drawer-layer" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <aside className="entity-drawer" role="dialog" aria-modal="true" aria-labelledby="entity-drawer-title">
        <div className="entity-drawer-header">
          <div>
            <h2 id="entity-drawer-title">{record.name}</h2>
          </div>
          <button ref={closeRef} className="icon-button" type="button" aria-label="Close details" onClick={onClose}><X aria-hidden="true" /></button>
        </div>
        <div className="entity-drawer-status"><StatusBadge status={recordText(record, "status")} />{recordText(record, "due") ? <DueBadge due={recordText(record, "due")} /> : record.kind === "task" ? <DueBadge due={recordText(record, "date")} complete={recordText(record, "status").toLowerCase() === "complete"} /> : null}</div>
        <div className="entity-drawer-tabs" role="tablist" aria-label="Record details">
          <button type="button" role="tab" aria-selected={tab === "overview"} onClick={() => setTab("overview")}>Overview</button>
          <button type="button" role="tab" aria-selected={tab === "details"} onClick={() => setTab("details")}>Details</button>
          {isAdmin && notes ? <button type="button" role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")}>Notes</button> : null}
        </div>
        <div className="entity-drawer-content" role="tabpanel">
          {tab === "overview" ? (
            <div className="drawer-overview">
              <div><span>Client</span><strong>{record.clientName || "—"}</strong></div>
              <div><span>Assigned to</span><strong>{record.workerName || record.assignee || "—"}</strong></div>
              <div><span>Record type</span><strong>{record.kind.replaceAll("-", " ")}</strong></div>
              {recordText(record, "date") ? <div><span>Date</span><strong>{recordText(record, "date")}</strong></div> : null}
              {recordText(record, "due") ? <div><span>Due date</span><strong>{recordText(record, "due")}</strong></div> : null}
            </div>
          ) : null}
          {tab === "details" ? (
            <dl className="drawer-fields">
              {details.map(([key, value]) => <div key={key}><dt>{fieldLabels[key] || key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}</dt><dd>{String(value)}</dd></div>)}
              {details.length === 0 ? <p className="muted-copy">No additional details have been added.</p> : null}
            </dl>
          ) : null}
          {tab === "notes" && isAdmin ? <p className="drawer-notes">{notes}</p> : null}
        </div>
        {canEdit && onEdit ? <div className="entity-drawer-footer"><button className="button-secondary" type="button" onClick={() => onEdit(record)}>Edit record</button></div> : null}
      </aside>
    </div>
  )
}
