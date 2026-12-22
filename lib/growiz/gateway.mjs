import {readFileSync} from 'node:fs';
import {api} from './api.mjs';
import {loginPage} from './login-page.mjs';
import {checkWorkspacePassword,passwordWrites,createVerifiedSession,allowSignInAttempt} from './passwords.mjs';
import {verifyGoogleIdToken} from './google-signin.mjs';
import {createHash} from 'node:crypto';
import {csrfDenial,firstHeader} from './csrf.mjs';
import {themeCookie} from '../../public/growiz-theme.mjs';
import {legacyPage} from './legacy-page.mjs';

// Automation settings live on the server only. The browser never receives a key, a price or a limit from here.
const automationEnv=()=>Object.fromEntries(['VERCEL_ENV','AUTOMATION_ENVIRONMENT','AUTOMATION_REHEARSAL','AUTOMATION_SCHEDULER','AUTOMATION_AI','AUTOMATION_AI_LIMIT_USD','OPENAI_API_KEY','OPENAI_PRICES','META_AD_LIBRARY','META_AD_LIBRARY_TOKEN'].map(key=>[key,process.env[key]]));
export async function gateway(req,res,db){
 const q=(sql,...args)=>db.prepare(sql).bind(...args);
 const send=(code,body='',type='text/plain; charset=utf-8',extra={})=>{res.writeHead(code,{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Type':type,...extra});res.end(body)};
 const redirect=(path,cookie)=>send(303,'','text/plain',{Location:path,...(cookie?{'Set-Cookie':cookie}:{})});
 if(req.method==='POST'){
  const denial=csrfDenial(req.headers,req.url);
  if(denial)return send(403,JSON.stringify(denial),'application/json; charset=utf-8');
 }
 const requestUrl=URL.parse(req.url);
 const protocol=firstHeader(req.headers['x-forwarded-proto'])||requestUrl?.protocol.slice(0,-1)||'https';
 const forwardedHost=firstHeader(req.headers['x-forwarded-host']);
 const host=firstHeader(req.headers.host)||requestUrl?.host;
 const origin=new URL(`${protocol}://${forwardedHost||host}`).origin;
 const url=new URL(req.url,origin),route=req.query?.route||url.searchParams.get('route')||'home';
 const token=(req.headers.cookie||'').match(/(?:^|;\s*)__Host-growiz_unlock=([a-f0-9]{64})(?:;|$)/)?.[1];
 const hashed=token&&createHash('sha256').update(token).digest('hex');
 const session=hashed&&await q('SELECT s.uid,s.email FROM workspace_sessions s JOIN members m ON m.email=s.email AND m.active=1 WHERE s.token=? AND s.expires>?',hashed,Date.now()).first();
 if(route==='logout'){
  const denial=csrfDenial(req.headers,req.url,{navigation:req.method==='GET'});
  if(denial)return send(403,JSON.stringify(denial),'application/json; charset=utf-8');
  if(hashed)await q('DELETE FROM workspace_sessions WHERE token=?',hashed).run();
  return redirect('/login','__Host-growiz_unlock=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
 }
 if(route==='login'){
  const loginMarkup=(message='')=>loginPage(false,message,'/api?route=legacy-style');
  if(req.method==='GET')return session?redirect('/'):send(200,loginMarkup(),'text/html; charset=utf-8');
  if(req.method!=='POST')return send(405);
  const form=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body||{};
  const email=String(form.email||'').trim().toLowerCase();
  const user=await q('SELECT m.email,m.role,a.theme FROM members m JOIN workspace_passwords p ON m.email=p.email LEFT JOIN member_appearance a ON m.email=a.email WHERE m.email=? AND m.active=1',email).first();
  const error=()=>send(401,loginMarkup('Check your email address and password.'),'text/html; charset=utf-8');
  const loginHeaders=new Headers();
  const clientIp=firstHeader(req.headers['x-forwarded-for']);
  if(clientIp)loginHeaders.set('x-forwarded-for',clientIp);
  const response=await checkWorkspacePassword(new Request(origin+'/login',{headers:loginHeaders}),q,db,user||{email,disabled:true},'vercel:'+email,{action:'unlock',password:form.password});
  const cookie=response?.headers.get('Set-Cookie');if(!cookie){if(response?.status===429)return send(429,loginMarkup('Too many attempts. Try again in 15 minutes.'),'text/html; charset=utf-8');return error()}
  const cookies=[cookie,themeCookie(user.theme,protocol==='https')];
  if(firstHeader(req.headers.accept)?.includes('application/json'))return send(204,'',undefined,{'Set-Cookie':cookies});
  return redirect('/',cookies);
 }
 if(route==='google-login'){
  // Google sign-in: only members already added in People & Access (active). Never creates accounts.
  if(req.method!=='POST')return send(405,'',undefined,{Allow:'POST'});
  const reply=(code,body)=>send(code,JSON.stringify(body),'application/json; charset=utf-8');
  const clientId=String(process.env.GOOGLE_OAUTH_CLIENT_ID||'').trim();
  if(!clientId)return reply(404,{error:'Google sign-in is not enabled.'});
  const ip=(firstHeader(req.headers['x-forwarded-for'])||'').split(',')[0].trim().slice(0,128)||'unknown';
  if(!await allowSignInAttempt(q,'google-signin',ip))return reply(429,{error:'Too many sign-in attempts. Try again in 15 minutes.'});
  let payload;try{payload=typeof req.body==='string'?JSON.parse(req.body):req.body||{}}catch{return reply(400,{error:'Invalid request.'})}
  let verified;
  try{verified=await verifyGoogleIdToken(payload.credential,clientId,{})}catch(error){return reply(401,{error:error instanceof Error?error.message:'Google sign-in failed.'})}
  const member=await q('SELECT m.email,a.theme FROM members m LEFT JOIN member_appearance a ON a.email=m.email WHERE m.email=? AND m.active=1',verified.email).first();
  if(!member)return reply(403,{error:`${verified.email} has no access to this workspace. Ask your administrator to add you.`});
  const cookie=await createVerifiedSession(q,db,member.email,'vercel:'+member.email);
  await q("INSERT INTO audit_log(id,created_at,actor,role,action,kind) SELECT ?,?,?,role,'Signed in with Google','session' FROM members WHERE email=?",crypto.randomUUID(),Date.now(),member.email,member.email).run().catch(()=>{});
  return send(204,'',undefined,{'Set-Cookie':[cookie,themeCookie(member.theme,protocol==='https')]});
 }
 if(route==='session')return req.method==='GET'?send(session?204:401):send(405,'',undefined,{Allow:'GET'});
 if(route==='legacy-style'&&req.method==='GET')return send(200,readFileSync(new URL('style.css',import.meta.url)),'text/css; charset=utf-8',{'Cache-Control':'public, max-age=3600'});
 if(route==='home')return session?send(200,legacyPage('/api?route=legacy-style'),'text/html; charset=utf-8'):redirect('/login');
 if(route!=='crm')return send(404);
 if(!session&&req.method==='POST'){
  let payload;
  try{payload=typeof req.body==='string'?JSON.parse(req.body):req.body||{}}catch{return send(400,JSON.stringify({error:'Invalid request.'}),'application/json; charset=utf-8')}
  if(['acceptInvite','requestPasswordReset','resetPassword'].includes(payload.action)){
   const headers=new Headers({Origin:origin});
   const result=await api(new Request(origin+'/api?route=crm',{method:'POST',headers,body:JSON.stringify(payload)}),{DB:db,OWNER_EMAIL:process.env.OWNER_EMAIL,localPasswordWrites:passwordWrites,RESEND_API_KEY:process.env.RESEND_API_KEY,META_ACCESS_TOKEN:process.env.META_ACCESS_TOKEN,META_GRAPH_BASE:process.env.META_GRAPH_BASE,GOOGLE_SERVICE_ACCOUNT_JSON:process.env.GOOGLE_SERVICE_ACCOUNT_JSON,GOOGLE_SHEETS_BASE:process.env.VERCEL_ENV==='production'?'':process.env.GOOGLE_SHEETS_BASE,RESEND_EMAIL_DOMAIN:process.env.RESEND_EMAIL_DOMAIN,GROWIZ_APP_URL:process.env.GROWIZ_APP_URL,VERCEL_URL:process.env.VERCEL_URL,VERCEL_PROJECT_PRODUCTION_URL:process.env.VERCEL_PROJECT_PRODUCTION_URL,...automationEnv()});
   return send(result.status,await result.text(),'application/json; charset=utf-8');
  }
 }
 if(!session)return send(401,JSON.stringify({error:'Sign in to your workspace.'}),'application/json');
 const headers=new Headers({'oai-authenticated-user-id':session.uid,'oai-authenticated-user-email':session.email});
 if(req.method==='POST')headers.set('Origin',origin);
 const path=new URL('/api',origin),task=req.query?.task||url.searchParams.get('task'),visibility=req.query?.visibility||url.searchParams.get('visibility');if(task)path.searchParams.set('task',task);if(visibility)path.searchParams.set('visibility',visibility);const scope=url.searchParams.get('scope');if(scope)path.searchParams.set('scope',scope);for(const key of ['group','actor']){const value=url.searchParams.get(key);if(value)path.searchParams.set(key,value.slice(0,320))}
 const result=await api(new Request(path,{method:req.method,headers,body:req.method==='POST'?(typeof req.body==='string'?req.body:JSON.stringify(req.body)):undefined}),{DB:db,OWNER_EMAIL:process.env.OWNER_EMAIL,localPasswordWrites:passwordWrites,RESEND_API_KEY:process.env.RESEND_API_KEY,META_ACCESS_TOKEN:process.env.META_ACCESS_TOKEN,META_GRAPH_BASE:process.env.META_GRAPH_BASE,GOOGLE_SERVICE_ACCOUNT_JSON:process.env.GOOGLE_SERVICE_ACCOUNT_JSON,GOOGLE_SHEETS_BASE:process.env.VERCEL_ENV==='production'?'':process.env.GOOGLE_SHEETS_BASE,RESEND_EMAIL_DOMAIN:process.env.RESEND_EMAIL_DOMAIN,GROWIZ_APP_URL:process.env.GROWIZ_APP_URL,VERCEL_URL:process.env.VERCEL_URL,VERCEL_PROJECT_PRODUCTION_URL:process.env.VERCEL_PROJECT_PRODUCTION_URL,...automationEnv()});
 send(result.status,await result.text(),'application/json; charset=utf-8');
}
