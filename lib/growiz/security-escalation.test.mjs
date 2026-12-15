// Security: read-only client roles cannot change their own business data, and nobody can raise their own access.
import assert from 'node:assert/strict';
import test from 'node:test';
import {database} from './database.mjs';
import {api} from './api.mjs';
const src=(await import('node:fs')).readFileSync(new URL('./security-isolation.test.mjs', import.meta.url),'utf8');
const ACTIONS=src.match(/const ACTIONS = `([^`]+)`/)[1].split(/\s+/);
const PERSONAL=new Set(['acceptTerms','changePassword','notificationPreferences','notificationsRead','markRead','leadsSeen','setTheme']);
function setup(){const db=database(':memory:');const env={DB:db,OWNER_EMAIL:'owner@sample.test',localPasswordWrites:async(q,e,p)=>[q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)',e,'s',p)]};
 const call=async(u,b)=>{const r=await api(new Request('https://s.test/api',{method:b?'POST':'GET',headers:{Origin:'https://s.test','oai-authenticated-user-id':u,'oai-authenticated-user-email':u+'@sample.test'},body:b&&JSON.stringify(b)}),env);return {status:r.status,text:await r.text()}};
 return {db,call,ok:async(u,b)=>{const r=await call(u,b);assert.equal(r.status,200,r.text);return JSON.parse(r.text)}}}
test('no escalation inside a business or the agency',async()=>{
 const w=setup();
 const a=(await w.ok('owner',{kind:'client',name:'Alpha',data:{status:'Active',monthlyFee:1}})).id;
 await w.ok('owner',{action:'member',email:'alice@sample.test',role:'client',client:a});
 await w.ok('owner',{action:'member',email:'tm@sample.test',role:'team',clients:[a]});
 await w.ok('owner',{action:'member',email:'adm@sample.test',role:'admin'});
 for(const [u,r] of [['aview','viewer'],['aacc','accountant'],['asales','sales']]){await w.ok('alice',{action:'clientStaffSave',email:u+'@sample.test',name:u,password:'Temp2026pass',role:r});w.db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run(u,u+'@sample.test')}
 const q=(s,...x)=>w.db.sql.prepare(s).run(...x);
 for(const kind of ['task','campaign','creative','asset','invoice','post','report','document']) q('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)','a-'+kind,kind,kind+' A',a,'tm@sample.test',JSON.stringify({status:kind==='post'?'Waiting for approval':kind==='document'?'Awaiting signature':kind==='report'?'Sent':'Pending',amount:5,month:'2026-11',metrics:{leads:1,campaigns:[]},overrides:{}}));
 const snap=()=>JSON.stringify([w.db.sql.prepare('SELECT id,name,client,assignee,data FROM records WHERE (id=? OR client=?) ORDER BY id').all(a,a),w.db.sql.prepare('SELECT email,role,client,active FROM members ORDER BY email').all(),w.db.sql.prepare('SELECT * FROM client_staff ORDER BY email').all()]);
 const ids=['a-task','a-campaign','a-creative','a-asset','a-invoice','a-post','a-report','a-document',a];
 const out=[];
 for(const user of ['aview','aacc','asales']) for(const action of ACTIONS){ if(PERSONAL.has(action))continue; for(const id of ids){
   const before=snap();
   const r=await w.call(user,{action,id,client:a,task:'a-task',post:'a-post',document:'a-document',report:'a-report',name:'x',body:'x',email:'aview@sample.test',role:'owner',stage:'won',status:'Approved',decision:'approve',password:'Hack2026pass',signature:'X',signerName:'X',agree:true,data:{status:'Complete'},lead:{name:'pwn',phone:'03000000000'},assignee:'tm@sample.test',clients:[a]});
   if(snap()!==before) out.push(`${user} ${action}(${id}) ${r.status}`);
 }}
 // Record saves by read-only roles
 for(const user of ['aview','aacc','asales']) for(const kind of ['task','campaign','creative','invoice']){const before=snap();const r=await w.call(user,{kind,id:'a-'+kind,name:'pwn',client:a,data:{status:'Complete'},version:1});if(snap()!==before)out.push(`${user} save ${kind} ${r.status}`)}
 // Team member / admin escalation
 const esc=[[ 'tm',{action:'member',email:'tm@sample.test',role:'admin'}],['tm',{action:'assignClientTeam',client:a,members:['tm@sample.test']}],['adm',{action:'member',email:'adm@sample.test',role:'owner'}],['adm',{action:'member',email:'tm@sample.test',role:'admin'}],['alice',{action:'member',email:'alice@sample.test',role:'admin'}],['alice',{action:'clientStaffRole',email:'alice@sample.test',role:'owner'}]];
 for(const [u,b] of esc){const before=snap();const r=await w.call(u,b);if(snap()!==before)out.push(`ESCALATION ${u} ${JSON.stringify(b)} ${r.status}`)}
 
 assert.deepEqual(out,[]);
});
