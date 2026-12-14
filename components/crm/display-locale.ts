import { DATE_FORMATS, countryByCode, timezoneLabel } from "@/public/locale-data.mjs"
import type { CrmRecord } from "./types"

/**
 * Client portal: show every date and time in the client's own time zone and date order.
 * Formatting calls that don't name a time zone (or name plain "en") pick these up, so the whole
 * portal follows the client's settings without touching each screen. Staff screens are unchanged.
 */
let applied = ""
const original = { DateTimeFormat: Intl.DateTimeFormat, toLocaleString: Date.prototype.toLocaleString, toLocaleDateString: Date.prototype.toLocaleDateString, toLocaleTimeString: Date.prototype.toLocaleTimeString }

export function clientLocale(client?: CrmRecord | null) {
  const data = client?.data || {}
  const country = countryByCode(String(data.country || ""))
  const timeZone = validZone(String(data.timezone || country?.timezone || ""))
  const dateFormat = String(data.dateFormat || country?.dateFormat || "")
  const locale = DATE_FORMATS.find((format) => format.id === dateFormat)?.locale || ""
  return { timeZone, locale, label: timeZone ? timezoneLabel(timeZone) : "" }
}

function validZone(zone: string) {
  if (!zone) return ""
  try { new original.DateTimeFormat("en", { timeZone: zone }).format(); return zone } catch { return "" }
}

export function applyDisplayLocale({ timeZone, locale }: { timeZone: string; locale: string }) {
  const key = `${timeZone}|${locale}`
  if (key === applied || typeof window === "undefined") return
  applied = key
  if (!timeZone && !locale) {
    Intl.DateTimeFormat = original.DateTimeFormat
    Date.prototype.toLocaleString = original.toLocaleString
    Date.prototype.toLocaleDateString = original.toLocaleDateString
    Date.prototype.toLocaleTimeString = original.toLocaleTimeString
    return
  }
  const mapLocale = (value: unknown) => (locale && (value === undefined || value === "en" || value === "en-US") ? locale : value) as string | string[] | undefined
  const withZone = (options?: Intl.DateTimeFormatOptions) => (timeZone && !options?.timeZone ? { ...options, timeZone } : options)
  Intl.DateTimeFormat = new Proxy(original.DateTimeFormat, {
    construct: (target, args: [string | string[] | undefined, Intl.DateTimeFormatOptions | undefined]) => new target(mapLocale(args[0]), withZone(args[1])),
    apply: (target, _self, args: [string | string[] | undefined, Intl.DateTimeFormatOptions | undefined]) => target(mapLocale(args[0]), withZone(args[1])),
  })
  Date.prototype.toLocaleString = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) { return original.toLocaleString.call(this, mapLocale(locales), withZone(options)) }
  Date.prototype.toLocaleDateString = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) { return original.toLocaleDateString.call(this, mapLocale(locales), withZone(options)) }
  Date.prototype.toLocaleTimeString = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) { return original.toLocaleTimeString.call(this, mapLocale(locales), withZone(options)) }
}

/** "15:04" in a zone, using the real (unpatched) formatter. */
export function timeIn(zone: string, at = Date.now()) {
  return new original.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(at)
}

/** "GMT+4" for a zone. */
export function offsetOf(zone: string, at = Date.now()) {
  const part = new original.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(at).find((item) => item.type === "timeZoneName")
  return part?.value || ""
}

/** The agency's own time zone: meeting times typed by the team are in this zone. */
export let workspaceZone = "Asia/Karachi"
export function setWorkspaceZone(zone: string) { if (validZone(zone)) workspaceZone = zone }

/** "2026-12-14T10:00" (no zone) typed in the workspace zone → the real instant, so clients abroad see it in their own time. */
export function wallTimeToInstant(value: string, zone = workspaceZone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (!match) return new Date(value)
  const [, y, mo, d, h, mi, sec] = match.map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi, sec || 0)
  const parts = Object.fromEntries(new original.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(guess).map((part) => [part.type, part.value]))
  const asZone = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second))
  return new Date(guess - (asZone - guess))
}

/** "Mon 14 Dec, 09:00" in a zone (unpatched formatter). */
export function dateTimeIn(zone: string, at: Date | number) {
  return new original.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at)
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
/** "December 2026" for a calendar month built from local date parts (never shifted by a display time zone). */
export function monthYearLabel(date: Date) {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`
}
