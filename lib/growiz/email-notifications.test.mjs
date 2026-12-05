import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { defaultNotificationPreferences, sendDueTaskNotifications, sendPreferenceEmails } from './email-notifications.mjs'

const env = {
  RESEND_API_KEY: 'test-key',
  RESEND_EMAIL_DOMAIN: 'growiz.test',
  GROWIZ_APP_URL: 'https://crm.growiz.test',
}

function addMember(db, email, role, client = '') {
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run(email, email, role, client)
}

function query(db, sql, ...args) {
  return db.prepare(sql).bind(...args)
}

test('Resend delivery respects each recipient preference and deduplicates successful emails', async () => {
  const db = database(':memory:')
  addMember(db, 'owner@example.test', 'owner')
  addMember(db, 'client@example.test', 'client', 'client-a')
  db.sql.prepare('INSERT INTO notification_preferences(email,preferences,updated_at) VALUES(?,?,?)')
    .run('client@example.test', JSON.stringify({ newMessages: false }), Date.now())
  const messages = []
  const requestOptions = []
  const send = async (message, options) => { messages.push(message); requestOptions.push(options); return { data: { id: `resend-${messages.length}` }, error: null } }
  const event = {
    recipients: ['client@example.test', 'owner@example.test'],
    preference: 'newMessages',
    eventKey: 'task-message:message-1',
    subject: 'New message',
    text: '<script>alert("x")</script>',
    href: '/#task',
  }

  assert.equal(await sendPreferenceEmails(db, env, event, send), 1)
  assert.equal(messages.length, 1)
  assert.deepEqual(messages[0].to, ['owner@example.test'])
  assert.match(requestOptions[0].idempotencyKey, /^growiz-[a-f0-9]{64}$/)
  assert.equal(messages[0].idempotencyKey, undefined)
  assert.match(messages[0].html, /&lt;script&gt;/)
  assert.match(messages[0].html, /https:\/\/crm\.growiz\.test\/#task/)
  assert.equal(await sendPreferenceEmails(db, env, event, send), 0)
  assert.equal(messages.length, 1)
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS count FROM notification_email_deliveries WHERE status='sent'").get().count, 1)
  assert.equal(defaultNotificationPreferences.paymentConfirmed, true)
  assert.equal(defaultNotificationPreferences.paymentReminder, true)
  db.sql.close()
})

test('invoice reminder emails honor the recipient preference and deduplicate', async () => {
  const db = database(':memory:')
  addMember(db, 'client@example.test', 'client', 'client-a')
  db.sql.prepare('INSERT INTO notification_preferences(email,preferences,updated_at) VALUES(?,?,?)')
    .run('client@example.test', JSON.stringify({ paymentReminder: false }), Date.now())
  const messages = []
  const send = async (message) => { messages.push(message); return { data: { id: 'resend-reminder' }, error: null } }
  const reminder = { recipients: ['client@example.test'], preference: 'paymentReminder', eventKey: 'invoice-reminder:invoice-1:2', subject: 'Payment reminder', text: 'There is a balance due.', href: '/#finance' }

  assert.equal(await sendPreferenceEmails(db, env, reminder, send), 0)
  assert.equal(messages.length, 0)
  db.sql.prepare('UPDATE notification_preferences SET preferences=? WHERE email=?')
    .run(JSON.stringify({ paymentReminder: true }), 'client@example.test')
  assert.equal(await sendPreferenceEmails(db, env, reminder, send), 1)
  assert.equal(messages[0].tags[0].value, 'paymentReminder')
  assert.equal(await sendPreferenceEmails(db, env, reminder, send), 0)
  assert.equal(messages.length, 1)
  db.sql.close()
})

test('daily due and overdue email reminders honor preferences and send once per task date', async () => {
  const db = database(':memory:')
  addMember(db, 'owner@example.test', 'owner')
  addMember(db, 'team@example.test', 'team')
  addMember(db, 'client@example.test', 'client', 'client-a')
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('client-a', 'client', 'Client A', '', '', JSON.stringify({ status: 'Active' }))
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-a', 'team@example.test')
  db.sql.prepare('INSERT INTO notification_preferences(email,preferences,updated_at) VALUES(?,?,?)')
    .run('team@example.test', JSON.stringify({ taskOverdue: false }), Date.now())
  db.sql.prepare('INSERT INTO notification_preferences(email,preferences,updated_at) VALUES(?,?,?)')
    .run('client@example.test', JSON.stringify({ dueTomorrow: false }), Date.now())
  const insert = db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
  insert.run('due-tomorrow', 'task', 'Prepare launch brief', 'client-a', 'team@example.test', JSON.stringify({ status: 'Pending', dueDate: '2026-12-04' }))
  insert.run('overdue', 'task', 'Review campaign assets', 'client-a', 'team@example.test', JSON.stringify({ status: 'In progress', dueDate: '2026-12-01' }))
  insert.run('complete', 'task', 'Finished task', 'client-a', 'team@example.test', JSON.stringify({ status: 'Complete', dueDate: '2026-12-01' }))
  const messages = []
  const send = async (message) => { messages.push(message); return { data: { id: `resend-${messages.length}` }, error: null } }
  const today = new Date('2026-12-03T12:00:00.000Z')

  const firstRun = await sendDueTaskNotifications(db, env, today, send)
  assert.equal(firstRun.scanned, 3)
  assert.equal(firstRun.delivered, 4)
  assert.equal(messages.length, 4)
  assert.equal(messages.filter((message) => message.subject.startsWith('Due tomorrow')).length, 2)
  assert.equal(messages.filter((message) => message.subject.startsWith('Task overdue')).length, 2)
  assert.equal((await sendDueTaskNotifications(db, env, today, send)).delivered, 0)
  assert.equal(messages.length, 4)
  db.sql.close()
})
