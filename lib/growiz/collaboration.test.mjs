import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {api} from './api.mjs';

test('password onboarding, assigned work, client messages and private assets',async()=>{
 const db=database(':memory:'),env={DB:db,OWNER_EMAIL:'owner@example.test'},origin='https://crm.example.test';
 async function call(user,body,path='/api',cookie=''){
  const headers={Origin:origin,Cookie:cookie,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'};
  const res=await api(new Request(origin+path,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env);
  return {status:res.status,body:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
 }
 const save=async(body,who='owner')=>{const r=await call(who,body);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.id};
 const member=(who,role,client='',password)=>({action:'member',email:who+'@example.test',role,client,password});
 const a=await save({kind:'client',name:'A',data:{status:'Active',phone:'+92 123',website:'https://a.example',instagram:'https://example.test/a'}});
 const b=await save({kind:'client',name:'B',data:{status:'Active'}});
 for(const [who,role,client] of [['admin','admin'],['team','team'],['other','team'],['alice','client',a],['bob','client',b]]){const entry=member(who,role,client);if(who==='team')entry.clients=[a];await save(entry)}
 assert.equal((await call('admin',member('new','team','','abcdefgh'))).status,400);
 await save(member('new','team','','a1bcdefg'),'admin');
 assert.equal((await call('new')).body.passwordRequired,true);
 assert.equal((await call('new',{action:'unlock',password:'incorrect'})).status,401);
 const auth=await call('new',{action:'unlock',password:'a1bcdefg'});assert.ok(auth.cookie);
 assert.equal((await call('new',null,'/api',auth.cookie)).status,200);
 await save(member('new','team','','newpass123'),'admin');
 assert.equal((await call('new',null,'/api',auth.cookie)).status,401);
 const id=await save({kind:'task',name:'Review',client:a,assignee:'team@example.test',data:{status:'Pending'}},'admin');
 const assignment={kind:'campaign',name:'Launch',client:a,assignee:'team@example.test',data:{status:'Active',platform:'Google Ads',results:10}};
 const campaign=await save(assignment,'admin');await save({...assignment,id:campaign,version:1,data:{...assignment.data,results:12}},'team');
 const asset=await save({kind:'asset',name:'Brand library',client:a,data:{status:'Active',url:'https://example.test/assets'}},'admin');
 assert.ok((await call('alice')).body.records.some(row=>row.id===asset));
 assert.ok(!(await call('bob')).body.records.some(row=>row.id===asset));
 const note={action:'message',id,messageId:crypto.randomUUID(),text:'Please use the new brief.'};
 for(const author of ['alice','team','admin','owner'])await save({...note,messageId:crypto.randomUUID()},author);
 for(const reader of ['alice','team','admin','owner'])assert.equal((await call(reader,null,'/api?task='+id)).body.messages.filter(message=>message.role!=='system').length,4);
 const internalNote={...note,messageId:crypto.randomUUID(),visibility:'internal',text:'Internal production note.'};assert.equal((await call('team',internalNote)).status,200);
 assert.equal((await call('alice',null,'/api?task='+id+'&visibility=internal')).status,403);
 assert.equal((await call('alice',null,'/api?task='+id)).body.messages.some(message=>message.body===internalNote.text),false);
 assert.equal((await call('team',null,'/api?task='+id+'&visibility=internal')).body.messages.some(message=>message.body===internalNote.text),true);
 assert.equal((await call('alice',null,'/api?task='+id)).body.unread,3);
 await save({action:'markRead',id,visibility:'client'},'alice');assert.equal((await call('alice',null,'/api?task='+id)).body.unread,0);
 for(const who of ['bob','other']){assert.equal((await call(who,null,'/api?task='+id)).status,404);assert.equal((await call(who,note)).status,404)}
 await save({id,version:1,data:{status:'In review'}},'team');await save({id,version:2,data:{status:'Complete'}},'alice');await save({id,version:3,data:{status:'In progress'}},'team');
 assert.equal((await call('alice')).body.records.find(r=>r.id===id).data.status,'In progress');
 assert.equal((await call('team',{kind:'expense',name:'x',data:{status:'Recorded',amount:1}})).status,403);
 assert.equal((await call('team',member('x','team'))).status,403);
 db.sql.close();
});
