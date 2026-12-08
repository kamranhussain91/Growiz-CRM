import test from 'node:test';
import assert from 'node:assert/strict';
import {gateway} from './gateway.mjs';
import {passwordWrites} from './passwords.mjs';
import {database} from './database.mjs';

test('subdomain starts at login, session controls CRM, sign-out revokes it',async()=>{
 const db=database(':memory:'),q=(sql,...args)=>db.prepare(sql).bind(...args),email='test@example.test';
 await db.batch([q("INSERT INTO members(email,uid,role) VALUES(?,?,'owner')",email,'vercel:'+email),...await passwordWrites(q,email,'example-pass-27')]);
 async function visit(route,body,cookie=''){
  const req={method:body?'POST':'GET',url:'/?route='+route,query:{route},body,headers:{host:'crm.example.test',origin:'https://crm.example.test',cookie}};
  const result={};await gateway(req,{writeHead:(status,headers)=>Object.assign(result,{status,headers}),end:data=>result.body=data},db);return result;
 }
 assert.equal((await visit('home')).headers.Location,'/login');
 assert.match((await visit('login')).body,/Growiz Media CRM \| Client & Team Workspace/);
 assert.equal((await visit('crm')).status,401);
 assert.equal((await visit('login',{email,password:'wrong'})).status,401);
 const login=await visit('login',{email,password:'example-pass-27'}),cookie=login.headers['Set-Cookie'][0].split(';')[0];assert.equal(login.headers.Location,'/');
 const invalid=await visit('crm','{invalid',cookie);
 assert.equal(invalid.status,400);
 assert.deepEqual(JSON.parse(invalid.body),{error:'Invalid request.'});
 assert.match(String((await visit('home',null,cookie)).body),/ui.mjs/);
 assert.equal(JSON.parse((await visit('crm',null,cookie)).body).user.role,'owner');
 await visit('logout',null,cookie);assert.equal((await visit('crm',null,cookie)).status,401);
 db.sql.close();
});

const proxyHeaders = {
 host: 'crm.example.test',
 'x-forwarded-host': 'preview.example.test, internal.example.test',
 'x-forwarded-proto': 'http',
};

async function requestGateway(db, route, {body, headers = {}, url = '/api?route=' + route} = {}) {
 const response = {};
 await gateway({
  method: body ? 'POST' : 'GET',
  url,
  headers: {...proxyHeaders, ...headers},
  body,
 }, {
  writeHead: (status, headers) => Object.assign(response, {status, headers}),
  end: body => { response.body = body; },
 }, db);
 return response;
}

test('unknown and incorrect credentials share responses and limits are isolated by IP', async t => {
 const db=database(':memory:');
 t.after(()=>db.sql.close());
 const q=(sql,...args)=>db.prepare(sql).bind(...args),email='owner@example.test',password='example-pass-27';
 await db.batch([q("INSERT INTO members(email,uid,role) VALUES(?,?,'owner')",email,'vercel:'+email),...await passwordWrites(q,email,password)]);
 const login=(address,pass,ip)=>requestGateway(db,'login',{body:new URLSearchParams({email:address,password:pass}).toString(),headers:{origin:'https://preview.example.test','x-forwarded-for':ip}});
 const missing=await login('missing@example.test','wrong','192.0.2.1');
 const wrong=await login(email,'wrong','192.0.2.1');
 assert.equal(missing.status,wrong.status);
 assert.equal(missing.body,wrong.body);
 for(let i=1;i<10;i++) assert.equal((await login(email,'wrong','192.0.2.1')).status,401);
 assert.equal((await login(email,password,'192.0.2.1')).status,429);
 assert.equal((await login(email,password,'192.0.2.2')).status,303);
 assert.equal((await login(email,password,'192.0.2.1')).status,429);
});

test('logout rejects cross-site requests and allows same-origin navigation', async t => {
 const db=database(':memory:');
 t.after(()=>db.sql.close());
 t.mock.method(console,'warn',()=>{});
 for(const headers of [{'sec-fetch-site':'cross-site',referer:'https://foreign.example.test/'},{}]) {
  assert.equal((await requestGateway(db,'logout',{headers})).status,403);
 }
 for(const headers of [{'sec-fetch-site':'same-origin'},{'sec-fetch-site':'none','sec-fetch-mode':'navigate'},{referer:'https://preview.example.test/path'}]) {
  assert.equal((await requestGateway(db,'logout',{headers})).status,303);
 }
});

test('unauthenticated malformed JSON returns a client error', async t => {
 const db=database(':memory:');
 t.after(()=>db.sql.close());
 const result=await requestGateway(db,'crm',{body:'{invalid',headers:{origin:'https://preview.example.test'}});
 assert.equal(result.status,400);
 assert.deepEqual(JSON.parse(result.body),{error:'Invalid request.'});
});

test('appearance follows the authenticated profile, not the device or submitted email', async t => {
 const db=database(':memory:');
 t.after(()=>db.sql.close());
 const q=(sql,...args)=>db.prepare(sql).bind(...args),password='demo-pass-45';
 const profiles=['owner','admin','team','client'];
 for(const role of profiles){
  const email=`${role}@example.test`;
  await db.batch([q('INSERT INTO members(email,role) VALUES(?,?)',email,role),...await passwordWrites(q,email,password)]);
 }
 const origin='https://preview.example.test';
 const login=(role,previousCookie='')=>requestGateway(db,'login',{body:new URLSearchParams({email:`${role}@example.test`,password}).toString(),headers:{origin,accept:'application/json',cookie:previousCookie}});
 for(const [index,role] of profiles.entries()){
  const choice=index%2?'dark':'light';
  const first=await login(role),session=first.headers['Set-Cookie'][0].split(';')[0];
  assert.equal(first.status,204);
  assert.match(first.headers['Set-Cookie'][1],/^growiz-theme=system;/);
  const invalid=await requestGateway(db,'crm',{body:JSON.stringify({action:'setTheme',theme:'invalid'}),headers:{origin,cookie:session}});
  assert.equal(invalid.status,400);
  const update=await requestGateway(db,'crm',{body:JSON.stringify({action:'setTheme',theme:choice,email:'other@example.test'}),headers:{origin,cookie:session}});
  assert.equal(update.status,200);
  const workspace=await requestGateway(db,'crm',{url:'/api?route=crm&scope=workspace',headers:{cookie:session}});
  assert.equal(JSON.parse(workspace.body).user.theme,choice);
  assert.equal(JSON.parse(workspace.body).ledger,undefined);
  const finance=await requestGateway(db,'crm',{url:'/api?route=crm&scope=finance',headers:{cookie:session}});
  assert.equal(finance.status,index<2?200:403);
  const logout=await requestGateway(db,'logout',{headers:{cookie:session,'sec-fetch-site':'same-origin'}});
  assert.doesNotMatch(logout.headers['Set-Cookie'],/growiz-theme/);
  const otherDevice=await login(role,`growiz-theme=${choice==='dark'?'light':'dark'}`);
  assert.match(otherDevice.headers['Set-Cookie'][1],new RegExp(`^growiz-theme=${choice};`));
 }
 assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM member_appearance').get().n,4);
});

test('gateway accepts the forwarded, direct, or configured origin and rejects untrusted origins', async t => {
 const previous = process.env.ALLOWED_ORIGINS;
 process.env.ALLOWED_ORIGINS = 'https://alias.example.test, second-alias.example.test:8443';
 t.after(() => {
  if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = previous;
 });
 const db = database(':memory:');
 t.after(() => db.sql.close());

 for (const origin of ['https://preview.example.test', 'https://crm.example.test', 'https://alias.example.test', 'https://second-alias.example.test:8443']) {
  const login = await requestGateway(db, 'login', {body: 'email=unknown%40example.test', headers: {origin}});
  assert.equal(login.status, 401, `${origin} should reach authentication`);
 }
 for (const origin of [undefined, 'null', 'https://foreign.example.test', 'https://internal.example.test', 'https://preview.example.test.attacker.test', 'https://preview.example.test:8443', 'https://preview.example.test, https://foreign.example.test', 'https://user@preview.example.test', 'https://preview.example.test/login']) {
  const login = await requestGateway(db, 'login', {body: 'email=unknown%40example.test', headers: {origin}});
  assert.equal(login.status, 403, `${origin} should be rejected`);
 }
});

test('gateway layers Fetch Metadata and proxy host checks for POST requests', async t => {
 const db = database(':memory:');
 t.after(() => db.sql.close());
 t.mock.method(console, 'warn', () => {});
 const body = 'email=unknown%40example.test';
 const cases = [
  ['same-origin fetch with mismatched forwarded host', {headers: {origin: 'https://public-preview.example.test', 'sec-fetch-site': 'same-origin'}}, 401],
  ['Origin matches only x-forwarded-host, ignoring the HTTPS default port', {headers: {origin: 'https://preview.example.test', 'x-forwarded-host': 'PREVIEW.example.test:443, internal.example.test'}}, 401],
  ['Origin matches only Host', {headers: {origin: 'https://crm.example.test'}}, 401],
  ['Origin matches only x-original-host', {headers: {origin: 'https://original.example.test', 'x-original-host': 'original.example.test'}}, 401],
  ['Origin matches only the request URL host', {headers: {origin: 'https://request.example.test'}, url: 'https://request.example.test/api?route=login'}, 401],
  ['cross-site fetch with a foreign Origin', {headers: {origin: 'https://foreign.example.test', 'sec-fetch-site': 'cross-site'}}, 403],
  ['same-site fetch with a foreign Origin', {headers: {origin: 'https://foreign.example.test', 'sec-fetch-site': 'same-site'}}, 403],
  ['missing Origin and Fetch Metadata', {}, 403],
 ];
 for (const [name, options, status] of cases) {
  await t.test(name, async () => {
   const result = await requestGateway(db, 'login', {body, ...options});
   assert.equal(result.status, status);
  });
 }
});

test('gateway logs only CSRF header diagnostics and omits them from production responses', async t => {
 const originalEnv = process.env.NODE_ENV;
 t.after(() => {
  if (originalEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalEnv;
 });
 const warning = t.mock.method(console, 'warn', () => {});
 const headers = {origin: 'https://foreign.example.test', 'sec-fetch-site': 'cross-site', cookie: 'not-for-logs', authorization: 'not-for-logs'};
 const diagnostics = {
  origin: headers.origin,
  'sec-fetch-site': 'cross-site',
  host: proxyHeaders.host,
  'x-forwarded-host': proxyHeaders['x-forwarded-host'],
  'x-forwarded-proto': proxyHeaders['x-forwarded-proto'],
 };
 for (const environment of ['development', 'production']) {
  process.env.NODE_ENV = environment;
  const result = await requestGateway(null, 'login', {body: 'email=unknown%40example.test', headers});
  assert.equal(result.status, 403);
  assert.match(result.headers['Content-Type'], /^application\/json/);
  assert.deepEqual(JSON.parse(result.body), environment === 'production' ? {error: 'Request denied.'} : {error: 'Request denied.', diagnostics});
 }
 assert.deepEqual(warning.mock.calls.map(call => call.arguments[1]), [diagnostics, diagnostics]);
});

test('seeded owner, team, and client get a working CRM session behind a proxy', async t => {
 const { PREVIEW_DEMO_ACCOUNTS, seedPreviewWorkspace } = await import('./preview-seed.ts');
 const db = database(':memory:');
 t.after(() => db.sql.close());
 await seedPreviewWorkspace(db);
 assert.deepEqual(PREVIEW_DEMO_ACCOUNTS.map(({role}) => role.toLowerCase()), ['owner', 'team', 'client']);
 assert.equal((await requestGateway(db, 'session')).status, 401);

 for (const {role, email, password} of PREVIEW_DEMO_ACCOUNTS) {
  await t.test(role, async () => {
   const login = await requestGateway(db, 'login', {
    body: new URLSearchParams({email, password}).toString(),
    headers: {origin: 'https://preview.example.test'},
   });
   assert.equal(login.status, 303);
   assert.equal(login.headers.Location, '/');
   const [setCookie, appearanceCookie] = login.headers['Set-Cookie'];
   assert.match(appearanceCookie, /^growiz-theme=system;/);
   assert.match(setCookie, /^__Host-growiz_unlock=[a-f0-9]{64};/);
   for (const attr of ['Secure', 'HttpOnly', 'Path=/', 'SameSite=Lax']) assert.ok(setCookie.split('; ').includes(attr));
   assert.doesNotMatch(setCookie, /;\s*Domain=/i);
   const headers = {cookie: setCookie.split(';')[0]};
   assert.equal((await requestGateway(db, 'session', {headers})).status, 204);
   const crm = await requestGateway(db, 'crm', {headers});
   assert.equal(crm.status, 200);
   const {user} = JSON.parse(crm.body);
   assert.equal(user.email, email);
   assert.equal(user.role, role.toLowerCase());
  });
 }
});
