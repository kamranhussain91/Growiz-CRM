const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
const randomHex = bytes => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const encoder = new TextEncoder();
export const LEGACY_PASSWORD_ITERATIONS = 100000;
export const CURRENT_PASSWORD_ITERATIONS = 600000;
async function passwordDigest(password,salt,iterations=CURRENT_PASSWORD_ITERATIONS){
 const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations},key,256);
 return hex(bits);
}
export async function verifyWorkspacePassword(password,salt,digest,iterations=CURRENT_PASSWORD_ITERATIONS){
 if(typeof password!=='string'||typeof salt!=='string'||typeof digest!=='string'||!Number.isSafeInteger(iterations)||iterations<1)return false;
 const actual=encoder.encode(await passwordDigest(password,salt,iterations)),expected=encoder.encode(digest);
 // Constant-time comparison so response timing never reveals how much of a digest matched.
 if(actual.length!==expected.length)return false;
 let diff=0;for(let i=0;i<actual.length;i++)diff|=actual[i]^expected[i];
 return diff===0;
}
export async function passwordChangeWrites(q,email,password){
 const salt=randomHex(16),digest=await passwordDigest(password,salt);
 return [q('INSERT INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET salt=excluded.salt,digest=excluded.digest,iterations=excluded.iterations,attempts=0,until_ms=0',email,salt,digest,CURRENT_PASSWORD_ITERATIONS)];
}
async function sessionDigest(token){return hex(await crypto.subtle.digest('SHA-256',encoder.encode(token)))}
/** True when the browser's session cookie matches a live CRM session (used to skip the app shell for signed-out visitors). */
export async function hasActiveSession(db,cookieHeader){
 const token=String(cookieHeader||'').match(/(?:^|;\s*)__Host-growiz_unlock=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(!token)return false;
 return Boolean(await db.prepare('SELECT 1 FROM workspace_sessions WHERE token=? AND expires>?').bind(await sessionDigest(token),Date.now()).first());
}
export async function passwordWrites(q,email,password){
 const salt=randomHex(16),digest=await passwordDigest(password,salt);
 return [q('INSERT INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET salt=excluded.salt,digest=excluded.digest,iterations=excluded.iterations,attempts=0,until_ms=0',email,salt,digest,CURRENT_PASSWORD_ITERATIONS),q('DELETE FROM workspace_sessions WHERE email=?',email)];
}
export async function checkWorkspacePassword(request,q,db,u,uid,body){
 const pw=u.disabled?null:await q('SELECT * FROM workspace_passwords WHERE email=?',u.email).first();
 if(!pw&&!u.disabled)return;
 const now=Date.now(),cookie=request.headers.get('Cookie')||'';
 const token=cookie.match(/(?:^|;\\s*)__Host-growiz_unlock=([a-f0-9]{64})(?:;|$)/)?.[1];
 if(token&&await q('SELECT 1 FROM workspace_sessions WHERE token=? AND uid=? AND email=? AND expires>?',await sessionDigest(token),uid,u.email,now).first())return;
 const locked=(message,status=401)=>Response.json({passwordRequired:true,error:message,email:u.email},{status,headers:{'Cache-Control':'no-store'}});
 if(body?.action!=='unlock')return locked('Enter your CRM password.');
 const ip=(request.headers.get('x-forwarded-for')||'').split(',')[0].trim().slice(0,128)||'unknown';
 const attempt=await q('INSERT INTO workspace_login_attempts(email,ip,attempts,until_ms) VALUES(?,?,1,?) ON CONFLICT(email,ip) DO UPDATE SET attempts=CASE WHEN until_ms<=? THEN 1 ELSE attempts+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END WHERE until_ms<=? OR attempts<10',u.email,ip,now+900000,now,now,now).run();
 if(!attempt.meta.changes)return locked('Too many attempts. Try again in 15 minutes.',429);
 // One connection trying many different accounts (password spraying): at most 60 sign-ins per 15 minutes per IP.
 const ipAttempt=await q('INSERT INTO workspace_login_attempts(email,ip,attempts,until_ms) VALUES(?,?,1,?) ON CONFLICT(email,ip) DO UPDATE SET attempts=CASE WHEN until_ms<=? THEN 1 ELSE attempts+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END WHERE until_ms<=? OR attempts<60','*any-account*',ip,now+900000,now,now,now).run();
 if(!ipAttempt.meta.changes)return locked('Too many attempts. Try again in 15 minutes.',429);
 const validInput=typeof body.password==='string'&&body.password.length<=256;
 const storedIterations=Number(pw ? pw.iterations||LEGACY_PASSWORD_ITERATIONS : CURRENT_PASSWORD_ITERATIONS);
 const verified=await verifyWorkspacePassword(validInput?body.password:'',pw?.salt||'growiz-dummy-salt',pw?.digest||'0'.repeat(64),storedIterations);
 if(storedIterations<CURRENT_PASSWORD_ITERATIONS)await verifyWorkspacePassword(validInput?body.password:'','growiz-dummy-salt','0'.repeat(64),CURRENT_PASSWORD_ITERATIONS-storedIterations);
 if(!validInput||!pw||!verified)return locked('Incorrect password.');
 const fresh=randomHex(32);
 const needsRehash=storedIterations<CURRENT_PASSWORD_ITERATIONS;
 const salt=needsRehash?randomHex(16):pw.salt;
 const digest=needsRehash?await passwordDigest(body.password,salt,CURRENT_PASSWORD_ITERATIONS):pw.digest;
 if(needsRehash){
  const upgraded=await q('UPDATE workspace_passwords SET salt=?,digest=?,iterations=? WHERE email=? AND digest=? AND iterations=?',salt,digest,CURRENT_PASSWORD_ITERATIONS,u.email,pw.digest,storedIterations).run();
  if(!upgraded.meta.changes)return locked('Password changed. Try again.');
 }
 const inserted=await q('INSERT INTO workspace_sessions SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM workspace_passwords WHERE email=? AND digest=? AND iterations=?)',await sessionDigest(fresh),uid,u.email,now+43200000,u.email,digest,CURRENT_PASSWORD_ITERATIONS).run();
 if(!inserted.meta.changes)return locked('Password changed. Try again.');
 await db.batch([q('DELETE FROM workspace_sessions WHERE expires<=?',now),q('DELETE FROM workspace_login_attempts WHERE email=? AND ip=?',u.email,ip)]);
 return Response.json({ok:true},{headers:{'Cache-Control':'no-store','Set-Cookie':'__Host-growiz_unlock='+fresh+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200'}});
}

/** Session for a member verified by Google (no password involved). Same cookie and lifetime as a password sign-in. */
export async function createVerifiedSession(q,db,email,uid){
 const now=Date.now(),fresh=randomHex(32);
 await db.batch([q('INSERT INTO workspace_sessions VALUES(?,?,?,?)',await sessionDigest(fresh),uid,email,now+43200000),q('DELETE FROM workspace_sessions WHERE expires<=?',now)]);
 return '__Host-growiz_unlock='+fresh+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200';
}
/** Sign-in attempt limit shared by Google sign-in: 20 tries per 15 minutes per IP. */
export async function allowSignInAttempt(q,key,ip){
 const now=Date.now();
 const attempt=await q('INSERT INTO workspace_login_attempts(email,ip,attempts,until_ms) VALUES(?,?,1,?) ON CONFLICT(email,ip) DO UPDATE SET attempts=CASE WHEN until_ms<=? THEN 1 ELSE attempts+1 END,until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END WHERE until_ms<=? OR attempts<20',key,ip,now+900000,now,now,now).run();
 return Boolean(attempt.meta.changes);
}
