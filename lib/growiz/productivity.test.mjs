import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './database.mjs';
import { api } from './api.mjs';
import { gateway } from './gateway.mjs';
import { verifyWorkspacePassword } from './passwords.mjs';

const base = 'https://crm.test';

function harness() {
  const db = database(':memory:');
  const env = { DB: db, OWNER_EMAIL: 'owner@example.test' };
  async function call(email, payload, cookie = '') {
    const headers = new Headers({ Origin: base, 'Content-Type': 'application/json' });
    if (email) {
      headers.set('oai-authenticated-user-email', email);
      headers.set('oai-authenticated-user-id', email);
    }
    if (cookie) headers.set('Cookie', cookie);
    const response = await api(new Request(`${base}/api?route=crm`, {
      method: payload ? 'POST' : 'GET', headers, body: payload ? JSON.stringify(payload) : undefined,
    }), env);
    return { response, status: response.status, ...(await response.json()) };
  }
  return { db, env, call };
}

async function unlockCookie(env, email, password) {
  const headers = new Headers({ Origin: base, 'Content-Type': 'application/json', 'oai-authenticated-user-email': email, 'oai-authenticated-user-id': email });
  const response = await api(new Request(`${base}/api?route=crm`, { method: 'POST', headers, body: JSON.stringify({ action: 'unlock', password }) }), env);
  assert.equal(response.status, 200);
  return response.headers.get('Set-Cookie').split(';')[0];
}

test('invite links activate a member once and self-service password changes preserve their session', async () => {
  const { db, env, call } = harness();
  const client = await call('owner@example.test', { kind: 'client', name: 'Northstar Wellness', data: { status: 'Active', contact: 'Elena Park', email: 'elena@example.test' } });
  assert.equal(client.status, 200);
  const invited = await call('owner@example.test', { action: 'inviteMember', email: 'elena@example.test', role: 'client', client: client.id, display_name: 'Elena Park' });
  assert.equal(invited.status, 200);
  assert.equal(typeof invited.inviteToken, 'string');
  assert.equal((await call('elena@example.test')).status, 403);
  const storedHash = db.sql.prepare('SELECT token_hash FROM workspace_invites WHERE email=?').get('elena@example.test').token_hash;
  assert.notEqual(storedHash, invited.inviteToken);

  const publicHeaders = new Headers({ Origin: base, 'Content-Type': 'application/json' });
  const accepted = await api(new Request(`${base}/api?route=crm`, { method: 'POST', headers: publicHeaders, body: JSON.stringify({ action: 'acceptInvite', token: invited.inviteToken, password: 'ElenaWorkspace2026!' }) }), env);
  assert.equal(accepted.status, 200);
  assert.equal(db.sql.prepare('SELECT active FROM members WHERE email=?').get('elena@example.test').active, 1);
  const savedPassword = db.sql.prepare('SELECT salt,digest FROM workspace_passwords WHERE email=?').get('elena@example.test');
  assert.equal(await verifyWorkspacePassword('ElenaWorkspace2026!', savedPassword.salt, savedPassword.digest), true);
  const reused = await api(new Request(`${base}/api?route=crm`, { method: 'POST', headers: publicHeaders, body: JSON.stringify({ action: 'acceptInvite', token: invited.inviteToken, password: 'ElenaWorkspace2026!' }) }), env);
  assert.equal(reused.status, 410);

  const cookie = await unlockCookie(env, 'elena@example.test', 'ElenaWorkspace2026!');
  const updated = await call('elena@example.test', { action: 'changePassword', currentPassword: 'ElenaWorkspace2026!', newPassword: 'NewElenaPassword2026!' }, cookie);
  assert.equal(updated.status, 200, JSON.stringify(updated));
  const preferences = { newMessages: false, taskAssigned: true, dueTomorrow: true, taskOverdue: true, creativeReview: true, changeRequested: true, invoiceIssued: true, paymentReminder: true, paymentReported: true, paymentConfirmed: true };
  assert.equal((await call('elena@example.test', { action: 'notificationPreferences', preferences }, cookie)).status, 200);
  assert.equal((await call('elena@example.test', { action: 'notificationsRead', ids: ['message:demo-notification'] }, cookie)).status, 200);
  const state = await call('elena@example.test', undefined, cookie);
  assert.equal(state.status, 200);
  assert.equal(state.notificationPreferences.newMessages, false);
  assert.deepEqual(state.notificationReadIds, ['message:demo-notification']);
  assert.equal(state.meetings.length, 0);
  assert.equal(db.sql.prepare('SELECT token_hash FROM workspace_invites WHERE email=?').get('elena@example.test'), undefined);
  db.sql.close();
});

test('meeting visibility follows client assignments and action conversion is idempotent', async () => {
  const { db, env, call } = harness();
  const client = await call('owner@example.test', { kind: 'client', name: 'Northstar Wellness', data: { status: 'Active', contact: 'Elena Park', email: 'elena@example.test' } });
  assert.equal(client.status, 200);
  assert.equal((await call('owner@example.test', { action: 'member', email: 'maya@example.test', role: 'team', clients: [client.id], display_name: 'Maya Chen' })).status, 200);
  const meeting = await call('owner@example.test', {
    action: 'saveMeeting', client_id: client.id, title: 'Campaign review', starts_at: '2026-12-12T10:00',
    link: 'https://meet.google.com/example', attendees: ['maya@example.test', 'elena@example.test'], agenda: 'Review the campaign.', notes: 'Internal notes.',
    action_items: [{ id: 'action-brief', title: 'Share the revised brief', dueDate: '2026-12-15', assignee: 'maya@example.test' }],
  });
  assert.equal(meeting.status, 200);

  const teamState = await call('maya@example.test');
  assert.equal(teamState.status, 200);
  assert.equal(teamState.meetings.length, 1);
  assert.equal(teamState.meetings[0].notes, 'Internal notes.');
  const created = await call('maya@example.test', { action: 'meetingActionToTask', meetingId: meeting.id, actionItemId: 'action-brief' });
  assert.equal(created.status, 200);
  const repeated = await call('maya@example.test', { action: 'meetingActionToTask', meetingId: meeting.id, actionItemId: 'action-brief' });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.taskId, created.taskId);
  const refreshedTeam = await call('maya@example.test');
  assert.equal(refreshedTeam.records.filter((record) => record.kind === 'task' && record.name === 'Share the revised brief').length, 1);
  assert.equal(refreshedTeam.meetings[0].action_items[0].taskId, created.taskId);

  const invited = await call('owner@example.test', { action: 'inviteMember', email: 'elena@example.test', role: 'client', client: client.id });
  assert.equal(invited.status, 200);
  const accept = new Request(`${base}/api?route=crm`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'acceptInvite', token: invited.inviteToken, password: 'ElenaWorkspace2026!' }) });
  assert.equal((await api(accept, env)).status, 200);
  const clientCookie = await unlockCookie(env, 'elena@example.test', 'ElenaWorkspace2026!');
  const clientState = await call('elena@example.test', undefined, clientCookie);
  assert.equal(clientState.meetings.length, 1);
  assert.equal(clientState.meetings[0].notes, '');
  assert.deepEqual(clientState.meetings[0].action_items, []);
  assert.equal(clientState.records.some((record) => record.name === 'Share the revised brief'), true);
  db.sql.close();
});

test('gateway accepts an invitation without requiring an existing session', async () => {
  const { db, env, call } = harness();
  await call('owner@example.test', { kind: 'client', name: 'Cove Coffee', data: { status: 'Active' } });
  const invite = await call('owner@example.test', { action: 'inviteMember', email: 'new@example.test', role: 'team', clients: [] });
  assert.equal(invite.status, 200);
  const response = { status: 0, headers: {}, body: '' };
  await gateway({
    method: 'POST', url: '/api?route=crm', query: { route: 'crm' },
    headers: { origin: base, host: 'crm.test', 'x-forwarded-proto': 'https' },
    body: JSON.stringify({ action: 'acceptInvite', token: invite.inviteToken, password: 'NewMemberPassword2026!' }),
  }, { writeHead(status, headers) { response.status = status; response.headers = headers }, end(body) { response.body = body } }, db);
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).ok, true);
  assert.ok(db.sql.prepare('SELECT 1 FROM workspace_passwords WHERE email=?').get('new@example.test'));
  db.sql.close();
});
