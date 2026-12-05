"use client"

import { useMemo, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react"
import type { CrmState } from "./types"
import { EmptyState } from "./design-system"
import { formatCrmDateTime } from "./productivity-data"
import styles from "./productivity.module.css"

const weekdayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

export function MeetingCalendar({ state, onOpenClientMeetings, onNavigate }: {
  state: CrmState
  onOpenClientMeetings: (clientId: string) => void
  onNavigate: (route: string) => void
}) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`
  const days = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1)
    const start = new Date(first)
    start.setDate(first.getDate() - first.getDay())
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start)
      date.setDate(start.getDate() + index)
      return date
    })
  }, [monthKey])
  const meetings = state.meetings || []
  const clients = new Map(state.records.filter((record) => record.kind === "client").map((client) => [client.id, client.name]))
  const monthMeetings = meetings.filter((meeting) => meeting.starts_at.startsWith(monthKey)).sort((a, b) => a.starts_at.localeCompare(b.starts_at))

  return <section className={`overview-panel ${styles.calendarPanel}`} aria-labelledby="meeting-calendar-title">
    <div className="workflow-panel-heading"><div><h2 id="meeting-calendar-title">Meeting calendar</h2><p>Scheduled conversations across your visible client accounts.</p></div><div className={styles.calendarControls}><button className="icon-button" type="button" aria-label="Previous month" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}><ChevronLeft aria-hidden="true" /></button><strong>{new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(month)}</strong><button className="icon-button" type="button" aria-label="Next month" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}><ChevronRight aria-hidden="true" /></button></div></div>
    {meetings.length ? <div className={styles.calendarLayout}>
      <div className={styles.calendarGrid} role="grid" aria-label={new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(month)}>
        {weekdayLabels.map((day) => <span className={styles.calendarWeekday} key={day} role="columnheader">{day}</span>)}
        {days.map((date) => {
          const key = dateKey(date)
          const onDay = monthMeetings.filter((meeting) => meeting.starts_at.slice(0, 10) === key)
          return <div key={key} role="gridcell" aria-label={`${new Intl.DateTimeFormat("en", { dateStyle: "full" }).format(date)}${onDay.length ? `, ${onDay.length} meeting${onDay.length === 1 ? "" : "s"}` : ""}`} className={`${styles.calendarDay} ${date.getMonth() !== month.getMonth() ? styles.outsideMonth : ""} ${key === dateKey(new Date()) ? styles.todayCell : ""}`}>
            <span>{date.getDate()}</span>
            {onDay.slice(0, 2).map((meeting) => <button className={styles.calendarEvent} key={meeting.id} type="button" onClick={() => onOpenClientMeetings(meeting.client_id)} title={`${meeting.title} · ${clients.get(meeting.client_id) || "Client"}`}><small>{new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(new Date(meeting.starts_at))}</small><strong>{meeting.title}</strong></button>)}
            {onDay.length > 2 ? <small className={styles.calendarOverflow}>+{onDay.length - 2} more</small> : null}
          </div>
        })}
      </div>
      <aside className={styles.upcomingMeetings} aria-label="Meetings this month">
        <h3><CalendarDays aria-hidden="true" /> This month</h3>
        {monthMeetings.map((meeting) => <button className={styles.upcomingMeeting} type="button" key={meeting.id} onClick={() => onOpenClientMeetings(meeting.client_id)}><span><strong>{meeting.title}</strong><small>{clients.get(meeting.client_id) || "Client"}</small><small><Clock3 aria-hidden="true" /> {formatCrmDateTime(meeting.starts_at)}</small></span></button>)}
        {!monthMeetings.length ? <p className={styles.commandHint}>No meetings scheduled this month.</p> : null}
      </aside>
    </div> : <EmptyState title="No meetings scheduled" description="Meetings will appear here as clients and teams plan their next steps." action={<button className="button-secondary" type="button" onClick={() => onNavigate("client")}>Open client hubs</button>} />}
  </section>
}
