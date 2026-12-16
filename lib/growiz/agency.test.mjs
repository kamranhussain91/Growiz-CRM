import assert from 'node:assert/strict';
import test from 'node:test';
import {database} from './database.mjs';
import {api} from './api.mjs';
import {runMonthlyWorkflows,refreshAllHealth,addWorkingHours} from './agency.mjs';
import {expireMemberAccess} from './automations.mjs';

function setup(){
 const db=database(':memory:'),origin='https://sample.test';
 const env={DB:db,OWNER_EMAIL:'owner@sample.test',localPasswordWrites:async(q,email,password)=>[q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)',email,'s',password)]};
 const call=async(user,body)=>{const res=await api(new Request(origin+'/api',{method:body?'POST':'GET',headers:{Origin:origin,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@sample.test'},body:body&&JSON.stringify(body)}),env);return {status:res.status,data:await res.json()}};
 const ok=async(user,body)=>{const r=await call(user,body);assert.equal(r.status,200,JSON.stringify(body)+' → '+JSON.stringify(r.data));return r.data};
 return {db,env,call,ok};
}
async function agency(w){
 const client=(await w.ok('owner',{kind:'client',name:'Sunrise Solar',data:{status:'Active',monthlyFee:60000}})).id;
 const team=[['am','account_manager'],['mb','marketer'],['cm','content_manager'],['ds','designer'],['fl','freelancer']];
 for(const [user,role] of team)await w.ok('owner',{action:'member',email:`${user}@sample.test`,display_name:user.toUpperCase(),role,clients:[client],hourlyCost:500,weeklyHours:40,...(role==='freelancer'?{accessUntil:'2099-12-31'}:{})});
 await w.ok('owner',{action:'member',email:'adm@sample.test',display_name:'Admin',role:'admin'});
 return client;
}

test('agency roles: account managers see their clients\' invoices; freelancers need and respect an end date',async()=>{
 const w=setup();const client=await agency(w);
 const bank=(await w.ok('owner',{kind:'bank',name:'Meezan',data:{status:'Active',amount:0,currency:'PKR',accountTitle:'Growiz Media'}})).id;
 await w.ok('owner',{kind:'invoice',name:'Dec retainer',client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank,currency:'PKR',items:[{description:'Ads',qty:1,rate:60000}]}});
 const kinds=async user=>[...new Set((await w.ok(user)).records.map(r=>r.kind))].sort();
 assert.ok((await kinds('am')).includes('invoice'));
 assert.ok(!(await kinds('mb')).includes('invoice'));
 assert.ok(!(await kinds('cm')).includes('campaign'));
 assert.equal((await w.call('owner',{action:'member',email:'fl2@sample.test',role:'freelancer',clients:[client]})).status,400);
 // Expired freelancer: blocked immediately and switched off by the daily job.
 w.db.sql.prepare('UPDATE members SET access_until=? WHERE email=?').run(Date.now()-1000,'fl@sample.test');
 assert.equal((await w.call('fl')).status,403);
 assert.equal(await expireMemberAccess(w.db),1);
 assert.equal(w.db.sql.prepare('SELECT active FROM members WHERE email=?').get('fl@sample.test').active,0);
});

test('workflow templates: seeded defaults, role-based assignment, monthly run once per month',async()=>{
 const w=setup();const client=await agency(w);
 const {workflows}=await w.ok('owner',{action:'workflowsList'});
 assert.ok(['onboarding','monthly','manual','trial'].every(t=>workflows.some(f=>f.trigger===t)));
 assert.equal((await w.call('am',{action:'workflowsList'})).status,403);
 const launch=workflows.find(f=>f.name==='Campaign launch');
 const run=await w.ok('owner',{action:'workflowRun',id:launch.id,client,startDate:'2026-12-15'});
 assert.equal(run.created,launch.steps.length);
 const tasks=w.db.sql.prepare("SELECT name,assignee,data FROM records WHERE kind='task' AND client=?").all(client);
 assert.ok(tasks.find(t=>t.name==='Launch').assignee==='mb@sample.test');
 assert.ok(tasks.find(t=>t.name.startsWith('Creatives')).assignee==='ds@sample.test');
 assert.ok(tasks.find(t=>t.name.startsWith('Written client approval')).assignee==='am@sample.test');
 const first=Date.parse('2027-01-01T06:00:00Z');
 const a=await runMonthlyWorkflows(w.db,first),b=await runMonthlyWorkflows(w.db,first);
 assert.ok(a.created>0);assert.equal(b.created,0);
 assert.equal((await runMonthlyWorkflows(w.db,Date.parse('2027-01-20T06:00:00Z'))).created,0);
 // Edit a template.
 const saved=await w.ok('owner',{action:'workflowSave',id:launch.id,version:launch.version,name:'Campaign launch',trigger:'manual',steps:[{title:'Only step',role:'marketer',day:0}]});
 assert.equal(saved.workflow.steps.length,1);
});

test('packages, workload and profitability use real deliverables and logged hours',async()=>{
 const w=setup();const client=await agency(w);
 const version=w.db.sql.prepare('SELECT version FROM records WHERE id=?').get(client).version;
 const pkg=await w.ok('owner',{action:'packageSave',client,version,name:'Growth',items:[{type:'posts',qty:12},{type:'reels',qty:4},{type:'custom',label:'Blog articles',qty:2}]});
 assert.equal(pkg.deliverables.total,18);
 const month=new Date(Date.now()+5*3600000).toISOString().slice(0,7);
 const post=(await w.ok('cm',{action:'postSave',client,name:'Winter post',platform:'Instagram',format:'Image',publishDate:`${month}-10`})).post;
 w.db.sql.prepare("UPDATE records SET data=json_set(data,'$.status','Published','$.publishedOn',?) WHERE id=?").run(`${month}-10`,post.id);
 const blog=pkg.package.items.find(i=>i.type==='custom');
 await w.ok('am',{action:'deliverableCount',client,itemId:blog.id,delta:1,month});
 const summary=(await w.ok('am',{action:'deliverablesSummary',month})).deliverables[0];
 assert.equal(summary.items.find(i=>i.type==='posts').done,1);assert.equal(summary.items.find(i=>i.type==='custom').done,1);
 // Package delivery is internal: owner/admins and the client's assigned team see it; the client and other teams do not.
 assert.equal((await w.ok('adm',{action:'deliverablesSummary',month})).deliverables.length,1);
 const other=(await w.ok('owner',{kind:'client',name:'Other Co',data:{status:'Active'}})).id;
 await w.ok('owner',{action:'member',email:'ot@sample.test',display_name:'OT',role:'team',clients:[other]});
 assert.equal((await w.ok('ot',{action:'deliverablesSummary',month})).deliverables.length,0);
 assert.equal((await w.ok('ot',{action:'deliverablesSummary',month,client})).deliverables.length,0);
 await w.ok('owner',{action:'member',email:'boss@sample.test',role:'client',client});
 assert.equal((await w.call('boss',{action:'deliverablesSummary',month})).status,403);
 const clientState=await w.ok('boss');
 const own=clientState.records.find(r=>r.id===client);
 assert.ok(own && !('package' in own.data) && !('packageManual' in own.data),'client never receives package data');
 const adminState=await w.ok('owner');
 assert.ok(adminState.records.find(r=>r.id===client).data.package,'agency still sees the package');
 // Time and money.
 const task=(await w.ok('owner',{kind:'task',name:'Ads work',client,assignee:'mb@sample.test',data:{status:'Pending'}})).id;
 const v=()=>w.db.sql.prepare('SELECT version FROM records WHERE id=?').get(task).version;
 await w.ok('mb',{action:'logTime',id:task,version:v(),minutes:120,date:`${month}-05`});
 const bank=(await w.ok('owner',{kind:'bank',name:'Meezan',data:{status:'Active',amount:0,currency:'PKR',accountTitle:'Growiz'}})).id;
 const inv=(await w.ok('owner',{kind:'invoice',name:'Retainer',client,data:{status:'Pending',date:`${month}-01`,due:`${month}-20`,bank,currency:'PKR',items:[{description:'Fee',qty:1,rate:60000}]}})).id;
 await w.ok('owner',{kind:'payment',name:'Paid',data:{status:'Received',invoice:inv,bank,date:`${month}-03`,amount:60000}});
 const profit=(await w.ok('owner',{action:'profitSummary',month})).clients.find(c=>c.client===client);
 assert.equal(profit.received,60000);assert.equal(profit.hours,2);assert.equal(profit.labour,1000);assert.equal(profit.profit,59000);
 const load=(await w.ok('owner',{action:'workloadSummary'})).people.find(p=>p.email==='mb@sample.test');
 assert.equal(load.open,1);
 assert.equal((await w.call('am',{action:'profitSummary'})).status,403);
});

test('client health: score with reasons; turning at risk creates one task for the account manager',async()=>{
 const w=setup();const client=await agency(w);
 const bank=(await w.ok('owner',{kind:'bank',name:'Meezan',data:{status:'Active',amount:0,currency:'PKR',accountTitle:'Growiz'}})).id;
 await w.ok('owner',{kind:'invoice',name:'Old invoice',client,data:{status:'Pending',date:'2026-09-01',due:'2026-09-10',bank,currency:'PKR',items:[{description:'Fee',qty:1,rate:60000}]}});
 for(let i=0;i<4;i++)await w.ok('owner',{kind:'task',name:'Late '+i,client,assignee:'mb@sample.test',data:{status:'Pending',dueDate:'2026-10-01',date:'2026-10-01'}});
 const list=(await w.ok('owner',{action:'healthList'})).clients;
 const health=list.find(h=>h.client===client);
 assert.equal(health.grade,'At risk');assert.ok(health.reasons.some(r=>/overdue/.test(r)));
 const alerts=()=>w.db.sql.prepare("SELECT assignee FROM records WHERE kind='task' AND json_extract(data,'$.healthAlert')=1").all();
 assert.equal(alerts().length,1);assert.equal(alerts()[0].assignee,'am@sample.test');
 await refreshAllHealth(w.db,w.env);
 assert.equal(alerts().length,1);
 assert.ok((await w.ok('owner')).portalNotices.some(n=>n.label==='Client at risk'));
 assert.ok(addWorkingHours(Date.parse('2026-12-18T10:00:00+05:00'),24)>=Date.parse('2026-12-21T10:00:00+05:00'));
});

test('agency sales pipeline: owner/admin only, hidden from clients, trial → proposal → won with onboarding',async()=>{
 const w=setup();await agency(w);
 assert.equal((await w.call('am',{action:'leadsList',pipeline:'agency'})).status,403);
 const added=await w.ok('owner',{action:'leadSave',pipeline:'agency',lead:{name:'Bright Dental',phone:'03001234567',email:'info@brightdental.pk',city:'Lahore'}});
 const lead=added.lead;
 const list=await w.ok('adm',{action:'leadsList',pipeline:'agency'});
 assert.equal(list.leads.length,1);assert.ok(list.people.some(p=>p.email==='owner@sample.test'));
 // The internal agency record never shows up as a client.
 assert.ok(!(await w.ok('owner')).records.some(r=>r.id==='growiz-agency'));
 const trial=await w.ok('owner',{action:'agencyStartTrial',leadId:lead.id,clientName:'Bright Dental Clinic',monthlyFee:45000,startDate:'2026-12-15'});
 assert.equal(trial.deal.trialEnd,'2026-12-21');assert.equal(trial.lead.stage,'meeting');assert.equal(trial.deal.client.status,'Onboarding');
 const clientId=trial.deal.client.id;
 assert.ok(w.db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='task' AND client=?").get(clientId).n>=5);
 const proposal=await w.ok('owner',{action:'agencyCreateDocument',leadId:lead.id,docType:'proposal'});
 assert.match(proposal.deal.proposal.number,/^GM-PRO-/);
 assert.equal((await w.call('owner',{action:'agencyCreateDocument',leadId:lead.id,docType:'proposal'})).status,409);
 const won=await w.ok('owner',{action:'agencyConvert',leadId:lead.id,monthlyFee:50000});
 assert.equal(won.lead.stage,'won');assert.equal(won.deal.client.status,'Active');
 const client=JSON.parse(w.db.sql.prepare('SELECT data FROM records WHERE id=?').get(clientId).data);
 assert.equal(client.monthlyFee,50000);assert.equal(client.trial,undefined);
 assert.ok(w.db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='task' AND client=? AND json_extract(data,'$.workflow.name')='Client onboarding'").get(clientId).n>=8);
 assert.equal(Object.keys((await w.ok('owner',{action:'agencyDealsList'})).deals).length,1);
 // Agency lead sources and Conversions API use the same admin tools under the agency record.
 assert.equal((await w.ok('owner',{action:'leadSources',client:'growiz-agency'})).sources.length,0);
});
