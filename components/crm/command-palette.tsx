"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Command, Search, UsersRound, X } from "lucide-react"
import type { CrmMember, CrmRecord, CrmState } from "./types"
import { displayName } from "./navigation"
import styles from "./productivity.module.css"

type CommandResult = { id: string; type: "record" | "person"; label: string; detail: string; record?: CrmRecord; member?: CrmMember }

function resultType(record: CrmRecord) {
  return ({ client: "Client", task: "Task", invoice: "Invoice", creative: "Creative", asset: "Asset" } as Record<string, string>)[record.kind]
}

function sectionForRecord(record: CrmRecord) {
  if (record.kind === "client") return "client"
  if (record.kind === "creative" || record.kind === "asset") return "creatives-assets"
  if (record.kind === "invoice" || record.kind === "payment" || record.kind === "expense" || record.kind === "bank") return "finance"
  if (record.kind === "lead") return "lead"
  return record.kind
}

export function CommandPalette({ state, onNavigate, onOpenRecord, onOpenPerson }: {
  state: CrmState | null
  onNavigate: (route: string) => void
  onOpenRecord: (record: CrmRecord) => void
  onOpenPerson: (email: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const openPalette = () => { setQuery(""); setActiveIndex(0); setOpen(true) }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        openPalette()
      }
      if (event.key === "Escape" && open) setOpen(false)
    }
    window.addEventListener("growiz:open-command", openPalette)
    window.addEventListener("keydown", onKeyDown, true)
    return () => {
      window.removeEventListener("growiz:open-command", openPalette)
      window.removeEventListener("keydown", onKeyDown, true)
    }
  }, [open])

  useEffect(() => { if (open) inputRef.current?.focus() }, [open])

  const results = useMemo(() => {
    if (!state) return []
    const normalized = query.trim().toLowerCase()
    if (!normalized) return []
    const scoreRecord = (record: CrmRecord) => {
      const name = record.name.toLowerCase()
      const clientName = (record.clientName || "").toLowerCase()
      if (record.kind === "client" && name.startsWith(normalized)) return 0
      if (name === normalized) return 1
      if (name.startsWith(normalized)) return 2
      if (clientName === normalized) return 3
      if (clientName.startsWith(normalized)) return 4
      if (name.includes(normalized)) return 5
      return 6
    }
    const records: CommandResult[] = state.records
      .filter((record) => Boolean(resultType(record)))
      .filter((record) => `${record.name} ${record.clientName || ""} ${record.kind}`.toLowerCase().includes(normalized))
      .sort((left, right) => scoreRecord(left) - scoreRecord(right) || left.name.localeCompare(right.name))
      .slice(0, 8)
      .map((record) => ({ id: record.id, type: "record", label: record.name, detail: `${resultType(record)}${record.clientName ? ` · ${record.clientName}` : ""}`, record }))
    const members: CommandResult[] = state.members
      .filter((member) => `${member.email} ${displayName({ email: member.email, role: member.role, display_name: member.display_name })}`.toLowerCase().includes(normalized))
      .slice(0, 5)
      .map((member) => ({ id: member.email, type: "person", label: displayName({ email: member.email, role: member.role, display_name: member.display_name }), detail: `${member.email} · ${member.role}`, member }))
    return [...records, ...members].slice(0, 10)
  }, [query, state])

  useEffect(() => setActiveIndex(0), [query, results.length])

  function choose(result: CommandResult) {
    setOpen(false)
    if (result.type === "person" && result.member) {
      onOpenPerson(result.member.email)
      return
    }
    if (result.record) {
      onNavigate(sectionForRecord(result.record))
      onOpenRecord(result.record)
    }
  }

  if (!open) return null
  return <div className={styles.commandBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
    <section className={styles.commandDialog} role="dialog" aria-modal="true" aria-labelledby="command-title">
      <h2 id="command-title" className="sr-only">Search workspace</h2>
      <div className={styles.commandSearch}><Search aria-hidden="true" /><input ref={inputRef} type="search" role="combobox" aria-label="Search clients, tasks, invoices, creatives, and people" aria-expanded={open} aria-controls="command-results" aria-activedescendant={results[activeIndex] ? `command-option-${activeIndex}` : undefined} aria-autocomplete="list" aria-haspopup="listbox" placeholder="Search clients, tasks, invoices, creatives, people…" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
        if (event.key === "ArrowDown" && results.length) { event.preventDefault(); setActiveIndex((index) => (index + 1) % results.length) }
        if (event.key === "ArrowUp" && results.length) { event.preventDefault(); setActiveIndex((index) => (index - 1 + results.length) % results.length) }
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) return
        if (event.key === "Enter" && results[activeIndex]) { event.preventDefault(); choose(results[activeIndex]) }
      }} /><kbd><Command aria-hidden="true" /> K</kbd><button type="button" aria-label="Close search" onClick={() => setOpen(false)}><X aria-hidden="true" /></button></div>
      <div className={styles.commandResults} id="command-results" role="listbox" aria-label="Search results">
        {results.map((result, index) => <button type="button" key={`${result.type}:${result.id}`} id={`command-option-${index}`} role="option" aria-selected={index === activeIndex} className={styles.commandResult} onMouseEnter={() => setActiveIndex(index)} onClick={() => choose(result)}>
          <span className={styles.commandResultIcon} aria-hidden="true">{result.type === "person" ? <UsersRound /> : <Search />}</span><span><strong>{result.label}</strong><small>{result.detail}</small></span>
        </button>)}
        {query.trim() && !results.length ? <p className={styles.commandEmpty}>No matching clients, tasks, invoices, creatives, or people.</p> : !query.trim() ? <p className={styles.commandHint}>Type to search the records you can access.</p> : null}
      </div>
      <footer className={styles.commandFooter}><span>Search is limited to your role and client access.</span><kbd>Esc</kbd></footer>
    </section>
  </div>
}
