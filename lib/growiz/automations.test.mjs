import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { addOneMonth, dateInZone, generateRecurringInvoices, runDailyAutomations, sendMeetingReminders, sendOverdueInvoiceReminders } from './automations.mjs'

const env = { RESEND_API_KEY: 'test', RESEND_EMAIL_DOMAIN: 'example.com' }
function workspace() {
  const db = database(':memory:')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client@example.test', 'client', 'client', 'client-a')
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run('client-a', 'client', 'Client A', '', '', '{}')
  const add = (id, kind, data, client = 'client-a') => db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, kind, id, client, '', JSON.stringify(data))
  const sent = []
  const sendEmail = async (message) => { sent.push(message); return { data: { id: String(sent.length) } } }
  return { db, add, sent, sendEmail }
}

test('month arithmetic and timezone dates', () => {
  assert.equal(addOneMonth('2026-01-31'), '2026-02-28')
  assert.equal(addOneMonth('2026-12-15'), '2027-01-15')
  assert.equal(dateInZone(new Date('2026-12-09T20:00:00Z'), 'Asia/Karachi'), '2026-12-10')
  assert.equal(dateInZone(new Date('2026-12-09T20:00:00Z'), 'UTC'), '2026-12-09')
})

test('recurring invoices issue next month once and carry the schedule forward', async () => {
  const { db, add } = workspace()
  add('inv-1', 'invoice', { status: 'Pending', date: '2026-11-09', due: '2026-11-23', amount: 75000, currency: 'PKR', items: [{ description: 'Retainer', qty: 1, rate: 75000 }], recurring: 'true', number: 'INV-0001', timeline: [] })
  assert.deepEqual(await generateRecurringInvoices(db, '2026-12-08'), [], 'not due yet')
  const first = await generateRecurringInvoices(db, '2026-12-09')
  assert.equal(first.length, 1)
  assert.deepEqual(await generateRecurringInvoices(db, '2026-12-09'), [], 'a re-run creates nothing')
  const child = db.sql.prepare('SELECT data FROM records WHERE id=?').get(first[0])
  const data = JSON.parse(child.data)
  assert.equal(data.date, '2026-12-09')
  assert.equal(data.due, '2026-12-23')
  assert.equal(data.status, 'Pending')
  assert.equal(data.number, 'INV-0002')
  assert.equal(data.recurring, 'true')
  assert.equal(JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get('inv-1').data).recurring, 'false')
  db.sql.close()
})

test('overdue reminders go to the client on day 1, 3, 7, 14 and 30 only, not for paid invoices', async () => {
  const { db, add, sent, sendEmail } = workspace()
  add('inv-late', 'invoice', { status: 'Pending', date: '2026-11-01', due: '2026-12-06', amount: 30000, currency: 'PKR' })
  add('inv-paid', 'invoice', { status: 'Pending', date: '2026-11-01', due: '2026-12-06', amount: 1000, currency: 'PKR' })
  add('pay-1', 'payment', { invoice: 'inv-paid', amount: 1000 })
  const { sendGrowizNotification } = await import('./email-notifications.mjs')
  const notify = (message) => sendGrowizNotification(db, env, message, sendEmail)
  assert.equal(await sendOverdueInvoiceReminders(db, '2026-12-08', notify), 0, 'day 2 is skipped')
  assert.equal(await sendOverdueInvoiceReminders(db, '2026-12-09', notify), 1, 'day 3')
  assert.equal(await sendOverdueInvoiceReminders(db, '2026-12-09', notify), 0, 'no duplicate on re-run')
  assert.deepEqual(sent.map((message) => message.to[0]), ['client@example.test'])
  assert.match(sent[0].text, /3 days overdue/)
  db.sql.close()
})

test('meeting reminders are sent to attendees the day before', async () => {
  const { db, sent, sendEmail } = workspace()
  db.sql.prepare('INSERT INTO meetings(id,client_id,title,starts_at,link,attendees,agenda,notes,action_items,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('m1', 'client-a', 'Monthly review', '2026-12-10T15:00', 'https://meet.example.com/x', JSON.stringify(['client@example.test', 'owner@example.test']), '', '', '[]', 'owner@example.test', 1, 1)
  const { sendGrowizNotification } = await import('./email-notifications.mjs')
  const notify = (message) => sendGrowizNotification(db, env, message, sendEmail)
  assert.equal(await sendMeetingReminders(db, '2026-12-08', notify), 0)
  assert.equal(await sendMeetingReminders(db, '2026-12-09', notify), 2)
  assert.match(sent[0].subject, /Tomorrow at 15:00: Monthly review/)
  db.sql.close()
})

test('daily automations use the workspace timezone', async () => {
  const { db, sendEmail } = workspace()
  const result = await runDailyAutomations(db, env, new Date('2026-12-09T20:00:00Z'), sendEmail)
  assert.equal(result.timeZone, 'Asia/Karachi')
  assert.equal(result.today, '2026-12-10')
  db.sql.close()
})
