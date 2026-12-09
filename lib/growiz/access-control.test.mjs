import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'

function createWorkspace() {
  const db = database(':memory:')
  const env = { DB: db, OWNER_EMAIL: 'owner@example.test' }
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client@example.test', 'client', 'client', 'client-a')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('assigned@example.test', 'assigned', 'team', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('responsible@example.test', 'responsible', 'team', '')

  async function call(email, body, path = '/api') {
    const headers = new Headers({
      Origin: 'https://crm.example.test',
      'oai-authenticated-user-email': email,
      'oai-authenticated-user-id': email.split('@')[0],
    })
    const response = await api(new Request(`https://crm.example.test${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    }), env)
    return { status: response.status, body: await response.json() }
  }

  function addRecord(id, kind, client, data = {}, assignee = '') {
    db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)')
      .run(id, kind, id, client, assignee, JSON.stringify(data))
  }

  return { db, call, addRecord }
}

test('generic record saves reject invalid field types, dates and lengths and ignore unknown keys', async () => {
  const {db,call,addRecord}=createWorkspace()
  addRecord('client-a','client','',{status:'Active'})
  const save=data=>call('owner@example.test',{kind:'campaign',name:'Campaign',client:'client-a',data:{status:'Draft',...data}})
  for(const [data,field] of [[{date:'2026-02-30'},'date'],[{notes:{nested:true}},'notes'],[{notes:'x'.repeat(4001)},'notes'],[{budget:-1},'budget'],[{status:42},'status']]){
    const response=await save(data);assert.equal(response.status,400);assert.match(response.body.error,new RegExp(field,'i'))
  }
  const valid=await save({date:'2026-01-01',unknown:'must not persist'})
  assert.equal(valid.status,200)
  assert.equal(JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(valid.body.id).data).unknown,undefined)
  db.sql.close()
})

test('workspace returns at most 3000 newest records per kind and flags truncation', async () => {
  const {db,call,addRecord}=createWorkspace()
  for(let i=0;i<3001;i++)addRecord(`client-${String(i).padStart(4,'0')}`,'client','',{status:'Active'})
  addRecord('task-one','task','client-3000',{status:'Pending'})
  const response=await call('owner@example.test')
  assert.equal(response.status,200)
  assert.equal(response.body.truncated,true)
  assert.equal(response.body.records.filter(record=>record.kind==='client').length,3000)
  assert.equal(response.body.records.some(record=>record.id==='client-0000'),false)
  assert.equal(response.body.records.some(record=>record.id==='task-one'),true)
  db.sql.close()
})

test('client API responses never contain internal-visibility messages', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('task-a', 'task', 'client-a', { status: 'Pending' }, 'assigned@example.test')
  db.sql.prepare('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)')
    .run('shared-message', 'task-a', 'owner@example.test', 'owner', 'Client-safe update', 1, 'client')
  db.sql.prepare('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)')
    .run('internal-message', 'task-a', 'owner@example.test', 'owner', 'Private internal review', 2, 'internal')

  const response = await call('client@example.test', null, '/api?task=task-a')
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.messages.map((message) => message.body), ['Client-safe update'])
  assert.equal(JSON.stringify(response.body).includes('Private internal review'), false)
  assert.equal((await call('client@example.test', null, '/api?task=task-a&visibility=internal')).status, 403)
  db.sql.close()
})

test('team members see all delivery records for assigned clients, not records assigned to them elsewhere', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  addRecord('task-a', 'task', 'client-a', { status: 'Pending' }, 'responsible@example.test')
  addRecord('campaign-a', 'campaign', 'client-a', { status: 'Active' })
  addRecord('creative-a', 'creative', 'client-a', { status: 'In review' })
  addRecord('asset-a', 'asset', 'client-a', { status: 'Active' })
  addRecord('task-b', 'task', 'client-b', { status: 'Pending' }, 'assigned@example.test')

  const assigned = await call('owner@example.test', {
    action: 'member', email: 'assigned@example.test', role: 'team', clients: ['client-a'],
  })
  assert.equal(assigned.status, 200)

  const response = await call('assigned@example.test')
  assert.equal(response.status, 200)
  // task-a's assignee is not on client-a, so the task was released to admins (unassigned tasks are admin-only).
  assert.deepEqual(response.body.records.map((record) => record.id).sort(), ['asset-a', 'campaign-a', 'client-a', 'creative-a'])
  assert.equal(db.sql.prepare('SELECT assignee FROM records WHERE id=?').get('task-a').assignee, '')
  assert.deepEqual(response.body.assignments, [{ client_id: 'client-a', member_email: 'assigned@example.test' }])
  assert.equal((await call('assigned@example.test', { id: 'task-b', version: 1, data: { status: 'In progress' } })).status, 404)

  const emptyTeam = await call('responsible@example.test')
  assert.equal(emptyTeam.body.records.length, 0)

  const hubAssignment = await call('owner@example.test', {
    action: 'assignClientTeam', client: 'client-b', members: ['responsible@example.test'],
  })
  assert.equal(hubAssignment.status, 200)
  const clientHubTeam = await call('responsible@example.test')
  // task-b was assigned to someone with no access to client-b, so it was released back to admins.
  assert.deepEqual(clientHubTeam.body.records.map((record) => record.id).sort(), ['client-b'])
  const released = db.sql.prepare('SELECT assignee,data FROM records WHERE id=?').get('task-b')
  assert.equal(released.assignee, '')
  assert.match(JSON.parse(released.data).unassignedReason, /no longer has access/)
  db.sql.close()
})

test('client campaign data is results-only until an administrator enables sharing', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('campaign-a', 'campaign', 'client-a', {
    status: 'Active', platform: 'Instagram', budget: 5000, budgetType: 'Lifetime', spend: 1200,
    impressions: 1000, clicks: 80, results: 12, objective: 'Sales', adCopy: 'Internal ad copy',
    notes: 'Internal budget notes', snapshots: [{ week: '2026-11-01', impressions: 800, clicks: 60, results: 8, spend: 900 }],
  })

  const privateView = await call('client@example.test')
  const privateCampaign = privateView.body.records.find((record) => record.id === 'campaign-a')
  assert.equal(privateCampaign.data.impressions, 1000)
  assert.equal(privateCampaign.data.clicks, 80)
  assert.equal(privateCampaign.data.results, 12)
  assert.equal(privateCampaign.data.budget, undefined)
  assert.equal(privateCampaign.data.spend, undefined)
  assert.equal(privateCampaign.data.notes, undefined)
  assert.equal(privateCampaign.data.adCopy, undefined)
  assert.equal(privateCampaign.data.snapshots[0].spend, undefined)

  const sharing = await call('owner@example.test', { action: 'setCampaignSharing', id: 'campaign-a', version: 1, enabled: true })
  assert.equal(sharing.status, 200)
  const sharedView = await call('client@example.test')
  const sharedCampaign = sharedView.body.records.find((record) => record.id === 'campaign-a')
  assert.equal(sharedCampaign.data.budget, 5000)
  assert.equal(sharedCampaign.data.spend, 1200)
  assert.equal(sharedCampaign.data.notes, 'Internal budget notes')
  assert.equal(sharedCampaign.data.adCopy, undefined)
  assert.equal(sharedCampaign.data.snapshots[0].spend, 900)
  db.sql.close()
})

test('team campaign writes require client assignment and accept all supported platforms', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'assigned@example.test', role: 'team', clients: ['client-a'] })

  const platforms = ['Meta Ads', 'Instagram', 'Google Ads', 'LinkedIn', 'Email / WhatsApp', 'Other']
  for (const platform of platforms) {
    const created = await call('assigned@example.test', {
      kind: 'campaign', name: `${platform} launch`, client: 'client-a',
      assignee: 'responsible@example.test', data: { status: 'Draft', platform, budget: 2000 },
    })
    assert.equal(created.status, 200)
    assert.ok(created.body.id)
    const stored = JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(created.body.id).data)
    assert.equal(stored.platform, platform)
  }
  const invalidPlatform = await call('assigned@example.test', {
    kind: 'campaign', name: 'Unsupported launch', client: 'client-a', data: { status: 'Draft', platform: 'Snapchat' },
  })
  assert.equal(invalidPlatform.status, 400)

  const denied = await call('responsible@example.test', {
    kind: 'campaign', name: 'Unassigned launch', client: 'client-a',
    data: { status: 'Draft', platform: 'LinkedIn' },
  })
  assert.equal(denied.status, 403)
  db.sql.close()
})

test('weekly campaign snapshots validate dates, sort by week, and update the latest metrics', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('campaign-a', 'campaign', 'client-a', { status: 'Active', platform: 'Meta Ads', snapshots: [] })

  const invalid = await call('owner@example.test', {
    action: 'saveCampaignSnapshot', id: 'campaign-a', version: 1, week: '2026-02-30', impressions: 100, clicks: 10, results: 2, spend: 50,
  })
  assert.equal(invalid.status, 400)
  const first = await call('owner@example.test', {
    action: 'saveCampaignSnapshot', id: 'campaign-a', version: 1, week: '2026-11-16', impressions: 200, clicks: 20, results: 4, spend: 75,
  })
  assert.equal(first.status, 200)
  assert.equal((await call('responsible@example.test', {
    action: 'saveCampaignSnapshot', id: 'campaign-a', version: 2, week: '2026-11-23', impressions: 300, clicks: 30, results: 6, spend: 90,
  })).status, 404)
  await call('owner@example.test', { action: 'member', email: 'responsible@example.test', role: 'team', clients: ['client-a'] })
  const second = await call('responsible@example.test', {
    action: 'saveCampaignSnapshot', id: 'campaign-a', version: 2, week: '2026-11-23', impressions: 300, clicks: 30, results: 6, spend: 90,
  })
  assert.equal(second.status, 200)

  const persisted = JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='campaign-a'").get().data)
  assert.deepEqual(persisted.snapshots.map((item) => item.week), ['2026-11-16', '2026-11-23'])
  assert.equal(persisted.impressions, 300)
  assert.equal(persisted.clicks, 30)
  assert.equal(persisted.results, 6)
  assert.equal(persisted.spend, 90)
  const clientCampaign = (await call('client@example.test')).body.records.find((record) => record.id === 'campaign-a')
  assert.equal(clientCampaign.data.snapshots[1].spend, undefined)
  db.sql.close()
})

test('client asset review requires a reason and posts a pinned team notification', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('creative-a', 'creative', 'client-a', { status: 'In review', comments: [], activity: [] })

  const bypass = await call('client@example.test', { id: 'creative-a', version: 1, kind: 'creative', name: 'creative-a', client: 'client-a', data: { status: 'Changes requested' } })
  assert.equal(bypass.status, 403)
  const missingReason = await call('client@example.test', { action: 'reviewAsset', id: 'creative-a', version: 1, status: 'Changes requested' })
  assert.equal(missingReason.status, 400)

  const reviewed = await call('client@example.test', {
    action: 'reviewAsset', id: 'creative-a', version: 1, status: 'Changes requested', reason: 'Please update the final product crop.',
  })
  assert.equal(reviewed.status, 200)
  const stored = JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='creative-a'").get().data)
  assert.equal(stored.status, 'Changes requested')
  assert.equal(stored.comments[0].pinned, true)
  assert.equal(stored.comments[0].notifyTeam, true)
  assert.match(stored.comments[0].text, /Please update the final product crop/)
  db.sql.close()
})

test('saving a parent task preserves its attachment metadata', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  const attachment = {
    id: 'file-a', pathname: 'growiz/tasks/task-a/file-a.txt', name: 'brief.txt',
    type: 'text/plain', size: 12, visibility: 'client', uploadedAt: 1, uploader: 'Owner',
  }
  addRecord('task-a', 'task', 'client-a', { status: 'Pending', notes: 'Original', attachments: [attachment] })

  const saved = await call('owner@example.test', {
    id: 'task-a', version: 1, kind: 'task', name: 'task-a', client: 'client-a', assignee: '',
    data: { status: 'In progress', notes: 'Updated' },
  })
  assert.equal(saved.status, 200)
  const persisted = JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='task-a'").get().data)
  assert.deepEqual(persisted.attachments, [attachment])
  db.sql.close()
})

test('asset folder operations retain versions, comments, activity, and linked-task metadata', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('task-a', 'task', 'client-a', { status: 'In progress' })
  const attachment = { id: 'asset-file-a', pathname: 'growiz/assets/asset-a/brand.pdf', name: 'brand.pdf', type: 'application/pdf', size: 120, visibility: 'client', uploadedAt: 1, uploader: 'Owner', version: 1, purpose: 'version' }
  const comment = { id: 'comment-a', author: 'Client', role: 'client', text: 'Please keep this version.', created: 2, pinned: true }
  const activity = { id: 'activity-a', actor: 'Owner', role: 'owner', text: 'Uploaded v1.', created: 1 }
  addRecord('asset-a', 'asset', 'client-a', {
    status: 'Draft', folder: 'Business Assets', task: 'task-a', notes: 'Original notes',
    attachments: [attachment], comments: [comment], activity: [activity], previewImage: '/growiz/northstar-wellness-dropper.png',
  })

  const folder = await call('owner@example.test', { action: 'assetFolder', id: 'client-a', version: 1, name: 'Brand references' })
  assert.equal(folder.status, 200)
  const moved = await call('owner@example.test', { action: 'moveAsset', id: 'asset-a', version: 1, folder: 'Brand references' })
  assert.equal(moved.status, 200)
  const saved = await call('owner@example.test', {
    id: 'asset-a', version: 2, kind: 'asset', name: 'asset-a', client: 'client-a', assignee: '',
    data: { status: 'Active', folder: 'Brand references', task: 'task-a', notes: 'Updated notes', url: '' },
  })
  assert.equal(saved.status, 200)

  const client = JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='client-a'").get().data)
  const persisted = JSON.parse(db.sql.prepare("SELECT data FROM records WHERE id='asset-a'").get().data)
  assert.deepEqual(client.assetFolders, ['Brand references'])
  assert.equal(persisted.folder, 'Brand references')
  assert.equal(persisted.task, 'task-a')
  assert.deepEqual(persisted.attachments, [attachment])
  assert.deepEqual(persisted.comments, [comment])
  assert.equal(persisted.activity.some((item) => item.id === activity.id), true)
  assert.equal(persisted.previewImage, '/growiz/northstar-wellness-dropper.png')
  db.sql.close()
})
