import type { CrmRecord } from "./types"

/** Response target for client requests: 24 working hours, Monday to Friday (agency time, Pakistan). */
export const RESPONSE_HOURS = 24
const HOUR = 3600000
const PKT = 5 * HOUR

const pktDay = (ms: number) => new Date(ms + PKT).getUTCDay()
const pktMidnight = (ms: number) => { const d = new Date(ms + PKT); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - PKT }

/** Adds working hours, skipping Saturdays and Sundays. */
export function addWorkingHours(start: number, hours: number) {
  let at = start
  // A request sent at the weekend starts counting on Monday morning.
  while ([0, 6].includes(pktDay(at))) at = pktMidnight(at) + 24 * HOUR
  let left = hours * HOUR
  while (left > 0) {
    const dayEnd = pktMidnight(at) + 24 * HOUR
    const step = Math.min(left, dayEnd - at)
    at += step; left -= step
    if (left > 0) { at = dayEnd; while ([0, 6].includes(pktDay(at))) at += 24 * HOUR }
  }
  return at
}

export function isClientRequest(record: CrmRecord) {
  return record.kind === "task" && (record.data.requestedByRole === "client" || Boolean(record.data.requestType))
}

export function requestCreatedAt(record: CrmRecord) {
  const items = Array.isArray(record.data.activity) ? record.data.activity as Array<{ created?: number }> : []
  return Number(items[0]?.created || record.data.createdAt || 0)
}

/** The client-facing status of a request. */
export function requestStatus(record: CrmRecord): "Received" | "In progress" | "Waiting on you" | "Done" {
  const status = String(record.data.status || "Pending")
  if (status === "Complete") return "Done"
  if (status === "In review") return "Waiting on you"
  if (status === "In progress") return "In progress"
  return "Received"
}

/** A request is answered once the team picks it up (assigned or moved past Received). */
export function requestAnswered(record: CrmRecord) {
  return requestStatus(record) !== "Received" || Boolean(String(record.assignee || "").trim())
}

export function requestTarget(record: CrmRecord) {
  const created = requestCreatedAt(record)
  return created ? addWorkingHours(created, RESPONSE_HOURS) : 0
}

export function requestOverdue(record: CrmRecord, now = Date.now()) {
  const target = requestTarget(record)
  return Boolean(target && !requestAnswered(record) && now > target)
}

export function waitedLabel(ms: number) {
  const hours = Math.floor(ms / HOUR)
  if (hours < 1) return `${Math.max(1, Math.round(ms / 60000))} min`
  if (hours < 48) return `${hours} h`
  return `${Math.round(hours / 24)} days`
}
