export type LeadStage = "new" | "contacted" | "interested" | "meeting" | "won" | "lost" | "unreachable" | "junk"

export type Lead = {
  id: string
  source: "sheet" | "csv" | "manual" | "meta"
  sourceId: string
  name: string
  phone: string
  phoneDisplay: string
  email: string
  city: string
  campaign: string
  adset: string
  ad: string
  form: string
  platform: string
  answers: { q: string; a: string }[]
  stage: LeadStage
  lostReason: string
  dealValue: number
  dealCurrency?: DealCurrency
  followUp: string
  firstContactAt: number
  qualifiedAt: number
  leadAt: number
  createdAt: number
  updatedAt: number
  duplicateOf: string
  assignee?: string
  activity: { at: number; by?: string; type: string; text: string }[]
  version: number
}

export type LeadSourceInfo = { id: string; kind: string; pageId?: string; formIds?: string[]; status: string; lastSyncedAt: number; lastError: string; lastCount: number; title: string; tab: string; url?: string; mapping?: Record<string, number>; headers?: string[] }

export type LeadCounts = {
  total: number
  byStage: Record<LeadStage, number>
  contacted: number
  qualified: number
  duplicates: number
  wonValue: number
  wonByCurrency: Partial<Record<DealCurrency, number>>
  overdueFollowUps: number
  waiting24h: number
  new: number
  won: number
  lost: number
  junk: number
  unreachable: number
  avgResponseMinutes: number | null
}

export const STAGES: LeadStage[] = ["new", "contacted", "interested", "meeting", "won", "lost", "unreachable", "junk"]
export const BOARD_STAGES: LeadStage[] = ["new", "contacted", "interested", "meeting", "won", "lost", "unreachable", "junk"]

let stageOverrides: Partial<Record<string, string>> = {}
/** The agency's own pipeline renames a few stages (Interested → Qualified, Won → Won · client). */
export function setStageLabelOverrides(map: Partial<Record<string, string>>) { stageOverrides = map }
export function stageLabel(stage: LeadStage, meetingLabel = "Meeting") {
  if (stageOverrides[stage]) return stageOverrides[stage] as string
  return ({ new: "New", contacted: "Contacted", interested: "Interested", meeting: meetingLabel, won: "Won", lost: "Lost", unreachable: "Not reachable", junk: "Junk" } as const)[stage] || stage
}

// Client-facing names: the client sees where a lead came from, not how the agency connected it.
export const SOURCE_LABEL: Record<string, string> = { sheet: "Ad lead form", meta: "Ad lead form", csv: "CSV import", manual: "Added manually" }

/** Same "reached at least" rules as the server, so the client's numbers match what the team sees. */
export function countLeads(leads: Lead[], now = Date.now()): LeadCounts {
  const byStage = Object.fromEntries(STAGES.map((stage) => [stage, 0])) as Record<LeadStage, number>
  const wonByCurrency: Partial<Record<DealCurrency, number>> = {}
  let contacted = 0, qualified = 0, duplicates = 0, wonValue = 0, responseTotal = 0, responded = 0, overdueFollowUps = 0, waiting24h = 0
  const today = new Date(now).toLocaleDateString("en-CA")
  for (const lead of leads) {
    byStage[lead.stage] = (byStage[lead.stage] || 0) + 1
    if (lead.stage !== "new" || lead.firstContactAt) contacted++
    if (["interested", "meeting", "won"].includes(lead.stage) || lead.qualifiedAt) qualified++
    if (lead.duplicateOf) duplicates++
    if (lead.stage === "won" && lead.dealValue) { const code = lead.dealCurrency || "PKR"; if (code === "PKR") wonValue += lead.dealValue; wonByCurrency[code] = (wonByCurrency[code] || 0) + lead.dealValue }
    if (lead.firstContactAt) { responseTotal += Math.max(0, (lead.firstContactAt - Math.max(lead.leadAt, lead.createdAt)) / 60000); responded++ }
    if (lead.stage === "new" && now - Math.max(lead.leadAt, lead.createdAt) > 24 * 3600000) waiting24h++
    if (lead.followUp && !["won", "lost", "junk"].includes(lead.stage) && lead.followUp < today) overdueFollowUps++
  }
  return { total: leads.length, byStage, contacted, qualified, duplicates, wonValue, wonByCurrency, overdueFollowUps, waiting24h, new: byStage.new, won: byStage.won, lost: byStage.lost, junk: byStage.junk, unreachable: byStage.unreachable, avgResponseMinutes: responded ? Math.round(responseTotal / responded) : null }
}

export const pct = (part: number, total: number) => (total ? `${Math.round((part / total) * 1000) / 10}%` : "—")

export function minutesLabel(minutes: number | null | undefined) {
  if (minutes === null || minutes === undefined) return "—"
  if (minutes < 60) return `${Math.round(minutes)} min`
  if (minutes < 60 * 24) return `${Math.round((minutes / 60) * 10) / 10} h`
  return `${Math.round((minutes / 1440) * 10) / 10} days`
}

export function ago(ms: number, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - ms) / 60000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
}

export const pkr = (value: number) => `Rs ${Math.round(value).toLocaleString("en-PK")}`

/** Small CSV reader (quotes, commas and new lines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = "", quoted = false
  const input = text.replace(/^﻿/, "")
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i++ }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ",") { row.push(cell); cell = "" }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++
      row.push(cell); rows.push(row); row = []; cell = ""
    } else cell += char
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((line) => line.some((value) => value.trim()))
}

export function toCsv(rows: (string | number)[][]) {
  return rows.map((row) => row.map((value) => {
    const text = String(value ?? "")
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }).join(",")).join("\r\n")
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type }))
  const link = document.createElement("a")
  link.href = url; link.download = filename
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const MAPPING_FIELDS: { key: string; label: string }[] = [
  { key: "name", label: "Full name" },
  { key: "firstName", label: "First name" },
  { key: "lastName", label: "Last name" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "city", label: "City" },
  { key: "campaign", label: "Campaign" },
  { key: "adset", label: "Ad set" },
  { key: "ad", label: "Ad" },
  { key: "form", label: "Form" },
  { key: "leadDate", label: "Lead date" },
  { key: "externalId", label: "Lead ID" },
]

const GUESSES: [string, RegExp][] = [
  ["externalId", /^(id|lead_?id|leadgen_?id|lead id)$/],
  ["leadDate", /^(created_?time|created|date|timestamp|submitted(_?at)?|time|lead date|date created)$/],
  ["firstName", /^first_?name$/],
  ["lastName", /^last_?name$/],
  ["name", /^(full_?name|name|customer_?name|full name|client name|your name)$/],
  ["phone", /(phone|mobile|whatsapp|contact_?number|cell|number)/],
  ["email", /e-?mail/],
  ["city", /^(city|location|your city|area)$/],
  ["campaign", /^campaign(_?name)?$/],
  ["adset", /^ad_?set(_?name)?$/],
  ["ad", /^ad(_?name)?$/],
  ["form", /^form(_?name)?$/],
]

export function guessMapping(headers: string[]) {
  const mapping: Record<string, number> = {}
  headers.forEach((header, index) => {
    const h = String(header || "").trim().toLowerCase().replace(/\s+/g, " ")
    if (!h) return
    for (const [field, pattern] of GUESSES) if (mapping[field] === undefined && pattern.test(h)) { mapping[field] = index; return }
  })
  return mapping
}

export const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`

export type LeadPerson = { email: string; name: string; staff: boolean }

/** Currencies a client can record a closed deal in. */
export const DEAL_CURRENCIES = [
  { code: "PKR", label: "PKR · Pakistani Rupee", symbol: "Rs" },
  { code: "USD", label: "USD · US Dollar", symbol: "$" },
  { code: "AED", label: "AED · UAE Dirham", symbol: "AED" },
  { code: "SAR", label: "SAR · Saudi Riyal", symbol: "SAR" },
  { code: "GBP", label: "GBP · British Pound", symbol: "£" },
  { code: "EUR", label: "EUR · Euro", symbol: "€" },
  { code: "AUD", label: "AUD · Australian Dollar", symbol: "A$" },
] as const
export type DealCurrency = (typeof DEAL_CURRENCIES)[number]["code"]

/** "Rs 250,000", "$12,500", "AED 40,000" */
export function dealMoney(value: number, currency: string = "PKR") {
  const info = DEAL_CURRENCIES.find((item) => item.code === currency) || DEAL_CURRENCIES[0]
  const amount = (Math.round(value * 100) / 100).toLocaleString("en", { maximumFractionDigits: 2 })
  return info.symbol.length === 1 || info.symbol === "A$" ? `${info.symbol}${amount}` : `${info.symbol} ${amount}`
}

/** Won totals per currency, biggest first: "Rs 30,250,000 · $5,000" */
export function wonTotals(byCurrency: Partial<Record<string, number>> | undefined) {
  return Object.entries(byCurrency || {}).filter(([, value]) => Number(value) > 0).sort((a, b) => Number(b[1]) - Number(a[1])).map(([code, value]) => dealMoney(Number(value), code)).join(" · ")
}
