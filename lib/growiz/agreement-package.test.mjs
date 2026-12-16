// Agreements list a structured monthly package as readable service lines, never "[object Object]".
import assert from 'node:assert/strict';import test from 'node:test';
import {database} from './database.mjs';import {api} from './api.mjs';
test('agreement lists the package in words',async()=>{
 const db=database(':memory:'),env={DB:db,OWNER_EMAIL:'owner@s.test'};
 const call=async(u,b)=>{const r=await api(new Request('https://s.test/api',{method:'POST',headers:{Origin:'https://s.test','oai-authenticated-user-id':u,'oai-authenticated-user-email':u+'@s.test'},body:JSON.stringify(b)}),env);return r.json()};
 const c=(await call('owner',{kind:'client',name:'Alpha',data:{status:'Active',monthlyFee:50000}})).id;
 const v=db.sql.prepare('SELECT version FROM records WHERE id=?').get(c).version;
 await call('owner',{action:'packageSave',client:c,version:v,name:'Growth',items:[{type:'posts',qty:12},{type:'reels',qty:4},{type:'custom',label:'Blog articles',qty:2}]});
 const t=(await call('owner',{action:'docTemplatesList'})).templates.find(x=>x.data?.docType==='agreement'||x.docType==='agreement');
 const d=await call('owner',{action:'documentCreate',client:c,template:t?.id});
 const body=JSON.stringify(d);
 assert.ok(!body.includes('[object Object]'),'no object text');
 assert.ok(body.includes('12 Social posts')&&body.includes('2 Blog articles'),body.slice(0,300));
});
