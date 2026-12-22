
import {countryByCode,DATE_FORMATS} from '../../public/locale-data.mjs';
import {metaConfigured,listAdAccounts,listCampaigns,campaignInsights,normalizeAccountId,MetaError,adsReport} from './meta-ads.mjs';
import {leadAction,LEAD_ACTIONS,LeadError,AGENCY_CLIENT_ID} from './leads.mjs';
import {agencyAction,AGENCY_ACTIONS,AgencyError,ensureAgencyRecord,agencyNotices} from './agency.mjs';
import {portalAction,PORTAL_ACTIONS,PortalError,portalNotices} from './portal.mjs';
import {automationAction,AUTOMATION_ACTIONS,AutomationError,READ_ACTIONS as AUTOMATION_READS} from './automation-actions.mjs';
import {applyMetaSync,recordMetaError,META_CAMPAIGN_KEYS,readMetaSyncSettings,saveMetaSyncInterval,runDueMetaSync,syncStatus} from './meta-sync.mjs';
import {types,workTypes,adminRoles,teamRoles,isTeamRole,isCreativeRole,canSeeCampaigns,canManageCampaigns} from './fields.mjs';
import {createHash,randomBytes} from 'node:crypto';
import {AGENCY_PROFILE, invoicePresentation} from '../../public/invoice-pdf.mjs';
import {invoiceNumberExpression} from './invoice-number.mjs';
import {isThemeChoice} from '../../public/growiz-theme.mjs';

const clientBillingFields={name:180,contact:180,email:254,phone:80,address:600};
const agencyBillingFields={name:180,address:600,email:254,phone:80,website:254,taxId:120};
const remittanceFields=['name','accountType','accountTitle','accountNumber','iban','swift','branch','branchCode','bankAddress','holderAddress','routingNumber','paymentEmail'];
const safeRemittance=remittance=>Object.fromEntries(remittanceFields.filter(key=>typeof remittance?.[key]==='string').map(key=>[key,remittance[key]]));
const bankSnapshot=bank=>safeRemittance({...bank.data,name:bank.name});
const readRawBusinessProfile=async q=>{
 const row=await q("SELECT value FROM workspace_settings WHERE key='invoice_business_profile'").first();
 return row?JSON.parse(row.value):{...AGENCY_PROFILE};
};
const readBusinessProfile=async q=>{
 const profile=await readRawBusinessProfile(q);
 return Object.fromEntries(Object.keys(agencyBillingFields).map(key=>[key,(typeof profile[key]==='string'&&profile[key].trim())||AGENCY_PROFILE[key]||'']));
};
function billingParty(input,defaults,fields){
 if(input!==undefined&&(!input||typeof input!=='object'||Array.isArray(input)))fail(400,'Enter valid billing details.');
 const party=Object.fromEntries(Object.entries(fields).map(([key,max])=>{
  const value=input?.[key]??defaults[key]??'';
  if(typeof value!=='string'||value.trim().length>max)fail(400,`Billing ${key} must be ${max} characters or fewer.`);
  return [key,value.trim()];
 }));
 if(!party.name)fail(400,'Enter a billing business name.');
 if(party.email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(party.email))fail(400,'Enter a valid billing email.');
 return party;
}


import {passwordWrites,passwordChangeWrites,verifyWorkspacePassword,checkWorkspacePassword} from './passwords.mjs';
import {sendGrowizNotification,adminNotificationEmails,clientNotificationEmails,teamNotificationEmails,workgroupNotificationEmails} from './email-notifications.mjs';


class Problem extends Error {constructor(status,message){super(message);this.status=status}}


const fail=(code,message)=>{throw new Problem(code,message)};


const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});


const publicName=(email,name)=>name||String(email||'').split('@')[0].split(/[._+-]+/).filter(Boolean).map(x=>x[0].toUpperCase()+x.slice(1)).join(' ');
const defaultNotificationPreferences={newMessages:true,taskAssigned:true,dueTomorrow:true,taskOverdue:true,creativeReview:true,changeRequested:true,invoiceIssued:true,paymentReminder:true,paymentReported:true,paymentConfirmed:true,meetingReminder:true,clientReports:true,newLeads:true,recurringReminder:true,accountSecurity:true};
const validDate=value=>{const date=String(value||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;const parsed=new Date(date+'T00:00:00.000Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date};



// Unassigned tasks are an internal admin backlog: only the owner and admins can see them.
const unassignedTask=r=>r.kind==='task'&&!String(r.assignee||'').trim();
// A client sees the tasks they requested even before an admin assigns them.
const clientRequested=(r,u)=>u.role==='client'&&r.kind==='task'&&r.client===u.client&&r.data?.requestedByRole==='client';
// Campaigns (with their ad budgets) are hidden from designers and video editors.
// Newest records loaded per type. Raised from 500 so older tasks and invoices stay visible as the agency grows.
export const RECORD_LIMIT=3000;
// A task has one lead assignee (records.assignee) plus optional co-assignees (data.coAssignees).
const coAssigneesOf=r=>Array.isArray(r?.data?.coAssignees)?r.data.coAssignees.map(email=>String(email||'').toLowerCase()).filter(Boolean):[];
const taskPeople=r=>[...new Set([String(r?.assignee||'').toLowerCase(),...coAssigneesOf(r)].filter(Boolean))];
const onTask=(r,email)=>taskPeople(r).includes(String(email||'').toLowerCase());
// Team roles only ever see tasks they are on (lead or co-assignee), never a colleague's or an admin's.
const ownTaskOnly=(r,u)=>r.kind!=='task'||!isTeamRole(u.role)||onTask(r,u.email);
const internalTask=r=>r?.kind==='task'&&r.data?.visibility==='internal';
// Records served by the client portal module (content posts, reports, documents, brand kits), not the main workspace state.
// Request types a client can raise; each becomes a task for the agency.
const REQUEST_TYPES=['New creative','Ad change or pause','Budget change','Question or report','Website or other'];
const PORTAL_KINDS=['post','report','document','brandkit','doctemplate','workflow'];
// A client's team member only receives the records their role covers.
const clientRoleSees=(r,u)=>u.role!=='client'||!u.clientRole||u.clientRole==='owner'||u.clientRole==='sales'?true:u.clientRole==='accountant'?['client','invoice','payment'].includes(r.kind):!['invoice','payment'].includes(r.kind);
const visible=(r,u)=>!(u.role==='client'&&internalTask(r))&&(r.kind!=='campaign'||canSeeCampaigns(u.role))&&ownTaskOnly(r,u)&&visibleByScope(r,u);
const visibleByScope=(r,u)=>adminRoles.includes(u.role)||clientRequested(r,u)||(!unassignedTask(r)&&((isTeamRole(u.role)&&workTypes.includes(r.kind)&&Number(r.teamClientAccess)===1)||(isTeamRole(u.role)&&r.kind==='client'&&Number(r.teamClientAccess)===1)||(u.role==='account_manager'&&['invoice','payment'].includes(r.kind)&&Number(r.teamClientAccess)===1&&r.data?.status!=='Draft')||(u.role==='client'&&((r.kind==='client'&&r.id===u.client)||(r.client===u.client&&[...workTypes,'invoice','payment'].includes(r.kind)&&!(r.kind==='invoice'&&r.data.status==='Draft'))))));

// Invoices can be issued in these currencies. Bank accounts, expenses and finance totals stay in their own (PKR) currency.
const INVOICE_CURRENCIES=['PKR','USD','AED','SAR','GBP','EUR','AUD','CAD'];
// A receiving account must be in the invoice currency, or in PKR for international invoices paid by remittance.
const bankCanReceive=(bank,currency)=>{const own=String(bank?.data?.currency||'PKR').toUpperCase();return own===currency||own==='PKR'};
function fieldsForUser(r,u){const {teamClientAccess,...record}=r;let data={...r.data};if(Array.isArray(data.timeLogs)&&!adminRoles.includes(u.role))data.timeLogs=data.timeLogs.map(({email,...entry})=>({...entry,mine:email===u.email}));if(r.kind==='task'&&u.role==='client'){delete data.requestedBy;delete data.createdBy;delete data.unassignedReason;const hide=v=>typeof v==='string'&&v.includes('@')?'Growiz Media':v;for(const key of ['approvedBy','requestedByName'])if(data[key]!==undefined)data[key]=hide(data[key]);if(Array.isArray(data.activity))data.activity=data.activity.map(({email,...entry})=>({...entry,actor:hide(entry.actor),text:typeof entry.text==='string'?entry.text.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g,'a team member'):entry.text}))}if(r.kind==='client'&&!adminRoles.includes(u.role)){delete data.monthlyFee;delete data.metaFxRate};if(r.kind==='invoice'&&u.role==='client'){delete data.reversals;if(Array.isArray(data.timeline))data.timeline=data.timeline.map(event=>event?.event==='payment-reversed'?{...event,label:'Payment reversed. This invoice is due again.',actor:'Growiz Media'}:event)}if(isCreativeRole(u.role)){if(['creative','asset'].includes(r.kind))delete data.campaign;if(r.kind==='client'){delete data.email;delete data.phone;delete data.cplTarget;delete data.metaAdAccountId}}if(r.kind==='task'&&isTeamRole(u.role)&&!onTask(r,u.email))delete data.attachments;if(Array.isArray(data.attachments))data.attachments=data.attachments.filter(file=>u.role!=='client'||file.visibility!=='internal').map(({pathname,...file})=>file);if(u.role==='client'&&data.proof?.visibility==='internal')delete data.proof;if(u.role==='client'&&r.kind==='campaign'){const share=data.shareBudgetWithClient===true,keys=['status','platform','impressions','clicks','results','reach','resultType','leads','messages','purchases','metaSyncedAt','metaStatus','metaCampaignId','shareBudgetWithClient'];if(share)keys.push('budget','budgetType','spend','spendCurrency','notes');const safeCampaign=Object.fromEntries(keys.filter(key=>data[key]!==undefined).map(key=>[key,data[key]]));if(Array.isArray(data.snapshots))safeCampaign.snapshots=data.snapshots.map(snapshot=>Object.fromEntries(['week','impressions','clicks','results','reach',...(share?['spend']:[])].filter(key=>snapshot?.[key]!==undefined).map(key=>[key,snapshot[key]])));data=safeCampaign}if(isTeamRole(u.role)&&r.kind==='client'){const {address,...safeClient}=data;data=safeClient}if(r.kind==='payment'&&u.role==='client'&&data.invoiceAmount!==undefined){const {invoiceAmount,invoiceCurrency,fxRate,...rest}=data;data={...rest,amount:invoiceAmount,currency:invoiceCurrency}}if(!adminRoles.includes(u.role)){const {bank,...safeData}=data;data=safeData;if(r.kind==='invoice'&&data.remittance)data.remittance=safeRemittance(data.remittance)}// Clients never see emails; team roles see their own email on tasks but only colleagues' names.
if(r.kind==='client'&&u.role==='client'){delete data.package;delete data.packageManual}
if(r.kind==='task'&&Array.isArray(data.coAssignees)&&(u.role==='client'||isTeamRole(u.role)))data.coAssignees=u.role==='client'?[]:data.coAssignees.filter(email=>email===u.email);
return {...record,assignee:u.role==='client'||(isTeamRole(u.role)&&r.kind==='task'&&record.assignee!==u.email)?'':record.assignee,data}}

export async function applyGatewayPayment(db,payload,env={}){
 const q=(sql,...args)=>db.prepare(sql).bind(...args),gatewayPaymentId=String(payload.gatewayPaymentId||'').trim(),invoiceId=String(payload.invoiceId||'').trim(),currency=String(payload.currency||'PKR').toUpperCase(),amount=Number(payload.amount),amountCents=Math.round(amount*100),date=String(payload.date||new Date().toISOString().slice(0,10)),reference=String(payload.reference||gatewayPaymentId).trim().slice(0,160);
 if(!gatewayPaymentId||gatewayPaymentId.length>200||!invoiceId||invoiceId.length>200)fail(400,'Gateway transaction and invoice identifiers are required.');
 if(!['PKR','USD','GBP','AUD'].includes(currency))fail(400,'Unsupported invoice currency.');
 if(!Number.isSafeInteger(amountCents)||amountCents<=0||!validDate(date))fail(400,'The gateway payment amount or date is invalid.');
 const duplicate=await q("SELECT id FROM records WHERE kind='payment' AND json_extract(data,'$.gatewayReference')=?",gatewayPaymentId).first();
 if(duplicate)return {ok:true,duplicate:true,paymentId:duplicate.id};
 const invoiceRow=await q("SELECT * FROM records WHERE id=? AND kind='invoice'",invoiceId).first();
 if(!invoiceRow)fail(404,'Invoice unavailable.');
 const invoice={...invoiceRow,data:JSON.parse(invoiceRow.data)},bankId=String(invoice.data.bank||''),invoiceCurrency=String(invoice.data.currency||'PKR').toUpperCase(),bank=await q("SELECT * FROM records WHERE id=? AND kind='bank'",bankId).first();
 if(['Draft','Void'].includes(invoice.data.status))fail(400,'The invoice is not payable.');
 if(currency!==invoiceCurrency||!bank||JSON.parse(bank.data).status!=='Active'||String(JSON.parse(bank.data).currency||'PKR').toUpperCase()!==currency)fail(400,'The invoice and active receiving bank currencies must match the gateway payment.');
 const paid=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",invoiceId).first()).cents||0),remaining=Math.round(Number(invoice.data.amount||0)*100)-paid;
 if(amountCents>remaining)fail(409,'The gateway payment exceeds the outstanding invoice balance.');
 const paymentId='gateway-'+createHash('sha256').update(gatewayPaymentId).digest('hex').slice(0,40),now=Date.now(),paymentData={status:'Received',date,bank:bankId,invoice:invoiceId,amount:amountCents/100,currency,method:'Card',reference,gatewayReference:gatewayPaymentId,notes:'Payment confirmed by gateway'},timeline=Array.isArray(invoice.data.timeline)?invoice.data.timeline:[],nextInvoiceData={...invoice.data,status:'Pending',timeline:[...timeline,{id:createHash('sha256').update(gatewayPaymentId+'event').digest('hex').slice(0,36),event:'gateway-payment',label:'Payment confirmed by gateway',actor:'Payment gateway',role:'system',created:now}].slice(-100)};
 await db.batch([
  q(`INSERT OR IGNORE INTO records(id,kind,name,client,assignee,data,version)
   SELECT ?, 'payment', ?, i.client, '', ?, 1 FROM records i WHERE i.id=? AND i.kind='invoice' AND i.version=? AND json_extract(i.data,'$.status') NOT IN ('Draft','Void') AND json_extract(i.data,'$.bank')=? AND ROUND(json_extract(i.data,'$.amount')*100)>=?+(SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(p.data,'$.invoiceAmount'),json_extract(p.data,'$.amount'))*100)),0) FROM records p WHERE p.kind='payment' AND json_extract(p.data,'$.invoice')=i.id) AND EXISTS(SELECT 1 FROM records bank WHERE bank.id=? AND bank.kind='bank' AND json_extract(bank.data,'$.status')='Active' AND COALESCE(json_extract(bank.data,'$.currency'),'PKR')=?)`,paymentId,'Gateway payment for '+invoice.name,JSON.stringify(paymentData),invoiceId,invoice.version,bankId,amountCents,bankId,currency),
  q(`INSERT OR IGNORE INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at) SELECT ?,json_extract(p.data,'$.bank'),'credit',CAST(ROUND(json_extract(p.data,'$.amount')*100) AS INTEGER),p.name,json_extract(p.data,'$.date'),'payment',p.id,? FROM records p WHERE p.id=? AND p.kind='payment'`,'gateway-ledger:'+paymentId,now,paymentId),
  q("UPDATE records SET data=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND kind='payment')",JSON.stringify(nextInvoiceData),invoiceId,invoice.version,paymentId)
 ]);
 const posted=await q("SELECT id FROM records WHERE id=? AND kind='payment'",paymentId).first();
 if(!posted)fail(409,'The invoice or receiving account changed before the gateway payment posted.');
 try{await sendGrowizNotification(db,env,{id:`payment-confirmed:${invoiceId}:gateway:${gatewayPaymentId}`,emails:await clientNotificationEmails(db,invoiceRow.client,'billing'),preference:'paymentConfirmed',subject:`Payment confirmed for ${invoice.name}`,summary:`Your online payment of ${currency} ${amount.toFixed(2)} for ${invoice.name} was confirmed.`,href:'/#finance'})}catch(error){console.error('[Growiz CRM] Payment confirmation email failed.',error)}
 return {ok:true,duplicate:false,paymentId};
}

// Actions that only read, mark things as read or change personal preferences are not written to the activity log.
const TERMS_VERSION='2026-12-14';
const STAFF_ACTIONS=new Set(['salesQueueList','salesQueueDone','acceptTerms','leadsList','leadsSeen','leadsSyncTick','leadSave','leadsBulkStage','changePassword','setTheme','notificationPreferences','notificationsRead','unlock']);
// Client team roles (set by the business owner). Sales staff keep STAFF_ACTIONS; the owner can do everything a client can.
export const CLIENT_ROLES=['owner','manager','sales','accountant','viewer'];
const PERSONAL_ACTIONS=['acceptTerms','changePassword','setTheme','notificationPreferences','notificationsRead','unlock','markRead','portalDashboard','portalSeen'];
const CLIENT_ROLE_ACTIONS={
 accountant:new Set([...PERSONAL_ACTIONS,'reportPayment','invoiceEvent']),
 viewer:new Set([...PERSONAL_ACTIONS,'leadsList','leadsSeen','leadsSyncTick','postsList','reportsList','reportGet','metaReport','metaSyncTick']),
};
// Managers run the account day to day: everything except billing, agreements and the team list.
const MANAGER_DENIED=new Set(['reportPayment','invoiceEvent','clientStaffList','clientStaffSave','clientStaffRemove','clientStaffRole','documentsList','documentGet','documentSign','documentRequestChanges']);
const UNAUDITED_ACTIONS=new Set([...AUTOMATION_READS,'salesQueueDone','requestClientAccess','deleteRecord','setTheme','notificationPreferences','notificationsRead','markRead','invoiceEvent','changePassword','requestPasswordReset','editBankEntry','deleteBankEntry','metaAdAccounts','metaCampaigns','metaReport','metaSyncTick','leadsSeen','leadsList','leadsSyncTick','leadSave','leadsBulkStage','leadStats','leadOverview','leadSources','leadSourceInspect','metaLeadPages','metaLeadForms','capiSettings','metaHealthLast','clientStaffList']);
export async function api(request,env){
 const ctx={};
 const response=await apiRequest(request,env,ctx);
 if(request.method==='POST'&&response.ok&&ctx.u&&ctx.b&&!UNAUDITED_ACTIONS.has(ctx.b.action)){
  try{
   const body=await response.clone().json().catch(()=>({}));
   const recordId=String(ctx.b.id||body.id||'').slice(0,200);
   const record=recordId?await env.DB.prepare('SELECT kind,name,client FROM records WHERE id=?').bind(recordId).first():null;
   const action=ctx.b.action||(ctx.b.id?'update':'create');
   const name=record?.name||ctx.b.name||ctx.b.email||ctx.b.title||'';
   await env.DB.prepare('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),Date.now(),ctx.u.email,ctx.u.display_name||'',ctx.u.role,String(action).slice(0,60),record?.kind||ctx.b.kind||'',recordId,String(name).slice(0,180),record?.client||(record?.kind==='client'?recordId:'')||ctx.b.client||'').run();
  }catch(error){console.error('[Growiz CRM] Activity log write failed.',error)}
 }
 return response;
}

async function apiRequest(request,env,ctx={}){


 try{


 const db=env.DB, q=(sql,...args)=>db.prepare(sql).bind(...args);
 const notify=async message=>{try{const href=message.href||({taskAssigned:'/#task',newMessages:'/#task',dueTomorrow:'/#task',taskOverdue:'/#task',creativeReview:'/#creatives-assets',changeRequested:'/#creatives-assets',invoiceIssued:'/#finance',paymentReminder:'/#finance',paymentReported:'/#finance',paymentConfirmed:'/#finance'}[message.preference]||'');return await sendGrowizNotification(db,env,{id:String(message.eventKey||''),emails:message.recipients||[],preference:message.preference,subject:message.subject,summary:message.text,href})}catch(error){console.error('[Growiz CRM] Notification dispatch failed.',error);return 0}};
 const taskRecipients=async(task,includeClients=true)=>{if(internalTask(task))includeClients=false;if(!String(task.assignee||'').trim())return adminNotificationEmails(db);const recipients=await workgroupNotificationEmails(db,task.client,{includeClients});for(const person of taskPeople(task)){const assigned=await q("SELECT email FROM members WHERE email=? AND role IN ('owner','admin','team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND active=1",person).first();if(assigned)recipients.push(assigned.email)}return [...new Set(recipients)]};
 const clientRecipients=async(clientId,includeTeam=false,audience='work')=>{const [admins,clients,team]=await Promise.all([adminNotificationEmails(db),clientNotificationEmails(db,clientId,audience),includeTeam?teamNotificationEmails(db,clientId):Promise.resolve([])]);return [...new Set([...admins,...clients,...team])]};
 const adminRecipients=async()=>adminNotificationEmails(db);
 // Open tasks whose assignee can no longer open them (disabled, role changed, or removed from the client)
 // go back to "Unassigned (admins only)" with a note, so nothing silently falls through the cracks.
 const releaseOrphanTasks=async(actor)=>{
  const rows=(await q(`SELECT t.id,t.name,t.assignee,t.data,m.display_name AS assigneeName FROM records t JOIN members m ON m.email=t.assignee
   WHERE t.kind='task' AND COALESCE(json_extract(t.data,'$.status'),'')<>'Complete' AND t.assignee<>'' AND (
    m.active=0 OR m.role NOT IN ('owner','admin','team','marketer','designer','video_editor','account_manager','content_manager','freelancer') OR
    (m.role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND NOT EXISTS(SELECT 1 FROM client_team_assignments a WHERE a.client_id=t.client AND a.member_email=t.assignee)))`).all()).results;
  const now=Date.now();
  for(const row of rows){
   const data=JSON.parse(row.data),who=row.assigneeName||row.assignee,activity=Array.isArray(data.activity)?data.activity:[];
   const next={...data,unassignedReason:`${who} no longer has access to this client`,unassignedAt:now,activity:[...activity,{id:crypto.randomUUID(),text:`Unassigned automatically: ${who} no longer has access to this client`,actor,role:'system',created:now}].slice(-100)};
   // If co-assignees remain, the first one becomes the lead instead of the task going back to admins.
   const remaining=coAssigneesOf({data});
   if(remaining.length){const [lead,...rest]=remaining;delete next.unassignedReason;delete next.unassignedAt;next.coAssignees=rest;next.activity.at(-1).text=`${who} removed: no longer has access to this client`;await q("UPDATE records SET assignee=?,data=?,version=version+1 WHERE id=? AND assignee=?",lead,JSON.stringify(next),row.id,row.assignee).run()}
   else await q("UPDATE records SET assignee='',data=?,version=version+1 WHERE id=? AND assignee=?",JSON.stringify(next),row.id,row.assignee).run();
  }
  // Co-assignees who lost access are simply removed from the task.
  const coRows=(await q("SELECT id,client,data FROM records WHERE kind='task' AND COALESCE(json_extract(data,'$.status'),'')<>'Complete' AND json_array_length(COALESCE(json_extract(data,'$.coAssignees'),'[]'))>0").all()).results;
  let removedCo=0;
  for(const row of coRows){
   const data=JSON.parse(row.data),list=coAssigneesOf({data}),keep=[];
   for(const email of list){const ok=await q("SELECT 1 FROM members m WHERE m.email=? AND m.active=1 AND (m.role IN ('owner','admin') OR (m.role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND EXISTS(SELECT 1 FROM client_team_assignments a WHERE a.client_id=? AND a.member_email=m.email)))",email,row.client).first();if(ok)keep.push(email)}
   if(keep.length!==list.length){removedCo+=list.length-keep.length;const activity=Array.isArray(data.activity)?data.activity:[];await q("UPDATE records SET data=?,version=version+1 WHERE id=?",JSON.stringify({...data,coAssignees:keep,activity:[...activity,{id:crypto.randomUUID(),text:`${list.length-keep.length} co-assignee(s) removed: no longer have access to this client`,actor,role:'system',created:now}].slice(-100)}),row.id).run()}
  }
  return rows.length+removedCo;
 };
 let b=null;
 if(request.method!=='GET'){
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin)fail(403,'Request denied.');
  try{b=await request.json()}catch{fail(400,'Invalid request.')}
 }
 // BACKEND: Self-service password reset. Always answers the same way so it never reveals which emails have accounts.
 if(b?.action==='requestPasswordReset'){
  const address=String(b.email||'').trim().toLowerCase();
  if(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)&&address.length<=254){
   const member=await q('SELECT email FROM members WHERE email=? AND active=1',address).first();
   const recent=member&&await q('SELECT 1 FROM password_resets WHERE email=? AND created_at>?',address,Date.now()-5*60000).first();
   if(member&&!recent){
    const token=randomBytes(32).toString('hex'),tokenHash=createHash('sha256').update(token).digest('hex'),now=Date.now();
    await q('INSERT INTO password_resets(email,token_hash,expires_at,created_at) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,created_at=excluded.created_at',address,tokenHash,now+3600000,now).run();
    try{await sendGrowizNotification(db,env,{id:`password-reset:${tokenHash.slice(0,16)}`,emails:[address],preference:'accountSecurity',subject:'Reset your Growiz workspace password',summary:'Someone asked to reset the password for your Growiz workspace account. The link below works once and expires in 1 hour. If this was not you, ignore this email.',href:`/reset?token=${token}`})}catch(error){console.error('[Growiz CRM] Password reset email failed.',error)}
    if(env.onPasswordResetToken)env.onPasswordResetToken(token);
   }
  }
  return json({ok:true});
 }
 if(b?.action==='resetPassword'){
  const token=String(b.token||'');
  if(!/^[a-f0-9]{64}$/.test(token))fail(400,'This reset link is invalid.');
  const tokenHash=createHash('sha256').update(token).digest('hex'),reset=await q('SELECT r.email FROM password_resets r JOIN members m ON m.email=r.email AND m.active=1 WHERE r.token_hash=? AND r.expires_at>?',tokenHash,Date.now()).first();
  if(!reset)fail(410,'This reset link has expired or was already used. Request a new one from the sign-in page.');
  const password=b.password;
  if(typeof password!=='string'||password.length<8||password.length>256||!/[0-9]/.test(password))fail(400,'Use 8 to 256 characters including a number.');
  await db.batch([...await passwordWrites(q,reset.email,password),q('DELETE FROM workspace_sessions WHERE email=?',reset.email),q('DELETE FROM password_resets WHERE email=?',reset.email)]);
  await q('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),Date.now(),reset.email,'','member','passwordReset','','','','').run();
  return json({ok:true,email:reset.email});
 }
 // BACKEND: The existing CRM API verifies a short-lived, single-use invite token before activating a member.
 if(b?.action==='acceptInvite'){
  const token=String(b.token||'');
  if(!/^[a-f0-9]{64}$/.test(token))fail(400,'This invite link is invalid.');
  const tokenHash=createHash('sha256').update(token).digest('hex'),invite=await q('SELECT i.email FROM workspace_invites i JOIN members m ON m.email=i.email WHERE i.token_hash=? AND i.expires_at>? AND m.active=0',tokenHash,Date.now()).first();
  if(!invite)fail(410,'This invite link has expired or was already used. Ask your workspace administrator for a new one.');
  const password=b.password;
  if(typeof password!=='string'||password.length<8||password.length>256||!/[0-9]/.test(password))fail(400,'Use 8 to 256 characters including a number.');
  const writes=await passwordWrites(q,invite.email,password);
  await db.batch([...writes,q('UPDATE members SET active=1,uid=NULL WHERE email=?',invite.email),q('DELETE FROM workspace_invites WHERE email=?',invite.email)]);
  return json({ok:true,email:invite.email});
 }
 const email=(request.headers.get('oai-authenticated-user-email')||'').toLowerCase(), uid=request.headers.get('oai-authenticated-user-id');
 if(!uid||!email)fail(401,'Sign in to your workspace.');


 if(email===env.OWNER_EMAIL?.trim().toLowerCase())await q("INSERT OR IGNORE INTO members(email,uid,role) VALUES(?,?,'owner')",email,uid).run();


 await q('UPDATE members SET uid=? WHERE email=? AND uid IS NULL AND active=1',uid,email).run();


 const u=await q('SELECT m.email,m.role,m.client,m.display_name,m.access_until,a.theme FROM members m LEFT JOIN member_appearance a ON a.email=m.email WHERE m.uid=? AND m.active=1',uid).first();
 if(!u)fail(403,'Your account has no workspace access. Contact your Growiz administrator.');
 // Time-limited access (freelancers): after the end date the account stops working everywhere.
 const accessUntil=Number(u.access_until||0);delete u.access_until;
 if(accessUntil&&accessUntil<Date.now()&&!adminRoles.includes(u.role))fail(403,'Your access to this workspace has ended. Contact your Growiz administrator.');
 if(accessUntil)u.accessUntil=accessUntil;
 await q('UPDATE members SET last_active=? WHERE email=?',Date.now(),u.email).run();


 if(!env.localPasswordWrites){


  const challenge=await checkWorkspacePassword(request,q,db,u,uid,b);


  if(challenge)return challenge;


 }


 if(b?.action==='unlock')return json({ok:true});


 const admin=adminRoles.includes(u.role);
 ctx.u=u;ctx.b=b;
 // Clients (and their staff) accept the portal terms and privacy policy once; a new version asks again.
 if(u.role==='client'){let accepted=null;try{accepted=(await q('SELECT value FROM workspace_settings WHERE key=?','terms_accepted:'+u.email).first())?.value}catch{accepted=null}try{u.termsAccepted=JSON.parse(accepted||'{}').version===TERMS_VERSION}catch{u.termsAccepted=false}}
 if(request.method==='POST'&&b?.action==='acceptTerms'){
  if(u.role!=='client')return json({ok:true});
  await q('INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','terms_accepted:'+u.email,JSON.stringify({version:TERMS_VERSION,at:Date.now()})).run();
  return json({ok:true});
 }
 // Client team: the business owner, or a person the owner added with a role. Sales staff only work their assigned leads.
 if(u.role==='client'){
  let staff=null;try{staff=await q('SELECT client,role FROM client_staff WHERE email=?',u.email).first()}catch{try{staff=await q('SELECT client FROM client_staff WHERE email=?',u.email).first()}catch{staff=null}}
  u.clientRole=staff?(CLIENT_ROLES.includes(staff.role)&&staff.role!=='owner'?staff.role:'sales'):'owner';
  if(u.clientRole==='sales'){u.clientStaff=true;if(request.method==='POST'&&!STAFF_ACTIONS.has(b?.action))fail(403,'Your account only has access to Leads.')}
  else if(request.method==='POST'&&u.clientRole==='manager'&&MANAGER_DENIED.has(b?.action))fail(403,'Only the business owner can do this.');
  else if(request.method==='POST'&&CLIENT_ROLE_ACTIONS[u.clientRole]&&!CLIENT_ROLE_ACTIONS[u.clientRole].has(b?.action))fail(403,u.clientRole==='viewer'?'Your account can view this workspace but not make changes.':'Your account only has access to invoices and payments.');
 }


 const read=async id=>{const row=await q("SELECT records.*,EXISTS(SELECT 1 FROM client_team_assignments assigned WHERE assigned.client_id=CASE WHEN records.kind='client' THEN records.id ELSE records.client END AND assigned.member_email=?) AS teamClientAccess FROM records WHERE id=?",u.email,id).first();return row&&{...row,data:JSON.parse(row.data)}};


 if(request.method==='GET'){


 const requestUrl=new URL(request.url),task=requestUrl.searchParams.get('task'),scope=requestUrl.searchParams.get('scope');
 // BACKEND: Workspace activity log (admins only): who created, changed, approved, paid or deleted what.
 if(scope==='audit'){
  if(!admin)fail(403,'Administrator access required.');
  // Optional filters: a people group (owner, admins, team roles, clients) and/or one person. Applied in the database,
  // so the latest 300 matching changes are returned even when they are older than the newest 300 overall.
  const AUDIT_GROUPS={owner:['owner'],admin:['admin'],team:teamRoles,client:['client']};
  const group=String(requestUrl.searchParams.get('group')||''),actor=String(requestUrl.searchParams.get('actor')||'').trim().toLowerCase().slice(0,320);
  const where=[],args=[];
  if(AUDIT_GROUPS[group]){where.push(`role IN (${AUDIT_GROUPS[group].map(()=>'?').join(',')})`);args.push(...AUDIT_GROUPS[group])}
  if(actor){where.push('actor=?');args.push(actor)}
  const [rows,people]=await Promise.all([
   q('SELECT id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id FROM audit_log'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY created_at DESC LIMIT 300',...args).all(),
   q("SELECT a.actor,COALESCE(MAX(m.display_name),MAX(a.actor_name),'') AS name,(SELECT role FROM audit_log r WHERE r.actor=a.actor ORDER BY r.created_at DESC LIMIT 1) AS role,COUNT(*) AS n FROM audit_log a LEFT JOIN members m ON m.email=a.actor WHERE a.actor<>'' GROUP BY a.actor ORDER BY name COLLATE NOCASE LIMIT 1000").all(),
  ]);
  return json({entries:rows.results.map(row=>({...row,created_at:Number(row.created_at)})),people:people.results.map(row=>({email:row.actor,name:row.name||row.actor,role:row.role||'',count:Number(row.n)}))});
 }
 if(scope==='settings'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const profile=await readRawBusinessProfile(q);
  return json({settings:{name:profile.name||'',email:profile.email||'',timezone:profile.timezone&&profile.timezone!=='UTC'?profile.timezone:'Asia/Karachi',currency:profile.currency||'PKR',version:Number(profile._version||0)}});
 }
 const readLedger=async()=> (await q(`SELECT t.id,t.bank,b.name AS bankName,t.direction,t.amount_cents,CASE WHEN t.source_kind='adjustment' THEN t.reason WHEN t.source_kind='expense' AND json_extract(s.data,'$.category') IS NOT NULL THEN json_extract(s.data,'$.category') || ' · ' || s.name ELSE COALESCE(s.name,t.reason) END AS reason,t.transaction_date AS date,t.source_kind AS sourceKind,t.source_id AS sourceId,t.created_at AS createdAt FROM finance_transactions t JOIN records b ON b.id=t.bank LEFT JOIN records s ON s.id=t.source_id AND s.kind=t.source_kind ORDER BY t.transaction_date DESC,t.created_at DESC LIMIT 501`).all()).results;
 if(scope==='finance'&&!task){
  if(!admin)fail(403,'Owner or administrator access required.');
  const ledger=await readLedger();
  return json({ledger:ledger.slice(0,500),truncated:ledger.length>500});
 }


 if(task){


  const record=await read(task);if(record?.kind!=='task'||!visible(record,u)||u.clientRole==='accountant')fail(404,'Task unavailable.');


  const visibility=requestUrl.searchParams.get('visibility')==='internal'?'internal':'client';if(visibility==='internal'&&u.role==='client')fail(403,'Internal notes are not available to clients.');


  const [{results:messageRows},readRow]=await Promise.all([
   q('SELECT t.author,t.id,t.role,t.body,t.created,m.display_name FROM task_messages t LEFT JOIN members m ON m.email=t.author WHERE t.task=? AND t.visibility=? ORDER BY t.created,t.rowid',task,visibility).all(),
   q('SELECT last_read FROM task_reads WHERE task=? AND email=? AND visibility=?',task,u.email,visibility).first(),
  ]);
  const lastRead=Number(readRow?.last_read||0);
  let unread=0;
  const messages=messageRows.map(({author,display_name,id,role,body,created})=>{
   if(role!=='system'&&author!==u.email&&Number(created)>lastRead)unread++;
   return {id,role,body,created,visibility,author:publicName(author,display_name)};
  });
  return json({messages,unread,latest:Number(messageRows.at(-1)?.created||0)});


 }


 let clause='',params=[];


 if(u.role==='client'){clause=' WHERE r.id=? OR r.client=?';params=[u.client,u.client]}
 if(isTeamRole(u.role))clause=" WHERE (r.kind='client' OR r.kind IN ("+(isCreativeRole(u.role)?"'task','creative','asset'":"'task','campaign','creative','asset'")+(u.role==='account_manager'?",'invoice','payment'":"")+")) AND assignment.member_email IS NOT NULL";
 if(u.role==='finance')clause=' WHERE 0';
 const recordsQuery=q("SELECT * FROM (SELECT r.id,r.kind,r.name,r.client,r.assignee,r.data,r.version,m.display_name AS workerName,c.name AS clientName,(assignment.member_email IS NOT NULL) AS teamClientAccess,r.rowid AS record_order,ROW_NUMBER() OVER (PARTITION BY r.kind ORDER BY r.rowid DESC) AS kind_row FROM records r LEFT JOIN members m ON m.email=r.assignee LEFT JOIN records c ON c.id=r.client AND c.kind='client' LEFT JOIN client_team_assignments assignment ON assignment.client_id=CASE WHEN r.kind='client' THEN r.id ELSE r.client END AND assignment.member_email=?"+clause+") WHERE kind_row<="+(RECORD_LIMIT+1)+" AND kind NOT IN ("+PORTAL_KINDS.map(kind=>`'${kind}'`).join(',')+") ORDER BY record_order DESC",u.email,...params).all();


 // BACKEND: Attach role-filtered meetings, email preferences, read receipts, and visible task messages to CRM state.
 let meetingClause='',meetingParams=[];
 if(isTeamRole(u.role)){meetingClause=' WHERE client_id IN (SELECT client_id FROM client_team_assignments WHERE member_email=?)';meetingParams=[u.email]}
 else if(u.role==='client'){meetingClause=' WHERE client_id=?';meetingParams=[u.client]}
 else if(u.role==='finance'){meetingClause=' WHERE 0'}
 const empty={results:[]};
 const [recordRows,memberRows,assignmentRows,meetingRows,prefsRow,readRows,ledger,businessProfile]=await Promise.all([
  recordsQuery,
  admin?q('SELECT m.email,m.role,m.client,m.active,m.display_name,m.last_active,m.access_until,m.hourly_cost,m.weekly_hours,EXISTS(SELECT 1 FROM workspace_invites i WHERE i.email=m.email AND i.expires_at>?) AS pendingInvite,EXISTS(SELECT 1 FROM workspace_passwords p WHERE p.email=m.email) AS hasPassword FROM members m ORDER BY m.email',Date.now()).all():empty,
  admin?q('SELECT client_id,member_email FROM client_team_assignments ORDER BY client_id,member_email').all():isTeamRole(u.role)?q('SELECT client_id,member_email FROM client_team_assignments WHERE member_email=? ORDER BY client_id',u.email).all():empty,
  (adminRoles.includes(u.role)||isTeamRole(u.role)||u.role==='client')?q('SELECT id,client_id,title,starts_at,link,attendees,agenda,notes,action_items,created_by,created_at,updated_at FROM meetings'+meetingClause+' ORDER BY created_at DESC LIMIT 501',...meetingParams).all():empty,
  q('SELECT preferences FROM notification_preferences WHERE email=?',u.email).first(),
  q('SELECT notification_id FROM notification_reads WHERE email=?',u.email).all(),
  admin&&scope!=='workspace'?readLedger():undefined,
  admin?readBusinessProfile(q):undefined,
 ]);
 const truncated=recordRows.results.some(row=>Number(row.kind_row)>RECORD_LIMIT)||meetingRows.results.length>500||(ledger?.length||0)>500;
 const rows=recordRows.results.filter(row=>Number(row.kind_row)<=RECORD_LIMIT).map(({kind_row,record_order,...r})=>({...r,data:JSON.parse(r.data)})).filter(r=>r.id!==AGENCY_CLIENT_ID&&r.client!==AGENCY_CLIENT_ID&&visible(r,u)&&clientRoleSees(r,u));
 const members=memberRows.results,assignments=assignmentRows.results;
 const meetings=(u.clientRole==='accountant'?[]:meetingRows.results).slice(0,500).map(row=>({id:row.id,client_id:row.client_id,title:row.title,starts_at:row.starts_at,link:row.link,attendees:JSON.parse(row.attendees||'[]'),agenda:row.agenda,notes:u.role==='client'?'':row.notes,action_items:u.role==='client'?[]:JSON.parse(row.action_items||'[]'),created_by:row.created_by,created_at:Number(row.created_at),updated_at:Number(row.updated_at)}));
 const notificationPreferences={...defaultNotificationPreferences,...(prefsRow?JSON.parse(prefsRow.preferences):{})};
 const notificationReadIds=readRows.results.map(row=>row.notification_id);
 const visibleTaskIds=rows.filter(row=>row.kind==='task').map(row=>row.id);
 let notificationMessages=[];
 if(visibleTaskIds.length){
  const placeholders=visibleTaskIds.map(()=>'?').join(',');
  notificationMessages=(await q(`SELECT m.id,m.task,m.body,m.created,t.name AS taskName,c.name AS clientName FROM task_messages m JOIN records t ON t.id=m.task AND t.kind='task' LEFT JOIN records c ON c.id=t.client AND c.kind='client' WHERE m.task IN (${placeholders}) AND m.author<>? AND m.role<>'system' AND (?<>'client' OR m.visibility='client') ORDER BY m.created DESC LIMIT 50`,...visibleTaskIds,u.email,u.role).all()).results.map(row=>({...row,created:Number(row.created)}));
 }


 const coEmails=[...new Set(rows.flatMap(row=>row.kind==='task'?coAssigneesOf(row):[]))];
 const coNames=new Map(coEmails.length?(await q(`SELECT email,display_name FROM members WHERE email IN (${coEmails.map(()=>'?').join(',')})`,...coEmails).all()).results.map(m=>[m.email,m.display_name]):[]);
 for(const row of rows){



  row.workerName=row.kind==='task'?publicName(row.assignee,row.workerName):'';
  if(row.kind==='task'&&coAssigneesOf(row).length)row.data.coAssigneeNames=coAssigneesOf(row).map(email=>publicName(email,coNames.get(email)));


  if(row.kind==='invoice'&&row.data.status!=='Draft'&&!row.data.billFrom){
   const result=await q("UPDATE records SET data=json_set(data,'$.billFrom',json(?)),version=version+1 WHERE id=? AND version=? AND json_extract(data,'$.billFrom') IS NULL",JSON.stringify(AGENCY_PROFILE),row.id,row.version).run();
   if(result.meta.changes){row.data.billFrom={...AGENCY_PROFILE};row.version=Number(row.version)+1}
   else row.data.billFrom={...AGENCY_PROFILE};
  }
  if(row.kind==='invoice'&&row.data.status==='Issued')row.data.status='Pending';


 }


 for(const row of rows)if(row.kind==='task')row.data.status=({'Done':'Complete','To do':'Pending'})[row.data.status]||row.data.status;


 const accessRequests=admin?(await q("SELECT a.id,a.created_at,a.actor,a.actor_name,a.role,a.record_name FROM audit_log a WHERE a.action='requestClientAccess' AND a.created_at>? ORDER BY a.created_at DESC LIMIT 50",Date.now()-30*86400000).all()).results.map(row=>({...row,created_at:Number(row.created_at)})):[];
 // Everyone who sees campaigns gets the sync timer (so their open views refresh after each sync);
 // only admins get the details shown in Settings.
 const metaVisible=canSeeCampaigns(u.role)&&metaConfigured(env);
 let metaSync;
 if(metaVisible){const status=syncStatus(await readMetaSyncSettings(db));metaSync=admin?status:{intervalMinutes:status.intervalMinutes,lastRunAt:status.lastRunAt,nextRunAt:status.nextRunAt}}
 // New leads since the client last opened Leads (count only; drives the bell notice).
 let leadInbox;
 if(u.role==='client'&&u.client&&u.clientRole!=='accountant'){try{const seen=Number((await q('SELECT value FROM workspace_settings WHERE key=?','leads_seen:'+u.email).first())?.value||0)||Date.now()-3*86400000;const row=await q("SELECT COUNT(*) AS n,MAX(created_at) AS latest FROM client_leads WHERE client=? AND created_at>? AND stage='new'"+(u.clientStaff?' AND assignee=?':''),u.client,seen,...(u.clientStaff?[u.email]:[])).first();leadInbox={unseen:Number(row?.n||0),latestAt:Number(row?.latest||0)}}catch{leadInbox=undefined}}
 // Admins see when the external scheduler (cron-job.org) last called, so a stopped job is noticed.
 let scheduler;
 if(admin){try{scheduler={lastCallAt:Number((await q("SELECT value FROM workspace_settings WHERE key='scheduler_last_call'").first())?.value||0)}}catch{scheduler=undefined}}
 if(u.clientStaff)return json({accessRequests:[],leadInbox,meta:{connected:false},user:u,records:rows.filter(r=>r.kind==='client'&&r.id===u.client).map(r=>({id:r.id,kind:'client',name:r.name,client:'',assignee:'',data:{},version:r.version})),members:[],assignments:[],meetings:[],notificationMessages:[],notificationReadIds,notificationPreferences,ledger:[],businessProfile:null},200);
 const notices=(await Promise.all([portalNotices(db,u),agencyNotices(db,u)])).flat().sort((a,c)=>c.createdAt-a.createdAt);
 return json({accessRequests,leadInbox,scheduler,portalNotices:notices,meta:{connected:metaVisible,sync:metaSync},user:u,records:rows.map(r=>fieldsForUser(r,u)),members,assignments,meetings,notificationMessages,notificationReadIds,notificationPreferences,...(scope==='workspace'?{}:{ledger:(ledger||[]).slice(0,500)}),businessProfile,passwordMode:env.localPasswordWrites?'local':'hosted',truncated});



 }





 if(b.action==='setTheme'){
  if(!isThemeChoice(b.theme))fail(400,'Choose light, dark, or system.');
  await q('INSERT INTO member_appearance(email,theme) VALUES(?,?) ON CONFLICT(email) DO UPDATE SET theme=excluded.theme',u.email,b.theme).run();
  return json({ok:true,theme:b.theme});
 }

 if(b.action==='settings'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const input=b.data;
  if(!input||typeof input!=='object'||Array.isArray(input)||!Number.isSafeInteger(input.version)||input.version<0)fail(400,'Enter valid settings and version.');
  for(const [key,max] of [['name',180],['email',254],['timezone',100],['currency',3]])if(typeof input[key]!=='string'||input[key].trim().length>max)fail(400,`Invalid ${key}.`);
  const name=input.name.trim(),email=input.email.trim(),timezone=input.timezone.trim(),currency=input.currency.trim();
  if(!name)fail(400,'Enter an agency name.');
  if(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))fail(400,'Enter a valid contact email.');
  try{new Intl.DateTimeFormat('en',{timeZone:timezone}).format()}catch{fail(400,'Choose a valid timezone.')}
  if(!['PKR','USD','GBP','AUD'].includes(currency))fail(400,'Choose a supported currency.');
  await q("INSERT OR IGNORE INTO workspace_settings(key,value) VALUES('invoice_business_profile',?)",JSON.stringify(AGENCY_PROFILE)).run();
  const updated=await q("UPDATE workspace_settings SET value=json_set(value,'$.name',?,'$.email',?,'$.timezone',?,'$.currency',?,'$._version',?) WHERE key='invoice_business_profile' AND coalesce(json_extract(value,'$._version'),0)=?",name,email,timezone,currency,input.version+1,input.version).run();
  if(!updated.meta.changes)fail(409,'Settings changed elsewhere. Refresh and try again.');
  return json({ok:true,settings:{name,email,timezone,currency,version:input.version+1}});
 }

 if(b.action==='businessProfile'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const profile=billingParty(b.data,{},agencyBillingFields);
  await q("INSERT INTO workspace_settings(key,value) VALUES('invoice_business_profile',json_set(?,'$._version',1)) ON CONFLICT(key) DO UPDATE SET value=json_set(json_patch(value,excluded.value),'$._version',coalesce(json_extract(value,'$._version'),0)+1)",JSON.stringify(profile)).run();
  return json({ok:true,businessProfile:profile});
 }

 // Access end date (freelancers) and cost / capacity used for profitability and workload.
 const memberWorkWrites=(address,role)=>{
  const writes=[];
  if(b.accessUntil!==undefined){const value=String(b.accessUntil||'');if(value&&!validDate(value))fail(400,'Choose a valid access end date.');if(role==='freelancer'&&!value)fail(400,'Freelancers need an access end date.');writes.push(q('UPDATE members SET access_until=? WHERE email=?',value?Date.parse(value+'T23:59:59+05:00'):0,address))}
  else if(role==='freelancer')fail(400,'Freelancers need an access end date.');
  if(b.hourlyCost!==undefined){const cost=Number(b.hourlyCost||0);if(!Number.isFinite(cost)||cost<0||cost>1e6)fail(400,'Enter a valid hourly cost in PKR.');writes.push(q('UPDATE members SET hourly_cost=? WHERE email=?',cost,address))}
  if(b.weeklyHours!==undefined){const hours=Number(b.weeklyHours||0);if(!Number.isFinite(hours)||hours<0||hours>100)fail(400,'Enter weekly hours between 0 and 100.');writes.push(q('UPDATE members SET weekly_hours=? WHERE email=?',hours||40,address))}
  return writes;
 };
 if(b.action==='member'){


 if(!admin)fail(403,'Administrator access required.');


 const address=String(b.email||'').trim().toLowerCase();


 const old=await q('SELECT * FROM members WHERE email=?',address).first();


 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)||!['admin','client',...teamRoles].includes(b.role))fail(400,'Choose a valid email and role.');


 if(old?.role==='owner'||address===env.OWNER_EMAIL?.toLowerCase()||((old?.role==='admin'||b.role==='admin')&&u.role!=='owner'))fail(403,'Owner access required.');


 if(b.isNew===true&&(old||await q('SELECT 1 FROM client_staff WHERE email=?',address).first()))fail(409,'This email is already added. Open the existing person to change their access.');
 if(b.role==='client'&&(await read(b.client||''))?.kind!=='client')fail(400,'Choose a client.');


 const password=b.password;


 if(password!==undefined&&(typeof password!=='string'||password.length<8||password.length>256||!/[0-9]/.test(password)))fail(400,'Use 8 to 256 characters including a number.');


 const updates=[q('INSERT INTO members(email,role,client,active) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET role=excluded.role,client=excluded.client,active=excluded.active',address,b.role,b.role==='client'?b.client:'',b.active===false?0:1)];


 if(typeof b.display_name==='string')updates.push(q('UPDATE members SET display_name=? WHERE email=?',b.display_name.trim().slice(0,100),address));


 if(password!==undefined)updates.push(...await (env.localPasswordWrites||passwordWrites)(q,address,password));


 if(b.clients!==undefined&&(!Array.isArray(b.clients)||b.clients.length>100||b.clients.some(clientId=>typeof clientId!=='string')))fail(400,'Choose up to 100 valid clients.');

 const assignedClients=Array.isArray(b.clients)?[...new Set(b.clients)]:null;
 if(assignedClients)for(const clientId of assignedClients)if((await read(clientId))?.kind!=='client')fail(400,'Choose valid clients for this team member.');
 if(isTeamRole(b.role)&&assignedClients){updates.push(q('DELETE FROM client_team_assignments WHERE member_email=?',address),...assignedClients.map(clientId=>q('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)',clientId,address)))}
 else if(!isTeamRole(b.role))updates.push(q('DELETE FROM client_team_assignments WHERE member_email=?',address));

 if(b.role!=='client'&&b.role!=='admin')updates.push(...memberWorkWrites(address,b.role));else updates.push(q('UPDATE members SET access_until=0 WHERE email=?',address));
 if(b.active===false)updates.push(q('DELETE FROM workspace_sessions WHERE email=?',address));


 await db.batch(updates);const releasedTasks=await releaseOrphanTasks(u.display_name||u.email);return json({ok:true,releasedTasks});


 }

 // BACKEND: Permanently remove a person. Their open work goes back to the admins first; history (activity, messages,
 // completed tasks, audit log) is kept. The owner can never be deleted, and only the owner can delete an admin.
 if(b.action==='memberDelete'){
  if(!admin)fail(403,'Administrator access required.');
  const address=String(b.email||'').trim().toLowerCase();
  const target=await q('SELECT email,role,display_name FROM members WHERE email=?',address).first();
  if(!target)fail(404,'This person was already removed.');
  if(address===u.email)fail(400,'You cannot delete your own account.');
  if(target.role==='owner'||address===env.OWNER_EMAIL?.trim().toLowerCase())fail(403,'The workspace owner cannot be deleted.');
  if(target.role==='admin'&&u.role!=='owner')fail(403,'Only the owner can delete an administrator.');
  // 1) Switch them off and sign them out, then hand their open tasks (lead or co-assignee) back to the admins.
  await db.batch([q('UPDATE members SET active=0 WHERE email=?',address),q('DELETE FROM workspace_sessions WHERE email=?',address)]);
  const releasedTasks=await releaseOrphanTasks(u.display_name||u.email);
  // 2) Remove every link to the account, keep the business records.
  await db.batch([
   q("UPDATE client_leads SET assignee='' WHERE assignee=?",address),
   q('UPDATE meetings SET created_by=? WHERE created_by=?',u.email,address),
   q('DELETE FROM workspace_passwords WHERE email=?',address),
   q('DELETE FROM task_reads WHERE email=?',address),
   q('DELETE FROM password_resets WHERE email=?',address),
   q('DELETE FROM workspace_invites WHERE email=?',address),
   q('DELETE FROM upload_authorizations WHERE email=?',address),
   q('DELETE FROM workspace_login_attempts WHERE email=?',address),
   q('DELETE FROM client_team_assignments WHERE member_email=?',address),
   q('DELETE FROM client_staff WHERE email=?',address),
   q('DELETE FROM members WHERE email=?',address),
  ]);
  return json({ok:true,releasedTasks,name:target.display_name||address});
 }
 if(b.action==='assignClientTeam'){
  if(!admin)fail(403,'Administrator access required.');
  const clientId=String(b.client||''),client=await read(clientId);
  if(client?.kind!=='client')fail(400,'Choose a valid client.');
  if(!Array.isArray(b.members)||b.members.length>100||b.members.some(email=>typeof email!=='string'))fail(400,'Choose up to 100 team members.');
  const assignedMembers=[...new Set(b.members.map(email=>email.trim().toLowerCase()))];
  for(const memberEmail of assignedMembers)if(!await q("SELECT 1 FROM members WHERE email=? AND role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND active=1",memberEmail).first())fail(400,'Choose active team members.');
  await db.batch([q('DELETE FROM client_team_assignments WHERE client_id=?',clientId),...assignedMembers.map(memberEmail=>q('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)',clientId,memberEmail))]);
  return json({ok:true,releasedTasks:await releaseOrphanTasks(u.display_name||u.email)});
 }


 // BACKEND: Create a seven-day, single-use setup link while keeping the invited member inactive.
 if(b.action==='inviteMember'){
  if(!admin)fail(403,'Administrator access required.');
  const address=String(b.email||'').trim().toLowerCase(),role=String(b.role||''),oldMember=await q('SELECT role,active FROM members WHERE email=?',address).first();
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)||!['admin','client',...teamRoles].includes(role))fail(400,'Choose a valid email and role.');
  if(oldMember?.role==='owner'||address===env.OWNER_EMAIL?.trim().toLowerCase()||((oldMember?.role==='admin'||role==='admin')&&u.role!=='owner'))fail(403,'Owner access required.');
  if(b.resend!==true&&oldMember)fail(409,'This email is already added. Open the existing person to change their access or resend their invite.');
  if(oldMember&&Number(oldMember.active)===1)fail(409,'This member already has active access. Disable the account before sending a new invite.');
  const client=role==='client'?String(b.client||''):'';
  if(role==='client'&&(await read(client))?.kind!=='client')fail(400,'Choose a client.');
  if(b.clients!==undefined&&(!Array.isArray(b.clients)||b.clients.length>100||b.clients.some(id=>typeof id!=='string')))fail(400,'Choose up to 100 clients.');
  const assigned=isTeamRole(role)?[...new Set((Array.isArray(b.clients)?b.clients:[]).map(id=>id.trim()))]:[];
  for(const clientId of assigned)if((await read(clientId))?.kind!=='client')fail(400,'Choose valid clients for this team member.');
  const displayName=typeof b.display_name==='string'?b.display_name.trim().slice(0,100):'',now=Date.now(),token=randomBytes(32).toString('hex'),tokenHash=createHash('sha256').update(token).digest('hex');
  const writes=[q('INSERT INTO members(email,uid,role,client,active,display_name,last_active) VALUES(?,NULL,?,?,0,?,0) ON CONFLICT(email) DO UPDATE SET uid=NULL,role=excluded.role,client=excluded.client,active=0,display_name=excluded.display_name',address,role,client,displayName),q('DELETE FROM workspace_sessions WHERE email=?',address),q('DELETE FROM workspace_invites WHERE email=?',address),q('INSERT INTO workspace_invites(email,token_hash,expires_at,created_at) VALUES(?,?,?,?)',address,tokenHash,now+7*86400000,now)];
  if(isTeamRole(role))writes.push(q('DELETE FROM client_team_assignments WHERE member_email=?',address),...assigned.map(clientId=>q('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)',clientId,address)));
  else writes.push(q('DELETE FROM client_team_assignments WHERE member_email=?',address));
  if(role!=='client'&&role!=='admin')writes.push(...memberWorkWrites(address,role));
  await db.batch(writes);
  return json({ok:true,inviteToken:token,expiresAt:now+7*86400000});
 }

 // BACKEND: Verify the current workspace password and update its PBKDF2 digest without revoking this session.
 if(b.action==='changePassword'){
  const current=await q('SELECT salt,digest FROM workspace_passwords WHERE email=?',u.email).first();
  if(!current)fail(409,'Password self-service is not enabled for this account. Ask an administrator to set a workspace password.');
  if(!await verifyWorkspacePassword(String(b.currentPassword||''),current.salt,current.digest))fail(400,'The current password is incorrect.');
  const next=b.newPassword;
  if(typeof next!=='string'||next.length<8||next.length>256||!/[0-9]/.test(next))fail(400,'Use 8 to 256 characters including a number.');
  const token=request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-growiz_unlock=([a-f0-9]{64})(?:;|$)/)?.[1],sessionHash=token?createHash('sha256').update(token).digest('hex'):'';
  const updates=await passwordChangeWrites(q,u.email,next);
  updates.push(sessionHash?q('DELETE FROM workspace_sessions WHERE email=? AND token<>?',u.email,sessionHash):q('DELETE FROM workspace_sessions WHERE email=?',u.email));
  await db.batch(updates);
  return json({ok:true});
 }

 // BACKEND: Persist per-user email notification switches and notification read receipts.
 if(b.action==='notificationPreferences'){
  if(!b.preferences||typeof b.preferences!=='object'||Array.isArray(b.preferences))fail(400,'Choose notification preferences.');
  const preferences={};
  for(const key of Object.keys(defaultNotificationPreferences)){
   // Missing keys (for example options added later) keep their default of "on".
   if(b.preferences[key]!==undefined&&typeof b.preferences[key]!=='boolean')fail(400,'Set each email notification preference.');
   preferences[key]=b.preferences[key]===undefined?defaultNotificationPreferences[key]:b.preferences[key];
  }
  await q('INSERT INTO notification_preferences(email,preferences,updated_at) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET preferences=excluded.preferences,updated_at=excluded.updated_at',u.email,JSON.stringify(preferences),Date.now()).run();
  return json({ok:true});
 }

 if(b.action==='notificationsRead'){
  if(!Array.isArray(b.ids)||b.ids.length>100||b.ids.some(id=>typeof id!=='string'||id.length>200))fail(400,'Choose up to 100 notification items.');
  const ids=[...new Set(b.ids)];
  if(ids.length)await db.batch(ids.map(id=>q('INSERT OR IGNORE INTO notification_reads(email,notification_id,read_at) VALUES(?,?,?)',u.email,id,Date.now())));
  return json({ok:true});
 }

 // BACKEND: Save client-scoped meetings with validated attendees, agenda, notes, and action items.
 if(b.action==='saveMeeting'){
  if(!(adminRoles.includes(u.role)||isTeamRole(u.role)))fail(403,'Meeting scheduling access required.');
  const clientId=String(b.client_id||''),clientRecord=await read(clientId);
  if(clientRecord?.kind!=='client'||!visible(clientRecord,u))fail(404,'Client unavailable.');
  const title=typeof b.title==='string'?b.title.trim().slice(0,120):'',startsAt=String(b.starts_at||''),link=typeof b.link==='string'?b.link.trim().slice(0,500):'';
  if(title.length<2)fail(400,'Enter a meeting title with at least two characters.');
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)||!Number.isFinite(new Date(startsAt).getTime()))fail(400,'Choose a valid meeting date and time.');
  if(link){try{const parsed=new URL(link);if(!['https:','http:'].includes(parsed.protocol))throw new Error()}catch{fail(400,'Enter a valid meeting link.')}}
  const attendees=Array.isArray(b.attendees)?[...new Set(b.attendees.map(value=>String(value).trim().toLowerCase()))]:[];
  if(attendees.length>30||attendees.some(value=>!/^([^@\s]+)@([^@\s]+)\.([^@\s]+)$/.test(value)))fail(400,'Choose up to 30 valid attendee email addresses.');
  const agenda=typeof b.agenda==='string'?b.agenda.trim().slice(0,5000):'',notes=typeof b.notes==='string'?b.notes.trim().slice(0,10000):'';
  if(b.action_items!==undefined&&(!Array.isArray(b.action_items)||b.action_items.length>20))fail(400,'Keep no more than 20 meeting action items.');
  const incoming=Array.isArray(b.action_items)?b.action_items:[],existing=b.id?await q('SELECT * FROM meetings WHERE id=?',String(b.id)).first():null;
  if(b.id&&(!existing||existing.client_id!==clientId))fail(404,'Meeting unavailable.');
  const existingActions=existing?JSON.parse(existing.action_items||'[]'):[];
  for(const item of incoming){
   if(!item||typeof item!=='object'||Array.isArray(item))fail(400,'Choose valid meeting action items.');
   const assignee=String(item.assignee||'');
   if(assignee&&!await q("SELECT 1 FROM members m LEFT JOIN client_team_assignments a ON a.member_email=m.email AND a.client_id=? WHERE m.email=? AND m.active=1 AND (m.role IN ('owner','admin') OR (m.role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND a.client_id IS NOT NULL))",clientId,assignee).first())fail(400,'Choose an active team member assigned to this client.');
  }
  const actionItems=incoming.map(item=>{
   const itemId=typeof item.id==='string'&&item.id?item.id:crypto.randomUUID(),previous=existingActions.find(value=>value.id===itemId),actionTitle=typeof item.title==='string'?item.title.trim().slice(0,180):'',dueDate=String(item.dueDate||''),assignee=String(item.assignee||'');
   if(actionTitle.length<2)fail(400,'Each action item needs at least two characters.');
   if(dueDate&&!validDate(dueDate))fail(400,'Choose a valid action-item due date.');
   return {id:itemId,title:actionTitle,dueDate,assignee,taskId:previous?.taskId||''};
  });
  const now=Date.now(),id=existing?existing.id:crypto.randomUUID();
  await q('INSERT INTO meetings(id,client_id,title,starts_at,link,attendees,agenda,notes,action_items,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,starts_at=excluded.starts_at,link=excluded.link,attendees=excluded.attendees,agenda=excluded.agenda,notes=excluded.notes,action_items=excluded.action_items,updated_at=excluded.updated_at',id,clientId,title,startsAt,link,JSON.stringify(attendees),agenda,notes,JSON.stringify(actionItems),u.email,existing?.created_at||now,now).run();
  return json({ok:true,id});
 }

 // BACKEND: Convert a stored meeting action into one client-scoped task; repeated requests return the same task.
 if(b.action==='meetingActionToTask'){
  if(!(adminRoles.includes(u.role)||isTeamRole(u.role)))fail(403,'Meeting action access required.');
  const meeting=await q('SELECT * FROM meetings WHERE id=?',String(b.meetingId||'')).first();
  if(!meeting)fail(404,'Meeting unavailable.');
  const meetingClient=await read(meeting.client_id);
  if(!meetingClient||!visible(meetingClient,u))fail(404,'Meeting unavailable.');
  const actions=JSON.parse(meeting.action_items||'[]'),item=actions.find(value=>value.id===b.actionItemId);
  if(!item)fail(404,'Meeting action item unavailable.');
  if(item.taskId){return json({ok:true,taskId:item.taskId,duplicate:true});}
  if(item.assignee&&!await q("SELECT 1 FROM members m LEFT JOIN client_team_assignments a ON a.member_email=m.email AND a.client_id=? WHERE m.email=? AND m.active=1 AND (m.role IN ('owner','admin') OR (m.role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND a.client_id IS NOT NULL))",meeting.client_id,item.assignee).first())fail(400,'The selected assignee is no longer assigned to this client.');
  const taskId=crypto.randomUUID(),due=item.dueDate||'',taskData={status:'Pending',date:due,dueDate:due,priority:'Medium',type:'Meeting action',notes:'Created from meeting: '+meeting.title,meetingId:meeting.id};
  item.taskId=taskId;
  await db.batch([
   q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task',?,?,?,?,1)",taskId,item.title,meeting.client_id,item.assignee||'',JSON.stringify(taskData)),
   q('UPDATE meetings SET action_items=?,updated_at=? WHERE id=?',JSON.stringify(actions),Date.now(),meeting.id)
  ]);
  return json({ok:true,taskId});
 }

 // BACKEND: Client lead pipeline. Clients manage their own leads; owner/admin and the client's team only get counts.
 if(LEAD_ACTIONS.has(b.action)){
  // Growiz Media's own sales pipeline: the same lead engine (sheets, Meta forms, Conversions API), owner and admins only.
  if(b.pipeline==='agency'){
   if(!admin)fail(403,'The agency pipeline is for the owner and admins.');
   await ensureAgencyRecord(db);
   const agencyUser={...u,role:'client',client:AGENCY_CLIENT_ID,clientRole:'owner',clientStaff:false};
   const agencyRead=async id=>{const row=await read(id);return row&&row.id===AGENCY_CLIENT_ID?row:null};
   try{const out=await leadAction({...b,client:AGENCY_CLIENT_ID},{db,env,u:agencyUser,admin:true,read:agencyRead,visible:r=>r?.id===AGENCY_CLIENT_ID,canManageCampaigns:()=>true,adsReport,metaConfigured,normalizeAccountId,readMetaSyncSettings,passwordWrites:env.localPasswordWrites||passwordWrites});return json(out)}
   catch(error){if(error instanceof LeadError)fail(error.status,error.message);throw error}
  }
  try{const out=await leadAction(b,{db,env,u,admin,read,visible,canManageCampaigns,adsReport,metaConfigured,normalizeAccountId,readMetaSyncSettings,passwordWrites:env.localPasswordWrites||passwordWrites});return json(out)}
  catch(error){if(error instanceof LeadError)fail(error.status,error.message);throw error}
 }
 // BACKEND: Agency operations (workflows, packages, workload, profitability, client health, agency sales deals).
 if(AGENCY_ACTIONS.has(b.action)){
  try{const out=await agencyAction(b,{db,env,u,admin,read,adsReport,metaConfigured,normalizeAccountId});return json(out)}
  catch(error){if(error instanceof AgencyError)fail(error.status,error.message);throw error}
 }
 // BACKEND: Client portal (dashboard, content calendar, reports, documents, brand kit). Each action checks its own access.
 if(PORTAL_ACTIONS.has(b.action)){
  try{const out=await portalAction(b,{db,env,u,ip:String(request.headers.get('x-forwarded-for')||request.headers.get('x-real-ip')||'').split(',')[0].trim().slice(0,64),userAgent:request.headers.get('user-agent')||'',adsReport,metaConfigured,normalizeAccountId});return json(out)}
  catch(error){if(error instanceof PortalError)fail(error.status,error.message);throw error}
 }
 // BACKEND: Automation (agents, reviews, run history, research, costs) and the client's own sales reminders.
 if(AUTOMATION_ACTIONS.has(b.action)){
  try{const out=await automationAction(b,{db,env,u,now:env.testClock?.(),adsReport,metaConfigured,normalizeAccountId});return json(out)}
  catch(error){if(error instanceof AutomationError)fail(error.status,error.message);throw error}
 }
 const old=b.id?await read(String(b.id)):null;


 if(b.id&&(!old||!visible(old,u)))fail(404,'Record unavailable.');

 const saveVersionedData=async(record,data)=>{const result=await q('UPDATE records SET data=?,version=version+1 WHERE id=? AND version=?',JSON.stringify(data),record.id,Number(b.version??record.version)).run();if(!result.meta.changes)fail(409,'This record changed. Refresh and try again.');return json({ok:true,version:Number(record.version)+1})};

 if(b.action==='setCampaignSharing'){
  if(!admin||old?.kind!=='campaign')fail(403,'Administrator access required.');
  if(typeof b.enabled!=='boolean')fail(400,'Choose whether campaign details are shared.');
  return saveVersionedData(old,{...old.data,shareBudgetWithClient:b.enabled,updatedAt:Date.now()});
 }

 // BACKEND: Meta Ads import (read-only). Admins and marketers on the client; clients only see the synced numbers.
 if(b.action==='setClientMetaAccount'){
  if(!admin)fail(403,'Owner or administrator access required.');
  if(!old||old.kind!=='client')fail(404,'Client unavailable.');
  const account=String(b.account||'').trim()?normalizeAccountId(b.account):'';
  if(String(b.account||'').trim()&&!account)fail(400,'Enter the Meta ad account ID (numbers only, e.g. act_123456789).');
  if(account){const taken=await q("SELECT name FROM records WHERE kind='client' AND id<>? AND json_extract(data,'$.metaAdAccountId')=?",old.id,account).first();if(taken)fail(409,`That ad account is already linked to ${taken.name}.`)}
  const rate=b.fxRate===undefined||b.fxRate===''?Number(old.data.metaFxRate||0):Number(b.fxRate);
  if(!Number.isFinite(rate)||rate<0||rate>100000)fail(400,'Enter a valid exchange rate.');
  const shareSpend=b.shareSpend===undefined?old.data.metaShareSpend==='true':b.shareSpend===true;
  return saveVersionedData(old,{...old.data,metaAdAccountId:account,metaFxRate:rate?String(rate):'',metaShareSpend:shareSpend?'true':'false',updatedAt:Date.now()});
 }
 // BACKEND: Meta auto-sync timer. The open CRM "ticks" every few minutes; the server only syncs when the timer is due.
 if(b.action==='metaSyncTick'){
  if(!canSeeCampaigns(u.role))fail(403,'Campaign access required.');
  const result=await runDueMetaSync(db,env,{source:'crm'});
  // Non-admins only learn when the last sync happened, so their views can refresh.
  return json(admin?result:{ran:result.ran,status:result.status?{intervalMinutes:result.status.intervalMinutes,lastRunAt:result.status.lastRunAt,nextRunAt:result.status.nextRunAt}:undefined});
 }
 if(b.action==='metaSyncNow'){
  if(!admin)fail(403,'Owner or administrator access required.');
  if(!metaConfigured(env))fail(400,'Meta is not connected yet.');
  const result=await runDueMetaSync(db,env,{force:true,source:'manual',limit:80});
  if(!result.ran)fail(409,'A sync is already running. Try again in a minute.');
  return json(result);
 }
 if(b.action==='metaSyncSettings'){
  if(!admin)fail(403,'Owner or administrator access required.');
  try{return json({status:syncStatus(await saveMetaSyncInterval(db,b.intervalMinutes))})}catch(error){fail(400,error.message)}
 }

 // BACKEND: Ads Manager view. Admins + marketers on the client; clients see their own account (money only when shared).
 if(b.action==='metaReport'){
  const clientId=u.role==='client'?u.client:String(b.client||'');
  if(!(canManageCampaigns(u.role)||u.role==='client'))fail(403,'Campaign access required.');
  const clientRecord=await read(clientId);
  if(clientRecord?.kind!=='client'||!visible(clientRecord,u))fail(404,'Client unavailable.');
  const account=normalizeAccountId(clientRecord.data.metaAdAccountId);
  if(!account)fail(400,'This client has no Meta ad account linked yet.');
  if(!metaConfigured(env))fail(400,'Meta is not connected yet.');
  let report;
  const syncedAt=Number((await readMetaSyncSettings(db)).lastRunAt||0);
  try{report=await adsReport(env,account,{freshAfter:syncedAt,level:String(b.level||'campaign'),preset:String(b.preset||''),since:b.since?String(b.since):'',until:b.until?String(b.until):'',campaignIds:b.campaignIds,adsetIds:b.adsetIds})}
  catch(error){if(error instanceof MetaError)fail(error.status,error.message);throw error}
  const showMoney=u.role!=='client'||clientRecord.data.metaShareSpend==='true';
  if(!showMoney){
   const MONEY=['spend','cpc','cpm','costPerResult','costPerLead','costPerMessage','costPerPurchase','budget','budgetType'];
   const strip=row=>{const next={...row};for(const key of MONEY)delete next[key];return next};
   report={...report,rows:report.rows.map(strip),totals:strip(report.totals),daily:report.daily.map(strip)};
  }
  return json({...report,client:{id:clientRecord.id,name:clientRecord.name},showMoney,cplTarget:u.role==='client'?undefined:Number(clientRecord.data.cplTarget)||0});
 }

 if(['metaAdAccounts','metaCampaigns','linkMetaCampaign','syncMetaCampaign'].includes(b.action)){
  if(!canManageCampaigns(u.role))fail(403,'Campaign access required.');
  const metaCall=async fn=>{try{return await fn()}catch(error){if(error instanceof MetaError)fail(error.status,error.message);throw error}};
  if(b.action==='metaAdAccounts'){
   if(!admin)fail(403,'Owner or administrator access required.');
   if(!metaConfigured(env))return json({connected:false,accounts:[]});
   return json({connected:true,accounts:await metaCall(()=>listAdAccounts(env))});
  }
  if(b.action==='metaCampaigns'){
   const clientRecord=await read(String(b.client||''));
   if(clientRecord?.kind!=='client'||!visible(clientRecord,u))fail(404,'Client unavailable.');
   const account=normalizeAccountId(clientRecord.data.metaAdAccountId);
   if(!account)fail(400,'Add this client’s Meta ad account in Clients → Profile first.');
   return json({account,campaigns:await metaCall(()=>listCampaigns(env,account))});
  }
  if(!old||old.kind!=='campaign'||!visible(old,u))fail(404,'Campaign unavailable.');
  const clientRecord=old.client?await read(old.client):null;
  const account=normalizeAccountId(clientRecord?.data.metaAdAccountId);
  let target=old;
  if(b.action==='linkMetaCampaign'){
   const metaId=String(b.metaCampaignId||'').replace(/\D/g,'');
   if(!metaId){
    const data={...old.data};for(const key of META_CAMPAIGN_KEYS)if(!['snapshots'].includes(key))delete data[key];
    if(Array.isArray(data.snapshots))data.snapshots=data.snapshots.filter(item=>item?.source!=='meta');
    return saveVersionedData(old,{...data,updatedAt:Date.now()});
   }
   if(!account)fail(400,'Add this client’s Meta ad account in Clients → Profile first.');
   const campaigns=await metaCall(()=>listCampaigns(env,account));
   const match=campaigns.find(item=>item.id===metaId);
   if(!match)fail(400,'That Meta campaign is not in this client’s ad account.');
   if(Number(b.version)!==old.version)fail(409,'Campaign changed. Refresh and try again.');
   const linked=await q("SELECT id FROM records WHERE kind='campaign' AND id<>? AND json_extract(data,'$.metaCampaignId')=?",old.id,metaId).first();
   if(linked)fail(409,'That Meta campaign is already linked to another CRM campaign.');
   const res=await q("UPDATE records SET data=json_set(json_set(data,'$.metaCampaignId',?),'$.metaName',?),version=version+1 WHERE id=? AND version=?",metaId,match.name,old.id,old.version).run();
   if(!res.meta.changes)fail(409,'Campaign changed. Refresh and try again.');
   target=await read(old.id);
  }else{
   if(!target.data.metaCampaignId)fail(400,'Link this campaign to a Meta campaign first.');
   if(Date.now()-Number(target.data.metaSyncedAt||0)<60000)fail(429,'Synced less than a minute ago. Try again shortly.');
  }
  let result;
  try{result=await campaignInsights(env,target.data.metaCampaignId,new Date().toISOString().slice(0,10))}
  catch(error){if(error instanceof MetaError){await recordMetaError(db,target,error.message);fail(error.status,error.message)}throw error}
  const saved=await applyMetaSync(db,target,result,Number(clientRecord?.data.metaFxRate)||0);
  if(!saved)fail(409,'Campaign changed during sync. Refresh and try again.');
  return json({id:target.id,syncedAt:Date.now(),totals:result.totals});
 }

 if(b.action==='saveCampaignSnapshot'){
  if(!old||old.kind!=='campaign'||!canManageCampaigns(u.role))fail(403,'Campaign editing access required.');
  const week=String(b.week||'');if(!validDate(week))fail(400,'Choose a valid snapshot week.');
  const snapshot={week};for(const key of ['impressions','clicks','results']){const value=Number(b[key]);if(!Number.isSafeInteger(value)||value<0||value>1e12)fail(400,'Enter valid '+key+'.');snapshot[key]=value}
  const spend=Number(b.spend);if(!Number.isFinite(spend)||spend<0||spend>1e12)fail(400,'Enter a valid spend amount.');snapshot.spend=Math.round(spend*100)/100;
  if(old.data.metaCampaignId)fail(409,'This campaign is linked to Meta. Its weekly numbers update automatically.');
  const snapshots=Array.isArray(old.data.snapshots)?[...old.data.snapshots]:[],index=snapshots.findIndex(item=>item?.week===week);if(index>=0)snapshots[index]=snapshot;else snapshots.push(snapshot);if(snapshots.length>520)fail(400,'Keep no more than 520 weekly snapshots.');snapshots.sort((a,b)=>String(a.week).localeCompare(String(b.week)));
  return saveVersionedData(old,{...old.data,snapshots,impressions:snapshot.impressions,clicks:snapshot.clicks,results:snapshot.results,spend:snapshot.spend,updatedAt:Date.now()});
 }

 // BACKEND: Permanent delete for admins. Money records keep their integrity: expenses restore the bank balance,
 // invoices are voided instead, and clients with billing history are closed instead of deleted.
 if(b.action==='deleteRecord'){
  if(!old)fail(404,'Record unavailable.');
  // Besides admins, whoever created a task can delete it while it is not finished (fixing their own mistake).
  const ownTaskDelete=old.kind==='task'&&!admin&&visible(old,u)&&String(old.data.createdBy||old.data.requestedBy||'').toLowerCase()===u.email&&!['Complete','In review'].includes(String(old.data.status||''));
  if(!admin&&!ownTaskDelete)fail(403,old.kind==='task'?'Only admins or the person who created this task can delete it.':'Owner or administrator access required.');
  const kind=old.kind,writes=[],now=Date.now();
  if(!['task','lead','campaign','expense','payment','client'].includes(kind))fail(400,kind==='invoice'?'Invoices cannot be deleted. Void the invoice instead.':'This record cannot be deleted.');
  if(kind==='task'){writes.push(q('DELETE FROM task_messages WHERE task=?',old.id),q('DELETE FROM task_reads WHERE task=?',old.id))}
  if(kind==='campaign'){
   writes.push(q("UPDATE records SET data=json_set(data,'$.campaign',''),version=version+1 WHERE kind IN ('creative','asset','lead','expense') AND json_extract(data,'$.campaign')=?",old.id));
  }
  if(kind==='expense')writes.push(q("DELETE FROM finance_transactions WHERE source_kind='expense' AND source_id=?",old.id));
  if(kind==='payment'){
   const cents=Math.round(Number(old.data.amount||0)*100);
   const bank=await q("SELECT b.name,CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0) AS cents FROM records b WHERE b.id=?",old.data.bank||'').first();
   if(bank&&Number(bank.cents)-cents<0)fail(400,`Deleting this payment would take ${bank.name} below zero. Record a deposit first.`);
   writes.push(q("DELETE FROM finance_transactions WHERE source_kind='payment' AND source_id=?",old.id));
   if(old.data.invoice){const invoice=await read(old.data.invoice);if(invoice?.kind==='invoice'){const timeline=Array.isArray(invoice.data.timeline)?invoice.data.timeline:[];writes.push(q("UPDATE records SET data=json_set(json_set(data,'$.status',CASE WHEN json_extract(data,'$.status')='Paid' THEN 'Pending' ELSE json_extract(data,'$.status') END),'$.timeline',json(?)),version=version+1 WHERE id=?",JSON.stringify([...timeline,{id:crypto.randomUUID(),event:'payment-deleted',label:'Payment of '+(old.data.currency||'PKR')+' '+Number(old.data.amount||0).toLocaleString('en')+' deleted',actor:u.display_name||u.email,role:u.role,created:now}].slice(-100)),invoice.id))}}
  }
  if(kind==='client'){
   if(await q("SELECT 1 FROM records WHERE client=? AND kind IN ('invoice','payment') LIMIT 1",old.id).first())fail(409,'This client has invoices or payments, so it cannot be deleted. Set its status to Closed instead.');
   if(await q("SELECT 1 FROM records WHERE client=? AND kind='document' AND json_extract(data,'$.status') NOT IN ('Draft') LIMIT 1",old.id).first())fail(409,'This client has sent or signed documents, so it cannot be deleted. Set its status to Closed instead.');
   const children=(await q("SELECT id,kind FROM records WHERE client=? AND kind IN ('task','campaign','creative','asset','post','report','brandkit','document')",old.id).all()).results;
   const taskIds=children.filter(row=>row.kind==='task').map(row=>row.id);
   for(const taskId of taskIds)writes.push(q('DELETE FROM task_messages WHERE task=?',taskId),q('DELETE FROM task_reads WHERE task=?',taskId));
   writes.push(q("UPDATE records SET client='',data=json_set(data,'$.client',''),version=version+1 WHERE kind='expense' AND client=?",old.id));
   writes.push(q('DELETE FROM meetings WHERE client_id=?',old.id),q('DELETE FROM client_team_assignments WHERE client_id=?',old.id),q('DELETE FROM client_leads WHERE client=?',old.id),q('DELETE FROM lead_sources WHERE client=?',old.id),q('DELETE FROM capi_events WHERE client=?',old.id),...[['client_sales_queue','client'],['client_lead_optouts','client'],['automation_profiles','brand'],['automation_outputs','scope'],['automation_issues','scope'],['automation_snapshots','scope'],['automation_settings','scope'],['research_targets','brand_id'],['research_scans','brand_id'],['research_sightings','brand_id'],['research_shortlist','brand_id'],['research_discovery','brand_id']].map(([table,column])=>q(`DELETE FROM ${table} WHERE ${column}=?`,old.id)),q('DELETE FROM workspace_settings WHERE key=?','meta_health:'+old.id),q('UPDATE members SET active=0 WHERE email IN (SELECT email FROM client_staff WHERE client=?)',old.id),q('DELETE FROM client_staff WHERE client=?',old.id));
   writes.push(q("UPDATE members SET active=0 WHERE role='client' AND client=?",old.id),q("DELETE FROM workspace_sessions WHERE email IN (SELECT email FROM members WHERE role='client' AND client=?)",old.id));
   for(const child of children)writes.push(q('DELETE FROM records WHERE id=?',child.id));
  }
  writes.push(q('DELETE FROM records WHERE id=? AND version=?',old.id,Number(b.version??old.version)));
  await db.batch(writes);
  if(await read(old.id))fail(409,'This record changed. Refresh and try again.');
  await q('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),now,u.email,u.display_name||'',u.role,'delete',kind,old.id,old.name,kind==='client'?old.id:old.client||'').run();
  return json({ok:true});
 }

 if(b.action==='deleteAssets'||b.action==='deleteAssetFolder'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const ids=new Set(),builtInFolders=['Business Assets','Creatives','Campaign Creatives','Social Posts','Videos','Documents'];
  let folderClient=null,folderNames=[],customFolders=[],hiddenFolders=[];
  const assetFilesOf=row=>(Array.isArray(row.data.attachments)?row.data.attachments:[]).filter(file=>file&&typeof file==='object'&&file.purpose!=='comment');
  const effectiveFolderOf=row=>{
   const custom=row.data.folder==null?'':String(row.data.folder);if(custom)return custom;
   const files=assetFilesOf(row).sort((x,y)=>(x.version||x.uploadedAt||0)-(y.version||y.uploadedAt||0)),type=String(files.at(-1)?.type||''),link=String(row.data.url||'');
   if(row.kind==='asset')return type==='application/pdf'||type==='text/plain'?'Documents':'Business Assets';
   if(row.data.campaign)return 'Campaign Creatives';
   return type.startsWith('video/')||/\.(mp4|webm|mov)(?:$|\?)/i.test(link)?'Videos':'Creatives';
  };
  const inBuiltInFolder=(row,name)=>name==='Campaign Creatives'?row.kind==='creative'&&Boolean(row.data.campaign):name==='Creatives'?row.kind==='creative'&&effectiveFolderOf(row)==='Creatives':effectiveFolderOf(row)===name;
  if(b.action==='deleteAssets'){
   if(!Array.isArray(b.ids)||!b.ids.length||b.ids.length>200||b.ids.some(value=>typeof value!=='string'||!value||value.length>120))fail(400,'Choose between 1 and 200 files or folders to delete.');
   for(const value of b.ids)ids.add(value);
  }else{
   if(!old||old.kind!=='client')fail(404,'Client unavailable.');
   const requested=Array.isArray(b.names)?b.names:[b.name];
   folderNames=[...new Set(requested.map(value=>typeof value==='string'?value.trim():'').filter(Boolean))];
   if(!folderNames.length||folderNames.length>40)fail(400,'Choose a folder to delete.');
   customFolders=Array.isArray(old.data.assetFolders)?old.data.assetFolders.filter(value=>typeof value==='string'):[];
   hiddenFolders=Array.isArray(old.data.hiddenFolders)?old.data.hiddenFolders.filter(value=>typeof value==='string'):[];
   folderNames=folderNames.map(name=>builtInFolders.find(value=>value.toLowerCase()===name.toLowerCase())||customFolders.find(value=>value.toLowerCase()===name.toLowerCase())||'');
   if(folderNames.some(name=>!name))fail(404,'Folder unavailable.');
   if(Number(b.version??old.version)!==Number(old.version))fail(409,'This client changed. Refresh and try again.');
   folderClient=old;
   const inFolder=(await q("SELECT id,kind,data FROM records WHERE client=? AND kind IN ('creative','asset')",old.id).all()).results;
   for(const row of inFolder){
    let data={};try{data=JSON.parse(String(row.data||'{}'))}catch{}
    const record={...row,data};
    for(const name of folderNames){
     if(builtInFolders.includes(name)?inBuiltInFolder(record,name):String(data.folder||'').trim().toLowerCase()===name.toLowerCase())ids.add(row.id);
    }
   }
  }
  const targets=[];
  for(const id of ids){
   const record=await read(id);
   if(!record||!['creative','asset'].includes(record.kind)||!visible(record,u))fail(404,'One of the selected items is no longer available.');
   if(folderClient&&record.client!==folderClient.id)fail(404,'One of the selected items is no longer available.');
   targets.push(record);
  }
  const blobPaths=[];
  for(const record of targets)for(const file of Array.isArray(record.data.attachments)?record.data.attachments:[]){
   const pathname=typeof file?.pathname==='string'?file.pathname:'',parts=pathname.split('/');
   if(parts[0]==='growiz'&&parts[2]===record.id&&parts.length>=4)blobPaths.push(pathname);
  }
  const writes=[];
  for(const record of targets){writes.push(q("DELETE FROM records WHERE id=? AND kind IN ('creative','asset')",record.id));}
  for(const pathname of blobPaths)writes.push(q('DELETE FROM upload_authorizations WHERE pathname=?',pathname));
  if(folderClient){const removed=new Set(folderNames.map(name=>name.toLowerCase()));writes.push(q('UPDATE records SET data=?,version=version+1 WHERE id=? AND version=?',JSON.stringify({...folderClient.data,assetFolders:customFolders.filter(value=>!removed.has(value.toLowerCase())),hiddenFolders:[...new Set([...hiddenFolders,...folderNames.filter(name=>builtInFolders.includes(name))])],updatedAt:Date.now()}),folderClient.id,Number(folderClient.version)))}
  if(writes.length)await db.batch(writes);
  let filesNotRemoved=0;
  if(blobPaths.length){
   try{
    if(typeof env.deleteBlobs==='function')await env.deleteBlobs(blobPaths);
    else{const {del}=await import('@vercel/blob');await del(blobPaths)}
   }catch(error){filesNotRemoved=blobPaths.length;console.error('[Growiz CRM] Deleted records but stored files could not be removed.',error)}
  }
  console.info('[Growiz CRM] Assets deleted.',JSON.stringify({by:u.email,records:targets.length,files:blobPaths.length,folders:folderNames.length?folderNames:undefined}));
  return json({ok:true,deleted:targets.length,filesNotRemoved});
 }

 if(b.action==='assetFolder'){
  if(!old||old.kind!=='client'||!admin&&!isTeamRole(u.role))fail(403,'Team access required.');
  const name=typeof b.name==='string'?b.name.trim().slice(0,60):'';if(name.length<2)fail(400,'Enter a folder name with at least two characters.');
  const folders=Array.isArray(old.data.assetFolders)?old.data.assetFolders.filter(value=>typeof value==='string'):[];if(folders.some(value=>value.toLowerCase()===name.toLowerCase()))fail(409,'A folder with that name already exists.');if(folders.length>=30)fail(400,'This client already has the maximum number of custom folders.');
  const hidden=(Array.isArray(old.data.hiddenFolders)?old.data.hiddenFolders:[]).filter(value=>typeof value==='string'&&value.toLowerCase()!==name.toLowerCase());return saveVersionedData(old,{...old.data,assetFolders:[...folders,name],hiddenFolders:hidden,updatedAt:Date.now()});
 }

 if(b.action==='moveAsset'){
  if(!old||!['creative','asset'].includes(old.kind)||!admin&&!isTeamRole(u.role))fail(403,'Team access required.');
  const folder=typeof b.folder==='string'?b.folder.trim().slice(0,80):'';if(!folder)fail(400,'Choose a destination folder.');
  const activity=Array.isArray(old.data.activity)?old.data.activity:[];return saveVersionedData(old,{...old.data,folder,activity:[...activity,{id:crypto.randomUUID(),text:'Moved to '+folder,actor:u.display_name||u.email,role:u.role,created:Date.now()}].slice(-100),updatedAt:Date.now()});
 }

 if(b.action==='submitAssetForReview'){
  if(!old||!['creative','asset'].includes(old.kind)||!admin&&!isTeamRole(u.role))fail(403,'Team access required.');
  const activity=Array.isArray(old.data.activity)?old.data.activity:[],response=await saveVersionedData(old,{...old.data,status:'In review',activity:[...activity,{id:crypto.randomUUID(),text:'Submitted for client review',actor:u.display_name||u.email,role:u.role,created:Date.now()}].slice(-100),updatedAt:Date.now()});
  await notify({recipients:await clientRecipients(old.client,true),preference:'creativeReview',eventKey:`creative-review:${old.id}:${Number(old.version||0)+1}`,subject:'Creative ready for review',text:`${old.clientName||'Your team'} submitted ${old.name} for your review.`});
  return response;
 }

 if(b.action==='assetComment'){
  if(!old||!['creative','asset'].includes(old.kind)||!(adminRoles.includes(u.role)||isTeamRole(u.role)||u.role==='client'))fail(403,'Asset discussion access required.');
  const text=typeof b.text==='string'?b.text.trim().slice(0,2000):'';if(text.length<2)fail(400,'Enter a comment before posting.');
  const attachmentId=typeof b.attachmentId==='string'?b.attachmentId:'';let attachment=null;if(attachmentId){attachment=(Array.isArray(old.data.attachments)?old.data.attachments:[]).find(file=>file.id===attachmentId);if(!attachment||u.role==='client'&&attachment.visibility==='internal')fail(400,'Choose an attachment on this item.');}
  const comments=Array.isArray(old.data.comments)?old.data.comments:[],activity=Array.isArray(old.data.activity)?old.data.activity:[],now=Date.now(),comment={id:crypto.randomUUID(),text,author:u.display_name||u.email,role:u.role,created:now,pinned:false,notifyTeam:u.role==='client',...(attachment?{attachmentId,attachmentName:attachment.name}:{})};
  const response=await saveVersionedData(old,{...old.data,comments:[...comments,comment].slice(-300),activity:[...activity,{id:comment.id,text:(u.role==='client'?'Client':'Team')+' added a comment',actor:comment.author,role:u.role,created:now}].slice(-100),updatedAt:now});
  await notify({recipients:(await clientRecipients(old.client,true)).filter(email=>email!==u.email),preference:'newMessages',eventKey:`asset-message:${comment.id}`,subject:`New message on ${old.name}`,text:`${comment.author} commented on ${old.name}: ${text}`});
  return response;
 }

 if(b.action==='reviewAsset'){
  if(!old||!['creative','asset'].includes(old.kind)||u.role!=='client')fail(403,'Client review access required.');
  if(old.data.status!=='In review')fail(409,'This item is not waiting for review.');
  const status=String(b.status||'');if(!['Approved','Changes requested'].includes(status))fail(400,'Choose approval or request changes.');
  const reason=typeof b.reason==='string'?b.reason.trim().slice(0,2000):'';if(reason.length<3)fail(400,'Add a reason before submitting your review.');
  const now=Date.now(),author=u.display_name||u.email,text=(status==='Approved'?'Approved: ':'Requested changes: ')+reason,comments=Array.isArray(old.data.comments)?old.data.comments:[],activity=Array.isArray(old.data.activity)?old.data.activity:[],comment={id:crypto.randomUUID(),text,author,role:u.role,created:now,pinned:true,notifyTeam:true};
  const response=await saveVersionedData(old,{...old.data,status,comments:[...comments,comment].slice(-300),activity:[...activity,{id:comment.id,text:status==='Approved'?'Client approved this item':'Client requested changes',actor:author,role:u.role,created:now}].slice(-100),updatedAt:now});
  if(status==='Changes requested')await notify({recipients:(await clientRecipients(old.client,true)).filter(email=>email!==u.email),preference:'changeRequested',eventKey:`change-requested:${comment.id}`,subject:`Changes requested for ${old.name}`,text:`${author} requested changes on ${old.name}: ${reason}`});
  return response;
 }


 if(b.action==='markRead'){


  if(old?.kind!=='task')fail(404,'Task unavailable.');


  const visibility=b.visibility==='internal'?'internal':'client';if(visibility==='internal'&&u.role==='client')fail(403,'Internal notes are not available to clients.');


  const latest=await q('SELECT COALESCE(MAX(created),0) AS latest FROM task_messages WHERE task=? AND visibility=?',old.id,visibility).first();


  await q('INSERT INTO task_reads(task,email,visibility,last_read) VALUES(?,?,?,?) ON CONFLICT(task,email,visibility) DO UPDATE SET last_read=MAX(task_reads.last_read,excluded.last_read)',old.id,u.email,visibility,Number(latest?.latest||0)).run();


  return json({ok:true});


 }


 if(b.action==='resolveConcern'){


  if(!admin||old?.kind!=='task')fail(403,'Administrator access required.');


  await q("UPDATE records SET data=json_set(data,'$.needsAttention',false,'$.attentionReason',''),version=version+1 WHERE id=?",old.id).run();


  await q('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)',crypto.randomUUID(),old.id,u.email,'system','Concern resolved by workspace administrator.',Date.now(),'internal').run();


  return json({ok:true});


 }


 // BACKEND: Time tracking. The task's assignee (or an admin) logs time spent; everyone who can see the task sees the total.
 if(b.action==='logTime'){
  if(old?.kind!=='task')fail(404,'Task unavailable.');
  if(!admin&&!(isTeamRole(u.role)&&onTask(old,u.email)))fail(403,'Only the people on this task or an admin can log time.');
  const minutes=Math.round(Number(b.minutes));
  if(!Number.isSafeInteger(minutes)||minutes<1||minutes>24*60)fail(400,'Log between 1 minute and 24 hours.');
  const date=String(b.date||new Date().toISOString().slice(0,10));if(!validDate(date))fail(400,'Choose a valid date.');
  const note=String(b.note||'').trim().slice(0,300),logs=Array.isArray(old.data.timeLogs)?old.data.timeLogs:[];
  if(logs.length>=1000)fail(400,'This task already has 1000 time entries.');
  const entry={id:crypto.randomUUID(),email:u.email,name:u.display_name||u.email,minutes,date,note,created:Date.now()};
  return saveVersionedData(old,{...old.data,timeLogs:[...logs,entry]});
 }
 if(b.action==='concern'){


  if(old?.kind!=='task'||!(u.role==='client'||isTeamRole(u.role)))fail(403,'Task concern access required.');


  const reason=typeof b.reason==='string'?b.reason.trim().slice(0,2000):'';if(reason.length<3)fail(400,'Describe the concern before sending it.');


  await q("UPDATE records SET data=json_set(data,'$.needsAttention',true,'$.attentionReason',?),version=version+1 WHERE id=?",reason,old.id).run();


  await q('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)',crypto.randomUUID(),old.id,u.email,'system',(u.role==='client'?'Client':'Team member')+' raised a concern: '+reason,Date.now(),'internal').run();


  return json({ok:true});


 }


 if(b.action==='invoiceEvent'){

  if(old?.kind!=='invoice'||!['owner','admin','client'].includes(u.role))fail(403,'Invoice timeline access required.');

  const event=String(b.event||''),labels={viewed:'Invoice viewed by client',issued:'Invoice issued',sent:'Invoice sent to client',reminder:'Payment reminder sent'};

  if(!Object.hasOwn(labels,event))fail(400,'Choose a valid invoice event.');

  if(event==='viewed'&&u.role!=='client'||event!=='viewed'&&!admin)fail(403,'Invoice event access denied.');
  if(event!=='viewed'){
   if(['Draft','Void'].includes(old.data.status))fail(400,'Only an issued invoice can be sent or reminded.');
   const bank=old.data.bank?await read(old.data.bank):null;
   if(bank?.kind!=='bank'||bank.data.status!=='Active'||!bankCanReceive(bank,String(old.data.currency||'PKR').toUpperCase()))fail(400,'Choose an active receiving bank before sending this invoice.');
   if(!old.data.remittance)old.data.remittance=bankSnapshot(bank);
  }
  let reminderBalance=0;
  if(event==='reminder'){
   const paidCents=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",old.id).first()).cents||0),totalCents=Math.round(Number(old.data.amount||0)*100);
   if(paidCents>=totalCents)fail(400,'Paid invoices do not need a reminder.');
   reminderBalance=Math.max(0,totalCents-paidCents)/100;
  }

  const now=Date.now(),actor=u.display_name||u.email,timeline=Array.isArray(old.data.timeline)?old.data.timeline:[];
  const recentView=event==='viewed'&&timeline.some(item=>item.event==='viewed'&&item.viewer===u.email&&Number(item.created)>now-600000);
  if(recentView&&Number(old.data.clientLastViewedAt||0)>=Number(old.data.clientNotifiedAt||0))return json({ok:true,version:Number(old.version)});
  const nextTimeline=recentView?timeline:[...timeline,{id:crypto.randomUUID(),event,label:labels[event],actor,role:u.role,created:now,...(event==='viewed'?{viewer:u.email}:{})}].slice(-100);
  const response=await saveVersionedData(old,{...old.data,timeline:nextTimeline,...(['issued','sent','reminder'].includes(event)?{clientNotifiedAt:now}:{}),...(event==='viewed'?{clientLastViewedAt:now}:{})});
  const {money}=invoicePresentation(old);
  if(['issued','sent'].includes(event))await notify({recipients:await clientRecipients(old.client,false,'billing'),preference:'invoiceIssued',eventKey:`invoice-issued:${old.id}:${Number(old.version||0)}`,subject:`Invoice ${old.name} has been issued`,text:`Invoice ${old.name} is ready. Amount due: ${money(Number(old.data.amount||0))}. Due date: ${old.data.due||'not set'}.`});
  if(event==='reminder')await notify({recipients:await clientRecipients(old.client,false,'billing'),preference:'paymentReminder',eventKey:`invoice-reminder:${old.id}:${Number(old.version||0)}`,subject:`Payment reminder: ${old.name}`,text:`This is a reminder that ${old.name} has an outstanding balance of ${money(reminderBalance)}. Due date: ${old.data.due||'not set'}.`});
  return response;

 }

 if(b.action==='confirmPaymentReport'){

  if(!admin||old?.kind!=='invoice')fail(403,'Owner or administrator access required.');
  if(!Number.isSafeInteger(b.version)||b.version!==Number(old.version))fail(409,'This invoice changed. Refresh and try again.');

  const reports=Array.isArray(old.data.paymentReports)?old.data.paymentReports:[],report=reports.find(item=>item?.id===b.reportId&&item.status==='pending');

  if(!report)fail(404,'Pending payment report unavailable.');

  const bank=await read(old.data.bank||''),currency=String(old.data.currency||'PKR').toUpperCase(),bankCurrency=String(bank?.data.currency||'PKR').toUpperCase();

  if(bank?.kind!=='bank'||bank.data.status!=='Active')fail(400,'Choose an active receiving bank before confirming payment.');

  const crossCurrency=currency!==bankCurrency;
  if(crossCurrency&&bankCurrency!=='PKR')fail(400,'The invoice and receiving bank currencies must match.');
  const bankAmount=Number(b.bankAmount);
  if(crossCurrency&&!(Number.isFinite(bankAmount)&&bankAmount>0&&bankAmount<1e12))fail(400,`This invoice is in ${currency}. Enter the amount received in PKR to confirm it.`);

  const amount=Number(report.amount),amountCents=Math.round(amount*100),paid=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",old.id).first()).cents||0);

  if(!Number.isSafeInteger(amountCents)||amountCents<=0||paid+amountCents>Math.round(Number(old.data.amount||0)*100))fail(409,'The reported amount no longer matches the invoice balance.');

  const paymentId=crypto.randomUUID(),paymentData={status:'Received',date:report.date,bank:bank.id,invoice:old.id,amount:crossCurrency?Math.round(bankAmount*100)/100:amountCents/100,currency:crossCurrency?bankCurrency:currency,...(crossCurrency?{invoiceAmount:amountCents/100,invoiceCurrency:currency,fxRate:Math.round(bankAmount/(amountCents/100)*10000)/10000}:{}),method:report.method||'Bank transfer',reference:report.reference||'',proof:report.proof||null,notes:'Client-reported transfer'};

  const nextReports=reports.map(item=>item.id===report.id?{...item,status:'confirmed',paymentId,confirmedAt:Date.now(),confirmedBy:u.email}:item),pending=nextReports.some(item=>item.status==='pending'),timeline=Array.isArray(old.data.timeline)?old.data.timeline:[],now=Date.now();

  const nextData={...old.data,status:pending?'Payment reported':'Pending',paymentReports:nextReports,timeline:[...timeline,{id:crypto.randomUUID(),event:'payment-confirmed',label:'Payment confirmed and posted',actor:u.display_name||u.email,role:u.role,created:now}].slice(-100)};

  await db.batch([

   q(`INSERT INTO records(id,kind,name,client,assignee,data,version)
    SELECT ?, 'payment', ?, i.client, '', ?, 1 FROM records i WHERE i.id=? AND i.kind='invoice' AND i.version=? AND json_extract(i.data,'$.status') NOT IN ('Draft','Void') AND json_extract(i.data,'$.bank')=? AND ROUND(json_extract(i.data,'$.amount')*100)>=?+(SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(p.data,'$.invoiceAmount'),json_extract(p.data,'$.amount'))*100)),0) FROM records p WHERE p.kind='payment' AND json_extract(p.data,'$.invoice')=i.id) AND EXISTS(SELECT 1 FROM json_each(COALESCE(json_extract(i.data,'$.paymentReports'),'[]')) report WHERE json_extract(report.value,'$.id')=? AND json_extract(report.value,'$.status')='pending') AND EXISTS(SELECT 1 FROM records bank WHERE bank.id=? AND bank.kind='bank' AND json_extract(bank.data,'$.status')='Active' AND COALESCE(json_extract(bank.data,'$.currency'),'PKR')=?)`,paymentId,'Payment for '+old.name,JSON.stringify(paymentData),old.id,b.version,bank.id,amountCents,report.id,bank.id,bankCurrency),

   q(`INSERT INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at) SELECT ?,json_extract(p.data,'$.bank'),'credit',CAST(ROUND(json_extract(p.data,'$.amount')*100) AS INTEGER),p.name,json_extract(p.data,'$.date'),'payment',p.id,? FROM records p WHERE p.id=? AND p.kind='payment'`, 'reported:'+paymentId,now,paymentId),

   q('UPDATE records SET data=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND kind=\'payment\')',JSON.stringify(nextData),old.id,b.version,paymentId)

  ]);

  if(!await read(paymentId))fail(409,'The invoice or bank balance changed. Refresh to confirm again.');
  await notify({recipients:await clientRecipients(old.client,false,'billing'),preference:'paymentConfirmed',eventKey:`payment-confirmed:${old.id}:${report.id}`,subject:`Payment confirmed for ${old.name}`,text:`Your reported payment of ${currency} ${amount.toFixed(2)} for ${old.name} was confirmed.`});

  return json({ok:true,paymentId});

 }

 // BACKEND: Admins move a paid (or partly paid) invoice back to Pending. Every payment on it is reversed:
 // the payment records and their bank credits are removed, so bank balances and invoice balances update together.
 // The invoice keeps a permanent record of what was reversed, by whom and why.
 if(b.action==='reopenInvoice'){
  if(!admin)fail(403,'Owner or administrator access required.');
  if(old?.kind!=='invoice'||old.data.status==='Draft')fail(400,'Choose an issued invoice.');
  if(!Number.isSafeInteger(b.version)||b.version!==Number(old.version))fail(409,'This invoice changed. Refresh and try again.');
  const reason=String(b.reason||'').trim();
  if(reason.length<3||reason.length>500)fail(400,'Add a reason (3 to 500 characters) for changing this invoice back to pending.');
  const payments=(await q("SELECT p.id,p.name,p.data,b.name AS bankName FROM records p LEFT JOIN records b ON b.id=json_extract(p.data,'$.bank') WHERE p.kind='payment' AND json_extract(p.data,'$.invoice')=?",old.id).all()).results.map(row=>({...row,data:JSON.parse(row.data)}));
  const now=Date.now(),actor=u.display_name||u.email,currency=String(old.data.currency||'PKR').toUpperCase();
  const reversedCents=payments.reduce((sum,payment)=>sum+Math.round(Number(payment.data.amount||0)*100),0);
  const reversals=payments.map(payment=>({paymentId:payment.id,amount:Number(payment.data.amount||0),date:payment.data.date||'',bank:payment.data.bank||'',bankName:payment.bankName||'',method:payment.data.method||'',reference:payment.data.reference||'',reason,actor,created:now}));
  const timeline=Array.isArray(old.data.timeline)?old.data.timeline:[];
  const label=payments.length?`Changed to pending: ${currency} ${(reversedCents/100).toLocaleString('en')} reversed${reversals[0]?.bankName?' from '+[...new Set(reversals.map(item=>item.bankName).filter(Boolean))].join(', '):''}. Reason: ${reason}`:`Changed to pending. Reason: ${reason}`;
  const reports=Array.isArray(old.data.paymentReports)?old.data.paymentReports.map(report=>report.status==='confirmed'?{...report,status:'reversed'}:report):old.data.paymentReports;
  const nextData={...old.data,status:'Pending',...(reports?{paymentReports:reports}:{}),reversals:[...(Array.isArray(old.data.reversals)?old.data.reversals:[]),...reversals].slice(-100),timeline:[...timeline,{id:crypto.randomUUID(),event:'payment-reversed',label,actor,role:u.role,created:now}].slice(-100)};
  const writes=[];
  for(const payment of payments){
   // Each delete only runs if the invoice is still at the version the admin saw.
   writes.push(q("DELETE FROM finance_transactions WHERE source_kind='payment' AND source_id=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND version=?)",payment.id,old.id,b.version));
   writes.push(q("DELETE FROM records WHERE id=? AND kind='payment' AND EXISTS(SELECT 1 FROM records WHERE id=? AND version=?)",payment.id,old.id,b.version));
  }
  writes.push(q('UPDATE records SET data=?,version=version+1 WHERE id=? AND version=?',JSON.stringify(nextData),old.id,b.version));
  await db.batch(writes);
  if(Number((await q('SELECT version FROM records WHERE id=?',old.id).first())?.version)!==b.version+1)fail(409,'This invoice changed. Refresh and try again.');
  return json({ok:true,reversed:reversedCents/100,payments:payments.length});
 }

 if(['reportPayment','settleInvoice'].includes(b.action)){

  if(old?.kind!=='invoice'||['Draft','Void'].includes(old.data.status))fail(400,'Choose an issued invoice.');
  if(b.action==='settleInvoice'&&!admin)fail(403,'Owner or administrator access required.');
  if(b.action==='settleInvoice'&&(!Number.isSafeInteger(b.version)||b.version!==Number(old.version)))fail(409,'This invoice changed. Refresh and try again.');
  if(b.action==='settleInvoice'&&Array.isArray(old.data.paymentReports)&&old.data.paymentReports.some(report=>report.status==='pending'))fail(409,'Confirm the pending client payment report before recording another payment.');

  if(b.action==='reportPayment'){

   if(u.role!=='client')fail(403,'Client access required.');

   const amount=Number(b.amount),amountCents=Math.round(amount*100),currency=String(old.data.currency||'PKR').toUpperCase(),date=String(b.date||''),reference=typeof b.reference==='string'?b.reference.trim().slice(0,160):'',proofId=String(b.proof?.id||'');

   const paid=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",old.id).first()).cents||0),remaining=Math.round(Number(old.data.amount||0)*100)-paid;

   if(!Number.isSafeInteger(amountCents)||amountCents<=0||amountCents>remaining)fail(400,'Enter a positive amount no greater than the remaining invoice balance.');

   if(!validDate(date)||!reference)fail(400,'Enter a valid payment date and transaction reference.');

   if(!proofId||!(Array.isArray(old.data.attachments)?old.data.attachments:[]).some(file=>file.id===proofId&&file.visibility!=='internal'))fail(400,'Upload a payment proof before reporting the transfer.');

   const reports=Array.isArray(old.data.paymentReports)?old.data.paymentReports:[];

   if(reports.some(report=>report.status==='pending'))fail(409,'A payment report is already waiting for review.');

   const file=(old.data.attachments||[]).find(item=>item.id===proofId),now=Date.now(),report={id:crypto.randomUUID(),amount:amountCents/100,date,reference,proof:{id:file.id,name:file.name,type:file.type,size:file.size},status:'pending',reportedAt:now};

   const timeline=Array.isArray(old.data.timeline)?old.data.timeline:[],response=await saveVersionedData(old,{...old.data,status:'Payment reported',paymentReports:[...reports,report].slice(-50),timeline:[...timeline,{id:crypto.randomUUID(),event:'payment-reported',label:'Payment reported by client',actor:u.display_name||u.email,role:u.role,created:now}].slice(-100)});
   await notify({recipients:await adminRecipients(),preference:'paymentReported',eventKey:`payment-reported:${old.id}:${report.id}`,subject:`Payment reported for ${old.name}`,text:`${u.display_name||u.email} reported ${currency} ${amount.toFixed(2)} for ${old.name}. Reference: ${reference}.`});
   return response;

  }else{

   if(!admin)fail(403,'Owner or administrator access required.');

   const bank=await read(old.data.bank||'');if(bank?.kind!=='bank'||bank.data.status!=='Active')fail(400,'Choose an active receiving bank on the invoice first.');

   const bankCurrency=String(bank.data.currency||'PKR').toUpperCase(),invoiceCurrency=String(old.data.currency||'PKR').toUpperCase(),crossCurrency=bankCurrency!==invoiceCurrency,bankAmount=Number(b.bankAmount);
   if(crossCurrency&&!(Number.isFinite(bankAmount)&&bankAmount>0&&bankAmount<1e12))fail(400,`This invoice is in ${invoiceCurrency}. Enter the amount received in PKR to mark it paid.`);
   const paymentId=crypto.randomUUID(),receivedOn=new Date().toISOString().slice(0,10),currency=invoiceCurrency,now=Date.now(),timeline=Array.isArray(old.data.timeline)?old.data.timeline:[],nextInvoiceData={...old.data,status:'Pending',timeline:[...timeline,{id:crypto.randomUUID(),event:'payment-posted',label:'Invoice paid',actor:u.display_name||u.email,role:u.role,created:now}].slice(-100)};

   await db.batch([

    q(`INSERT INTO records(id,kind,name,client,assignee,data,version)

    SELECT ?, 'payment', ?, i.client, '', CASE WHEN ?>0 THEN json_object('status','Received','date',?,'bank',?,'invoice',i.id,'amount',?,'currency',?,'invoiceAmount',(ROUND(json_extract(i.data,'$.amount')*100)-paid)/100.0,'invoiceCurrency',?,'fxRate',ROUND(?/((ROUND(json_extract(i.data,'$.amount')*100)-paid)/100.0),4),'method','Bank transfer') ELSE json_object('status','Received','date',?,'bank',?,'invoice',i.id,'amount',(ROUND(json_extract(i.data,'$.amount')*100)-paid)/100.0,'currency',?,'method','Bank transfer') END,1

    FROM records i CROSS JOIN (SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS paid FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?) WHERE i.id=? AND i.version=? AND ROUND(json_extract(i.data,'$.amount')*100)>paid AND json_extract(i.data,'$.bank')=? AND EXISTS (SELECT 1 FROM records b WHERE b.id=? AND b.kind='bank' AND json_extract(b.data,'$.status')='Active' AND COALESCE(json_extract(b.data,'$.currency'),'PKR')=?)`,paymentId,'Payment for '+old.name,crossCurrency?1:0,receivedOn,bank.id,crossCurrency?Math.round(bankAmount*100)/100:0,bankCurrency,currency,crossCurrency?bankAmount:0,receivedOn,bank.id,currency,old.id,old.id,b.version,bank.id,bank.id,bankCurrency),

    q(`INSERT INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at)

    SELECT ?,json_extract(p.data,'$.bank'),'credit',CAST(ROUND(json_extract(p.data,'$.amount')*100) AS INTEGER),p.name,json_extract(p.data,'$.date'),'payment',p.id,? FROM records p WHERE p.id=? AND p.kind='payment'`, 'settlement:'+paymentId,now,paymentId),

    q("UPDATE records SET data=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND kind='payment')",JSON.stringify(nextInvoiceData),old.id,b.version,paymentId)

   ]);

   if(!await read(paymentId))fail(409,'Invoice has changed or is already settled. Refresh to continue.');

  }

  return json({ok:true});

 }

 // BACKEND: Correct or remove a manual bank entry. Entries created by payments/expenses are edited from those records.
 if(b.action==='editBankEntry'||b.action==='deleteBankEntry'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const entry=await q('SELECT * FROM finance_transactions WHERE id=?',String(b.entry||'')).first();
  if(!entry)fail(404,'Bank entry unavailable.');
  if(entry.source_kind!=='adjustment')fail(400,entry.source_kind==='expense'?'Edit this entry from Finance → Expenses.':'Edit this entry from Finance → Payments.');
  const balanceCents=async bankId=>Number((await q("SELECT CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id AND t.id<>?),0) AS cents FROM records b WHERE b.id=?",entry.id,bankId).first())?.cents||0);
  const effect=(direction,cents)=>direction==='credit'?cents:-cents;
  if(b.action==='deleteBankEntry'){
   if(await balanceCents(entry.bank)<0)fail(400,'Deleting this entry would take the account below zero. Record a deposit first.');
   await q('DELETE FROM finance_transactions WHERE id=?',entry.id).run();
   await q('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),Date.now(),u.email,u.display_name||'',u.role,'deleteBankEntry','bank',entry.bank,entry.reason,'').run();
   return json({ok:true});
  }
  const bankId=String(b.bank||entry.bank),bank=await read(bankId),direction=String(b.direction||entry.direction).toLowerCase(),amount=Number(b.amount),amountCents=Math.round(amount*100),date=String(b.date||''),reason=String(b.reason||'').trim();
  if(bank?.kind!=='bank'||(bankId!==entry.bank&&bank.data.status!=='Active'))fail(400,'Choose an active bank account.');
  if(bankId!==entry.bank){const from=await read(entry.bank);if(String(from?.data.currency||'PKR').toUpperCase()!==String(bank.data.currency||'PKR').toUpperCase())fail(400,'Move entries only between accounts with the same currency.')}
  if(!['credit','debit'].includes(direction))fail(400,'Choose credit or debit.');
  if(!Number.isFinite(amount)||amount<=0||amount>1e12||!Number.isSafeInteger(amountCents))fail(400,'Enter a positive valid amount.');
  if(!validDate(date))fail(400,'Enter a valid transaction date.');
  if(!reason||reason.length>500)fail(400,'Enter a reason of up to 500 characters.');
  if(await balanceCents(bankId)+effect(direction,amountCents)<0)fail(400,`${bank.name} does not have enough balance for this entry.`);
  if(bankId!==entry.bank&&await balanceCents(entry.bank)<0)fail(400,'Moving this entry would take the original account below zero.');
  await q('UPDATE finance_transactions SET bank=?,direction=?,amount_cents=?,transaction_date=?,reason=? WHERE id=?',bankId,direction,amountCents,date,reason,entry.id).run();
  await q('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),Date.now(),u.email,u.display_name||'',u.role,'editBankEntry','bank',bankId,reason,'').run();
  return json({id:entry.id});
 }

 if(b.action==='bankEntry'){

  if(!admin)fail(403,'Owner or administrator access required.');

  const bankId=String(b.bank||''),bank=await read(bankId),direction=String(b.direction||'').toLowerCase();

  const amount=Number(b.amount),amountCents=Math.round(amount*100),date=String(b.date||''),reason=String(b.reason||'').trim();

  if(bank?.kind!=='bank'||bank.data.status!=='Active')fail(400,'Choose an active bank account.');

  if(!['credit','debit'].includes(direction))fail(400,'Choose credit or debit.');

  if(!Number.isFinite(amount)||amount<=0||amount>1e12||!Number.isSafeInteger(amountCents))fail(400,'Enter a positive valid amount.');

  if(!validDate(date))fail(400,'Enter a valid transaction date.');

  if(!reason||reason.length>500)fail(400,'Enter a reason of up to 500 characters.');

  const id=crypto.randomUUID();

  const result=await q(`INSERT INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at)

   SELECT ?,?,?,?,?,?,'adjustment',?,? WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND kind='bank' AND json_extract(data,'$.status')='Active')

   AND (?='credit' OR ?<=(SELECT CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0) FROM records b WHERE b.id=? AND b.kind='bank'))`,id,bankId,direction,amountCents,reason,date,id,Date.now(),bankId,direction,amountCents,bankId).run();

  if(!result.meta.changes){const current=await read(bankId);if(current?.data.status!=='Active')fail(400,'Choose an active bank account.');fail(409,'The selected bank account does not have enough available balance.');}

  return json({id});

 }

 if(b.action==='message'){



  if(old?.kind!=='task')fail(404,'Task unavailable.');


  const text=typeof b.text==='string'?b.text.trim():'';


  if(!text||text.length>4000)fail(400,'Enter a message of up to 4,000 characters.');


  const id=String(b.messageId||'');if(!/^[0-9a-f-]{36}$/i.test(id))fail(400,'Message ID required.');


  const visibility=b.visibility==='internal'?'internal':'client';if(visibility==='internal'&&u.role==='client')fail(403,'Internal notes are not available to clients.');


  await q('INSERT OR IGNORE INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)',id,old.id,u.email,u.role,text,Date.now(),visibility).run();
  await notify({recipients:(await taskRecipients(old,visibility!=='internal')).filter(email=>email!==u.email),preference:'newMessages',eventKey:`task-message:${id}`,subject:`New message on ${old.name}`,text:`${u.display_name||u.email} posted a ${visibility==='internal'?'internal note':'workspace message'} on ${old.name}: ${text}`});

  return json({ok:true});


 }


 // BACKEND: Standard Growiz onboarding checklist for a new client (admins). Tasks are dated from the start date.
 // BACKEND: A team member asks the admins for access to a client. Stored in the activity log; admins see it in the bell and in People & access.
 if(b.action==='requestClientAccess'){
  if(!isTeamRole(u.role))fail(403,'Only team members can request client access.');
  const clientName=String(b.clientName||'').trim().slice(0,180),note=String(b.note||'').trim().slice(0,500);
  if(clientName.length<2)fail(400,'Enter the client you need access to.');
  if(await q("SELECT 1 FROM audit_log WHERE actor=? AND action='requestClientAccess' AND created_at>?",u.email,Date.now()-60000).first())fail(429,'You just sent a request. Wait a minute before sending another.');
  await q('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)',crypto.randomUUID(),Date.now(),u.email,u.display_name||'',u.role,'requestClientAccess','member',u.email,(clientName+(note?' · '+note:'')).slice(0,180),'').run();
  try{await sendGrowizNotification(db,env,{id:`access-request:${u.email}:${Date.now()}`,emails:await adminNotificationEmails(db),preference:'taskAssigned',subject:`Access request from ${u.display_name||u.email}`,summary:`${u.display_name||u.email} asked for access to ${clientName}.${note?' Note: '+note:''} Grant it in People & access.`,href:'/#member'})}catch(error){console.error('[Growiz CRM] Access request email failed.',error)}
  return json({ok:true});
 }

 if(b.action==='createOnboardingTasks'){
  if(!admin)fail(403,'Owner or administrator access required.');
  const clientId=String(b.client||''),clientRecord=await read(clientId);
  if(clientRecord?.kind!=='client')fail(400,'Choose a valid client.');
  const start=String(b.startDate||new Date().toISOString().slice(0,10));if(!validDate(start))fail(400,'Choose a valid start date.');
  const assignee=String(b.assignee||'').toLowerCase();
  if(assignee){
   const member=await q("SELECT role FROM members WHERE email=? AND active=1",assignee).first();
   if(!member||!(adminRoles.includes(member.role)||(isTeamRole(member.role)&&await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?',clientId,assignee).first())))fail(400,'Choose an admin or a team member assigned to this client.');
  }
  const plus=(days)=>new Date(Date.parse(start+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
  const steps=[[0,'Send welcome message and agreement','Strategy','Welcome message, service agreement and start date confirmed.'],[1,'Collect brand assets and page access','Client approval','Logo, colours, images, Business Manager / Page access and WhatsApp number.'],[1,'Install Meta Pixel and Conversions API','Campaign','Pixel firing on all pages, CAPI active, domain verified, events live.'],[2,'Complete client discovery form','Strategy','Target customer, goal, monthly ad budget, competitors, USP, current offer.'],[2,'Competitor research in Meta Ad Library','Strategy','Top 3-5 competitors: angles, formats, offers and the gap we will use.'],[3,'Build first creative batch (3+ ads)','Creative','At least 3 distinct concepts for the first campaign.'],[3,'Present strategy for approval','Client approval','TOF/MOF/BOF plan, budget split and creatives approved in writing.'],[4,'Launch campaigns and send launch confirmation','Campaign','Campaigns live, naming convention applied, launch message sent.'],[7,'Send Day-3 early results update','Reporting','First metrics: reach, CTR, CPL vs target.']];
  const now=Date.now(),actor=u.display_name||u.email,ids=[];
  const writes=steps.map(([days,name,type,notes])=>{const id=crypto.randomUUID();ids.push(id);return q('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)',id,'task',name,clientId,assignee,JSON.stringify({status:'Pending',type,notes,startDate:start,dueDate:plus(days),date:plus(days),onboarding:true,activity:[{id:crypto.randomUUID(),text:'Created from the onboarding checklist',actor,role:u.role,created:now}]}))});
  await db.batch(writes);
  return json({ok:true,ids});
 }

 if(b.action==='convert'){


 if(!admin||old?.kind!=='lead')fail(403,'Select a lead to convert.');


 if(old.data.status==='Lost')fail(400,'Reopen the lead first.');


 const id='client-'+old.id;


 // Only client-relevant details move across; pipeline fields (follow-up, lost reason, lead history) stay on the lead.
 const clientData={status:'Onboarding',contact:String(b.contact||old.data.contact||'').trim().slice(0,180),email:String(old.data.email||''),phone:String(old.data.phone||''),monthlyFee:old.data.value!==undefined&&old.data.value!==''?String(old.data.value):'',notes:String(old.data.notes||''),convertedFromLead:old.id,activity:[{id:crypto.randomUUID(),text:`Converted from pipeline lead${old.data.source?' ('+old.data.source+')':''}`,actor:u.display_name||u.email,role:u.role,created:Date.now()}]};
 await db.batch([q("INSERT OR IGNORE INTO records VALUES(?,'client',?,'','',?,1)",id,old.name,JSON.stringify(clientData)),q("UPDATE records SET data=json_set(data,'$.status','Won'),version=version+1 WHERE id=?",old.id)]);


 return json({id});


 }


 // BACKEND: Clients can request a task for their own business. It starts unassigned so an admin can triage it.
 if(b.action==='createClientTask'){
  if(u.role!=='client'||!u.client)fail(403,'Client access required.');
  if((await read(u.client))?.kind!=='client')fail(404,'Client unavailable.');
  const name=String(b.name||'').trim(),notes=String(b.notes||'').trim(),dueDate=String(b.dueDate||'').trim();
  if(!name||name.length>180)fail(400,'Enter a task title up to 180 characters.');
  if(notes.length>4000)fail(400,'Description must be 4000 characters or fewer.');
  if(dueDate&&!validDate(dueDate))fail(400,'Enter a valid due date.');
  const requestType=b.requestType===undefined||b.requestType===''?'':String(b.requestType);
  if(requestType&&!REQUEST_TYPES.includes(requestType))fail(400,'Choose a request type.');
  const id=crypto.randomUUID(),now=Date.now(),actor=u.display_name||u.email;
  const data={status:'Pending',notes,dueDate,date:dueDate,type:requestType||'Client request',...(requestType?{requestType}:{}),requestedBy:u.email,requestedByName:actor,requestedByRole:'client',activity:[{id:crypto.randomUUID(),text:'Task requested by client',actor,role:u.role,created:now}]};
  await q('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)',id,'task',name,u.client,'',JSON.stringify(data)).run();
  await notify({recipients:await adminNotificationEmails(db),preference:'taskAssigned',eventKey:`task-requested:${id}`,subject:requestType?`New ${requestType.toLowerCase()} request: ${name}`:`New client task: ${name}`,text:`${actor} requested ${requestType?`(${requestType}) `:'a new task: '}${name}.`});
  return json({id,version:1});
 }


 const kind=old?.kind||b.kind;if(!Object.hasOwn(types,kind))fail(400,'Unknown record type.');


// Team roles can create tasks for clients they are assigned to (edits to existing tasks stay limited).
 const teamTaskCreate=isTeamRole(u.role)&&kind==='task'&&!old;
 const teamDelivery=isTeamRole(u.role)&&(kind==='campaign'?canManageCampaigns(u.role):['creative','asset'].includes(kind))||teamTaskCreate;


 const spec=types[kind], limited=!admin&&!teamDelivery;


 if(limited&&!(old&&((isTeamRole(u.role)&&workTypes.includes(kind))||(u.role==='client'&&kind==='task'))))fail(403,'This record is read-only.');


 if(!b.data||typeof b.data!=='object'||Array.isArray(b.data))fail(400,'Record data must be an object.');
 const d=limited?{...old.data,status:b.data?.status}:{},input=b.data;
 if(kind!=='invoice'){
  const numeric=new Set(['value','budget','spend','impressions','clicks','results','amount','monthlyFee','cplTarget','metaFxRate','invoiceAmount','fxRate']);
  if(kind==='client'&&input.metaAdAccountId!==undefined&&String(input.metaAdAccountId).trim()){const normalized=normalizeAccountId(input.metaAdAccountId);if(!normalized||normalized.length>40)fail(400,'Enter the Meta ad account ID (numbers only, e.g. act_123456789).');input.metaAdAccountId=normalized}
  const dates=new Set(['date','startDate','endDate','dueDate','completedOn','followUp']);
  for(const key of ['status',...spec[3].split(',')]){
   const value=input[key];if(value===undefined)continue;
   if(typeof value!=='string'&&!(numeric.has(key)&&typeof value==='number'&&Number.isFinite(value)))fail(400,`Invalid ${key}: expected ${numeric.has(key)?'a number or text':'text'}.`);
   if(typeof value==='string'&&value.length>4000)fail(400,`${key} must be 4000 characters or fewer.`);
   if(dates.has(key)&&value!==''&&!validDate(value))fail(400,`Enter a valid ${key} in YYYY-MM-DD format.`);
  }
  if(input.priority&&!['Low','Medium','High','Urgent'].includes(input.priority))fail(400,'Choose a valid priority.');
  if(input.budget!==undefined&&input.budget!==''&&(!Number.isFinite(Number(input.budget))||Number(input.budget)<0||Number(input.budget)>1e12))fail(400,'Enter a valid budget.');
 }
 if(!limited)for(const key of ['status',...spec[3].split(',').filter(k=>!['client','assignee'].includes(k))])d[key]=String(input[key]??'').trim().slice(0,4000);


 // Tasks can be internal-only (hidden from the client portal, files and emails).
 if(kind==='task'){if(!limited&&input.visibility!==undefined)d.visibility=input.visibility==='internal'?'internal':'';else if(old?.data.visibility)d.visibility=old.data.visibility;if(!d.visibility)delete d.visibility}
 if(old&&old.data.attachments!==undefined)d.attachments=old.data.attachments;
 // Campaigns linked to Meta: the imported numbers come from Meta, not the edit form.
 if(old&&kind==='campaign'&&old.data.metaCampaignId)for(const key of ['spend','impressions','clicks','results'])if(old.data[key]!==undefined)d[key]=old.data[key];
 // Editing a posted payment or expense keeps its proof/receipt file and its edit history.
 if(old&&['payment','expense'].includes(kind))for(const key of ['proof','receipt','edits'])if((input[key]===undefined||input[key]==='')&&old.data[key]!==undefined)d[key]=old.data[key];
 // Designers and video editors never see the linked campaign, so their saves keep it unchanged.
 if(isCreativeRole(u.role)&&['creative','asset'].includes(kind))d.campaign=old?String(old.data.campaign||''):'';


 if(old&&kind==='task')for(const key of ['activity','needsAttention','attentionReason','approvedBy','approvedAt','timeLogs','requestedBy','requestedByName','requestedByRole','unassignedReason','unassignedAt'])if(old.data[key]!==undefined)d[key]=old.data[key];


 if(old&&kind==='lead'&&Array.isArray(old.data.activity))d.activity=old.data.activity;
 // Client settings saved outside the profile form (Conversions API dataset, meeting stage name, Meta spend sharing, …) survive a profile edit.
 if(old&&kind==='client'){const formKeys=new Set(['status',...spec[3].split(',')]);for(const [key,value] of Object.entries(old.data))if(!formKeys.has(key)&&d[key]===undefined)d[key]=value}

 if(old)for(const key of ['attachments','activity','snapshots','comments','assetFolders','hiddenFolders','shareBudgetWithClient','previewImage','updatedAt','timeline','paymentReports','clientNotifiedAt',...META_CAMPAIGN_KEYS])if(d[key]===undefined&&old.data[key]!==undefined)d[key]=old.data[key];

 if(kind==='invoice'){


  if(d.status==='Issued')d.status='Pending';

  if(input.items!==undefined&&!Array.isArray(input.items))fail(400,'Invalid service list.');

  const items=input.items??old?.data.items??[];
  if(items.length>100)fail(400,'Use at most 100 service lines.');

  d.items=items.map(line=>{
   const description=String(line?.description||'').trim(),qty=Number(line?.qty),rate=Number(line?.rate);
   if(!description||description.length>300||!Number.isInteger(qty)||qty<=0||qty>100000||!Number.isFinite(rate)||rate<0||rate>1e10)fail(400,'Each service needs a description, positive whole quantity and a valid rate.');
   return {description,qty,rate:Math.round(rate*100)/100};
  });

  const subtotalCents=d.items.reduce((sum,line)=>sum+Math.round(line.rate*100)*line.qty,0),discountCents=Math.round(Number(d.discount||0)*100),taxRate=Number(d.taxRate||0);
  if(!Number.isSafeInteger(discountCents)||discountCents<0||discountCents>subtotalCents)fail(400,'Discount must be between zero and the service subtotal.');
  if(!Number.isFinite(taxRate)||taxRate<0||taxRate>100)fail(400,'Tax rate must be between 0 and 100 percent.');
  const taxCents=Math.round((subtotalCents-discountCents)*taxRate/100);
  if(d.items.length){d.subtotal=subtotalCents/100;d.discount=discountCents/100;d.taxRate=taxRate;d.taxAmount=taxCents/100;d.amount=(subtotalCents-discountCents+taxCents)/100}
  else{d.amount=Math.round(Number(d.amount||0)*100)/100;d.subtotal=Number(d.subtotal||d.amount);d.discount=discountCents/100;d.taxRate=taxRate;d.taxAmount=Number(d.taxAmount||0)}

  d.currency=String(d.currency||'PKR').toUpperCase();
  if(!INVOICE_CURRENCIES.includes(d.currency))fail(400,'Choose a supported invoice currency.');
  d.number=old?.data.number||'';

  if(d.date&&!validDate(d.date)||d.due&&!validDate(d.due))fail(400,'Enter valid invoice and due dates.');
  if(!['Draft','Void'].includes(d.status)&&(!d.date||!d.due))fail(400,'Issue date and due date are required.');
  if(d.date&&d.due&&d.due<d.date)fail(400,'Due date must be on or after the issue date.');
  if(!['Draft','Void'].includes(d.status)&&Number(d.amount)<=0)fail(400,'Issued invoices need a total greater than zero.');

  const receivingBank=d.bank?await read(d.bank):null;
  if(d.bank&&receivingBank?.kind!=='bank')fail(400,'Choose a bank account.');
  if(!['Draft','Void'].includes(d.status)&&(!receivingBank||receivingBank.data.status!=='Active'))fail(400,'Choose an active receiving bank before issuing this invoice.');
  if(receivingBank&&!bankCanReceive(receivingBank,d.currency))fail(400,'Choose a receiving account in the invoice currency or in PKR.');
  if(receivingBank)d.remittance=old?.data.status!=='Draft'&&old?.data.bank===d.bank&&old?.data.remittance?safeRemittance(old.data.remittance):bankSnapshot(receivingBank);
  if(d.paymentUrl){try{const url=new URL(d.paymentUrl);if(url.protocol!=='https:')throw Error()}catch{fail(400,'Hosted payment links must use HTTPS.') }}
  d.recurring=d.recurring==='true'?'true':'false';
  const customer=await read(String(b.client||''));if(customer?.kind!=='client')fail(400,'Choose a valid client.');
  const clientChanged=Boolean(old&&old.client!==customer.id);
  if(clientChanged&&await q("SELECT 1 FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=? LIMIT 1",old.id).first())fail(400,'This invoice already has payments, so its client cannot change. Void it and create a new invoice instead.');
  const clientDefaults={name:customer.name,...Object.fromEntries(['email','contact','phone','address'].map(key=>[key,customer.data[key]||'']))};
  d.billTo=clientChanged&&input.billTo===undefined?clientDefaults:input.billTo===undefined&&old?.data.billTo?old.data.billTo:billingParty(input.billTo,(clientChanged?null:old?.data.billTo)||clientDefaults,clientBillingFields);
  if(old?.data.billFrom)d.billFrom=old.data.billFrom;
  else if(old&&old.data.status!=='Draft')d.billFrom={...AGENCY_PROFILE};
  else if(!['Draft','Void'].includes(d.status))d.billFrom=await readBusinessProfile(q);
  const timeline=Array.isArray(d.timeline)?d.timeline:[],actor=u.display_name||u.email,now=Date.now();
  if(!old)d.timeline=[...timeline,{id:crypto.randomUUID(),event:'created',label:d.status==='Draft'?'Invoice draft created':'Invoice issued',actor,role:u.role,created:now}].slice(-100);
  else if(old.data.status==='Draft'&&d.status!=='Draft')d.timeline=[...timeline,{id:crypto.randomUUID(),event:'issued',label:'Invoice issued',actor,role:u.role,created:now}].slice(-100);
  if(old&&old.data.status!=='Draft'&&d.status!=='Void'){
   const edits=[];
   if(Math.round(Number(old.data.amount||0)*100)!==Math.round(Number(d.amount||0)*100))edits.push(`total ${old.data.amount} → ${d.amount}`);
   if(String(old.data.bank||'')!==String(d.bank||''))edits.push('receiving bank changed');
   if(clientChanged)edits.push('client changed to '+customer.name);
   if(String(old.data.due||'')!==String(d.due||''))edits.push('due date '+(d.due||'cleared'));
   if(String(old.data.date||'')!==String(d.date||''))edits.push('issue date '+(d.date||'cleared'));
   if(edits.length)d.timeline=[...(Array.isArray(d.timeline)?d.timeline:timeline),{id:crypto.randomUUID(),event:'edited',label:'Invoice edited: '+edits.join(', '),actor,role:u.role,created:now}].slice(-100);
  }
  if(d.status==='Void'&&old?.data.status!=='Void')d.timeline=[...(Array.isArray(d.timeline)?d.timeline:timeline),{id:crypto.randomUUID(),event:'void',label:'Invoice voided',actor,role:u.role,created:now}].slice(-100);

  if(old){const paid=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",old.id).first()).cents||0);if(paid>0&&(paid>Math.round(Number(d.amount)*100)||['Draft','Void'].includes(d.status)))fail(400,'This invoice already has posted payments.');if(['Draft','Void'].includes(d.status)&&Array.isArray(old.data.paymentReports)&&old.data.paymentReports.some(report=>report.status==='pending'))fail(409,'Resolve pending payment reports before changing this invoice.');}


 }


 if(kind==='task')d.status=({'To do':'Pending',Done:'Complete'})[d.status]||d.status;
 if(kind==='client'&&d.monthlyFee!==undefined&&d.monthlyFee!==''&&(!Number.isFinite(Number(d.monthlyFee))||Number(d.monthlyFee)<0||Number(d.monthlyFee)>1e10))fail(400,'Enter a valid monthly fee.');
 if(kind==='lead'&&d.status==='Lost'&&old?.data.status!=='Lost'&&!String(d.lostReason||'').trim())fail(400,'Add a reason before marking this lead as lost.');
 if(kind==='lead'&&d.status!=='Lost')d.lostReason='';


 if(kind==='task'&&old&&u.role==='client'&&d.status!==old.data.status){if(old.data.status!=='In review'||!['Complete','In progress'].includes(d.status))fail(403,'Clients can approve work in review or request changes.');if(d.status==='In progress'){const reason=String(input.changeReason||'').trim().slice(0,2000);if(reason.length<3)fail(400,'Add a short reason for the requested changes.');d.changeReason=reason}else d.changeReason=''}


 if(kind==='task'&&old&&isTeamRole(u.role)&&d.status!==old.data.status&&d.status==='Complete')fail(403,'An admin or the client must approve this task before it is completed.');


 if(!spec[2].includes(d.status)||(limited&&u.role==='client'&&kind==='creative'&&!['Approved','Changes requested'].includes(d.status)))fail(400,'Invalid status.');


 if(!limited&&((b.name!==undefined&&(typeof b.name!=='string'||b.name.length>180))||(b.assignee!==undefined&&typeof b.assignee!=='string')||(b.client!==undefined&&typeof b.client!=='string')))fail(400,'Invalid record name, client, or assignee.');
 if(old&&(!Number.isSafeInteger(b.version)||b.version<1))fail(400,'Choose a valid record version.');
 let name=limited?old.name:String(b.name||'').trim(),assignee=limited?old.assignee:teamTaskCreate?String(u.email).toLowerCase():String(b.assignee||'').toLowerCase();
 if(teamTaskCreate){d.priority='';if(!['Pending','In progress'].includes(d.status))d.status='Pending'}

 let client=limited||(teamDelivery&&old)?old.client:String(b.client??old?.client??''),paymentInvoice=null;

 if(kind==='payment'){
  if(old&&String(old.data.invoice||'')!==String(d.invoice||''))fail(400,'A posted payment stays on its invoice. To move it, delete this payment and record it again on the right invoice.');

  if(d.invoice){paymentInvoice=await read(d.invoice);if(paymentInvoice?.kind!=='invoice')fail(400,'Choose a valid invoice.');if(!old&&Array.isArray(paymentInvoice.data.paymentReports)&&paymentInvoice.data.paymentReports.some(report=>report.status==='pending'))fail(409,'Confirm the pending client payment report before recording another payment.');client=paymentInvoice.client||''}

  else client='';

 }

 if(['payment','expense'].includes(kind)){

  const bank=await read(d.bank||'');if(bank?.kind!=='bank'||bank.data.status!=='Active')fail(400,'Choose an active bank account for this transaction.');

  const bankCurrency=String(bank.data.currency||'PKR').toUpperCase(),invoiceCurrency=kind==='payment'&&paymentInvoice?String(paymentInvoice.data.currency||'PKR').toUpperCase():bankCurrency;
  if(kind==='payment'&&paymentInvoice&&invoiceCurrency!==bankCurrency){
   // International invoice paid into a PKR account: amount = PKR received in the bank, invoiceAmount = what it settles.
   if(bankCurrency!=='PKR')fail(400,'The transaction, invoice, and bank currencies must match.');
   const covered=Number(d.invoiceAmount);
   if(!(Number.isFinite(covered)&&covered>0&&covered<1e12))fail(400,`Enter the ${invoiceCurrency} amount this payment settles.`);
   d.currency='PKR';d.invoiceAmount=Math.round(covered*100)/100;d.invoiceCurrency=invoiceCurrency;d.fxRate=Math.round(Number(d.amount)/d.invoiceAmount*10000)/10000;
  }else{
   delete d.invoiceAmount;delete d.invoiceCurrency;delete d.fxRate;
   const expectedCurrency=invoiceCurrency;
   d.currency=String(d.currency||expectedCurrency).toUpperCase();
   if(!['PKR','USD','GBP','AUD'].includes(d.currency))fail(400,'Choose PKR, USD, GBP, or AUD as the transaction currency.');
   if(d.currency!==expectedCurrency)fail(400,'The transaction, invoice, and bank currencies must match.');
  }

 }

 if(kind==='payment'&&d.invoice){

  if(['Draft','Void'].includes(paymentInvoice.data.status))fail(400,'Select a pending invoice.');

  if(paymentInvoice.data.bank!==d.bank)fail(400,'Invoice receipts must use the invoice receiving bank.');

 }

 if(kind==='expense'&&!d.category)d.category='Other';
 if(kind==='expense')d.vendor=String(d.vendor||name||'').trim().slice(0,180);
 if(kind==='expense')d.recurring=d.recurring==='true'?'true':'false';
 if(kind==='expense'&&!['Salary','Payroll','Contractor','Software','Marketing','Operations','Travel','Other'].includes(d.category))fail(400,'Choose a valid expense category.');
 if(kind==='payment'&&!['Bank transfer','Card','JazzCash / Easypaisa','Cash'].includes(d.method||'Bank transfer'))fail(400,'Choose a valid payment method.');
 if(kind==='payment')d.method=d.method||'Bank transfer';
 if(kind==='payment'&&String(d.reference||'').length>160)fail(400,'Transaction references must be 160 characters or fewer.');

 if(!name)fail(400,'Enter a name.');

 if(spec[3].split(',').includes('client')&&client&&(await read(client))?.kind!=='client')fail(400,'Choose a valid client.');
 if(['invoice','task','campaign','creative','asset'].includes(kind)&&!client)fail(400,'Choose a client for this record.');

 if(teamDelivery&&!old&&!await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?',client,u.email).first())fail(403,'You can only create delivery records for assigned clients.');

 if(old&&old.client!==client&&kind!=='payment')fail(400,'A saved record belongs to its original client.');


 // Lead owners are admins (only admins see the pipeline); delivery records can go to admins or team roles.
 if(assignee&&kind==='lead'&&!await q("SELECT email FROM members WHERE email=? AND role IN ('owner','admin') AND active=1",assignee).first())fail(400,'Choose an active admin as the lead owner.');
 if(assignee&&kind!=='lead'&&(!workTypes.includes(kind)||!await q("SELECT email FROM members WHERE email=? AND role IN ('owner','admin','team','marketer','designer','video_editor','account_manager','content_manager','freelancer') AND active=1",assignee).first()))fail(400,'Choose an active team member or admin.');
 // A team assignee must be assigned to the client, otherwise they could not open the task or its files.
 if(kind==='task'&&assignee&&assignee!==old?.assignee&&client&&await q("SELECT 1 FROM members WHERE email=? AND role IN ('team','marketer','designer','video_editor','account_manager','content_manager','freelancer')",assignee).first()&&!await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?',client,assignee).first())fail(400,'This person is not assigned to the client. Add the client to them in People & access first.');
 // Co-assignees: extra people working on the same task. Only admins change them; other saves keep the current list.
 let coAssignees=[];
 if(kind==='task'){
  const raw=limited||teamTaskCreate?undefined:b.coAssignees;
  if(raw!==undefined&&(!Array.isArray(raw)||raw.some(email=>typeof email!=='string')))fail(400,'Invalid co-assignees.');
  const previous=coAssigneesOf(old||{});
  coAssignees=[...new Set((raw===undefined?previous:raw).map(email=>email.trim().toLowerCase()).filter(Boolean))];
  if(!assignee&&coAssignees.length)assignee=coAssignees.shift();
  coAssignees=coAssignees.filter(email=>email!==assignee);
  if(coAssignees.length>10)fail(400,'Add up to 10 co-assignees.');
  for(const email of coAssignees.filter(email=>!previous.includes(email))){
   const member=await q("SELECT role FROM members WHERE email=? AND active=1 AND role IN ('owner','admin','team','marketer','designer','video_editor','account_manager','content_manager','freelancer')",email).first();
   if(!member)fail(400,'Choose active admins or team members as co-assignees.');
   if(isTeamRole(member.role)&&client&&!await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?',client,email).first())fail(400,`${email} is not assigned to this client. Add the client to them in People & access first.`);
  }
  if(coAssignees.length)d.coAssignees=coAssignees;else delete d.coAssignees;
  if(!old)d.createdBy=u.email;else if(old.data.createdBy)d.createdBy=old.data.createdBy;
 }


 if(kind==='client'&&d.email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(d.email)))fail(400,'Enter a valid contact email.');
 // Client local settings: country, time zone, billing currency, date format (all optional).
 if(kind==='client'){
  if(d.country&&!countryByCode(d.country))fail(400,'Choose a country from the list.');
  if(d.country)d.country=String(d.country).toUpperCase();
  if(d.timezone){try{new Intl.DateTimeFormat('en',{timeZone:String(d.timezone)}).format()}catch{fail(400,'Choose a valid time zone.')}}
  if(d.billingCurrency&&!INVOICE_CURRENCIES.includes(String(d.billingCurrency).toUpperCase()))fail(400,'Choose a supported billing currency.');
  if(d.billingCurrency)d.billingCurrency=String(d.billingCurrency).toUpperCase();
  if(d.dateFormat&&!DATE_FORMATS.some(format=>format.id===d.dateFormat))fail(400,'Choose a date format from the list.');
 }
 // Every client profile field is optional. Links typed without a scheme (growiz.com, instagram.com/x) get https:// added.
 for(const key of ['website','instagram','facebook','linkedin','tiktok'])if(d[key]&&!/^[a-z][a-z0-9+.-]*:/i.test(String(d[key]).trim()))d[key]='https://'+String(d[key]).trim().replace(/^\/+/,'');
 for(const key of ['website','instagram','facebook','linkedin','tiktok'])if(d[key]){


  try {const url=new URL(d[key]);if(!['http:','https:'].includes(url.protocol))throw Error()}catch{fail(400,'Enter a full web address for '+key+'.')}


 }


 if(old&&kind==='task'&&isTeamRole(u.role)){


  for(const key of ['date','startDate','dueDate','type','notes'])if(typeof input[key]==='string')d[key]=input[key].trim().slice(0,4000);


 }


 if(['task','lead'].includes(kind))for(const key of kind==='task'?['date','startDate','dueDate','completedOn']:['followUp'])if(d[key]&&!validDate(d[key]))fail(400,'Enter a valid '+key+'.');


 if(kind==='task'&&d.startDate&&d.dueDate&&d.dueDate<d.startDate)fail(400,'The due date must be on or after the start date.');


 if(kind==='task'&&d.priority&&!['Low','Medium','High','Urgent'].includes(d.priority))fail(400,'Choose a valid task priority.');


 if(kind==='task'&&d.type&&String(d.type).length>100)fail(400,'Task type must be 100 characters or fewer.');


 if(kind==='task'){if(d.status==='Complete')d.completedOn=d.completedOn||new Date().toISOString().slice(0,10);else if(old?.data.status==='Complete'||!d.status)d.completedOn=''}


 if(d.platform&&!['Meta Ads','Instagram','Google Ads','LinkedIn','Email / WhatsApp','Other'].includes(d.platform))fail(400,'Invalid platform.');


 if(d.url&&!/^https:\/\//i.test(d.url))fail(400,'Use an HTTPS asset link.');

 for(const key of ['displayUrl','destinationUrl','utmUrl'])if(d[key]){try{const url=new URL(d[key]);if(url.protocol!=='https:')throw Error()}catch{fail(400,'Use an HTTPS URL for '+key+'.')}}


 for(const key of ['amount','spend','impressions','clicks','results','value'])if(key in d){const n=Number(d[key]);if((key==='amount'&&d[key]==='')||!Number.isFinite(n)||n<0||n>1e12||(['impressions','clicks','results'].includes(key)&&!Number.isInteger(n)))fail(400,'Enter a valid '+key+'.');d[key]=['amount','value'].includes(key)?Math.round(n*100)/100:n}

 if(['payment','expense'].includes(kind)&&d.amount<=0)fail(400,'Enter an amount greater than zero.');

 if(['payment','expense'].includes(kind)){

  const txDate=new Date(`${d.date||''}T00:00:00Z`);

  if(!validDate(d.date)||Number.isNaN(txDate.getTime()))fail(400,'Enter a valid transaction date.');

  if(old){
   // Editing a posted entry: check the bank can absorb the change, with a clear message.
   const balanceOf=async bankId=>{const row=await q("SELECT b.name,json_extract(b.data,'$.currency') AS currency,CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0) AS cents FROM records b WHERE b.id=? AND b.kind='bank'",bankId).first();return row?{name:row.name,currency:String(row.currency||'PKR').toUpperCase(),cents:Number(row.cents)}:null};
   const oldCents=Math.round(Number(old.data.amount||0)*100),newCents=Math.round(Number(d.amount||0)*100),sameBank=String(old.data.bank||'')===String(d.bank||'');
   const fmt=(bank,cents)=>`${bank.currency} ${(cents/100).toLocaleString('en')}`;
   if(kind==='expense'){const bank=await balanceOf(d.bank);if(bank){const available=bank.cents+(sameBank?oldCents:0);if(newCents>available)fail(400,`Not enough balance in ${bank.name}. Available for this expense: ${fmt(bank,available)}.`)}}
   if(kind==='payment'){const bank=await balanceOf(old.data.bank);if(bank){const after=bank.cents-oldCents+(sameBank?newCents:0);if(after<0)fail(400,`This change would take ${bank.name} below zero (${fmt(bank,after)}). Record a deposit first or reduce the change.`)}}
  }

 }

 if(kind==='bank'){
  d.currency=String(d.currency||'PKR').toUpperCase();
  if(!['PKR','USD','GBP','AUD'].includes(d.currency))fail(400,'Choose PKR, USD, GBP, or AUD as the account currency.');
  if(old&&String(old.data.currency||'PKR').toUpperCase()!==d.currency&&await q('SELECT 1 FROM finance_transactions WHERE bank=? LIMIT 1',old.id).first())fail(400,'The account currency is locked after ledger activity.');
 }
 if(old?.kind==='bank'&&Math.round(Number(d.amount||0)*100)!==Math.round(Number(old.data.amount||0)*100)&&await q('SELECT 1 FROM finance_transactions WHERE bank=? LIMIT 1',old.id).first())fail(400,'The opening balance is locked after account activity. Record a bank adjustment instead.');

 for(const ref of ['invoice','campaign','bank','task'])if(d[ref]){const target=await read(d[ref]);if(target?.kind!==ref||(ref!=='bank'&&!(kind==='payment'&&ref==='invoice')&&!(kind==='lead'&&ref==='campaign')&&target.client!==client)||(teamDelivery&&old&&old.data[ref]!==d[ref]&&!visible(target,u)))fail(400,'Invalid linked '+ref+'.')}

 if(kind==='payment'&&d.invoice){

  const posted=(await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=? AND id<>?",d.invoice,old?.id||'').first()).cents;

  if(posted+Math.round(Number(d.invoiceAmount??d.amount)*100)>Math.round(paymentInvoice.data.amount*100))fail(400,'Payment exceeds the outstanding balance.');

 }

 const now=Date.now(),actor=u.display_name||u.email,taskEvents=[];


 if(kind==='lead'){


  const activity=Array.isArray(d.activity)?d.activity:[],changes=[];


  if(old){for(const key of ['status','followUp','campaign','value','source'])if(String(old.data[key]??'')!==String(d[key]??''))changes.push(key==='status'?'Stage changed from '+(old.data[key]||'New')+' to '+(d[key]||'New')+(d[key]==='Lost'&&d.lostReason?' ('+d.lostReason+')':''):key==='followUp'?'Follow-up date changed to '+(d[key]||'not set'):key==='value'?'Expected value updated':(key==='campaign'?'Campaign':'Source')+' updated');if(old.assignee!==assignee)changes.push('Lead owner changed to '+(assignee||'unassigned'))}else changes.push('Lead added to the pipeline');


  d.activity=[...activity,...changes.map(text=>({id:crypto.randomUUID(),text,actor,role:u.role,created:now}))].slice(-100);


 }


 if(kind==='task'){


  const activity=Array.isArray(d.activity)?d.activity:[],changes=[];


  if(old){for(const key of ['status','dueDate','date','assignee','priority']){const previous=key==='assignee'?old.assignee:old.data[key],next=key==='assignee'?assignee:d[key];if(String(previous??'')!==String(next??''))changes.push(key==='status'?'Status changed from '+(previous||'Pending')+' to '+(next||'Pending'):key==='assignee'?'Assignee changed to '+(next||'unassigned'):key==='priority'?'Priority changed to '+(next||'Normal'):'Due date changed to '+(next||'not set'))}}


  else changes.push('Task created');
  if(old){const before=coAssigneesOf(old),added=coAssignees.filter(email=>!before.includes(email)),removed=before.filter(email=>!coAssignees.includes(email)&&email!==assignee);if(added.length)changes.push('Added to task: '+added.map(email=>publicName(email)).join(', '));if(removed.length)changes.push('Removed from task: '+removed.map(email=>publicName(email)).join(', '))}
  else if(coAssignees.length)changes.push('Shared with: '+coAssignees.map(email=>publicName(email)).join(', '));
  if(assignee){delete d.unassignedReason;delete d.unassignedAt}
  if(old&&old.data.status==='In review'&&d.status==='Complete'){changes.push((u.role==='client'?'Client':'Admin')+' approved the submitted work');d.approvedBy=actor;d.approvedAt=now}
  else if(d.status!=='Complete'){delete d.approvedBy;delete d.approvedAt}


  const events=changes.map(text=>({id:crypto.randomUUID(),text,actor,role:u.role,created:now}));d.activity=[...activity,...events].slice(-100);taskEvents.push(...events);


 }


 // Changing an invoice's receiving bank moves its posted payments to the new bank too.
 let movedPayments=[];
 if(kind==='invoice'&&old&&client!==old.client&&await q("SELECT 1 FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=? LIMIT 1",old.id).first())fail(400,'This invoice already has payments, so its client cannot change. Void it and create a new invoice instead.');
 if(kind==='invoice'&&old&&d.bank&&String(old.data.bank||'')!==String(d.bank)){
  movedPayments=(await q("SELECT id,data FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",old.id).all()).results;
  if(movedPayments.length){
   const target=await read(d.bank);
   if(target?.kind!=='bank'||target.data.status!=='Active')fail(400,'Choose an active receiving bank.');
   if(!bankCanReceive(target,String(d.currency||old.data.currency||'PKR').toUpperCase()))fail(400,'The new bank must use the invoice currency or PKR.');
   const movedCents=(await q("SELECT COALESCE(SUM(amount_cents),0) AS c FROM finance_transactions WHERE source_kind='payment' AND source_id IN (SELECT id FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?) AND bank<>?",old.id,d.bank).first()).c;
   const from=await q("SELECT b.name,CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0) AS cents FROM records b WHERE b.id=?",old.data.bank||'').first();
   if(from&&Number(from.cents)-Number(movedCents)<0)fail(400,`Moving this invoice's payments would take ${from.name} below zero. Record a deposit first.`);
  }
 }

 const id=old?.id||crypto.randomUUID();

 // Recheck ledger limits and account availability inside the write so concurrent transactions cannot use stale balances.

 let guard='1',args=[];

 if(kind==='payment'&&d.invoice){

  guard=`EXISTS (SELECT 1 FROM records i WHERE i.id=? AND i.kind='invoice' AND i.client=? AND i.version=? AND json_extract(i.data,'$.status') NOT IN ('Draft','Void') AND

   ROUND(json_extract(i.data,'$.amount')*100)>=?+(SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(p.data,'$.invoiceAmount'),json_extract(p.data,'$.amount'))*100)),0) FROM records p WHERE p.kind='payment' AND json_extract(p.data,'$.invoice')=i.id AND p.id<>?) AND json_extract(i.data,'$.bank')=? AND EXISTS (SELECT 1 FROM records b WHERE b.id=? AND b.kind='bank' AND json_extract(b.data,'$.status')='Active'))`;

  args=[d.invoice,client,paymentInvoice.version,Math.round(Number(d.invoiceAmount??d.amount)*100),id,d.bank,d.bank];

 }else if(kind==='expense'){

  guard=`EXISTS (SELECT 1 FROM records b WHERE b.id=? AND b.kind='bank' AND json_extract(b.data,'$.status')='Active' AND ?<=CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0))`;

  args=[d.bank,Math.round(d.amount*100)];
  if(old){guard=guard.replace('WHERE t.bank=b.id)',"WHERE t.bank=b.id AND NOT (t.source_kind='expense' AND t.source_id=?))");args.push(old.id)}
  // Clear message instead of the generic "changed" error when the bank cannot cover the expense.
  const fundsRow=await q("SELECT b.name,json_extract(b.data,'$.status') AS status,json_extract(b.data,'$.currency') AS currency,CAST(ROUND(COALESCE(json_extract(b.data,'$.amount'),0)*100) AS INTEGER)+COALESCE((SELECT SUM(CASE WHEN t.direction='credit' THEN t.amount_cents ELSE -t.amount_cents END) FROM finance_transactions t WHERE t.bank=b.id),0) AS cents FROM records b WHERE b.id=? AND b.kind='bank'",d.bank).first();
  if(!fundsRow)fail(400,'Choose a bank account for this expense.');
  if(fundsRow.status!=='Active')fail(400,'The selected bank account is closed. Choose an active account.');
  if(Math.round(d.amount*100)>Number(fundsRow.cents)&&!old)fail(400,`Not enough balance in ${fundsRow.name}. Available: ${String(fundsRow.currency||'PKR').toUpperCase()} ${(Number(fundsRow.cents)/100).toLocaleString('en')}. Record a deposit or choose another account.`);

 }else if(kind==='payment'){

  guard=`EXISTS (SELECT 1 FROM records b WHERE b.id=? AND b.kind='bank' AND json_extract(b.data,'$.status')='Active')`;

  args=[d.bank];

 }else if(old&&kind==='invoice'){

  guard=`(SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?)<=?`;


  args=[id,['Void','Draft'].includes(d.status)?0:Math.round(d.amount*100)];


 }


 const recordClient=kind==='payment'?client:spec[3].split(',').includes('client')?client:'';
 let invoiceWrite=null;
 if(kind==='payment'&&paymentInvoice){
  const paidCents=Number((await q("SELECT COALESCE(SUM(ROUND(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))*100)),0) AS cents FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?",paymentInvoice.id).first()).cents||0),fullyPaid=paidCents+Math.round(Number(d.invoiceAmount??d.amount)*100)>=Math.round(Number(paymentInvoice.data.amount)*100),invoiceTimeline=Array.isArray(paymentInvoice.data.timeline)?paymentInvoice.data.timeline:[];
  const nextInvoiceData={...paymentInvoice.data,status:'Pending',timeline:[...invoiceTimeline,{id:crypto.randomUUID(),event:fullyPaid?'paid':'payment-posted',label:fullyPaid?'Invoice paid':'Payment posted',actor:u.display_name||u.email,role:u.role,created:now}].slice(-100)};
  invoiceWrite=q("UPDATE records SET data=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND kind='payment')",JSON.stringify(nextInvoiceData),paymentInvoice.id,paymentInvoice.version,id);
 }

 if(old){

  const dataExpression=kind==='invoice'&&!old.data.number?`json_set(?,'$.number',${invoiceNumberExpression})`:'?';
  if(['payment','expense'].includes(kind)){
   const changes=[];
   if(Math.round(Number(old.data.amount||0)*100)!==Math.round(Number(d.amount||0)*100))changes.push(`Amount ${old.data.amount} → ${d.amount}`);
   if(String(old.data.bank||'')!==String(d.bank||''))changes.push('Bank account changed');
   if(String(old.data.date||'')!==String(d.date||''))changes.push(`Date ${old.data.date||'—'} → ${d.date}`);
   if(old.name!==name)changes.push('Description updated');
   for(const key of ['category','method','reference','client','campaign','vendor','recurring','notes'])if(String(old.data[key]??'')!==String(d[key]??''))changes.push(key[0].toUpperCase()+key.slice(1)+' updated');
   if(changes.length)d.edits=[...(Array.isArray(d.edits)?d.edits:[]),{id:crypto.randomUUID(),at:now,by:actor,changes}].slice(-50);
  }
  const recordUpdate=q('UPDATE records SET name=?,client=?,assignee=?,data='+dataExpression+',version=version+1 WHERE id=? AND version=? AND '+guard,name,recordClient,assignee,JSON.stringify(d),id,b.version??0,...args);
  if(['payment','expense'].includes(kind)){
   // Keep the bank ledger row in step with the edited record (same batch, so both change together).
   const ledgerUpdate=q(`UPDATE finance_transactions SET bank=(SELECT json_extract(r.data,'$.bank') FROM records r WHERE r.id=?),amount_cents=(SELECT CAST(ROUND(json_extract(r.data,'$.amount')*100) AS INTEGER) FROM records r WHERE r.id=?),transaction_date=(SELECT json_extract(r.data,'$.date') FROM records r WHERE r.id=?),reason=(SELECT CASE WHEN ?='expense' AND json_extract(r.data,'$.category') IS NOT NULL THEN json_extract(r.data,'$.category') || ' · ' || r.name ELSE r.name END FROM records r WHERE r.id=?) WHERE source_kind=? AND source_id=?`,id,id,id,kind,id,kind,id);
   const writes=[recordUpdate,ledgerUpdate];
   if(kind==='payment'&&paymentInvoice&&d.edits?.at(-1)?.at===now){const timeline=Array.isArray(paymentInvoice.data.timeline)?paymentInvoice.data.timeline:[];writes.push(q("UPDATE records SET data=json_set(data,'$.timeline',json(?)),version=version+1 WHERE id=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND version=?)",JSON.stringify([...timeline,{id:crypto.randomUUID(),event:'payment-edited',label:'Payment edited: '+d.edits.at(-1).changes.join(', '),actor,role:u.role,created:now}].slice(-100)),paymentInvoice.id,id,Number(b.version??0)+1))}
   await db.batch(writes);
   const saved=await read(id);
   if(!saved||saved.version!==Number(b.version??0)+1)fail(409,'Record or balance changed. Refresh and try again.');
  }else{
  const result=await recordUpdate.run();

  if(!result.meta.changes)fail(409,'Record or balance changed. Refresh and try again.');
  if(movedPayments.length)await db.batch([
   q("UPDATE records SET data=json_set(data,'$.bank',?),version=version+1 WHERE kind='payment' AND json_extract(data,'$.invoice')=?",d.bank,id),
   q("UPDATE finance_transactions SET bank=? WHERE source_kind='payment' AND source_id IN (SELECT id FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?)",d.bank,id)
  ]);
  }

 }else if(['payment','expense'].includes(kind)){

  const recordWrite=q('INSERT INTO records SELECT ?,?,?,?,?,?,1 WHERE '+guard,id,kind,name,recordClient,assignee,JSON.stringify(d),...args);

  const ledgerWrite=q(`INSERT INTO finance_transactions(id,bank,direction,amount_cents,reason,transaction_date,source_kind,source_id,created_at)

   SELECT ?,json_extract(r.data,'$.bank'),?,CAST(ROUND(json_extract(r.data,'$.amount')*100) AS INTEGER),CASE WHEN ?='expense' AND json_extract(r.data,'$.category') IS NOT NULL THEN json_extract(r.data,'$.category') || ' · ' || r.name ELSE r.name END,json_extract(r.data,'$.date'),?,r.id,? FROM records r WHERE r.id=? AND r.kind=?`,

   'record:'+kind+':'+id,kind==='payment'?'credit':'debit',kind,kind,Date.now(),id,kind);

  await db.batch(invoiceWrite?[recordWrite,ledgerWrite,invoiceWrite]:[recordWrite,ledgerWrite]);

  if(!await q('SELECT 1 FROM finance_transactions WHERE source_kind=? AND source_id=?',kind,id).first())fail(409,'Record or bank balance changed. Refresh and try again.');
 }else{


  const dataExpression=kind==='invoice'?`json_set(?,'$.number',${invoiceNumberExpression})`:'?';
  const result=await q('INSERT INTO records SELECT ?,?,?,?,?,'+dataExpression+',1 WHERE '+guard,id,kind,name,recordClient,assignee,JSON.stringify(d),...args).run();


  if(!result.meta.changes)fail(409,'Record or balance changed. Refresh and try again.');


 }


 if(kind==='task')for(const event of taskEvents)await q('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)',event.id,id,u.email,'system',event.text,event.created,'client').run();
 if(kind==='task'){
  const newcomers=coAssignees.filter(email=>!onTask(old||{},email));
  if(newcomers.length)await notify({recipients:newcomers,preference:'taskAssigned',eventKey:`task-co-assigned:${id}:${newcomers.join(',')}:${Number(old?.version||0)+1}`,subject:`Task assigned: ${name}`,text:`${name} has been assigned to you${assignee?' with '+publicName(assignee):''}${client?' for '+((await read(client))?.name||'a client'):''}.`});
 }
 if(kind==='task'&&assignee&&assignee!==old?.assignee&&!coAssigneesOf(old||{}).includes(assignee)){
  await notify({recipients:[assignee],preference:'taskAssigned',eventKey:`task-assigned:${id}:${assignee}:${Number(old?.version||0)+1}`,subject:`Task assigned: ${name}`,text:`${name} has been assigned to you${client?' for '+((await read(client))?.name||'a client'):''}.`});
 }

 return json({id});
 }catch(e){if(!e.status||e.status>=500)console.error('[Growiz CRM] API request failed.',e);return json({error:e.message&&e.status&&e.status<500?e.message:'Unable to process request.'},e.status||500)}


}
