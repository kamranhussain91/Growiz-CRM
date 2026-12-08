import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { database } from './database.mjs'
import { authorizeUploadDescriptor, authorizedUploadDescriptor, getGrowizFile, normalizeUploadDescriptor, persistUploadedFile, uploadPath } from './file-access.mjs'

function createFileWorkspace() {
  const db = database(':memory:')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('team@example.test', 'team', 'team', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('responsible@example.test', 'responsible', 'team', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client-a@example.test', 'client-a', 'client', 'client-a')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client-b@example.test', 'client-b', 'client', 'client-b')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('admin@example.test', 'admin', 'admin', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('finance@example.test', 'finance', 'finance', '')
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('client-a', 'client', 'Client A', '', '', JSON.stringify({ status: 'Active', attachments: [{ id: 'client-file-a', pathname: 'clients/a/file.txt', name: 'a.txt', type: 'text/plain', size: 2, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('client-b', 'client', 'Client B', '', '', JSON.stringify({ status: 'Active', attachments: [{ id: 'client-file-b', pathname: 'clients/b/file.txt', name: 'b.txt', type: 'text/plain', size: 2, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('task-a', 'task', 'Task A', 'client-a', 'team@example.test', JSON.stringify({ status: 'Pending', attachments: [{ id: 'task-file-a', pathname: 'tasks/a/file.txt', name: 'task-a.txt', type: 'text/plain', size: 2, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('task-b', 'task', 'Task B', 'client-b', 'responsible@example.test', JSON.stringify({ status: 'Pending', attachments: [{ id: 'task-file-b', pathname: 'tasks/b/file.txt', name: 'task-b.txt', type: 'text/plain', size: 2, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('task-c', 'task', 'Task C', 'client-a', 'responsible@example.test', JSON.stringify({ status: 'Pending', attachments: [{ id: 'task-file-c', pathname: 'tasks/c/file.txt', name: 'task-c.txt', type: 'text/plain', size: 2, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-a', 'team@example.test')

  function addSession(email, token) {
    const tokenHash = createHash('sha256').update(token).digest('hex')
    db.sql.prepare('INSERT INTO workspace_sessions(token,uid,email,expires) VALUES(?,?,?,?)')
      .run(tokenHash, email.split('@')[0], email, Date.now() + 60_000)
    return token
  }

  function request(path, token) {
    const headers = token ? { Cookie: `__Host-growiz_unlock=${token}` } : undefined
    return new Request(`https://crm.example.test/api/growiz/files${path}`, { headers })
  }

  async function read(request) {
    return getGrowizFile(request, {
      getRuntimeDatabase: async () => db,
      getBlob: async (pathname) => ({
        blob: { etag: 'test-etag', contentType: 'text/plain' },
        statusCode: 200,
        stream: new Blob([pathname]).stream(),
      }),
    })
  }

  return { db, addSession, request, read }
}

test('upload authorization binds uploader, destination, type and exact size', async () => {
  const {db}=createFileWorkspace()
  const user={email:'owner@example.test',role:'owner',client:''}
  const descriptor=normalizeUploadDescriptor({target:'task',kind:'task',recordId:'task-a',id:'12345678',name:'file.txt',type:'text/plain',size:5})
  const pathname=uploadPath(descriptor)
  await authorizeUploadDescriptor(db,user,descriptor,Date.now()+60000)
  assert.deepEqual(await authorizedUploadDescriptor(db,user,pathname),descriptor)
  assert.equal(await authorizedUploadDescriptor(db,{...user,email:'client-a@example.test'},pathname),null)
  await assert.rejects(authorizeUploadDescriptor(db,user,{...descriptor,size:6},Date.now()+60000),/authorization unavailable/)
  await assert.rejects(persistUploadedFile(db,user,descriptor,{pathname,contentType:'text/plain',size:6}),/does not match/)
  await assert.rejects(persistUploadedFile(db,user,descriptor,{pathname,contentType:'image/png',size:5}),/does not match/)
  await assert.rejects(persistUploadedFile(db,user,descriptor,{pathname,contentType:'text/plain'}),/does not match/)
  db.sql.close()
})

test('GET /api/growiz/files refuses logged-out requests', async () => {
  const { db, request } = createFileWorkspace()
  const response = await getGrowizFile(request('?task=task-a&file=task-file-a'), {
    getRuntimeDatabase: async () => { throw new Error('A logged-out request must stop before database access.') },
    getBlob: async () => { throw new Error('A logged-out request must not read a blob.') },
  })
  assert.equal(response.status, 401)
  db.sql.close()
})

test('task file downloads require direct task assignment, client ownership, or admin access', async () => {
  const { db, addSession, request, read } = createFileWorkspace()
  const token = addSession('team@example.test', 'a'.repeat(64))
  const responsible = addSession('responsible@example.test', '1'.repeat(64))
  const client = addSession('client-a@example.test', '2'.repeat(64))
  const admin = addSession('admin@example.test', '3'.repeat(64))

  const assigned = await read(request('?task=task-a&file=task-file-a', token))
  assert.equal(assigned.status, 200)
  assert.equal(await assigned.text(), 'tasks/a/file.txt')

  const coworker = await read(request('?task=task-c&file=task-file-c', token))
  assert.equal(coworker.status, 404)
  const notAssigned = await read(request('?task=task-b&file=task-file-b', token))
  assert.equal(notAssigned.status, 404)
  assert.equal((await read(request('?task=task-c&file=task-file-c', responsible))).status, 200)
  assert.equal((await read(request('?task=task-c&file=task-file-c', client))).status, 200)
  assert.equal((await read(request('?task=task-c&file=task-file-c', admin))).status, 200)
  db.sql.close()
})

test('task attachments are shared with the client, assigned worker, and admins only', async () => {
  const { db } = createFileWorkspace()
  assert.throws(() => normalizeUploadDescriptor({
    target: 'record', kind: 'creative', recordId: 'task-a', id: 'x'.repeat(36),
    name: 'wrong-target.pdf', type: 'application/pdf', size: 40, visibility: 'client', purpose: 'task',
  }), /uploaded to a task/)
  assert.throws(() => normalizeUploadDescriptor({
    target: 'task', kind: 'task', recordId: 'task-a', id: 'y'.repeat(36),
    name: 'private-task-file.pdf', type: 'application/pdf', size: 40, visibility: 'internal', purpose: 'task',
  }), /shared with the client/)
  const teamDescriptor = normalizeUploadDescriptor({
    target: 'task', kind: 'task', recordId: 'task-c', id: 't'.repeat(36),
    name: 'review.pdf', type: 'application/pdf', size: 40, visibility: 'client', purpose: 'task',
  })
  const attachment = await persistUploadedFile(db, { email: 'responsible@example.test', role: 'team', client: '' }, teamDescriptor, {
    pathname: uploadPath(teamDescriptor), contentType: teamDescriptor.type, size: teamDescriptor.size,
  })
  assert.equal(attachment.purpose, 'task')
  assert.equal(attachment.visibility, 'client')
  assert.match(JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='task-c'").get().data).activity.at(-1).text, /review\.pdf/)

  const coworkerDescriptor = { ...teamDescriptor, id: 'c'.repeat(36), name: 'coworker.pdf' }
  await assert.rejects(persistUploadedFile(db, { email: 'team@example.test', role: 'team', client: '' }, {
    ...coworkerDescriptor,
  }, {
    pathname: uploadPath(coworkerDescriptor),
    contentType: coworkerDescriptor.type, size: coworkerDescriptor.size,
  }), /Record unavailable/)

  const clientDescriptor = { ...teamDescriptor, id: 'd'.repeat(36), name: 'sample.pdf' }
  const clientAttachment = await persistUploadedFile(db, { email: 'client-a@example.test', role: 'client', client: 'client-a' }, clientDescriptor, {
    pathname: uploadPath(clientDescriptor), contentType: clientDescriptor.type, size: clientDescriptor.size,
  })
  assert.equal(clientAttachment.visibility, 'client')
  db.sql.close()
})

test('client file downloads cannot cross into another client library', async () => {
  const { db, addSession, request, read } = createFileWorkspace()
  const token = addSession('client-a@example.test', 'b'.repeat(64))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('creative-a', 'creative', 'Creative A', 'client-a', '', JSON.stringify({ status: 'In review', attachments: [{ id: 'creative-file-a', pathname: 'assets/a/creative.png', name: 'creative.png', type: 'image/png', size: 20, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('asset-b', 'asset', 'Asset B', 'client-b', '', JSON.stringify({ status: 'Active', attachments: [{ id: 'asset-file-b', pathname: 'assets/b/brand.pdf', name: 'brand.pdf', type: 'application/pdf', size: 20, visibility: 'client' }] }))

  const ownFile = await read(request('?client=client-a&file=client-file-a', token))
  assert.equal(ownFile.status, 200)
  const ownCreative = await read(request('?record=creative-a&kind=creative&file=creative-file-a', token))
  assert.equal(ownCreative.status, 200)
  const otherClientFile = await read(request('?client=client-b&file=client-file-b', token))
  assert.equal(otherClientFile.status, 404)
  const otherAsset = await read(request('?record=asset-b&kind=asset&file=asset-file-b', token))
  assert.equal(otherAsset.status, 404)
  db.sql.close()
})

test('team creative and asset file downloads require assignment to each parent client', async () => {
  const { db, addSession, request, read } = createFileWorkspace()
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('creative-a', 'creative', 'Creative A', 'client-a', '', JSON.stringify({ status: 'In review', attachments: [{ id: 'creative-file-a', pathname: 'assets/a/creative.png', name: 'creative.png', type: 'image/png', size: 20, visibility: 'client' }] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('asset-b', 'asset', 'Asset B', 'client-b', '', JSON.stringify({ status: 'Active', attachments: [{ id: 'asset-file-b', pathname: 'assets/b/brand.pdf', name: 'brand.pdf', type: 'application/pdf', size: 20, visibility: 'client' }] }))
  const token = addSession('team@example.test', 'c'.repeat(64))

  const assignedCreative = await read(request('?record=creative-a&kind=creative&file=creative-file-a', token))
  assert.equal(assignedCreative.status, 200)
  const unassignedAsset = await read(request('?record=asset-b&kind=asset&file=asset-file-b', token))
  assert.equal(unassignedAsset.status, 404)
  db.sql.close()
})

test('finance file downloads are restricted by kind and client ownership', async () => {
  const { db, addSession, request, read } = createFileWorkspace()
  const insert = db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
  insert.run('invoice-a', 'invoice', 'Invoice A', 'client-a', '', JSON.stringify({ attachments: [{ id: 'invoice-file-a', pathname: 'growiz/invoices/invoice-a/a.pdf', name: 'a.pdf', type: 'application/pdf', size: 12, visibility: 'client' }] }))
  insert.run('invoice-b', 'invoice', 'Invoice B', 'client-b', '', JSON.stringify({ attachments: [{ id: 'invoice-file-b', pathname: 'growiz/invoices/invoice-b/b.pdf', name: 'b.pdf', type: 'application/pdf', size: 12, visibility: 'client' }] }))
  insert.run('payment-a', 'payment', 'Payment A', 'client-a', '', JSON.stringify({ attachments: [{ id: 'payment-file-a', pathname: 'growiz/payments/payment-a/a.pdf', name: 'a.pdf', type: 'application/pdf', size: 12, visibility: 'internal' }] }))
  insert.run('expense-a', 'expense', 'Expense A', '', '', JSON.stringify({ attachments: [{ id: 'expense-file-a', pathname: 'growiz/expenses/expense-a/a.pdf', name: 'a.pdf', type: 'application/pdf', size: 12, visibility: 'internal' }] }))
  const owner = addSession('owner@example.test', 'd'.repeat(64))
  const admin = addSession('admin@example.test', 'e'.repeat(64))
  const client = addSession('client-a@example.test', 'f'.repeat(64))
  const team = addSession('team@example.test', '8'.repeat(64))
  const finance = addSession('finance@example.test', '9'.repeat(64))
  const file = (record, kind, id, token) => read(request(`?record=${record}&kind=${kind}&file=${id}`, token))

  for (const token of [owner, admin]) {
    assert.equal((await file('invoice-a', 'invoice', 'invoice-file-a', token)).status, 200)
    assert.equal((await file('payment-a', 'payment', 'payment-file-a', token)).status, 200)
    assert.equal((await file('expense-a', 'expense', 'expense-file-a', token)).status, 200)
  }
  assert.equal((await file('invoice-a', 'invoice', 'invoice-file-a', client)).status, 200)
  assert.equal((await file('invoice-b', 'invoice', 'invoice-file-b', client)).status, 404)
  for (const token of [client, team, finance]) {
    assert.equal((await file('payment-a', 'payment', 'payment-file-a', token)).status, 404)
    assert.equal((await file('expense-a', 'expense', 'expense-file-a', token)).status, 404)
  }
  for (const token of [team, finance]) assert.equal((await file('invoice-a', 'invoice', 'invoice-file-a', token)).status, 404)
  db.sql.close()
})

test('finance uploads default to internal and enforce matching role access', async () => {
  const { db } = createFileWorkspace()
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('invoice-a', 'invoice', 'Invoice A', 'client-a', '', JSON.stringify({ attachments: [] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('payment-a', 'payment', 'Payment A', 'client-a', '', JSON.stringify({ attachments: [] }))
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('expense-a', 'expense', 'Expense A', '', '', JSON.stringify({ attachments: [] }))
  const clientDescriptor = normalizeUploadDescriptor({ target: 'record', recordId: 'invoice-a', kind: 'invoice', id: 'i'.repeat(36), name: 'invoice.pdf', type: 'application/pdf', size: 40, visibility: 'client' })
  const clientBlob = { pathname: uploadPath(clientDescriptor), contentType: clientDescriptor.type, size: clientDescriptor.size }
  const clientAttachment = await persistUploadedFile(db, { email: 'client-a@example.test', role: 'client', client: 'client-a' }, clientDescriptor, clientBlob)
  assert.equal(clientAttachment.visibility, 'client')

  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
    .run('invoice-owner', 'invoice', 'Owner Invoice', 'client-a', '', JSON.stringify({ attachments: [] }))
  const ownerDescriptor = normalizeUploadDescriptor({ target: 'record', recordId: 'invoice-owner', kind: 'invoice', id: 'o'.repeat(36), name: 'private.pdf', type: 'application/pdf', size: 40 })
  assert.equal(ownerDescriptor.visibility, 'internal')
  const ownerAttachment = await persistUploadedFile(db, { email: 'owner@example.test', role: 'owner', client: '' }, ownerDescriptor, { pathname: uploadPath(ownerDescriptor), contentType: 'application/pdf', size: ownerDescriptor.size })
  assert.equal(ownerAttachment.visibility, 'internal')

  const paymentDescriptor = normalizeUploadDescriptor({ target: 'record', recordId: 'payment-a', kind: 'payment', id: 'p'.repeat(36), name: 'proof.pdf', type: 'application/pdf', size: 40 })
  assert.equal(paymentDescriptor.visibility, 'internal')
  await assert.rejects(persistUploadedFile(db, { email: 'team@example.test', role: 'team', client: '' }, paymentDescriptor, { pathname: uploadPath(paymentDescriptor), contentType: 'application/pdf', size: 40 }), /Record unavailable/)
  await assert.rejects(persistUploadedFile(db, { email: 'client-a@example.test', role: 'client', client: 'client-a' }, paymentDescriptor, { pathname: uploadPath(paymentDescriptor), contentType: 'application/pdf', size: 40 }), /Record unavailable/)
  const internalProof = await persistUploadedFile(db, { email: 'owner@example.test', role: 'owner', client: '' }, paymentDescriptor, { pathname: uploadPath(paymentDescriptor), contentType: 'application/pdf', size: 40 })
  assert.equal(internalProof.visibility, 'internal')
  const expenseDescriptor = normalizeUploadDescriptor({ target: 'record', recordId: 'expense-a', kind: 'expense', id: 'e'.repeat(36), name: 'receipt.pdf', type: 'application/pdf', size: 40 })
  await assert.rejects(persistUploadedFile(db, { email: 'team@example.test', role: 'team', client: '' }, expenseDescriptor, { pathname: uploadPath(expenseDescriptor), contentType: 'application/pdf', size: 40 }), /Record unavailable/)
  assert.equal(normalizeUploadDescriptor({ target: 'record', recordId: 'invoice-a', kind: 'invoice', id: 'm'.repeat(36), name: 'maximum.pdf', type: 'application/pdf', size: 50 * 1024 * 1024 }).size, 50 * 1024 * 1024)
  assert.throws(() => normalizeUploadDescriptor({ target: 'record', recordId: 'invoice-a', kind: 'invoice', id: 'x'.repeat(36), name: 'too-large.pdf', type: 'application/pdf', size: 50 * 1024 * 1024 + 1 }), /50 MB/)
  db.sql.close()
})
