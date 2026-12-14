"use client"

import { useMemo, useState } from "react"
import { ArrowRight, Clock3, Plus } from "lucide-react"
import type { CrmRecord, CrmState } from "./types"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { clientCan, isAdminRole } from "./roles"
import { isClientRequest, requestCreatedAt, requestOverdue, requestStatus, requestTarget, RESPONSE_HOURS, waitedLabel } from "./requests-data"
import "./portal.css"

const STATUS_TONE: Record<string, string> = { Received: "is-received", "In progress": "is-progress", "Waiting on you": "is-waiting", Done: "is-done" }
const dateTime = (ms: number) => ms ? new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(ms)) : ""

/** Client requests: the client raises them and follows their status; admins work them from one queue with a response target. */
export function RequestsPage({ state, onNewRequest, onOpenRecord }: { state: CrmState; onNewRequest?: () => void; onOpenRecord: (record: CrmRecord) => void }) {
  const admin = isAdminRole(state.user.role)
  const canRequest = clientCan(state.user, "request")
  const [view, setView] = useState<"open" | "overdue" | "waiting" | "done" | "all">(admin ? "open" : "all")
  const [client, setClient] = useState("")
  const now = Date.now()
  const requests = useMemo(() => state.records.filter(isClientRequest).sort((a, b) => requestCreatedAt(b) - requestCreatedAt(a)), [state.records])
  const scoped = requests.filter((record) => !client || record.client === client)
  const open = scoped.filter((record) => requestStatus(record) !== "Done")
  const overdue = scoped.filter((record) => requestOverdue(record, now))
  const waiting = scoped.filter((record) => requestStatus(record) === "Waiting on you")
  const done = scoped.filter((record) => requestStatus(record) === "Done")
  const list = view === "open" ? open : view === "overdue" ? overdue : view === "waiting" ? waiting : view === "done" ? done : scoped
  const clients = useMemo(() => [...new Map(requests.map((record) => [record.client || "", record.clientName || "Client"])).entries()].filter(([id]) => id).sort((a, b) => a[1].localeCompare(b[1])), [requests])

  return <div className="portal-page requests-page">
    <PageHeader eyebrow={admin ? "CLIENT REQUESTS" : "REQUESTS"} title="Requests" description={admin ? `Everything clients asked for, with a ${RESPONSE_HOURS}-hour response target on working days.` : `Ask the Growiz team for anything and follow it here. We reply within ${RESPONSE_HOURS} working hours (Monday to Friday).`} actions={canRequest && onNewRequest ? <button className="button-primary" type="button" onClick={onNewRequest}><Plus aria-hidden="true" /> New request</button> : null} />
    <div className="stat-grid portal-stat-row">
      <StatCard label="Open" value={open.length} detail="Received or in progress" onClick={() => setView("open")} />
      {admin ? <StatCard label="Past response time" value={overdue.length} detail={`Not picked up within ${RESPONSE_HOURS} working hours`} tone={overdue.length ? "danger" : "default"} onClick={() => setView("overdue")} /> : null}
      <StatCard label={admin ? "Waiting on client" : "Waiting on you"} value={waiting.length} detail={admin ? "Sent back for review" : "Needs your review or reply"} tone={waiting.length ? "warning" : "default"} onClick={() => setView("waiting")} />
      <StatCard label="Done" value={done.length} detail="Completed requests" onClick={() => setView("done")} />
    </div>
    <section className="overview-panel">
      <div className="overview-panel-heading portal-toolbar">
        <div className="portal-segmented" role="group" aria-label="Filter requests">{(admin ? ["open", "overdue", "waiting", "done", "all"] as const : ["all", "open", "waiting", "done"] as const).map((key) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>{{ open: "Open", overdue: "Overdue", waiting: admin ? "Waiting on client" : "Waiting on you", done: "Done", all: "All" }[key]}</button>)}</div>
        {admin && clients.length > 1 ? <select className="portal-select" aria-label="Client" value={client} onChange={(event) => setClient(event.target.value)}><option value="">All clients</option>{clients.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select> : null}
      </div>
      {list.length ? <ul className="request-list">{list.map((record) => {
        const status = requestStatus(record), created = requestCreatedAt(record), target = requestTarget(record), late = requestOverdue(record, now)
        return <li key={record.id}><button type="button" onClick={() => onOpenRecord(record)}>
          <span className="request-type">{String(record.data.requestType || "Request")}</span>
          <span className="request-main"><strong>{record.name}</strong><small>{admin ? `${record.clientName || "Client"} · ` : ""}Sent {dateTime(created)}{record.data.dueDate ? ` · needed by ${String(record.data.dueDate)}` : ""}</small></span>
          {admin && status === "Received" ? <span className={`request-sla ${late ? "is-late" : ""}`}><Clock3 aria-hidden="true" />{late ? `Waiting ${waitedLabel(now - created)}` : target ? `Reply by ${dateTime(target)}` : ""}</span> : null}
          <span className={`request-status ${STATUS_TONE[status]}`}>{status}</span>
          <ArrowRight aria-hidden="true" className="request-arrow" />
        </button></li>
      })}</ul> : <EmptyState title={view === "overdue" ? "Nothing past the response time" : "No requests here"} description={admin ? "Requests from clients appear here as soon as they are sent." : canRequest ? "Use New request to ask for a creative, an ad change, a budget change or anything else." : "Requests from your business appear here."} />}
    </section>
  </div>
}
