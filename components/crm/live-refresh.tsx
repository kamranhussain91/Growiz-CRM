"use client"

import { useEffect, useRef, useState } from "react"
import type { CrmState } from "./types"

const BACKGROUND_MS = 3 * 60 * 1000
const STALE_ON_RETURN_MS = 60 * 1000

/** True while someone is typing or has a form, drawer or dialog open, so a refresh never disturbs their work. */
function busyEditing() {
  const active = document.activeElement
  if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)) return true
  return Boolean(document.querySelector("dialog[open], [role=dialog], [aria-modal=true], .drawer-layer"))
}

/**
 * Keeps the workspace fresh without reloading the page: refreshes quietly every few minutes while visible,
 * when the tab comes back after a minute away, and as soon as the connection returns. Reports offline state.
 */
export function useLiveRefresh(crm: CrmState | null, locked: boolean) {
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false)
  const lastLoad = useRef(0)

  useEffect(() => {
    if (crm) lastLoad.current = Date.now()
  }, [crm])

  useEffect(() => {
    if (!crm || locked) return
    const refresh = (force = false) => {
      if (document.visibilityState !== "visible" || navigator.onLine === false) return
      if (!force && busyEditing()) return
      lastLoad.current = Date.now()
      void window.GROWIZ_REFRESH?.()
    }
    const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - lastLoad.current > STALE_ON_RETURN_MS) refresh() }
    const onOnline = () => { setOffline(false); refresh() }
    const onOffline = () => setOffline(true)
    const timer = window.setInterval(() => { if (Date.now() - lastLoad.current >= BACKGROUND_MS) refresh() }, 30 * 1000)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
    }
  }, [Boolean(crm), locked]) // eslint-disable-line react-hooks/exhaustive-deps

  return offline
}

export function OfflineBanner({ offline }: { offline: boolean }) {
  if (!offline) return null
  return <div className="offline-banner" role="status">You are offline. Changes can’t be saved until the connection is back — the workspace refreshes automatically when it returns.</div>
}
