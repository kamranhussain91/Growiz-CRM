import {loginPage} from './login-page.mjs';
import http from 'node:http';
import {mkdirSync,readFileSync} from 'node:fs';
import {randomBytes,createHash,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {database} from './database.mjs';
import {api} from './api.mjs';
import {legacyPage} from './legacy-page.mjs';
import {themeCookie} from '../../public/growiz-theme.mjs';
const scrypt=promisify(scryptCallback),hash=s=>createHash('sha256').update(s).digest('hex'),token=()=>randomBytes(32).toString('base64url');
const port=Number(process.env.PORT||4080),origin=new URL(process.env.PUBLIC_ORIGIN||'http://127.0.0.1:'+port).origin,secure=origin.startsWith('https:');
if(!secure&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))throw Error('Set PUBLIC_ORIGIN to an HTTPS origin.');
const directory=process.env.DATA_DIR||'data';mkdirSync(directory,{recursive:true});const db=database(directory+'/crm.sqlite'),sql=db.sql;
sql.exec('CREATE TABLE IF NOT EXISTS accounts(email TEXT PRIMARY KEY,password TEXT,salt TEXT,activation TEXT UNIQUE,expires INTEGER); CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY,email TEXT,expires INTEGER);');
const email=(process.env.OWNER_EMAIL||'').trim().toLowerCase();
if(process.argv[2]==='activate'){
const target=(process.argv[3]||'').trim().toLowerCase();if(!/^\S+@\S+\.\S+$/.test(target))throw Error('Supply the account email.');
if(target===email)sql.prepare("INSERT OR IGNORE INTO members(email,role) VALUES(?,'owner')").run(target);
if(!sql.prepare('SELECT 1 FROM members WHERE email=? AND active=1').get(target))throw Error('Grant this email access in People & access first.');
const key=token();sql.prepare('INSERT INTO accounts(email,activation,expires) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET activation=excluded.activation,expires=excluded.expires').run(target,hash(key),Date.now()+3600000);console.log(origin+'/activate#'+key);process.exit(0)}
async function localPasswordWrites(q,address,password){
 const salt=token(),digest=(await scrypt(password,salt,64)).toString('hex');
 return [q('INSERT INTO accounts(email,salt,password) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET salt=excluded.salt,password=excluded.password,activation=NULL,expires=NULL',address,salt,digest),q('DELETE FROM sessions WHERE email=?',address)];
}
const publicFiles={'/style.css':'style.css',...Object.fromEntries(['jspdf.js','invoice-pdf.mjs','growiz-logo.png','growiz-logo-dark.png','ui.mjs','fields.mjs','growiz-theme.mjs','growiz-loading.mjs','growiz-loading.css'].map(file=>['/'+file,'../../public/'+file]))};
const cookie=(v,ttl)=>'growiz_session='+v+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+ttl+(secure?'; Secure':'');
const attempts=new Map();setInterval(()=>{for(const [key,v] of attempts)if(v.until<Date.now())attempts.delete(key);sql.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now())},60000).unref();
http.createServer(async(req,res)=>{
 const send=(status,body='',type='text/plain; charset=utf-8',headers={})=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',...headers});res.end(body)};
 try{const path=new URL(req.url,origin).pathname;if(req.method==='POST'&&req.headers.origin!==origin)return send(403,'Origin rejected.');
 const cookieValue=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('growiz_session='))?.slice(15)||'';
 if(path==='/signout-with-chatgpt'){sql.prepare('DELETE FROM sessions WHERE key=?').run(hash(cookieValue));return send(303,'','text/plain',{'Location':'/','Set-Cookie':cookie('',0)})}
 let body='';if(req.method==='POST'){for await(const part of req){body+=part;if(body.length>65536)return send(413,'Request too large.')}}
 if(['/login','/signin-with-chatgpt','/activate'].includes(path)){
 const activate=path==='/activate';if(req.method==='GET')return send(200,loginPage(activate),'text/html; charset=utf-8');if(req.method!=='POST')return send(405);
 const f=new URLSearchParams(body),address=(f.get('email')||'').trim().toLowerCase(),password=f.get('password')||'';if(password.length>256||address.length>320)return send(400,'Invalid input.');
 const a=sql.prepare('SELECT a.* FROM accounts a JOIN members m ON m.email=a.email WHERE a.email=? AND m.active=1').get(address);
 if(activate){if(!a?.activation||a.expires<Date.now()||hash(f.get('key')||'')!==a.activation)return send(403,'This activation link is invalid or expired.');if(password.length<8||!/[0-9]/.test(password))return send(400,'Choose at least 8 characters including a number. Reopen the original activation link.');const salt=token(),digest=await scrypt(password,salt,64);const result=sql.prepare('UPDATE accounts SET password=?,salt=?,activation=NULL,expires=NULL WHERE email=? AND activation=? AND expires>?').run(digest.toString('hex'),salt,address,a.activation,Date.now());if(!result.changes)return send(403,'Link expired.');sql.prepare('DELETE FROM sessions WHERE email=?').run(address)}
 else {const key=address;const now=Date.now(),count=attempts.get(key);if(count?.until>now&&count.n>=12)return send(429,'Try again in 15 minutes.');attempts.set(key,{n:(count?.until>now?count.n:0)+1,until:count?.until>now?count.until:now+900000});const digest=await scrypt(password,a?.salt||'unregistered',64);if(!a?.password||!timingSafeEqual(digest,Buffer.from(a.password,'hex')))return send(403,loginPage(false,'Check your email address and password.'),'text/html; charset=utf-8');attempts.delete(key)}
 const session=token();const theme=sql.prepare('SELECT theme FROM member_appearance WHERE email=?').get(address)?.theme;sql.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(session),address,Date.now()+12*3600000);return send(303,'','text/plain',{Location:'/','Set-Cookie':[cookie(session,43200),themeCookie(theme,secure)]})}
 const session=sql.prepare('SELECT s.email FROM sessions s JOIN members m ON m.email=s.email AND m.active=1 WHERE key=? AND expires>?').get(hash(cookieValue),Date.now());
 if(path==='/api'){const headers=new Headers({'Content-Type':'application/json'});if(req.headers.origin)headers.set('Origin',req.headers.origin);if(session){headers.set('oai-authenticated-user-id','local:'+session.email);headers.set('oai-authenticated-user-email',session.email)}const result=await api(new Request(new URL(req.url,origin),{method:req.method,headers,body:req.method==='POST'?body:undefined}),{DB:db,OWNER_EMAIL:email,localPasswordWrites});return send(result.status,await result.text(),'application/json')}
 if(path==='/'&&req.method==='GET')return session?send(200,legacyPage(),'text/html; charset=utf-8'):send(303,'','text/plain',{Location:'/login'});
 if(!Object.hasOwn(publicFiles,path)||req.method!=='GET')return send(404,'Page unavailable.');
 send(200,readFileSync(new URL(publicFiles[path],import.meta.url)),path.endsWith('.png')?'image/png':path.endsWith('.css')?'text/css':(/\.m?js$/.test(path))?'text/javascript':'text/html; charset=utf-8');
 }catch{send(500,'Unable to complete this request.')}
}).listen(port,'127.0.0.1',()=>console.log('Growiz CRM listening on http://127.0.0.1:'+port));
