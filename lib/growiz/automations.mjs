// Daily automations run by the Vercel cron (/api/growiz/notifications/daily).
// Every job is idempotent: running it twice on the same day creates nothing new and sends no duplicate email
// (email deliveries are de-duplicated by notification id in sendGrowizNotification).
import { invoiceNumberExpression } from './invoice-number.mjs'
import { adminNotificationEmails, clientNotificationEmails, sendGrowizNotification } from './email-notifications.mjs'

const DEFAULT_TIMEZONE = 'Asia/Karachi'
const OVERDUE_REMINDER_DAYS = [1, 3, 7, 14, 30]
const query = (db, sql, ...args) => db.prepare(sql).bind(...args)
const parse = (value) => { try { return JSON.parse(String(value || '{}')) } catch { return {} } }

/** The workspace timezone from Settings (falls back to Pakistan time). */
export async function workspaceTimezone(db) {
  let row = null
  try { row = await query(db, "SELECT value FROM workspace_settings WHERE key='invoice_business_profile'").first() } catch { row = null }
  const zone = String(parse(row?.value).timezone || '').trim()
  if (!zone || zone === 'UTC') return DEFAULT_TIMEZONE
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return zone } catch { return DEFAULT_TIMEZONE }
}

/** Today's date (YYYY-MM-DD) in the given timezone. */
export function dateInZone(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function daysBetween(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`)
  return Number.isFinite(start) && Number.isFinite(end) ? Math.round((end - start) / 86_400_000) : null
}

/** Same day next month, clamped to the month's last day (31 Jan -> 28/29 Feb). */
export function addOneMonth(date) {
  const [year, month, day] = String(date).split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/** "2026-12-14T10:00" typed in a zone → the real instant. */
export function wallTimeInZone(value, zone) {
  const [date, clock = '00:00'] = String(value).split('T')
  const [y, mo, d] = date.split('-').map(Number), [h, mi] = clock.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess).map((part) => [part.type, part.value]))
  const asZone = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute))
  return new Date(guess - (asZone - guess))
}

function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * Issue next month's copy of every recurring invoice whose next date has arrived.
 * The new invoice carries the recurring flag forward and the old one is switched off,
 * inside one batch, so a re-run can never create the same month twice.
 */
export async function generateRecurringInvoices(db, today, { notify } = {}) {
  const rows = (await query(db, "SELECT id,name,client,data FROM records WHERE kind='invoice' AND json_extract(data,'$.recurring')='true'").all()).results
  const created = []
  for (const row of rows) {
    const data = parse(row.data)
    if (['Draft', 'Void'].includes(String(data.status)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))) continue
    const nextDate = addOneMonth(data.date)
    if (nextDate > today) continue
    const termDays = Math.max(0, daysBetween(data.date, data.due || data.date) ?? 0)
    const now = Date.now(), id = crypto.randomUUID()
    const { timeline, paymentReports, clientNotifiedAt, clientLastViewedAt, number, attachments, ...carry } = data
    const nextData = {
      ...carry,
      status: 'Pending',
      date: nextDate,
      due: addDays(nextDate, termDays),
      recurring: 'true',
      recurringParent: row.id,
      clientNotifiedAt: now,
      timeline: [{ id: crypto.randomUUID(), event: 'created', label: 'Recurring invoice issued automatically', actor: 'Growiz CRM', role: 'system', created: now }],
    }
    const parentData = { ...data, recurring: 'false', recurringNext: id, timeline: [...(Array.isArray(timeline) ? timeline : []), { id: crypto.randomUUID(), event: 'recurring', label: `Next month's invoice issued for ${nextDate}`, actor: 'Growiz CRM', role: 'system', created: now }].slice(-100) }
    const guard = "EXISTS(SELECT 1 FROM records WHERE id=? AND kind='invoice' AND json_extract(data,'$.recurring')='true')"
    await db.batch([
      query(db, `INSERT INTO records(id,kind,name,client,assignee,data,version) SELECT ?,?,?,?,?,json_set(?,'$.number',${invoiceNumberExpression}),1 WHERE ${guard}`, id, 'invoice', row.name, row.client, '', JSON.stringify(nextData), row.id),
      query(db, "UPDATE records SET data=?,version=version+1 WHERE id=? AND json_extract(data,'$.recurring')='true'", JSON.stringify(parentData), row.id),
    ])
    const inserted = await query(db, 'SELECT id FROM records WHERE id=?', id).first()
    if (!inserted) continue
    created.push(id)
    if (notify) await notify({ id: `invoice-recurring:${id}`, emails: await clientNotificationEmails(db, row.client), preference: 'invoiceIssued', subject: `New invoice: ${row.name}`, summary: `Your monthly invoice ${row.name} dated ${nextDate} is ready in your Growiz workspace.`, href: '/#client' })
  }
  return created
}

/** Email the client 1, 3, 7, 14 and 30 days after an unpaid invoice's due date. */
export async function sendOverdueInvoiceReminders(db, today, notify) {
  const invoices = (await query(db, "SELECT id,name,client,data FROM records WHERE kind='invoice'").all()).results
  const paidRows = (await query(db, "SELECT json_extract(data,'$.invoice') AS invoice, SUM(ROUND(json_extract(data,'$.amount')*100)) AS cents FROM records WHERE kind='payment' GROUP BY json_extract(data,'$.invoice')").all()).results
  const paid = new Map(paidRows.map((row) => [row.invoice, Number(row.cents || 0)]))
  let sent = 0
  for (const row of invoices) {
    const data = parse(row.data)
    if (['Draft', 'Void'].includes(String(data.status)) || !data.due) continue
    const balanceCents = Math.round(Number(data.amount || 0) * 100) - (paid.get(row.id) || 0)
    if (balanceCents <= 0) continue
    const overdue = daysBetween(data.due, today)
    if (!OVERDUE_REMINDER_DAYS.includes(overdue)) continue
    const currency = String(data.currency || 'PKR').toUpperCase()
    sent += await notify({ id: `invoice-overdue:${row.id}:${overdue}`, emails: await clientNotificationEmails(db, row.client), preference: 'paymentReminder', subject: `Payment reminder: ${row.name}`, summary: `${row.name} was due on ${data.due} and is ${overdue} day${overdue === 1 ? '' : 's'} overdue. Outstanding: ${currency} ${(balanceCents / 100).toLocaleString('en')}. You can pay and report the payment from your Growiz workspace.`, href: '/#client' })
  }
  return sent
}

/** Remind admins the day a recurring expense comes due. Money is never moved automatically. */
export async function sendRecurringExpenseReminders(db, today, notify) {
  const rows = (await query(db, "SELECT id,name,data FROM records WHERE kind='expense' AND json_extract(data,'$.recurring')='true'").all()).results
  let sent = 0
  for (const row of rows) {
    const data = parse(row.data)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))) continue
    let next = addOneMonth(data.date)
    while (next < today) next = addOneMonth(next)
    if (next !== today) continue
    sent += await notify({ id: `expense-recurring:${row.id}:${today}`, emails: await adminNotificationEmails(db), preference: 'recurringReminder', subject: `Recurring expense due: ${row.name}`, summary: `${row.name} (${String(data.currency || 'PKR')} ${Number(data.amount || 0).toLocaleString('en')}) is due again today. Record it in Finance once it is paid.`, href: '/#finance' })
  }
  return sent
}

/** Remind every meeting attendee the day before the meeting. */
export async function sendMeetingReminders(db, today, notify) {
  const tomorrow = addDays(today, 1)
  const rows = (await query(db, "SELECT m.id,m.title,m.starts_at,m.link,m.attendees,json_extract(c.data,'$.timezone') AS client_zone FROM meetings m LEFT JOIN records c ON c.id=m.client_id AND c.kind='client' WHERE substr(m.starts_at,1,10)=?", tomorrow).all()).results
  const zone = await workspaceTimezone(db)
  let sent = 0
  for (const row of rows) {
    let attendees = []
    try { attendees = JSON.parse(String(row.attendees || '[]')) } catch { attendees = [] }
    // Times are typed in the workspace zone; add the client's local time when they are abroad.
    let time = String(row.starts_at).slice(11, 16)
    const clientZone = String(row.client_zone || '')
    if (clientZone && clientZone !== zone) {
      try {
        const instant = wallTimeInZone(String(row.starts_at).slice(0, 16), zone)
        const local = new Intl.DateTimeFormat('en-GB', { timeZone: clientZone, hour: '2-digit', minute: '2-digit' }).format(instant)
        time = `${time} ${zone.split('/').pop().replace(/_/g, ' ')} time (${local} ${clientZone.split('/').pop().replace(/_/g, ' ')} time)`
      } catch { /* keep the plain time */ }
    }
    sent += await notify({ id: `meeting-reminder:${row.id}:${tomorrow}`, emails: attendees, preference: 'meetingReminder', subject: `Tomorrow at ${time}: ${row.title}`, summary: `Reminder: "${row.title}" is tomorrow (${tomorrow}) at ${time}.${row.link ? `\nJoin link: ${row.link}` : ''}`, href: '/#overview' })
  }
  return sent
}

export async function runDailyAutomations(db, env, now = new Date(), sendEmail) {
  const timeZone = await workspaceTimezone(db)
  const today = dateInZone(now, timeZone)
  const notify = (message) => sendGrowizNotification(db, env, message, sendEmail)
  const recurringInvoices = await generateRecurringInvoices(db, today, { notify })
  // Time-limited access (freelancers): switch off accounts whose end date has passed.
  const expired = await expireMemberAccess(db, now.getTime())
  return {
    timeZone,
    today,
    recurringInvoices: recurringInvoices.length,
    overdueReminders: await sendOverdueInvoiceReminders(db, today, notify),
    recurringExpenseReminders: await sendRecurringExpenseReminders(db, today, notify),
    meetingReminders: await sendMeetingReminders(db, today, notify),
    expiredAccess: expired,
  }
}

export async function expireMemberAccess(db, now = Date.now()) {
  const rows = (await query(db, "SELECT email FROM members WHERE active=1 AND access_until>0 AND access_until<? AND role NOT IN ('owner','admin')", now).all()).results
  for (const row of rows) {
    await query(db, 'UPDATE members SET active=0 WHERE email=?', row.email).run()
    await query(db, 'DELETE FROM workspace_sessions WHERE email=?', row.email).run()
  }
  return rows.length
}
