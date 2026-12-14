import type { AttentionNotice } from "./navigation"
import { cash } from "./finance-utils"
import { daysFromToday, localDateKey, parseLocalDate } from "./productivity-data"
import { recordText, type CrmRecord, type CrmState } from "./types"
import { isTeamRole } from "./roles"
import { isClientRequest, requestOverdue, waitedLabel, requestCreatedAt } from "./requests-data"

const taskDue = (record: CrmRecord) => recordText(record, "dueDate") || recordText(record, "date")
const status = (record: CrmRecord) => recordText(record, "status").toLowerCase()
const complete = (record: CrmRecord) => ["complete", "completed", "paid", "void", "closed"].includes(status(record))
const formatDate = (value: string) => {
  const parsed = parseLocalDate(value)
  return parsed ? new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(parsed) : value
}

export function buildAttentionNotices(state: CrmState): AttentionNotice[] {
  const today = localDateKey()
  const notices: AttentionNotice[] = []
  const paidByInvoice = new Map<string, number>()
  for (const record of state.records) if (record.kind === "payment") {
    const id = recordText(record, "invoice")
    paidByInvoice.set(id, (paidByInvoice.get(id) || 0) + Number(recordText(record, "amount") || 0))
  }
  const balance = (invoice: CrmRecord) => Math.max(0, Number(invoice.data.amount || 0) - (paidByInvoice.get(invoice.id) || 0))
  const overdueTasks: AttentionNotice[] = []
  const overdueInvoices: AttentionNotice[] = []
  const upcomingTasks: AttentionNotice[] = []
  const upcomingInvoices: AttentionNotice[] = []
  const reviews: AttentionNotice[] = []
  const activity: AttentionNotice[] = []
  const leads: AttentionNotice[] = []
  const attention: AttentionNotice[] = []
  const admin = ["owner", "admin"].includes(state.user.role)
  for (const record of state.records) {
    const client = record.clientName || "Client"
    const stage = status(record)
    if (record.kind === "task" && !complete(record)) {
      const due = taskDue(record)
      const offset = daysFromToday(due)
      const detail = `${record.clientName || "Workspace task"} · due ${formatDate(due)}`
      if (due && due < today) overdueTasks.push({ record, label: "Overdue task", detail })
      else if (offset !== null && offset <= 2) upcomingTasks.push({ record, label: offset === 0 ? "Task due today" : "Upcoming task deadline", detail })
    }
    if (record.kind === "invoice" && !["draft", "void", "paid"].includes(stage)) {
      const due = recordText(record, "due")
      const detail = `${client} · ${cash(balance(record), record.data.currency)} outstanding`
      const offset = daysFromToday(due)
      if (due && due < today) overdueInvoices.push({ record, label: "Overdue invoice", detail })
      else if (offset !== null && offset <= 7 && balance(record) > 0) upcomingInvoices.push({ record, label: "Invoice due soon", detail: `${detail} · due ${formatDate(due)}` })
    }
    if (record.kind === "creative" && stage === "in review") reviews.push({ record, label: "Creative review", detail: `${client} · awaiting approval` })
    if ((admin || isTeamRole(state.user.role)) && ["creative", "asset"].includes(record.kind)) {
      const items = Array.isArray(record.data.activity) ? record.data.activity as Array<{ role?: string; created?: number }> : []
      const latest = items.reduce<(typeof items)[number] | undefined>((last, item) => !last || Number(item.created || 0) > Number(last.created || 0) ? item : last, undefined)
      if (stage === "changes requested" || (stage === "approved" && latest?.role === "client" && Date.now() - Number(latest.created || 0) < 7 * 86400000)) activity.push({ record, label: stage === "approved" ? "Client approved an item" : "Client requested changes", detail: `${client} · ${record.name}` })
    }
    const followUp = record.kind === "lead" ? recordText(record, "followUp") : ""
    if (followUp && followUp <= today && !["won", "lost"].includes(stage)) leads.push({ record, label: "Lead follow-up due", detail: `${record.name} · ${formatDate(followUp)}` })
    // Client requests nobody has picked up within the 24 working-hour response target.
    if (admin && isClientRequest(record) && requestOverdue(record)) attention.push({ record, label: "Request past response time", detail: `${client} · ${record.name} · waiting ${waitedLabel(Date.now() - requestCreatedAt(record))}` })
    if (admin && record.kind === "task" && record.data.needsAttention === true) attention.push({ record, label: "Task needs attention", detail: `${record.clientName || "Client task"} · ${String(record.data.attentionReason || record.name)}` })
  }
  return notices.concat(overdueTasks, overdueInvoices, upcomingTasks, upcomingInvoices, reviews, activity, leads, attention).slice(0, 12)
}
