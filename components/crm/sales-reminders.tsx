"use client"

import { useCallback, useEffect, useState } from "react"
import { crmAction } from "./client-api"
import { showToast } from "./feedback"
import "./automation.css"

type Item = { id: string; lead: string; kind: string; due: string; prompt: string; name: string; stage: string; suggested: string }

/** The client's own reminders, shown above their leads. Hidden when there are none. The agency has no access to this list. */
export function SalesReminders({ onOpenLead, reloadKey }: { onOpenLead: (id: string) => void; reloadKey: number }) {
  const [items, setItems] = useState<Item[]>([]), [today, setToday] = useState("")
  const load = useCallback(async () => { try { const data = await crmAction<{ items: Item[]; today: string }>({ action: "salesQueueList" }); setItems(data.items); setToday(data.today) } catch { setItems([]) } }, [])
  useEffect(() => { void load() }, [load, reloadKey])
  if (!items.length) return null
  async function done(item: Item, optOut: boolean) {
    try { await crmAction({ action: "salesQueueDone", id: item.id, optOut }); showToast(optOut ? "They will not be suggested again." : "Reminder done."); await load() } catch (reason) { showToast(reason instanceof Error ? reason.message : "The reminder could not be saved.") }
  }
  return <section className="overview-panel auto-reminders" aria-label="Next steps">
    <div className="overview-panel-heading"><div><h2>Next steps</h2><p>Reminders for your team. Nothing is sent automatically.</p></div><span className="auto-count">{items.length}</span></div>
    <ul className="auto-list-plain">{items.slice(0, 8).map((item) => <li key={item.id} className="auto-row"><div className="auto-row-main"><strong>{item.name}</strong><small>{item.prompt}</small></div><div className="auto-row-side"><span>{item.kind === "new" ? "New lead" : item.due < today ? "Late follow-up" : "Follow-up today"}</span>{item.suggested ? <small>Suggested: {item.suggested}</small> : null}</div><div className="auto-actions"><button type="button" className="inline-action" onClick={() => onOpenLead(item.lead)}>Open</button><button type="button" className="inline-action" onClick={() => void done(item, false)}>Done</button><button type="button" className="inline-action" onClick={() => void done(item, true)}>Opted out</button></div></li>)}</ul>
    {items.length > 8 ? <p className="auto-note">{items.length - 8} more after these.</p> : null}
  </section>
}
