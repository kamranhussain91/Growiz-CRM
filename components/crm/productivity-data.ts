import { wallTimeToInstant } from "./display-locale"
import { isOnTask } from "./task-people"
import type { CrmNotificationMessage, CrmRecord, CrmState } from "./types"
import { isAdminRole, isTeamRole } from "./roles"

export const notificationPreferenceLabels = [
  ["newMessages", "New messages", "When a teammate or client replies to a task conversation."],
  ["taskAssigned", "Tasks assigned to me", "When a task is assigned to your team account."],
  ["dueTomorrow", "Tasks due tomorrow", "A reminder the day before an open task is due."],
  ["taskOverdue", "Overdue tasks", "When an open task passes its due date."],
  ["creativeReview", "Creative ready for review", "When creative work is submitted for approval."],
  ["changeRequested", "Changes requested", "When a client requests a revision."],
  ["invoiceIssued", "Invoices issued", "When an invoice is sent or issued."],
  ["paymentReminder", "Invoice payment reminders", "When a payment reminder is sent to your client."],
  ["paymentReported", "Payment reported", "When a client reports a bank transfer."],
  ["paymentConfirmed", "Payment confirmed", "When a reported or online payment is confirmed."],
  ["meetingReminder", "Meeting reminders", "The day before a meeting you are invited to."],
  ["clientReports", "Reports and documents", "When a monthly report is ready or a document needs your signature."],
  ["newLeads", "New leads", "When new leads arrive in your Leads page (clients)."],
  ["recurringReminder", "Recurring expense reminders", "When a recurring expense is due again (admins)."],
] as const

export function localDateKey(value = new Date()) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
}

export function parseLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return Number.isNaN(date.getTime()) ? null : date
}

export function daysFromToday(value: string, from = new Date()) {
  const target = parseLocalDate(value)
  const today = parseLocalDate(localDateKey(from))
  if (!target || !today) return null
  return Math.round((target.getTime() - today.getTime()) / 86400000)
}

export function formatCrmDate(value: string | number | Date) {
  const parsed = value instanceof Date ? value : typeof value === "number" ? new Date(value) : parseLocalDate(value)
  if (!parsed || Number.isNaN(parsed.getTime())) return "Date not set"
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(parsed)
}

export function formatCrmDateTime(value: string | number | Date) {
  const parsed = value instanceof Date
    ? value
    : typeof value === "number"
      ? new Date(value)
      : /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? parseLocalDate(value)
        : wallTimeToInstant(value)
  if (!parsed || Number.isNaN(parsed.getTime())) return "Date not set"
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(parsed)
}

export function relativeDate(value: string | number) {
  const parsed = typeof value === "number" ? new Date(value) : parseLocalDate(value)
  if (!parsed || Number.isNaN(parsed.getTime())) return "Date not set"
  const targetKey = localDateKey(parsed)
  const today = parseLocalDate(localDateKey())
  const target = parseLocalDate(targetKey)
  if (!today || !target) return formatCrmDate(parsed)
  const difference = Math.round((target.getTime() - today.getTime()) / 86400000)
  if (difference === 0) return "Today"
  if (difference === -1) return "Yesterday"
  if (difference === 1) return "Tomorrow"
  if (difference < 0) return `${Math.abs(difference)} days ago`
  return `In ${difference} days`
}

export type NotificationItem = {
  id: string
  record: CrmRecord
  label: string
  detail: string
  createdAt: number
  read: boolean
  reportId?: string
}

function notificationTime(value: unknown) {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value ? new Date(value).getTime() : NaN
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function dueDate(record: CrmRecord) {
  return String(record.data.dueDate || record.data.date || "")
}

function isComplete(record: CrmRecord) {
  return ["complete", "completed", "done", "paid", "void"].includes(String(record.data.status || "").toLowerCase())
}

function dayDifference(value: string) {
  const date = parseLocalDate(value)
  const today = parseLocalDate(localDateKey())
  if (!date || !today) return null
  return Math.round((date.getTime() - today.getTime()) / 86400000)
}

export function buildNotifications(state: CrmState): NotificationItem[] {
  const items: NotificationItem[] = []
  const readIds = new Set(state.notificationReadIds || [])
  const push = (id: string, record: CrmRecord, label: string, detail: string, createdAt: number, reportId?: string) => {
    items.push({ id, record, label, detail, createdAt, read: readIds.has(id), reportId })
  }
  const clients = new Map(state.records.filter((record) => record.kind === "client").map((record) => [record.id, record.name]))
  const preferences = state.notificationPreferences || {}

  // Admins: team members asking for access to a client (opens People & access).
  if (isAdminRole(state.user.role)) for (const request of state.accessRequests || []) {
    const record = { id: `access-${request.id}`, kind: "member", name: request.actor_name || request.actor, data: {} } as CrmRecord
    push(`access-request:${request.id}`, record, "Access request", `${request.actor_name || request.actor} asked for access to ${request.record_name}`, request.created_at)
  }
  for (const record of state.records) {
    const clientName = record.clientName || clients.get(record.client || "") || "Workspace"
    const changedAt = record.data.updatedAt || record.data.createdAt ? notificationTime(record.data.updatedAt || record.data.createdAt) : Date.now()
    if (record.kind === "task" && !isComplete(record)) {
      const due = dueDate(record)
      const offset = due ? dayDifference(due) : null
      if (preferences.taskAssigned !== false && (isTeamRole(state.user.role) || isAdminRole(state.user.role)) && isOnTask(record, state.user.email)) {
        const id = `task-assigned:${record.id}:${state.user.email}`
        push(id, record, "Task assigned", `${clientName} · ${record.name}`, changedAt)
      }
      if (preferences.dueTomorrow !== false && offset === 1) {
        const id = `task-due-tomorrow:${record.id}:${due}`
        push(id, record, "Due tomorrow", `${clientName} · ${record.name} · ${formatCrmDate(due)}`, changedAt)
      }
      if (preferences.taskOverdue !== false && offset !== null && offset < 0) {
        const id = `task-overdue:${record.id}:${due}`
        push(id, record, "Task overdue", `${clientName} · ${record.name} · ${Math.abs(offset)} ${Math.abs(offset) === 1 ? "day" : "days"} overdue`, changedAt)
      }
    }

    const status = String(record.data.status || "").toLowerCase()
    // Task workflow alerts: admins see what needs their action; the assignee hears back about their work.
    if (record.kind === "task") {
      const admin = isAdminRole(state.user.role)
      const activity = Array.isArray(record.data.activity) ? record.data.activity as Array<{ created?: number }> : []
      const lastChange = notificationTime(activity.at(-1)?.created || changedAt)
      if (admin && status === "in review") push(`task-review:${record.id}:${record.version || 1}`, record, "Ready for your approval", `${clientName} · ${record.name}${record.workerName ? ` · ${record.workerName}` : ""}`, lastChange)
      if (admin && !record.assignee && record.data.requestedByRole === "client" && status !== "complete") push(`task-request:${record.id}`, record, "New client request", `${clientName} · ${record.name}`, lastChange)
      if (admin && !record.assignee && record.data.unassignedReason && status !== "complete") push(`task-released:${record.id}:${record.data.unassignedAt}`, record, "Task needs a new owner", `${clientName} · ${record.name} · ${String(record.data.unassignedReason)}`, notificationTime(record.data.unassignedAt || lastChange))
      if (status === "complete" && record.data.approvedBy && (admin || isOnTask(record, state.user.email))) push(`task-approved:${record.id}:${record.data.approvedAt}`, record, "Work approved", `${clientName} · ${record.name} · by ${String(record.data.approvedBy)}`, notificationTime(record.data.approvedAt || lastChange))
      if (preferences.changeRequested !== false && status === "in progress" && record.data.changeReason && (admin || isOnTask(record, state.user.email))) push(`task-changes:${record.id}:${record.version || 1}`, record, "Changes requested", `${clientName} · ${record.name} · ${String(record.data.changeReason).slice(0, 80)}`, lastChange)
    }
    if (record.kind === "creative" && status === "in review" && preferences.creativeReview !== false) {
      push(`creative-review:${record.id}:${record.version || 1}`, record, "Creative ready for review", `${clientName} · ${record.name}`, changedAt)
    }
    if (["creative", "asset"].includes(record.kind) && status === "changes requested" && preferences.changeRequested !== false) {
      push(`change-requested:${record.id}:${record.version || 1}`, record, "Change requested", `${clientName} · ${record.name}`, changedAt)
    }
    if (record.kind === "invoice") {
      const events = Array.isArray(record.data.timeline) ? record.data.timeline as Array<{ id?: string; event?: string; created?: number }> : []
      const issued = events.find((event) => ["sent", "issued"].includes(String(event.event)))
      if (preferences.invoiceIssued !== false && (record.data.clientNotifiedAt || issued) && !["draft", "void"].includes(status)) {
        const id = `invoice-issued:${record.id}:${issued?.id || record.data.clientNotifiedAt}`
        push(id, record, "Invoice issued", `${clientName} · ${record.name}`, notificationTime(issued?.created || record.data.clientNotifiedAt || changedAt))
      }
      const reports = Array.isArray(record.data.paymentReports) ? record.data.paymentReports as Array<{ id?: string; status?: string; amount?: number; reference?: string; reportedAt?: number }> : []
      if (preferences.paymentReported !== false) reports.filter((report) => report.status === "pending" && report.id).forEach((report) => {
        const id = `payment-reported:${record.id}:${report.id}`
        push(id, record, "Payment reported", `${clientName} · ${String(record.data.currency || "PKR")} ${Number(report.amount || 0).toLocaleString()} · ${report.reference || "Transfer pending"}`, notificationTime(report.reportedAt || changedAt), report.id)
      })
      if (preferences.paymentConfirmed !== false) events.filter((event) => event.event === "payment-confirmed" || event.event === "gateway-payment").forEach((event) => {
        const id = `payment-confirmed:${record.id}:${event.id || event.created}`
        push(id, record, "Payment confirmed", `${clientName} · ${record.name}`, notificationTime(event.created || changedAt))
      })
    }
  }

  if (preferences.newMessages !== false) {
    const taskMap = new Map(state.records.filter((record) => record.kind === "task").map((record) => [record.id, record]))
    for (const message of (state.notificationMessages || []) as CrmNotificationMessage[]) {
      const task = taskMap.get(message.task)
      if (!task) continue
      const id = `message:${message.id}`
      push(id, task, "New message", `${message.clientName || task.clientName || "Client"} · ${message.taskName || task.name}`, Number(message.created || Date.now()))
    }
  }

  return items.sort((left, right) => right.createdAt - left.createdAt).slice(0, 100)
}

export function notificationDayLabel(value: number) {
  const date = new Date(value)
  const today = localDateKey()
  if (localDateKey(date) === today) return "Today"
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (localDateKey(date) === localDateKey(yesterday)) return "Yesterday"
  return formatCrmDate(date)
}
