import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from './database.mjs';
import {api} from './api.mjs';

test('owner and admin can permanently delete assets and custom folders; others cannot',async()=>{
 const db=database(':memory:'),removed=[],env={DB:db,OWNER_EMAIL:'owner@example.test',deleteBlobs:async paths=>{removed.push(...paths)}},origin='https://crm.example.test';
 async function call(user,body){
  const headers={Origin:origin,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'};
  const res=await api(new Request(origin+'/api',{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined}),env);
  return {status:res.status,body:await res.json()};
 }
 const save=async(body,who='owner')=>{const r=await call(who,body);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.id};
 const client=await save({kind:'client',name:'Acme',data:{status:'Active'}});
 const other=await save({kind:'client',name:'Other',data:{status:'Active'}});
 await save({action:'member',email:'team@example.test',role:'team',client:'',clients:[client]});
 await save({action:'member',email:'admin@example.test',role:'admin',client:''});
 await save({action:'member',email:'alice@example.test',role:'client',client});
 const folder=await call('owner',{action:'assetFolder',id:client,version:1,name:'Summer'});assert.equal(folder.status,200);
 const file=async(who,id,client2,name,folderName,paths)=>{
  const rid=await save({kind:'creative',name,client:client2,data:{status:'Archived',folder:folderName}},who);
  await db.prepare('UPDATE records SET data=? WHERE id=?').bind(JSON.stringify({status:'Archived',folder:folderName,attachments:paths.map((pathname,index)=>({id:'f'+index,pathname,name:'x.png',type:'image/png',size:1,visibility:'client'}))}),rid).run();
  return rid;
 };
 const a=await file('owner',null,client,'A','Summer',[]);
 await db.prepare('UPDATE records SET data=? WHERE id=?').bind(JSON.stringify({status:'Archived',folder:'Summer',attachments:[{id:'f0',pathname:`growiz/creatives/${a}/f0-x.png`,name:'x.png',type:'image/png',size:1,visibility:'client'},{id:'f1',pathname:'growiz/clients/someone-else/f1-x.png',name:'y.png',type:'image/png',size:1,visibility:'client'}]}),a).run();
 const b=await file('owner',null,client,'B','Summer',[]);
 const c=await file('owner',null,client,'C','Documents',[]);
 // role gate
 for(const who of ['team','alice'])assert.equal((await call(who,{action:'deleteAssets',ids:[c]})).status,403);
 assert.equal((await call('team',{action:'deleteAssetFolder',id:client,version:2,name:'Summer'})).status,403);
 // validation
 assert.equal((await call('owner',{action:'deleteAssets',ids:[]})).status,400);
 assert.equal((await call('owner',{action:'deleteAssets',ids:[client]})).status,404,'clients are not deletable through this action');
 assert.equal((await call('owner',{action:'deleteAssetFolder',id:client,version:2,name:'Missing'})).status,404);
 // delete one file: record removed, only its own blob purged
 const one=await call('admin',{action:'deleteAssets',ids:[a]});assert.equal(one.status,200,JSON.stringify(one.body));
 assert.equal(one.body.deleted,1);assert.deepEqual(removed,[`growiz/creatives/${a}/f0-x.png`],'only blobs under the record own path are removed');
 assert.equal((await call('owner')).body.records.some(r=>r.id===a),false);
 // folder delete removes remaining records in it and the folder entry, leaves other folders and clients alone
 const keep=await file('owner',null,other,'Keep','Summer',[]);
 const del=await call('owner',{action:'deleteAssetFolder',id:client,version:2,name:'Summer'});assert.equal(del.status,200,JSON.stringify(del.body));
 assert.equal(del.body.deleted,1);
 const rows=(await call('owner')).body.records;
 assert.equal(rows.some(r=>r.id===b),false);assert.ok(rows.some(r=>r.id===c));assert.ok(rows.some(r=>r.id===keep));
 assert.equal((rows.find(r=>r.id===client).data.assetFolders||[]).includes('Summer'),false);
 // a failing blob store must not hide the fact the records are gone
 const d=await file('owner',null,client,'D','Documents',[]);
 await db.prepare('UPDATE records SET data=? WHERE id=?').bind(JSON.stringify({attachments:[{id:'f0',pathname:`growiz/creatives/${d}/f0-x.png`,name:'x.png',type:'image/png',size:1,visibility:'client'}]}),d).run();
 env.deleteBlobs=async()=>{throw new Error('blob down')};
 const failed=await call('owner',{action:'deleteAssets',ids:[d]});assert.equal(failed.status,200);assert.equal(failed.body.filesNotRemoved,1);
 assert.equal((await call('owner')).body.records.some(r=>r.id===d),false);
 // built-in folders can be deleted too: files removed, folder hidden, other folders untouched
 const cl=(await call('owner')).body.records.find(r=>r.id===client);
 const e=await file('owner',null,client,'E','Documents',[]);
 await db.prepare("UPDATE records SET kind='asset',data=? WHERE id=?").bind(JSON.stringify({status:'Active',attachments:[{id:'f0',pathname:`growiz/creatives/${e}/f0-x.pdf`,name:'x.pdf',type:'application/pdf',size:1,visibility:'client'}]}),e).run();
 const bi=await call('owner',{action:'deleteAssetFolder',id:client,version:cl.version,names:['Documents']});assert.equal(bi.status,200,JSON.stringify(bi.body));
 const after=(await call('owner')).body.records;
 assert.equal(after.some(r=>r.id===e),false,'pdf (Documents) removed');assert.equal(after.some(r=>r.id===c),false,'folder-tagged Documents file removed');
 assert.ok(after.some(r=>r.id===keep),'other clients untouched');
 assert.ok(after.find(r=>r.id===client).data.hiddenFolders.includes('Documents'));
 db.sql.close();
});
