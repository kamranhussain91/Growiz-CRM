import { createHash } from 'node:crypto'
import { Resend } from 'resend'

export const defaultNotificationPreferences = {
  newMessages: true,
  taskAssigned: true,
  dueTomorrow: true,
  taskOverdue: true,
  creativeReview: true,
  changeRequested: true,
  invoiceIssued: true,
  paymentReminder: true,
  paymentReported: true,
  paymentConfirmed: true,
  meetingReminder: true,
  clientReports: true,
  newLeads: true,
  recurringReminder: true,
  accountSecurity: true,
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
const query = (db, sql, ...args) => db.prepare(sql).bind(...args)

function senderAddress(env) {
  const domain = String(env.RESEND_EMAIL_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain)) return ''
  return `Growiz Media <notifications@${domain}>`
}

function absoluteLink(env, path) {
  const base = String(env.GROWIZ_APP_URL || env.VERCEL_PROJECT_PRODUCTION_URL || env.VERCEL_URL || '').trim()
  if (!base || !path) return ''
  try {
    const url = new URL(base.includes('://') ? base : `https://${base}`)
    if (url.protocol !== 'https:') return ''
    return new URL(path, url).toString()
  } catch {
    return ''
  }
}

async function deliverEmail(db, env, item, sendEmail) {
  const preference = String(item.preference || '')
  const recipient = String(item.email || '').trim().toLowerCase()
  if (!Object.hasOwn(defaultNotificationPreferences, preference) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) return false

  const member = await query(db, 'SELECT email FROM members WHERE email=? AND active=1', recipient).first()
  if (!member) return false
  const saved = await query(db, 'SELECT preferences FROM notification_preferences WHERE email=?', recipient).first()
  if (saved) {
    try {
      if (JSON.parse(String(saved.preferences || '{}'))?.[preference] === false) return false
    } catch {
      return false
    }
  }

  const from = senderAddress(env)
  if (!from || !env.RESEND_API_KEY) return false
  const now = Date.now()
  const inserted = await query(db, `INSERT OR IGNORE INTO notification_email_deliveries
    (notification_id,email,preference,status,updated_at) VALUES(?,?,?,'sending',?)`, item.id, recipient, preference, now).run()
  if (!inserted.meta.changes) {
    const existing = await query(db, 'SELECT status,updated_at FROM notification_email_deliveries WHERE notification_id=? AND email=? AND preference=?', item.id, recipient, preference).first()
    if (!existing || existing.status === 'sent' || (existing.status === 'sending' && now - Number(existing.updated_at || 0) < 10 * 60 * 1000)) return false
    const claimed = await query(db, `UPDATE notification_email_deliveries SET status='sending',updated_at=?
      WHERE notification_id=? AND email=? AND preference=? AND (status='failed' OR (status='sending' AND updated_at<=?))`,
    now, item.id, recipient, preference, now - 10 * 60 * 1000).run()
    if (!claimed.meta.changes) return false
  }

  const href = absoluteLink(env, item.href)
  const summary = String(item.summary || '').slice(0, 3000)
  const linkMarkup = href ? `<p><a href="${escapeHtml(href)}">Open your Growiz workspace</a></p>` : '<p>Sign in to your Growiz workspace to view this update.</p>'
  const message = {
    from,
    to: [recipient],
    subject: String(item.subject || 'Growiz workspace update').slice(0, 180),
    text: `${summary}\n\n${href || 'Sign in to your Growiz workspace to view this update.'}`,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#18212f"><p>${escapeHtml(summary).replace(/\n/g, '<br>')}</p>${linkMarkup}<p style="color:#667085;font-size:12px">Manage email notifications in your Growiz preferences.</p></div>`,
    tags: [{ name: 'category', value: preference }],
  }
  const idempotencyKey = `growiz-${createHash('sha256').update(`${item.id}:${recipient}:${preference}`).digest('hex')}`

  try {
    const sender = sendEmail || (async (options, requestOptions) => new Resend(env.RESEND_API_KEY).emails.send(options, requestOptions))
    // Resend allows 10 emails a second: real sends are spaced out, and a rate-limited send is retried once.
    if (!sendEmail) await sendSlot()
    let { data, error } = await sender(message, { idempotencyKey })
    if (!sendEmail && error && /too many requests|rate limit/i.test(String(error.message || error.name || ''))) {
      await new Promise((resolve) => setTimeout(resolve, 1200))
      await sendSlot()
      ;({ data, error } = await sender(message, { idempotencyKey }))
    }
    if (error || !data) {
      await query(db, `UPDATE notification_email_deliveries SET status='failed',updated_at=?
        WHERE notification_id=? AND email=? AND preference=?`, Date.now(), item.id, recipient, preference).run()
      console.error('[Growiz CRM] Resend notification delivery failed.', error?.message || 'No message ID returned.')
      return false
    }
    await query(db, `UPDATE notification_email_deliveries SET status='sent',sent_at=?,updated_at=?
      WHERE notification_id=? AND email=? AND preference=?`, Date.now(), Date.now(), item.id, recipient, preference).run()
    return true
  } catch (error) {
    await query(db, `UPDATE notification_email_deliveries SET status='failed',updated_at=?
      WHERE notification_id=? AND email=? AND preference=?`, Date.now(), item.id, recipient, preference).run()
    console.error('[Growiz CRM] Resend notification delivery failed.', error instanceof Error ? error.message : 'Network error.')
    return false
  }
}

let nextSendAt = 0
const SEND_GAP_MS = 130
async function sendSlot() {
  const now = Date.now()
  const slot = Math.max(now, nextSendAt)
  nextSendAt = slot + SEND_GAP_MS
  if (slot > now) await new Promise((resolve) => setTimeout(resolve, slot - now))
}

export async function sendGrowizNotification(db, env, notification, sendEmail) {
  const recipients = [...new Set((notification.emails || []).map((email) => String(email || '').trim().toLowerCase()).filter(Boolean))]
  const results = await Promise.all(recipients.map((email) => deliverEmail(db, env, { ...notification, email }, sendEmail)))
  return results.filter(Boolean).length
}

export async function sendPreferenceEmails(db, env, notification, sendEmail) {
  return sendGrowizNotification(db, env, {
    id: String(notification.eventKey || ''),
    emails: Array.isArray(notification.recipients) ? notification.recipients : [],
    preference: notification.preference,
    subject: notification.subject,
    summary: notification.text,
    href: notification.href || '/',
  }, sendEmail)
}

export async function adminNotificationEmails(db) {
  const rows = await query(db, "SELECT email FROM members WHERE active=1 AND role IN ('owner','admin') ORDER BY email").all()
  return rows.results.map((row) => row.email)
}

/** The business owner, plus team members whose role covers this kind of update (managers: work, accountants: billing). */
export async function clientNotificationEmails(db, clientId, audience = 'work') {
  const role = audience === 'billing' ? 'accountant' : 'manager'
  const rows = await query(db, "SELECT email FROM members WHERE active=1 AND role='client' AND client=? AND (email NOT IN (SELECT email FROM client_staff) OR email IN (SELECT email FROM client_staff WHERE role=?)) ORDER BY email", clientId, role).all()
  return rows.results.map((row) => row.email)
}

export async function teamNotificationEmails(db, clientId) {
  if (!clientId) return []
  const rows = await query(db, `SELECT m.email FROM members m
    JOIN client_team_assignments a ON a.member_email=m.email
    WHERE m.active=1 AND m.role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND a.client_id=? ORDER BY m.email`, clientId).all()
  return rows.results.map((row) => row.email)
}

export async function workgroupNotificationEmails(db, clientId, { includeClients = true } = {}) {
  const [admins, team, clients] = await Promise.all([
    adminNotificationEmails(db),
    teamNotificationEmails(db, clientId),
    includeClients ? clientNotificationEmails(db, clientId) : Promise.resolve([]),
  ])
  return [...new Set([...admins, ...team, ...clients])]
}

export async function clientNotificationRecipients(db, clientId, includeTeam = false) {
  return includeTeam ? workgroupNotificationEmails(db, clientId) : clientNotificationEmails(db, clientId)
}

export async function taskNotificationRecipients(db, task, includeClients = true) {
  return workgroupNotificationEmails(db, typeof task === 'string' ? task : task?.client, { includeClients })
}

function dayOffset(date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null
  const due = new Date(`${date}T00:00:00.000Z`)
  if (!Number.isFinite(due.getTime()) || due.toISOString().slice(0, 10) !== date) return null
  return Math.round((due.getTime() - today.getTime()) / 86_400_000)
}

export async function sendDueTaskNotifications(db, env, now = new Date(), sendEmail, todayKey) {
  // todayKey is the workspace-local date (Settings timezone); defaults to the UTC date.
  const today = new Date(`${todayKey || now.toISOString().slice(0, 10)}T00:00:00.000Z`)
  const rows = await query(db, "SELECT id,name,client,assignee,data FROM records WHERE kind='task'").all()
  let delivered = 0
  for (const row of rows.results) {
    let data
    try { data = JSON.parse(String(row.data || '{}')) } catch { continue }
    if (['complete', 'completed', 'done'].includes(String(data.status || '').toLowerCase())) continue
    const due = String(data.dueDate || data.date || '')
    const offset = dayOffset(due, today)
    if (offset !== 1 && !(offset !== null && offset < 0)) continue
    const preference = offset === 1 ? 'dueTomorrow' : 'taskOverdue'
    const label = offset === 1 ? 'Due tomorrow' : 'Task overdue'
    const eventId = `task-${preference === 'dueTomorrow' ? 'due-tomorrow' : 'overdue'}:${row.id}:${due}`
    // Unassigned tasks are only visible to admins, so only admins are reminded about them.
    const emails = String(row.assignee || '').trim() ? await workgroupNotificationEmails(db, row.client, { includeClients: data.visibility !== 'internal' }) : await adminNotificationEmails(db)
    delivered += await sendGrowizNotification(db, env, {
      preference,
      id: eventId,
      emails,
      subject: `${label}: ${row.name}`,
      summary: `${label}: ${row.name}${due ? ` (due ${due})` : ''}`,
      href: '/#task',
    }, sendEmail)
  }
  return { delivered, scanned: rows.results.length }
}
