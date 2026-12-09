import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {api} from './api.mjs';
test('workspace operations and role boundaries',async()=>{
 const db=database(':memory:'),env={DB:db,OWNER_EMAIL:'owner@example.test'},base='https://crm.test';
 async function call(who,b,origin=base){const headers=new Headers({Origin:origin});if(who){headers.set('oai-authenticated-user-email',who+'@example.test');headers.set('oai-authenticated-user-id',who)}const r=await api(new Request(base+'/api',{headers,method:b?'POST':'GET',body:b?JSON.stringify(b):undefined}),env);return {status:r.status,...await r.json()}}
 assert.equal((await call('')).status,401);assert.equal((await call('stranger')).status,403);
 const make=async(kind,name,data,extra={})=>{const result=await call('owner',{kind,name,data,...extra});assert.equal(result.status,200,JSON.stringify(result));return result.id};
 const lead=await make('lead','Brand A',{status:'Proposal'}),converted=await call('owner',{action:'convert',id:lead});assert.equal(converted.status,200);const a=converted.id,b=await make('client','Brand B',{status:'Active'});
 assert.equal((await call('owner',{action:'convert',id:lead})).id,a);
 for(const [who,role,client] of [['alice','client',a],['bob','client',b],['staff','team',''],['admin','admin','']]){const payload={action:'member',email:who+'@example.test',role,client};if(who==='staff')payload.clients=[a];assert.equal((await call('owner',payload)).status,200)}
 db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('finance@example.test','finance','finance','');
 assert.equal((await call('owner',{action:'member',email:'new-finance@example.test',role:'finance'})).status,400);
 const task=await make('task','Brief A',{status:'To do'},{client:a,assignee:'staff@example.test'});const taskB=await make('task','Brief B',{status:'In review'},{client:b,assignee:'admin@example.test'});
 assert.equal((await call('owner',{kind:'task',name:'Off-client',client:b,assignee:'staff@example.test',data:{status:'Pending'}})).status,400);
 const campaign=await make('campaign','Launch A',{status:'Active',platform:'Meta Ads',results:14},{client:a});
 const creative=await make('creative','Launch video',{status:'In review',campaign,url:'https://example.test/a'},{client:a});
 const asset=await make('asset','Brand guide',{status:'Active',url:'https://example.test/brand'},{client:a});
 const bank=await make('bank','Operating',{status:'Active',amount:100});
 const invoice=await make('invoice','Invoice A',{status:'Issued',date:'2026-12-01',due:'2026-12-15',amount:50,bank},{client:a});await make('invoice','Draft A',{status:'Draft',amount:15},{client:a});await make('payment','Deposit',{status:'Received',invoice,bank,date:'2026-12-01',amount:30},{client:a});await make('expense','Hosting',{status:'Recorded',bank,date:'2026-12-01',amount:10,category:'Software'});
 const view=await call('alice');assert.deepEqual(view.members,[]);assert.deepEqual(view.records.map(r=>r.name).sort(),['Brand A','Brand guide','Brief A','Deposit','Invoice A','Launch A','Launch video'].sort());assert.equal(view.records.find(r=>r.kind==='payment').data.bank,undefined);
 const staffRecords=(await call('staff')).records.map(r=>r.id);assert.deepEqual(staffRecords.sort(),[a,task,campaign,creative,asset].sort());assert.equal(staffRecords.includes(taskB),false);assert.equal((await call('staff',{id:taskB,version:1,data:{status:'In review'}})).status,404);assert.equal((await call('bob',{id:creative,version:1,data:{status:'Approved'}})).status,404);
 assert.equal((await call('alice',{action:'reviewAsset',id:creative,version:1,status:'Approved',reason:'Approved for the planned launch.'})).status,200);
 assert.equal((await call('staff',{id:task,version:1,name:'forged',client:b,data:{status:'In review'}})).status,200);
 assert.equal((await call('staff')).records.find(record=>record.id===task).name,'Brief A');assert.equal((await call('staff')).records.find(record=>record.id===task).client,a);
 assert.equal((await call('staff',{id:task,version:2,data:{status:'Complete'}})).status,403);
 assert.equal((await call('alice',{id:task,version:2,data:{status:'Complete'}})).status,200);
 assert.equal((await call('staff',{id:task,version:2,data:{status:'In progress'}})).status,409);
 assert.equal((await call('staff',{action:'member',email:'x@test.io',role:'admin'})).status,403);
 assert.equal((await call('owner',{kind:'client'},'https://other.test')).status,403);
 assert.equal((await call('finance')).records.length,0);assert.equal((await call('finance')).ledger.length,0);
 assert.equal((await call('admin')).records.length,(await call('owner')).records.length);
 assert.equal((await call('owner',{action:'member',email:'staff@example.test',role:'team',active:false})).status,200);assert.equal((await call('staff')).status,403);db.sql.close()
});
