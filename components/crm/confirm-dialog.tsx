"use client"

import { useEffect, useRef } from "react"
import { createRoot } from "react-dom/client"
import { AlertTriangle } from "lucide-react"

type ConfirmOptions = {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  /** "danger" for deletes and other permanent changes. */
  tone?: "danger" | "default"
}

function ConfirmModal({ options, onDone }: { options: ConfirmOptions; onDone: (ok: boolean) => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const danger = options.tone !== "default"
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    ;(danger ? cancelRef : confirmRef).current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); onDone(false) }
      if (event.key === "Tab") {
        const items = [cancelRef.current, confirmRef.current].filter(Boolean) as HTMLElement[]
        const index = items.indexOf(document.activeElement as HTMLElement)
        event.preventDefault()
        items[(index + (event.shiftKey ? items.length - 1 : 1)) % items.length]?.focus()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => { window.removeEventListener("keydown", onKey, true); previous?.focus?.() }
  }, [danger, onDone])

  return <div className="crm-confirm-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onDone(false) }}>
    <section className={`crm-confirm ${danger ? "is-danger" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="crm-confirm-title" aria-describedby={options.message ? "crm-confirm-message" : undefined}>
      {danger ? <span className="crm-confirm-icon" aria-hidden="true"><AlertTriangle /></span> : null}
      <h2 id="crm-confirm-title">{options.title}</h2>
      {options.message ? <p id="crm-confirm-message">{options.message}</p> : null}
      <div className="crm-confirm-actions">
        <button ref={cancelRef} className="button-secondary" type="button" onClick={() => onDone(false)}>{options.cancelLabel || "Cancel"}</button>
        <button ref={confirmRef} className={danger ? "crm-confirm-danger" : "button-primary"} type="button" onClick={() => onDone(true)}>{options.confirmLabel || (danger ? "Delete" : "Confirm")}</button>
      </div>
    </section>
  </div>
}

/** A centred, CRM-styled replacement for window.confirm(). Resolves true when the person confirms. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false)
  return new Promise((resolve) => {
    const host = document.createElement("div")
    host.className = "crm-confirm-host"
    document.body.appendChild(host)
    const root = createRoot(host)
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
      setTimeout(() => { root.unmount(); host.remove() }, 0)
    }
    root.render(<ConfirmModal options={options} onDone={done} />)
  })
}
