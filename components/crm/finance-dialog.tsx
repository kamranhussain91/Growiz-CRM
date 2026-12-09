"use client"

import { useEffect, useId, useRef } from "react"
import type { KeyboardEvent, ReactNode } from "react"
import { X } from "lucide-react"

type FinanceDialogProps = {
  eyebrow?: string
  title: string
  description?: ReactNode
  error?: string
  footer?: ReactNode
  className?: string
  /** "center" opens as a centred pop-up (like the Bank account form) instead of a side drawer. */
  variant?: "drawer" | "center"
  onClose: () => void
  children: ReactNode
}

export function FinanceDialog({ eyebrow, title, description, error = "", footer, className = "", variant = "drawer", onClose, children }: FinanceDialogProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    return () => previousFocus?.focus()
  }, [])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== "Tab") return
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')
    if (!focusable?.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return <div className={`finance-drawer-layer${variant === "center" ? " finance-modal-layer" : ""}`} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }} onKeyDown={handleKeyDown}>
    <aside ref={dialogRef} className={`finance-drawer ${className}${variant === "center" ? " finance-modal" : ""}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <header className="finance-drawer-header">
        <div>
          {eyebrow ? <p className="finance-eyebrow">{eyebrow}</p> : null}
          <h2 id={titleId}>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        <button ref={closeRef} className="icon-button" type="button" aria-label={`Close ${title}`} onClick={onClose}><X aria-hidden="true" /></button>
      </header>
      {error ? <p className="finance-drawer-error" role="alert">{error}</p> : null}
      {children}
      {footer ? <footer className="finance-drawer-footer">{footer}</footer> : null}
    </aside>
  </div>
}
