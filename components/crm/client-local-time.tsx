"use client"

import { useEffect, useState } from "react"
import { Clock3 } from "lucide-react"
import { clientLocale, offsetOf, timeIn } from "./display-locale"
import type { CrmRecord } from "./types"

/** For the team: the client's current local time, e.g. "15:04 · UAE (Dubai) · GMT+4". Hidden when no time zone is set. */
export function ClientLocalTime({ client, compact = false }: { client?: CrmRecord | null; compact?: boolean }) {
  const { timeZone, label } = clientLocale(client)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!timeZone) return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [timeZone])
  if (!timeZone) return null
  return <span className={`client-local-time${compact ? " is-compact" : ""}`} title={`Client's local time · ${label}`}>
    <Clock3 aria-hidden="true" /><strong>{timeIn(timeZone, now)}</strong>{compact ? null : <> · {label}</>} <small>{offsetOf(timeZone, now)}</small>
  </span>
}
