import assert from 'node:assert/strict';
import test from 'node:test';
import {database} from './database.mjs';
import {api} from './api.mjs';
import {ensureReportDrafts,previousMonth,reportKpis} from './portal.mjs';

function setup(){
 const db=database(':memory:'),origin='https://sample.test';
 const env={DB:db,OWNER_EMAIL:'owner@sample.test',localPasswordWrites:async(q,email,password)=>[q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)',email,'s',password)]};
 const call=async(user,body)=>{const res=await api(new Request(origin+'/api',{method:body?'POST':'GET',headers:{Origin:origin,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@sample.test','x-forwarded-for':'203.0.113.7'},body:body&&JSON.stringify(body)}),env);return {status:res.status,data:await res.json()}};
 const ok=async(user,body)=>{const r=await call(user,body);assert.equal(r.status,200,JSON.stringify(body)+' → '+JSON.stringify(r.data));return r.data};
 return {db,env,call,ok};
}
async function business(w){
 const client=(await w.ok('owner',{kind:'client',name:'Sunrise Solar',data:{status:'Active',monthlyFee:60000,billingCurrency:'PKR',address:'Lahore'}})).id;
 await w.ok('owner',{action:'member',email:'boss@sample.test',display_name:'Business Owner',role:'client',client});
 await w.ok('owner',{action:'member',email:'adm@sample.test',display_name:'Agency Admin',role:'admin'});
 await w.ok('owner',{action:'member',email:'mk@sample.test',display_name:'Marketer',role:'marketer'});
 await w.ok('owner',{action:'assignClientTeam',client,members:['mk@sample.test']});
 for(const [user,role] of [['mgr','manager'],['acc','accountant'],['view','viewer'],['sales','sales']]){
  await w.ok('boss',{action:'clientStaffSave',email:`${user}@sample.test`,name:user,password:'Temp2026pass',role});
  w.db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run(user,`${user}@sample.test`);
 }
 return client;
}

test('client roles: each team member only receives and changes what their role covers',async()=>{
 const w=setup();const client=await business(w);
 const list=await w.ok('boss',{action:'clientStaffList'});
 assert.deepEqual(list.staff.map(person=>[person.email.split('@')[0],person.role]),[['mgr','manager'],['acc','accountant'],['view','viewer'],['sales','sales']]);
 const bank=(await w.ok('owner',{kind:'bank',name:'Meezan',data:{status:'Active',amount:0,currency:'PKR',accountTitle:'Growiz Media'}})).id;
 await w.ok('owner',{kind:'invoice',name:'Dec retainer',client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank,currency:'PKR',items:[{description:'Ads',qty:1,rate:60000}]}});
 await w.ok('boss',{action:'createClientTask',name:'New offer creative'});
 const kinds=async user=>[...new Set((await w.ok(user)).records.map(record=>record.kind))].sort();
 assert.deepEqual(await kinds('acc'),['client','invoice']);
 assert.deepEqual(await kinds('mgr'),['client','task']);
 assert.deepEqual(await kinds('view'),['client','task']);
 assert.deepEqual(await kinds('boss'),['client','invoice','task']);
 assert.equal((await w.ok('mgr')).user.clientRole,'manager');
 // Server-side guards.
 assert.equal((await w.call('view',{action:'createClientTask',name:'x'})).status,403);
 assert.equal((await w.call('acc',{action:'leadsList'})).status,403);
 assert.equal((await w.call('mgr',{action:'clientStaffSave',email:'z@sample.test',password:'Temp2026pass',role:'viewer'})).status,403);
 assert.equal((await w.call('mgr',{action:'documentsList'})).status,403);
 assert.equal((await w.call('sales',{action:'portalDashboard'})).status,403);
 assert.equal((await w.ok('mgr',{action:'createClientTask',name:'Pause ads',requestType:'Ad change or pause'})).id.length>0,true);
 assert.equal((await w.call('boss',{action:'clientStaffSave',email:'bad@sample.test',password:'Temp2026pass',role:'owner'})).status,400);
 // Billing emails go to the owner and accountant; work emails to the owner and manager.
 const {clientNotificationEmails}=await import('./email-notifications.mjs');
 assert.deepEqual((await clientNotificationEmails(w.db,client,'billing')).sort(),['acc@sample.test','boss@sample.test']);
 assert.deepEqual((await clientNotificationEmails(w.db,client)).sort(),['boss@sample.test','mgr@sample.test']);
 // Changing a role signs them out and takes effect on their next request.
 await w.ok('boss',{action:'clientStaffRole',email:'view@sample.test',role:'manager'});
 assert.equal((await w.ok('view')).user.clientRole,'manager');
});

test('client request types are stored on the task and shown to the agency queue',async()=>{
 const w=setup();const client=await business(w);
 const id=(await w.ok('boss',{action:'createClientTask',name:'Budget up 20%',requestType:'Budget change',notes:'From next Monday'})).id;
 const task=(await w.ok('owner')).records.find(record=>record.id===id);
 assert.equal(task.data.requestType,'Budget change');assert.equal(task.data.requestedByRole,'client');assert.equal(task.client,client);
 assert.equal((await w.call('boss',{action:'createClientTask',name:'x',requestType:'Free pizza'})).status,400);
});

test('content calendar: agency plans, client approves, team publishes; drafts stay internal',async()=>{
 const w=setup();const client=await business(w);
 const post=(await w.ok('mk',{action:'postSave',client,name:'Winter offer',platform:'Instagram',format:'Carousel',publishDate:'2026-12-20',caption:'10% off solar'})).post;
 assert.equal(post.data.status,'Draft');
 assert.equal((await w.ok('boss',{action:'postsList'})).posts.length,0);
 assert.equal((await w.call('boss',{action:'postSave',client,name:'x',platform:'Instagram',publishDate:'2026-12-20'})).status,403);
 const sent=(await w.ok('mk',{action:'postSubmit',id:post.id,version:post.version})).post;
 assert.equal(sent.data.status,'Waiting for approval');
 const seen=(await w.ok('view',{action:'postsList'})).posts;assert.equal(seen.length,1);assert.equal(seen[0].data.activity,undefined);
 assert.equal((await w.call('view',{action:'postReview',id:post.id,version:sent.version,decision:'approve'})).status,403);
 assert.equal((await w.call('acc',{action:'postsList'})).status,403);
 assert.equal((await w.call('mk',{action:'postPublish',id:post.id,version:sent.version})).status,409);
 const approved=(await w.ok('mgr',{action:'postReview',id:post.id,version:sent.version,decision:'approve'})).post;
 assert.equal(approved.data.status,'Approved');
 const notices=(await w.ok('owner')).portalNotices;assert.ok(notices.some(item=>item.label.startsWith('Post approved')));
 const published=(await w.ok('mk',{action:'postPublish',id:post.id,version:approved.version,link:'https://instagram.com/p/abc',publishedOn:new Date().toISOString().slice(0,10)})).post;
 assert.equal(published.data.status,'Published');
 const dash=await w.ok('boss',{action:'portalDashboard'});
 assert.equal(dash.posts.published,1);assert.equal(dash.spend,null);assert.equal(dash.leads.thisMonth.total,0);
 // A team member not assigned to the client cannot touch it.
 await w.ok('owner',{action:'member',email:'other@sample.test',display_name:'Other',role:'designer'});
 assert.equal((await w.call('other',{action:'postSave',client,name:'x',platform:'Facebook',publishDate:'2026-12-20'})).status,404);
});

test('monthly reports: drafts for last month, editable until sent, client sees only sent versions',async()=>{
 const w=setup();const client=await business(w);
 const month=previousMonth();
 const listed=await w.ok('owner',{action:'reportsList'});
 const draft=listed.reports.find(report=>report.client===client);
 assert.equal(draft.month,month);assert.equal(draft.status,'Draft');assert.ok(draft.sections.summary.length>10);
 assert.equal((await ensureReportDrafts(w.db,w.env)).created,0);
 assert.equal((await w.ok('boss',{action:'reportsList'})).reports.length,0);
 assert.equal((await w.call('boss',{action:'reportGet',id:draft.id})).status,404);
 assert.equal((await w.call('mk',{action:'reportsList'})).status,403);
 assert.equal((await w.call('owner',{action:'reportSend',id:draft.id,version:draft.version})).status,400);
 const edited=(await w.ok('adm',{action:'reportSave',id:draft.id,version:draft.version,sections:{...draft.sections,summary:'A strong month.',nextPlan:['Launch winter offer','Test new hooks']},overrides:{leads:42,spend:90000}})).report;
 assert.equal(edited.kpis.leads,42);assert.deepEqual(edited.editedKeys.sort(),['leads','spend']);
 const sent=(await w.ok('owner',{action:'reportSend',id:draft.id,version:edited.version})).report;
 assert.equal(sent.status,'Sent');
 assert.equal((await w.call('owner',{action:'reportSave',id:draft.id,version:sent.version,sections:draft.sections})).status,409);
 const clientView=(await w.ok('view',{action:'reportsList'})).reports;
 assert.equal(clientView.length,1);assert.equal(clientView[0].kpis.leads,42);
 // Spend is not shared with this client, so the client never sees spend, CPL or the overrides.
 assert.equal(clientView[0].kpis.spend,null);assert.equal(clientView[0].kpis.cpl,null);assert.equal(clientView[0].overrides,undefined);assert.equal(clientView[0].sentByName,'Growiz Media');
 assert.equal((await w.call('acc',{action:'reportsList'})).status,403);
 // A correction is a new version; sending it replaces the first one for the client.
 const v2=(await w.ok('owner',{action:'reportRevise',id:draft.id})).report;
 assert.equal(v2.reportVersion,2);assert.equal(v2.sections.summary,'A strong month.');
 await w.ok('owner',{action:'reportSave',id:v2.id,version:v2.version,sections:{...v2.sections,summary:'Corrected.'},overrides:{}});
 const v2now=(await w.ok('owner',{action:'reportsList',ensure:false})).reports.find(report=>report.id===v2.id);
 await w.ok('owner',{action:'reportSend',id:v2.id,version:v2now.version});
 const after=(await w.ok('boss',{action:'reportsList'})).reports;
 assert.equal(after.length,1);assert.equal(after[0].sections.summary,'Corrected.');
 assert.ok((await w.ok('boss')).portalNotices.some(item=>item.route==='monthly-reports'));
 assert.equal(reportKpis({leads:{total:10,qualified:5,won:1},spend:{total:5000},posts:[],tasksCompleted:[]}).cpl,500);
});

test('agreements: drafted by the agency, signed by the client owner, countersigned by the agency owner, then locked',async()=>{
 const w=setup();const client=await business(w);
 const templates=(await w.ok('adm',{action:'docTemplatesList'})).templates;
 assert.ok(templates.some(item=>item.docType==='agreement')&&templates.some(item=>item.docType==='proposal'));
 const agreementTemplate=templates.find(item=>item.docType==='agreement');
 const doc=(await w.ok('adm',{action:'documentCreate',client,templateId:agreementTemplate.id})).document;
 assert.equal(doc.status,'Draft');assert.match(doc.number,/^GM-AGR-\d{4}-001$/);
 assert.ok(doc.sections.some(section=>section.body.includes('Sunrise Solar')));assert.equal(doc.fee.amount,60000);
 assert.equal((await w.ok('boss',{action:'documentsList'})).documents.length,0);
 assert.equal((await w.call('mk',{action:'documentsList'})).status,403);
 const sections=[...doc.sections,{heading:'Special terms',body:'Ad budget reviewed every quarter.'}];
 const saved=(await w.ok('adm',{action:'documentSave',id:doc.id,version:doc.version,title:doc.name,sections,fee:{amount:65000,currency:'PKR',period:'Monthly'},startDate:'2027-01-01'})).document;
 assert.equal(saved.fee.amount,65000);
 const sent=(await w.ok('adm',{action:'documentSend',id:doc.id,version:saved.version})).document;
 assert.equal(sent.status,'Awaiting signature');assert.equal(sent.contentHash.length,64);
 assert.equal((await w.call('adm',{action:'documentSave',id:doc.id,version:sent.version,sections})).status,409);
 assert.equal((await w.call('mgr',{action:'documentGet',id:doc.id})).status,403);
 assert.equal((await w.call('view',{action:'documentsList'})).status,403);
 assert.ok((await w.ok('boss')).portalNotices.some(item=>item.label==='Document ready to sign'));
 assert.equal((await w.call('boss',{action:'documentSign',id:doc.id,version:sent.version,fullName:'Ali Raza'})).status,400);
 const signed=(await w.ok('boss',{action:'documentSign',id:doc.id,version:sent.version,fullName:'Ali Raza',agree:true})).document;
 assert.equal(signed.status,'Awaiting countersignature');assert.equal(signed.clientSignature.name,'Ali Raza');assert.equal(signed.clientSignature.ip,undefined);
 const agencyView=(await w.ok('adm',{action:'documentGet',id:doc.id})).document;assert.equal(agencyView.clientSignature.ip,'203.0.113.7');
 assert.equal((await w.call('adm',{action:'documentCountersign',id:doc.id,version:signed.version,fullName:'Agency Admin',agree:true})).status,403);
 const done=(await w.ok('owner',{action:'documentCountersign',id:doc.id,version:signed.version,fullName:'Muhammad Jamshaid',agree:true})).document;
 assert.equal(done.status,'Signed');assert.equal(done.agencySignature.name,'Muhammad Jamshaid');
 assert.equal((await w.call('owner',{action:'documentDelete',id:doc.id})).status,409);
 assert.equal((await w.call('owner',{action:'documentRecall',id:doc.id,version:done.version})).status,409);
 assert.equal((await w.call('owner',{action:'deleteRecord',id:client})).status,409);
 // Proposals are accepted by the client without a countersignature.
 const proposal=(await w.ok('owner',{action:'documentCreate',client,docType:'proposal'})).document;
 const proposalSent=(await w.ok('owner',{action:'documentSend',id:proposal.id,version:proposal.version})).document;
 const changes=(await w.ok('boss',{action:'documentRequestChanges',id:proposal.id,version:proposalSent.version,note:'Add TikTok please'})).document;
 assert.equal(changes.status,'Changes requested');
 const resent=(await w.ok('owner',{action:'documentSend',id:proposal.id,version:changes.version})).document;
 assert.equal((await w.ok('boss',{action:'documentSign',id:proposal.id,version:resent.version,fullName:'Ali Raza',agree:true})).document.status,'Accepted');
});

test('brand kit: only the agency owner and admins can open or change it',async()=>{
 const w=setup();const client=await business(w);
 const kit=(await w.ok('adm',{action:'brandKitGet',client})).brandKit;
 assert.equal(kit.client,client);
 const saved=(await w.ok('owner',{action:'brandKitSave',client,version:kit.version,colors:[{name:'Primary',hex:'#6340d3'}],fonts:[{name:'Inter',usage:'Headings'}],guidelines:'Use the logo on white.'})).brandKit;
 assert.equal(saved.colors[0].hex,'#6340D3');
 assert.equal((await w.call('owner',{action:'brandKitSave',client,version:saved.version,colors:[{name:'Bad',hex:'purple'}]})).status,400);
 for(const user of ['boss','mgr','view','acc','mk'])assert.equal((await w.call(user,{action:'brandKitGet',client})).status,403,user);
});

test('post media and brand-kit files: role-aware read and upload access',async()=>{
 const {recordForUser}=await import('./file-access.mjs');
 const w=setup();const client=await business(w);
 const post=(await w.ok('mk',{action:'postSave',client,name:'Reel',platform:'Instagram',format:'Reel',publishDate:'2026-12-20'})).post;
 await w.ok('owner',{action:'brandKitGet',client});
 const user=email=>w.db.sql.prepare('SELECT email,role,client,display_name FROM members WHERE email=?').get(email);
 const can=async(email,id,kind,write=false)=>Boolean(await recordForUser(w.db,user(email),id,kind,{write}));
 // Drafts: agency only. The client never uploads post media.
 assert.equal(await can('mk@sample.test',post.id,'post',true),true);
 assert.equal(await can('boss@sample.test',post.id,'post'),false);
 await w.ok('mk',{action:'postSubmit',id:post.id,version:post.version});
 assert.equal(await can('boss@sample.test',post.id,'post'),true);
 assert.equal(await can('view@sample.test',post.id,'post'),true);
 assert.equal(await can('boss@sample.test',post.id,'post',true),false);
 assert.equal(await can('acc@sample.test',post.id,'post'),false);
 // Brand kit files: owner and admins only.
 const kit=`brandkit-${client}`;
 assert.equal(await can('owner@sample.test',kit,'brandkit',true),true);
 for(const email of ['boss','mgr','view','acc','sales','mk'])assert.equal(await can(`${email}@sample.test`,kit,'brandkit'),false,email);
});

test('duplicate emails: the agency and clients cannot add an email that already exists',async()=>{
 const w=setup();await business(w);
 const dup='This email is already added';
 // Agency: new grant or invite with an existing email is refused; editing the same person still works.
 for(const email of ['mk@sample.test','MGR@sample.test','boss@sample.test']){
  const r=await w.call('owner',{action:'member',isNew:true,email,role:'team',password:'Temp2026pass'});assert.equal(r.status,409);assert.match(r.data.error,new RegExp(dup));
  const i=await w.call('owner',{action:'inviteMember',email,role:'team'});assert.equal(i.status,409);assert.match(i.data.error,new RegExp(dup));
 }
 await w.ok('owner',{action:'member',email:'mk@sample.test',display_name:'Media Buyer',role:'marketer'});
 await w.ok('owner',{action:'member',isNew:true,email:'fresh@sample.test',role:'team',password:'Temp2026pass'});
 // Client: an agency person, another staff member, the owner login or themselves are all refused.
 for(const email of ['mk@sample.test','mgr@sample.test','owner@sample.test','boss@sample.test','Fresh@sample.test']){
  const r=await w.call('boss',{action:'clientStaffSave',email,name:'x',password:'Temp2026pass',role:'viewer'});assert.equal(r.status,409,email);assert.match(r.data.error,new RegExp(dup));
 }
 await w.ok('boss',{action:'clientStaffSave',email:'newperson@sample.test',name:'New',password:'Temp2026pass',role:'viewer'});
});

test('client team roles can use the background checks their pages run',async()=>{
 const w=setup();await business(w);
 // Viewers see the monthly deliverables panel; sales staff get new-lead refreshes on their Leads page.
 // Package delivery is internal: no client login sees it.
 assert.equal((await w.call('view',{action:'deliverablesSummary'})).status,403);
 assert.equal((await w.call('sales',{action:'leadsSyncTick'})).status,200);
 // Still read-only and limited elsewhere.
 assert.equal((await w.call('view',{action:'postSave',name:'x'})).status,403);
 assert.equal((await w.call('sales',{action:'portalDashboard'})).status,403);
});
