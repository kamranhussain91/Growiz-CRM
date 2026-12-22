// Security: nobody outside a client can read or change that client's data, through any API action.
// Every action is called by people who belong to another client (or are team members not assigned to it),
// with every id parameter pointed at the target client's records. Replies must never contain the target's
// data and the target's rows must not change.
import assert from 'node:assert/strict';
import test from 'node:test';
import {database} from './database.mjs';
import {api} from './api.mjs';

const MARK = 'ZSECRET';
const ACTIONS = `acceptTerms agencyConvert agencyCreateDocument agencyDealSave agencyDealsList agencyMarkLost agencyProfile agencyStartTrial assetComment assetFolder assignClientTeam bankEntry brandKitGet brandKitRemoveFile brandKitSave businessProfile capiSave capiSettings capiTest changePassword clientStaffList clientStaffRemove clientStaffRole clientStaffSave concern confirmPaymentReport convert createClientTask createOnboardingTasks deleteAssetFolder deleteAssets deleteBankEntry deleteRecord deliverableCount deliverablesSummary docTemplateDelete docTemplateSave docTemplatesList documentCountersign documentCreate documentDelete documentGet documentRecall documentRequestChanges documentSave documentSend documentSign documentVoid documentsList editBankEntry healthList healthRefresh inviteMember invoiceEvent leadDelete leadMeetingLabel leadOverview leadSave leadSourceDelete leadSourceInspect leadSourceSave leadSourceSync leadSources leadStats leadsBulkAssign leadsBulkStage leadsImport leadsList leadsSeen leadsSyncTick linkMetaCampaign logTime markRead meetingActionToTask member memberDelete message metaAdAccounts metaCampaigns metaHealthCheck metaHealthLast metaLeadForms metaLeadPages metaLeadSourceSave metaReport metaSyncNow metaSyncSettings metaSyncTick moveAsset notificationPreferences notificationsRead packageSave portalDashboard postComment postDelete postPublish postReview postSave postSubmit postUnpublish postsList profitSummary reopenInvoice reportCreate reportDelete reportGet reportPayment reportRefresh reportRevise reportSave reportSend reportsList requestClientAccess resolveConcern reviewAsset saveCampaignSnapshot saveMeeting setCampaignSharing setClientMetaAccount settings settleInvoice submitAssetForReview workflowDelete workflowRun workflowSave workflowsList workloadSummary automationToday automationAgents automationReviews automationActivity automationCoverage automationBrand automationPreview automationToggle automationRun automationDecide automationEdit automationBrandSave automationWatchlist automationSuppress salesQueueList salesQueueDone`.split(/\s+/);

function setup() {
  const db = database(':memory:'), origin = 'https://sample.test';
  const env = {DB: db, OWNER_EMAIL: 'owner@sample.test', localPasswordWrites: async (q, email, password) => [q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)', email, 's', password)]};
  const call = async (user, body) => {
    const res = await api(new Request(origin + '/api' + (body?.__query || ''), {method: body ? 'POST' : 'GET', headers: {Origin: origin, 'oai-authenticated-user-id': user, 'oai-authenticated-user-email': user + '@sample.test', 'x-forwarded-for': '203.0.113.9'}, body: body && JSON.stringify(body)}), env);
    const text = await res.text();
    return {status: res.status, text};
  };
  const ok = async (user, body) => { const r = await call(user, body); assert.equal(r.status, 200, JSON.stringify(body) + ' → ' + r.text); return JSON.parse(r.text) };
  return {db, call, ok};
}

async function seed(w) {
  const alpha = (await w.ok('owner', {kind: 'client', name: 'Alpha Foods', data: {status: 'Active', monthlyFee: 50000, billingCurrency: 'PKR'}})).id;
  const zeta = (await w.ok('owner', {kind: 'client', name: `Zeta ${MARK} Corp`, data: {status: 'Active', monthlyFee: 90000, billingCurrency: 'PKR', notes: MARK, metaAdAccountId: 'act_999'}})).id;
  for (const [user, role, extra] of [['alice', 'client', {client: alpha}], ['zack', 'client', {client: zeta}], ['tm', 'team', {clients: [alpha]}], ['am', 'account_manager', {clients: [alpha]}], ['fl', 'freelancer', {clients: [alpha], accessUntil: '2099-12-31'}], ['tz', 'team', {clients: [zeta]}]])
    await w.ok('owner', {action: 'member', email: `${user}@sample.test`, display_name: user, role, ...extra});
  for (const [user, role] of [['aview', 'viewer'], ['asales', 'sales']]) {
    await w.ok('alice', {action: 'clientStaffSave', email: `${user}@sample.test`, name: user, password: 'Temp2026pass', role});
    w.db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run(user, `${user}@sample.test`);
  }
  // Target data for Zeta, every kind, each carrying the marker.
  const q = (sql, ...a) => w.db.sql.prepare(sql).run(...a);
  const ids = {};
  for (const kind of ['task', 'campaign', 'creative', 'asset', 'invoice', 'payment', 'report', 'post', 'document', 'expense']) {
    const id = `z-${kind}`;
    const data = {status: kind === 'invoice' ? 'Issued' : kind === 'document' ? 'Awaiting signature' : kind === 'post' ? 'Waiting for approval' : kind === 'report' ? 'Sent' : 'Pending', secret: MARK, amount: 1234, number: kind === 'invoice' ? 'GM-INV-9999' : undefined, month: '2026-11', sentAt: Date.now(), visibility: 'client', metrics: {leads: 7, spend: 100, campaigns: [{name: MARK}]}, overrides: {}};
    q('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)', id, kind, `${kind} ${MARK}`, zeta, 'tz@sample.test', JSON.stringify(data));
    ids[kind] = id;
  }
  q('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)', 'z-msg', 'z-task', 'zack@sample.test', 'client', `message ${MARK}`, Date.now(), 'client');
  q('INSERT INTO meetings(id,client_id,title,starts_at,link,attendees,agenda,notes,action_items,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', 'z-meet', zeta, `meet ${MARK}`, Date.now() + 86400000, '', '[]', MARK, MARK, '[]', 'owner@sample.test', Date.now(), Date.now());
  q("INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,email,city,campaign,adset,ad,form,platform,answers,stage,lost_reason,deal_value,follow_up,first_contact_at,qualified_at,lead_at,created_at,updated_at,duplicate_of,activity,version,assignee,deal_currency) VALUES(?,?,'manual','','',?,?,?,'','','','','','','{}','new','',0,'',0,0,?,?,?,'','[]',1,'','PKR')", 'z-lead', zeta, `lead ${MARK}`, '03001112223', 'zlead@x.test', Date.now(), Date.now(), Date.now());
  q('INSERT INTO lead_sources(id,client,kind,config,status,last_synced_at,last_error,last_count,sync_started,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', 'z-src', zeta, 'sheet', JSON.stringify({sheetId: MARK}), 'active', 0, '', 0, 0, 'owner@sample.test', Date.now());
  // Automation results, reminders, research and settings for Zeta.
  q("INSERT INTO automation_outputs(id,dedupe_key,workflow,scope,area,day,title,body,status,created_at,updated_at) VALUES('z-out','z-out','delivery-check',?,'ops','2099-01-01',?,?,'pending',1,1)", zeta, `out ${MARK}`, JSON.stringify({summary: MARK}));
  q("INSERT INTO automation_issues(key,workflow,scope,area,title,first_seen,last_seen) VALUES('z-issue','performance',?,'ops',?,1,1)", zeta, `issue ${MARK}`);
  q("INSERT INTO automation_jobs(id,run_key,workflow,scope,scheduled_for,summary,state,created_at) VALUES('z-job','z-job','performance',?,1,?,'succeeded',1)", zeta, MARK);
  q("INSERT INTO automation_profiles(brand,data,updated_at) VALUES(?,?,1)", zeta, JSON.stringify({offer: MARK}));
  q("INSERT INTO research_targets VALUES(?,1,1,?,'x','x')", zeta, JSON.stringify({targets: [{name: MARK, pageId: '12345678'}]}));
  q("INSERT INTO client_sales_queue(id,client,lead_id,kind,due,prompt,created_at,updated_at) VALUES('z-queue',?,'z-lead','new','2026-01-01',?,1,1)", zeta, MARK);
  return {alpha, zeta, ids, targets: [zeta, ...Object.values(ids), 'z-msg', 'z-meet', 'z-lead', 'z-src', 'z-out', 'z-queue']};
}

function zetaSnapshot(db, zeta) {
  const all = sql => JSON.stringify(db.sql.prepare(sql).all(zeta));
  return [
    all('SELECT * FROM records WHERE id=? OR client=? ORDER BY id'.replace('id=? OR client=?', 'id=?1 OR client=?1')),
    all('SELECT * FROM client_leads WHERE client=? ORDER BY id'),
    all("SELECT * FROM task_messages WHERE task IN (SELECT id FROM records WHERE client=?) ORDER BY id"),
    all('SELECT * FROM meetings WHERE client_id=? ORDER BY id'),
    all('SELECT * FROM lead_sources WHERE client=? ORDER BY id'),
    all("SELECT email,role,client,active FROM members WHERE client=? ORDER BY email"),
    all('SELECT * FROM automation_outputs WHERE scope=?'), all('SELECT * FROM automation_settings WHERE scope=?'), all('SELECT * FROM automation_profiles WHERE brand=?'), all('SELECT * FROM research_targets WHERE brand_id=?'), all('SELECT * FROM client_sales_queue WHERE client=?'), all('SELECT * FROM client_lead_optouts WHERE client=?'),
  ].join('\n');
}

function bodiesFor(action, target, s) {
  const id = target;
  return {action, id, brand: s.zeta, workflow: 'delivery-check', revision: 1, enabled: true, optOut: true, reason: 'x', summary: 'pwn', version: 1, profile: {offer: 'pwn'}, targets: [{name: 'pwn', pageId: '99999999'}], contact: '03001112223', client: s.zeta, clientId: s.zeta, task: s.ids.task, taskId: s.ids.task, record: id, recordId: id, lead: 'z-lead', leadId: 'z-lead', leadIds: ['z-lead'], ids: [id, 'z-lead'], report: s.ids.report, reportId: s.ids.report, document: s.ids.document, documentId: s.ids.document, post: s.ids.post, postId: s.ids.post, meeting: 'z-meet', meetingId: 'z-meet', invoice: s.ids.invoice, invoiceId: s.ids.invoice, source: 'z-src', sourceId: 'z-src', name: 'x', body: 'x', text: 'x', email: 'zack@sample.test', role: 'viewer', stage: 'won', status: 'Approved', decision: 'approve', password: 'Hack2026pass', month: '2026-11', amount: 1, kind: 'task', data: {status: 'Complete'}, lead_: {id: 'z-lead', client: s.zeta, name: 'pwn'}, assignee: 'alice@sample.test', clients: [s.zeta], members: ['tm@sample.test']};
}

for (const attacker of ['alice', 'aview', 'asales', 'tm', 'am', 'fl']) {
  test(`isolation: ${attacker} cannot read or change another client's data through any action`, async () => {
    const w = setup(); const s = await seed(w);
    const leaks = [], writes = [], crashes = [];
    const state = await w.call(attacker);
    if (state.text.includes(MARK)) leaks.push('GET state');
    for (const action of ACTIONS) {
      for (const target of s.targets) {
        const before = zetaSnapshot(w.db, s.zeta);
        const r = await w.call(attacker, bodiesFor(action, target, s));
        if (r.text.includes(MARK)) leaks.push(`${action}(${target}) ${r.status}`);
        if (r.status >= 500) crashes.push(`${action}(${target})`);
        if (zetaSnapshot(w.db, s.zeta) !== before) writes.push(`${action}(${target}) ${r.status}`);
      }
      // Record saves that try to move or create data in the other client.
      for (const kind of ['task', 'campaign', 'invoice', 'creative']) {
        const before = zetaSnapshot(w.db, s.zeta);
        const r = await w.call(attacker, {kind, id: s.ids[kind] || undefined, name: 'pwn', client: s.zeta, data: {status: 'Complete'}});
        if (r.text.includes(MARK)) leaks.push(`save ${kind} ${r.status}`);
        if (zetaSnapshot(w.db, s.zeta) !== before) writes.push(`save ${kind} ${r.status}`);
      }
    }
    for (const qs of [`?task=${s.ids.task}`, `?task=${s.ids.task}&visibility=client`, `?task=${s.ids.task}&visibility=internal`]) {
      const r = await w.call(attacker, undefined); void r;
      const g = await api(new Request('https://sample.test/api' + qs, {headers: {'oai-authenticated-user-id': attacker, 'oai-authenticated-user-email': attacker + '@sample.test'}}), {DB: w.db, OWNER_EMAIL: 'owner@sample.test'});
      if ((await g.text()).includes(MARK)) leaks.push(`GET ${qs}`);
    }
    // A crash can hide a leak (the request got past the checks), so crashes fail the test too.
    assert.deepEqual({leaks: [...new Set(leaks)], writes: [...new Set(writes)], crashes: [...new Set(crashes)]}, {leaks: [], writes: [], crashes: []});
  });
}

test('isolation control: the target client and its assigned team do see their own data', async () => {
  const w = setup(); const s = await seed(w);
  assert.ok((await w.call('zack')).text.includes(MARK), 'client owner sees own records');
  assert.ok((await w.call('tz')).text.includes(MARK), 'assigned team member sees the client');
  assert.ok((await w.call('owner')).text.includes(MARK), 'agency owner sees everything');
});
