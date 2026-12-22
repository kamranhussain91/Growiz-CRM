
import {types,workTypes,adminRoles,labels,isTeamRole,roleLabels,canSeeCampaigns,canManageCampaigns} from './fields.mjs?v=roles-4';
import {loadingMarkup} from './growiz-loading.mjs';
import {isThemeChoice} from './growiz-theme.mjs';
import {drawLegacySettings} from './growiz-settings.mjs';
import {COUNTRIES,TIMEZONES,DATE_FORMATS,CLIENT_CURRENCIES,countryByCode} from './locale-data.mjs?v=1';


const $=s=>document.querySelector(s),app=$('#app'),form=$('#form'),dialog=$('dialog');


const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const localDateKey=()=>{const date=new Date();return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`};

let clientFilter='';


let state,section='overview',financeTab='finance-overview',query='',filter='',campaignPlatform='',campaignView='grid',leadView='pipeline',leadCampaignFilter='';

const financeTabs=['finance-overview','invoice','payment','expense','bank','reports'];


const svgIcon = paths => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths+'</svg>';

const icons = {

  asset:svgIcon('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M3.5 10h17"/>'),

  overview:svgIcon('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="11" width="7" height="10" rx="1.5"/><rect x="3" y="14" width="8" height="7" rx="1.5"/>'),

  lead:svgIcon('<circle cx="11" cy="11" r="7"/><circle cx="11" cy="11" r="3"/><path d="m20 20-4-4"/>'),

  client:svgIcon('<path d="M3 21h18"/><path d="M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16"/><path d="M9 7h2m2 0h2M9 11h2m2 0h2M9 15h2m2 0h2"/>'),

  task:svgIcon('<path d="m9 11 2 2 4-4"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/><path d="M16 3v4m-2-2h4"/>'),

  campaign:svgIcon('<path d="m3 11 18-5-5 15-3-6-6-4z"/><path d="m13 15 8-9"/><path d="M7 16l-2 4"/>'),

  creative:svgIcon('<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m12 12 8-4.5M12 12v9m0-9L4 7.5"/><path d="m8 5.2 8 4.5"/>'),

  invoice:svgIcon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8m-8 4h8"/>'),

  payment:svgIcon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/>'),

  expense:svgIcon('<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v16H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M4 7h16m-3 5h3"/><circle cx="16" cy="12" r=".5"/>'),

  bank:svgIcon('<path d="m3 9 9-6 9 6M4 10h16M5 10v9m4-9v9m6-9v9m4-9v9M3 21h18"/>'),

  member:svgIcon('<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 8v6m-3-3h6"/>'),
  settings:svgIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.72 2.98-.09-.02a1.7 1.7 0 0 0-1.8.65l-.05.07h-3.45l-.03-.09a1.7 1.7 0 0 0-1.62-1.06l-.1.01-2.45 1.42-2.44-2.44 1.42-2.45a1.7 1.7 0 0 0-1.05-1.72L6 13.98v-3.45l.1-.03a1.7 1.7 0 0 0 1.05-1.72L5.73 6.33l2.44-2.44 2.45 1.42a1.7 1.7 0 0 0 1.72-1.05l.03-.1h3.45l.03.1a1.7 1.7 0 0 0 1.72 1.05l2.45-1.42 2.44 2.44-1.42 2.45a1.7 1.7 0 0 0 1.05 1.72l.1.03v3.45l-.1.03a1.7 1.7 0 0 0-1.05.99z"/>'),

};

icons.finance=icons.bank;

const roleIcons = {owner:svgIcon('<path d="m12 3 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z"/>'),admin:icons.member,team:svgIcon('<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>'),client:icons.client,finance:icons.bank};

const names={overview:'Overview',requests:'Requests',operations:'Operations',content:'Content Calendar','monthly-reports':'Reports',documents:'Documents',finance:'Finance',member:'People & Access',settings:'Settings','creatives-assets':'Creatives & Assets',leads:'Leads','lead-quality':'Lead Quality',...Object.fromEntries(Object.entries(types).map(([k,v])=>[k,v[0]]))};

const rows=k=>state.records.filter(r=>r.kind===k),find=id=>state.records.find(r=>r.id===id),admin=()=>adminRoles.includes(state.user.role);

const allowed=k=>(k!=='campaign'||canSeeCampaigns(state.user.role))&&allowedByRole(k);
const clientRoleNow=()=>state.user.role!=='client'?'':state.user.clientStaff?'sales':(state.user.clientRole||'owner');
const portalRoutes=['requests','content','monthly-reports','documents'];
const allowedByRole=k=>{const r=clientRoleNow();if(portalRoutes.includes(k))return admin()||(k==='content'&&isTeamRole(state.user.role))||(k==='documents'?r==='owner':['owner','manager','viewer'].includes(r));if(k==='automation')return admin()||isTeamRole(state.user.role);if(k==='operations')return admin();if(r==='accountant')return ['overview','client','preferences'].includes(k);return allowedByRoleBase(k)};
const allowedByRoleBase=k=>state.user.clientStaff?(k==='leads'||k==='preferences'):k==='overview'||k==='preferences'||(k==='leads'&&state.user.role==='client')||(k==='lead-quality'&&(admin()||['team','marketer'].includes(state.user.role)))||(k==='finance'||k==='member'||k==='lead'||k==='settings'?admin():k==='client'?admin()||isTeamRole(state.user.role)||state.user.role==='client':k==='creatives-assets'?admin()||isTeamRole(state.user.role)||state.user.role==='client':admin()||(isTeamRole(state.user.role)&&workTypes.includes(k))||(state.user.role==='client'&&workTypes.includes(k)));

const writable=k=>admin()||(k==='campaign'?canManageCampaigns(state.user.role):isTeamRole(state.user.role)&&['creative','asset'].includes(k));

const money=n=>'PKR '+Number(n).toLocaleString(undefined,{maximumFractionDigits:2});

const total=(a,key)=>a.reduce((s,r)=>s+Math.round(Number(r.data[key]||0)*100),0)/100;

const ledgerForBank=id=>(state.ledger||[]).filter(tx=>tx.bank===id);

const ledgerMovement=items=>items.reduce((sum,tx)=>sum+(tx.direction==='credit'?Number(tx.amount_cents):-Number(tx.amount_cents)),0)/100;

const balance=r=>r.kind==='bank'?Number(r.data.amount||0)+ledgerMovement(ledgerForBank(r.id)):Number(r.data.amount||0)-total(rows('payment').filter(x=>x.data.invoice===r.id),'amount');



function go(k){if(k==='creative'||k==='asset')k='creatives-assets';if(financeTabs.includes(k)){if(admin()){financeTab=k;window.GROWIZ_FINANCE_TAB=financeTab;k='finance'}else k='overview'}section=allowed(k)?k:'overview';query='';filter='';clientFilter='';if(location.hash.slice(1)!==section)location.hash=section;setMenu(false);draw()}

const reactShell=Boolean(app.closest('.crm-shell'));
let pendingLoad, activeProfile;
// Loading the workspace is read-only, so dropped connections and brief server hiccups are retried quietly.
async function fetchState(url){
 let lastError;
 for(const wait of [0,600,1800]){
  if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
  try{const res=await fetch(url,{cache:'no-store'});if(res.status<500||wait===1800)return res;lastError=Error('The workspace is busy. Retrying…')}
  catch(error){lastError=Error(navigator.onLine===false?'You are offline. Reconnect to the internet and the workspace will refresh.':'The connection dropped. Check your internet and retry.')}
 }
 throw lastError;
}
function load(){
 if(pendingLoad)return pendingLoad;
 if(!state&&!reactShell&&!document.body.classList.contains('locked')){
  app.setAttribute('aria-busy','true');
  app.innerHTML=loadingMarkup('workspace');
 }
 pendingLoad=(async()=>{
  try{
   const res=await fetchState('/api?route=crm'+(reactShell?'&scope=workspace':'')),data=await res.json().catch(()=>({error:'The server sent an unexpected reply. Retry in a moment.'}));
   if(data.passwordRequired){unlockScreen(data.email);return}
   if(res.status===401){location.replace('/login');return}
   if(!res.ok)throw Error(data.error||'Could not load your workspace.');
   state=data;
   if(activeProfile!==state.user.email){
    activeProfile=state.user.email;
    window.GROWIZ_SET_THEME?.(state.user.theme||'system');
   }
   section=location.hash.slice(1)||'overview';
   if(section==='creative'||section==='asset')section='creatives-assets';
   if(financeTabs.includes(section)){if(admin()){financeTab=section;window.GROWIZ_FINANCE_TAB=financeTab}section=admin()?'finance':'overview'}
   if(!allowed(section))section='overview';
   window.dispatchEvent(new CustomEvent('growiz:state',{detail:state}));
   draw();
  }catch(e){
   window.dispatchEvent(new CustomEvent('growiz:error',{detail:e.message}));
   app.setAttribute('aria-busy','false');
   if(!reactShell)app.innerHTML='<section class="hero"><div class="eyebrow">GROWIZ MEDIA / WORKSPACE</div><h1>Agency workspace</h1><p>'+esc(e.message)+'</p></section><a class="primary" href="/login">Sign in</a>';
  }
 })().finally(()=>{pendingLoad=undefined});
 return pendingLoad;
}



function unlockScreen(email){


 document.body.classList.add('locked');window.dispatchEvent(new CustomEvent('growiz:locked'));


 app.innerHTML='<div class="login-page unlock-page"><div class="login-shell unlock-shell"><img class="login-brand auth-mobile-logo" src="/growiz-logo-dark.png" alt="Growiz Media"><section class="login-card unlock-card"><h1>Sign in to your workspace</h1><p class="login-description">Use your password to continue.</p><form id="unlock" class="login-form"><div class="login-field"><label for="unlock-email">Work email</label><input id="unlock-email" type="email" value="'+esc(email)+'" readonly autocomplete="username"></div><div class="login-field"><label for="unlock-password">Password</label><input id="unlock-password" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required></div><p class="err" role="alert"></p><button class="primary login-submit">Sign in</button></form></section><p class="login-footer"><a href="/login">Use a different account</a></p></div></div>';


 $('#unlock').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget;try{await post({action:'unlock',password:f.elements.password.value});await load()}catch(error){f.querySelector('.err').textContent=error.message}};


}


function row(r){let detail=[r.clientName||find(r.client)?.name,r.data.platform,r.data.date,r.kind==='task'&&r.workerName].filter(Boolean).join(' \u00b7 ');if(r.kind==='bank')detail='Balance \u00b7 '+money(balance(r));if(r.kind==='invoice')detail=money(r.data.amount)+' \u00b7 Outstanding '+money(r.data.status==='Void'?0:balance(r));if(r.kind==='payment')detail=[money(r.data.amount),r.data.invoice?find(r.data.invoice)?.name:'Manual credit',find(r.data.bank)?.name,r.data.date].filter(Boolean).join(' \u00b7 ');if(r.kind==='expense')detail=[money(r.data.amount),r.data.category||'Expense',find(r.data.bank)?.name,r.data.date].filter(Boolean).join(' \u00b7 ');return '<button class="row" data-id="'+esc(r.id)+'"><span class="icon" aria-hidden="true">'+icons[r.kind]+'</span><span><strong>'+esc(r.name)+'</strong><small>'+esc(detail||types[r.kind][1])+'</small></span><span class="tag">'+esc(r.kind==='invoice'?invoiceStatus(r):r.data.status)+'</span></button>'}


function invoiceStatus(r){


 const outstanding=balance(r);if(['Void','Draft'].includes(r.data.status))return r.data.status;


 if(outstanding<=0)return 'Paid';if(r.data.status==='Payment reported'||r.data.paymentReports?.some(report=>report.status==='pending'))return 'Payment reported';


 if(outstanding<r.data.amount)return 'Partially paid';if(r.data.due&&r.data.due<localDateKey())return 'Overdue';return 'Pending'


}


const empty=t=>'<p class="empty">'+esc(t)+'</p>';





function campaignOverview(){

 const all=rows('campaign'),active=all.filter(r=>r.data.status==='Active'),spend=total(all,'spend'),budget=total(all,'budget'),impressions=total(all,'impressions'),clicks=total(all,'clicks'),leads=rows('lead');

 const clientNameFor=r=>r.clientName||find(r.client)?.name||'';

 const visible=all.filter(r=>(!filter||r.data.status===filter)&&(!campaignPlatform||r.data.platform===campaignPlatform)&&(r.name+' '+clientNameFor(r)+' '+(r.data.platform||'')).toLowerCase().includes(query.toLowerCase()));

 const linkedLeads=leads.filter(lead=>lead.data.campaign),leadCount=linkedLeads.length,averageCpl=leadCount?money(spend/leadCount):'—';

 const platforms=['Meta Ads','Instagram','Google Ads','LinkedIn','Email / WhatsApp','Other'];

 const byPlatform=platforms.map(platform=>({platform,results:total(all.filter(r=>r.data.platform===platform),'results'),spend:total(all.filter(r=>r.data.platform===platform),'spend')}));

 const maxResults=Math.max(1,...byPlatform.map(channel=>channel.results));

 const stat=(title,value,note)=>'<div class="metric"><small>'+title+'</small><strong class="tabular-nums">'+value+'</strong><em>'+note+'</em></div>';

 const cards=visible.map(r=>{

  const creative=rows('creative').find(item=>item.data.campaign===r.id),url=creative?.data.url||'',isVideo=/\.(mp4|webm|mov)(?:$|\?)/i.test(url);

  const clientName=clientNameFor(r),demoImage=window.GROWIZ_DEMO_MODE?({'Northstar Wellness':'/growiz/demo-campaign.png','Forma Living':'/growiz/demo-forma-living.png','Cove Coffee':'/growiz/demo-cove-coffee.png'}[clientName]||''):'';

  const objective=r.data.objective||(window.GROWIZ_DEMO_MODE?({'campaign-northstar':'Lead generation','campaign-forma':'Seasonal sales','campaign-cove':'Local brand awareness'}[r.id]||'Objective not set'):'Objective not set');

  const preview=url?(isVideo?'<video src="'+esc(url)+'" controls muted playsinline preload="none" aria-label="Video creative for '+esc(r.name)+'"></video>':'<img src="'+esc(url)+'" alt="Creative for '+esc(r.name)+'" loading="lazy">'):(demoImage?'<img src="'+esc(demoImage)+'" alt="Campaign creative for '+esc(r.name)+'" loading="lazy">':'<div class="creative-placeholder"><span>Creative not connected</span></div>');

  const leadRows=leads.filter(lead=>lead.data.campaign===r.id);

  return '<article class="campaign-card"><div class="campaign-media">'+preview+'</div><div class="campaign-card-body"><h3>'+esc(r.name)+'</h3><p class="campaign-objective">'+esc(objective)+'</p><div class="campaign-card-metrics"><div><small>Results</small><strong class="tabular-nums">'+Number(r.data.results||0).toLocaleString()+'</strong></div><div><small>Impressions</small><strong class="tabular-nums">'+Number(r.data.impressions||0).toLocaleString()+'</strong></div><div><small>Clicks</small><strong class="tabular-nums">'+Number(r.data.clicks||0).toLocaleString()+'</strong></div><div><small>Leads</small><strong class="tabular-nums">'+leadRows.length.toLocaleString()+'</strong></div><div><small>CPL</small><strong class="tabular-nums">'+(leadRows.length?money(Number(r.data.spend||0)/leadRows.length):'—')+'</strong></div></div><div class="campaign-card-footer"><button type="button" class="campaign-open" data-id="'+esc(r.id)+'">View details <span aria-hidden="true">↗</span></button></div></div></article>'

 }).join('');

 const statusPills=[['','All'],['Active','Active'],['Scheduled','Scheduled'],['Paused','Paused'],['Draft','Draft'],['Complete','Completed']].map(([value,labelText])=>'<button type="button" class="filter-pill '+(filter===value?'selected':'')+'" data-campaign-status="'+value+'" aria-pressed="'+(filter===value)+'">'+labelText+'</button>').join('');

 const platformOptions=opts([['','All platforms'],...platforms],campaignPlatform);

 return '<section class="campaign-overview" data-view="'+campaignView+'"><div class="metrics campaign-metrics">'+stat('Active campaigns',active.length,'Live across platforms')+stat('Spend vs. budget',money(spend)+' / '+(budget?money(budget):'—'),budget?Math.round(spend/budget*100)+'% of tracked budget':'Budget fields not set')+stat('Reach & clicks',impressions.toLocaleString()+' / '+clicks.toLocaleString(),'Impressions / clicks')+stat('CRM leads & avg. CPL',leadCount+' / '+averageCpl,'Attributed from linked leads')+'</div><section class="panel channel-panel"><div class="panel-heading"><div><p class="eyebrow">CHANNEL MIX</p><h2>Results by platform</h2></div><span class="panel-note">Recorded campaign totals</span></div><div class="channel-grid">'+byPlatform.map(channel=>'<div class="channel-row"><div class="channel-copy"><strong>'+channel.platform+'</strong><span>'+channel.results.toLocaleString()+' results <span aria-hidden="true">·</span> '+money(channel.spend)+'</span></div><div class="channel-track" role="img" aria-label="'+channel.platform+': '+channel.results+' reported results"><span style="width:'+Math.round(channel.results/maxResults*100)+'%"></span></div></div>').join('')+'</div></section><div class="campaign-controls"><div class="campaign-filter-pills" role="group" aria-label="Filter campaigns by status">'+statusPills+'</div><label class="campaign-platform-filter"><span class="sr-only">Filter by ad platform</span><select id="campaign-platform" aria-label="Filter by ad platform">'+platformOptions+'</select></label><div class="campaign-view-toggle" role="group" aria-label="Campaign view"><button type="button" data-campaign-view="grid" aria-pressed="'+(campaignView==='grid')+'">Grid</button><button type="button" data-campaign-view="list" aria-pressed="'+(campaignView==='list')+'">List</button></div></div><div class="campaign-section-heading"><div><p class="eyebrow">CAMPAIGN WORKSPACE</p><h2>Campaign previews</h2><p>Creative, objectives, and results in one place.</p></div><span class="campaign-count">'+visible.length+' '+(visible.length===1?'campaign':'campaigns')+'</span></div><div class="campaign-grid">'+(cards||'<section class="panel">'+empty('No campaigns match these filters.')+'</section>')+'</div></section>'

}

function financeLedgerPanel(){

 const entries=(state.ledger||[]).map(tx=>{

  const source=tx.sourceKind==='adjustment'?'Manual adjustment':tx.sourceKind==='payment'?'Payment received':'Expense recorded';

  const credit=tx.direction==='credit';

  return '<div class="finance-ledger-row"><div><strong>'+esc(tx.reason)+'</strong><small>'+esc(tx.bankName)+' · '+esc(tx.date)+' · '+source+'</small></div><span class="finance-ledger-direction '+(credit?'credit':'debit')+'">'+(credit?'Credit':'Debit')+'</span><strong class="finance-ledger-amount '+(credit?'credit':'debit')+'">'+(credit?'+':'−')+money(Number(tx.amount_cents)/100)+'</strong></div>';

 }).join('');

 return '<section class="panel finance-ledger-panel"><div class="panel-heading"><div><p class="eyebrow">TRANSACTION HISTORY</p><h3>Recent bank activity</h3></div><span class="panel-note">'+(state.ledger||[]).length+' ledger entries</span></div>'+(entries||empty('No bank activity yet.'))+'</section>';

}

function legacyFinanceDashboard(){

 const payments=rows('payment'),expenses=rows('expense'),invoices=rows('invoice').filter(r=>!['Draft','Void'].includes(invoiceStatus(r))),banks=rows('bank');

 const received=total(payments,'amount'),spent=total(expenses,'amount'),outstanding=invoices.reduce((sum,r)=>sum+Math.max(0,balance(r)),0),bankBalance=banks.reduce((sum,r)=>sum+balance(r),0),netCashFlow=ledgerMovement(state.ledger||[]);

 const tabLabels={'finance-overview':'Overview',invoice:'Invoices',payment:'Payments',expense:'Expenses',bank:'Bank accounts',reports:'Reports'};

 const descriptions={invoice:'Review invoices and record receipts against their receiving bank.',payment:'Track invoice payments and manual credits posted to bank accounts.',expense:'Record operating costs, payroll, and other debits by bank account.',bank:'Manage accounts and review every posted bank movement.'};

 const metrics=[

  ['Collected revenue',money(received),payments.length+' posted payment'+(payments.length===1?'':'s')],

  ['Expenses',money(spent),expenses.length+' recorded expense'+(expenses.length===1?'':'s')],

  ['Payments',payments.length.toLocaleString(),money(received)+' received'],

  ['Outstanding invoices',money(outstanding),invoices.filter(r=>balance(r)>0).length+' invoices due'],

  ['Bank balance',money(bankBalance),banks.length+' bank account'+(banks.length===1?'':'s')],

  ['Net cash flow',money(netCashFlow),'Credits less debits across all accounts']

 ].map(([title,value,note])=>'<div class="finance-stat"><span>'+esc(title)+'</span><strong>'+esc(value)+'</strong><small>'+esc(note)+'</small></div>').join('');

 const accountCards=banks.map(bank=>'<article class="finance-account-card"><div class="finance-account-top"><span class="finance-account-icon" aria-hidden="true">'+icons.bank+'</span><span class="tag '+(bank.data.status==='Active'?'':'muted-tag')+'">'+esc(bank.data.status||'Active')+'</span></div><strong>'+esc(bank.name)+'</strong><small>'+esc(bank.data.accountTitle||bank.data.accountNumber||'Bank account')+'</small><b>'+money(balance(bank))+'</b>'+(bank.data.status==='Active'?'<button type="button" class="finance-account-action" data-bank-entry="'+esc(bank.id)+'">Record bank entry</button>':'')+'</article>').join('')||'<p class="empty finance-accounts-empty">No bank accounts yet. Add one in Bank accounts to begin tracking balances.</p>';

 const tabs=financeTabs.map(key=>'<button type="button" role="tab" id="finance-tab-'+key+'" aria-controls="finance-panel" aria-selected="'+(financeTab===key)+'" tabindex="'+(financeTab===key?'0':'-1')+'" data-finance-tab="'+key+'">'+tabLabels[key]+'</button>').join('');

 const kind=financeTab,createLabel={invoice:'Add invoice',payment:'Record payment',expense:'Record expense',bank:'Add bank account'}[kind];

 const bindTabs=()=>{
  const group=app.querySelector('[role="tablist"]');
  const selectTab=key=>{financeTab=key;query='';filter='';draw();app.querySelector('[data-finance-tab="'+key+'"]')?.focus()};
  group.addEventListener('click',event=>{const button=event.target.closest('[data-finance-tab]');if(button)selectTab(button.dataset.financeTab)});
  group.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const current=financeTabs.indexOf(financeTab),next=event.key==='Home'?0:event.key==='End'?financeTabs.length-1:(current+(event.key==='ArrowRight'?1:-1)+financeTabs.length)%financeTabs.length;selectTab(financeTabs[next])});
 };
 if(kind==='finance-overview'||kind==='reports'){
  app.innerHTML='<div class="heading"><h1>Finance</h1></div><div class="finance-tabs" role="tablist" aria-label="Finance sections">'+tabs+'</div><section class="panel" id="finance-panel" role="tabpanel" aria-labelledby="finance-tab-'+kind+'"><h2>'+tabLabels[kind]+'</h2><div class="finance-stat-grid">'+metrics+'</div>'+(kind==='reports'?financeLedgerPanel():'<div class="finance-account-grid">'+accountCards+'</div>')+'</section>';
  bindTabs();return;
 }
 const options=kind==='invoice'?[...types[kind][2],'Partially paid','Paid']:types[kind][2];

 app.innerHTML='<section class="finance-intro"><div><p class="eyebrow">GROWIZ MEDIA / FINANCE</p><h1>Finance</h1><p>Invoices, account activity, and business cash flow in one place.</p></div><span class="finance-period">ALL-TIME LEDGER</span></section><div class="finance-tabs" role="tablist" aria-label="Finance sections">'+tabs+'</div><section class="finance-summary-card" aria-label="Finance overview"><div class="finance-summary-heading"><div><h2>Finance overview</h2><p>Live totals from invoices, posted payments, expenses, and bank accounts.</p></div><span>PKR</span></div><div class="finance-stat-grid">'+metrics+'</div></section><section class="finance-accounts" aria-label="Bank account balances"><div class="finance-accounts-heading"><div><h2>Bank balances</h2><p>Payments increase balances; expenses and salaries reduce the selected account.</p></div><span>'+banks.length+' account'+(banks.length===1?'':'s')+'</span></div><div class="finance-account-grid">'+accountCards+'</div></section><section class="finance-tab-panel" id="finance-panel" role="tabpanel" aria-labelledby="finance-tab-'+kind+'" tabindex="0"><div class="finance-section-heading"><div><p class="eyebrow">FINANCE / '+tabLabels[kind].toUpperCase()+'</p><h2>'+names[kind]+'</h2><p>'+descriptions[kind]+'</p></div><div class="finance-header-actions">'+(kind==='bank'?'<button type="button" class="secondary" id="bank-entry">Record bank entry</button>':'')+'<button type="button" class="primary" id="new"><span aria-hidden="true">+</span> '+createLabel+'</button></div></div><div class="tools"><label class="search-field"><span class="sr-only">Search records</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="search" type="search" placeholder="Search '+names[kind].toLowerCase()+'" aria-label="Search '+names[kind].toLowerCase()+'"></label><label class="filter-field"><span>Status</span><select id="filter" aria-label="Filter by status"><option value="">All statuses</option>'+opts(options,filter)+'</select></label></div><section class="panel records-panel finance-records" id="list"></section></section>';

 app.setAttribute('aria-busy','false');list();$('#search').value=query;$('#search').oninput=e=>{query=e.target.value;list()};$('#filter').onchange=e=>{filter=e.target.value;list()};$('#new').onclick=()=>editor(kind);

 if(kind==='bank'){$('#list').insertAdjacentHTML('afterend',financeLedgerPanel());$('#bank-entry').onclick=()=>bankEntryEditor()}

 bindTabs();

}



function drawLegacyShell(){
 const routes=['overview','lead','client','task','requests','campaign','creatives-assets','content','monthly-reports','documents','finance','operations','automation','member','preferences','settings','leads','lead-quality'];
 const nav=$('nav');
 const focused=document.activeElement?.dataset.go;
 if(!nav.children.length){
  nav.innerHTML=routes.filter(allowed).map(id=>'<button type="button" data-go="'+id+'">'+(icons[id]||icons.asset)+'<span>'+esc(names[id]||'Email preferences')+'</span></button>').join('');
  $('aside footer').innerHTML='<a href="'+(location.pathname==='/api'?'/api?route=logout':'/signout-with-chatgpt')+'">Sign out</a>';
 }
 for(const button of nav.querySelectorAll('[data-go]')){
  const current=button.dataset.go===section;
  button.classList.toggle('on',current);
  if(current)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
 }
 if(focused&&document.body.classList.contains('open'))nav.querySelector('[aria-current]')?.focus();
 $('#crumb').textContent=names[section]||'Email preferences';
 $('#identity').textContent=state.user.display_name||state.user.role;
 const theme=$('#legacy-theme'); theme.value=document.documentElement.dataset.themePreference||'system';
}

function draw(){
 document.body.classList.remove('locked');window.dispatchEvent(new CustomEvent('growiz:unlocked'));const k=section;app.classList.toggle('finance-view',k==='finance');window.dispatchEvent(new CustomEvent('growiz:route',{detail:k}));
 if(reactShell){app.replaceChildren();app.setAttribute('aria-busy','false');return}
 drawLegacyShell();
 app.setAttribute('aria-busy','false');
 if(k==='overview'){
  const sections=['client','task','campaign','creatives-assets','finance'].filter(allowed);
  app.innerHTML='<section class="hero"><div class="eyebrow">GROWIZ MEDIA / WORKSPACE</div><h1>Overview</h1><p>Welcome back, '+esc(state.user.display_name||state.user.role)+'.</p></section><div class="legacy-metrics">'+sections.map(id=>'<button type="button" class="secondary" data-go="'+id+'">'+esc(names[id])+'</button>').join('')+'</div><section class="panel"><h2>Recent tasks</h2>'+rows('task').slice(0,8).map(row).join('')+'</section>';
  return;
 }
 if(k==='creatives-assets'){
  const assets=state.records.filter(record=>['creative','asset'].includes(record.kind));
  app.innerHTML='<div class="heading"><h1>Creatives &amp; Assets</h1>'+(writable('asset')?'<button class="primary" type="button" id="new-asset">Add asset</button>':'')+'</div><section class="panel" id="legacy-assets"></section>';
  displayLegacyRows($('#legacy-assets'),assets.map(row),'No creatives or assets yet.');
  if($('#new-asset'))$('#new-asset').onclick=()=>editor('asset');
  return;
 }
 if(k==='preferences'){
  const prefs=state.notificationPreferences||{};
  app.innerHTML='<h1>Email notification preferences</h1><form class="panel" id="legacy-preferences">'+Object.entries(prefs).map(([key,enabled])=>'<label class="legacy-preference"><input type="checkbox" name="'+esc(key)+'" '+(enabled?'checked':'')+'> '+esc((key[0].toUpperCase()+key.slice(1)).replace(/[A-Z]/g,(char,index)=>(index?' ':'')+char.toLowerCase()))+'</label>').join('')+'<button type="submit" class="primary">Save preferences</button><p role="status"></p></form>';
  const preferences=$('#legacy-preferences');preferences.onsubmit=async event=>{event.preventDefault();try{const next=Object.fromEntries(Object.keys(prefs).map(key=>[key,preferences.elements[key].checked]));await post({action:'notificationPreferences',preferences:next});state.notificationPreferences=next;preferences.querySelector('p').textContent='Preferences saved.'}catch(error){preferences.querySelector('p').textContent=error.message}};
  return;
 }
 if(k==='settings'){void drawLegacySettings(app);return}
 if(k==='finance'){legacyFinanceDashboard();return}

 const campaignHeader=k==='campaign'?'<p class="section-description">Monitor delivery, channel efficiency, and linked creative assets.</p>':'';

 app.innerHTML=(k==='campaign'?campaignOverview():'')+'<div class="heading section-heading"><div><p class="eyebrow">WORKSPACE / '+esc(k==='member'?'ADMINISTRATION':types[k]?.[0].toUpperCase()||'')+'</p><h1>'+names[k]+'</h1>'+campaignHeader+'</div>'+(writable(k)?'<button type="button" class="primary" id="new"><span aria-hidden="true">+</span> '+(k==='member'?'Grant access':'Add '+types[k][1].toLowerCase())+'</button>':'')+'</div><div class="tools"><label class="search-field"><span class="sr-only">Search records</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="search" type="search" placeholder="Search '+(k==='member'?'people':names[k].toLowerCase())+'" aria-label="Search records"></label>'+(types[k]?'<label class="filter-field"><span>Status</span><select id="filter" aria-label="Filter by status"><option value="">All statuses</option>'+opts(k==='invoice'?[...types[k][2],'Partially paid','Paid']:types[k][2],filter)+'</select></label>':'')+'</div><section class="panel records-panel" id="list"></section>';

 if(['campaign','task'].includes(k)&&state.user.role!=='client'){

  const clientLabel=document.createElement('label');clientLabel.className='filter-field';clientLabel.innerHTML='<span>Client</span>';clientLabel.insertAdjacentHTML('beforeend',select('clientFilter',clientFilter,clientOptions(k)));app.querySelector('.tools').append(clientLabel);

  clientLabel.querySelector('select').onchange=e=>{clientFilter=e.target.value;list()};

 }

 app.setAttribute('aria-busy','false');list();$('#search').value=query;$('#search').oninput=e=>{query=e.target.value;list()};if($('#filter'))$('#filter').onchange=e=>{filter=e.target.value;list()};if($('#campaign-platform'))$('#campaign-platform').onchange=e=>{campaignPlatform=e.target.value;draw()};if($('#new'))$('#new').onclick=()=>k==='member'?member():editor(k)

}

function clientOptions(k){


 const clients=new Map();for(const r of rows('client'))clients.set(r.id,r.name);for(const r of rows(k))if(r.client)clients.set(r.client,r.clientName||clients.get(r.client)||'Client');


 return [['','All clients'],...Array.from(clients).sort((a,b)=>a[1].localeCompare(b[1]))];


}


function displayLegacyRows(container,items,emptyLabel){
 const pageSize=24;
 let end=0;
 const entries=document.createElement('div');
 const more=document.createElement('button');more.type='button';more.className='secondary';more.textContent='Show more';
 const append=()=>{entries.insertAdjacentHTML('beforeend',items.slice(end,end+pageSize).join(''));end+=pageSize;more.hidden=end>=items.length};
 container.replaceChildren(entries,more);
 if(items.length){append();more.onclick=append}else{entries.innerHTML=empty(emptyLabel);more.hidden=true}
}

function list(){const k=section==='finance'?financeTab:section,s=query.toLowerCase();if(k==='member'){$('#list').innerHTML=state.members.filter(m=>m.email.includes(s)).map(m=>{const count=(state.assignments||[]).filter(a=>a.member_email===m.email).length;return '<button class="row person" data-email="'+esc(m.email)+'"><span class="icon" aria-hidden="true">'+(roleIcons[m.role]||icons.member)+'</span><span class="person-name"><strong>'+esc(m.email)+'</strong><small>'+esc(m.role)+(isTeamRole(m.role)?' · '+count+' assigned client'+(count===1?'':'s'):'')+'</small></span><span class="access-state '+(m.active?'enabled':'disabled')+'">'+(m.active?'Enabled':'Disabled')+'</span></button>'}).join('')||empty('No matching people.');return}const matches=rows(k).filter(r=>(!clientFilter||r.client===clientFilter)&&(r.name+' '+(r.clientName||find(r.client)?.name||'')).toLowerCase().includes(s)&&(!filter||(k==='invoice'?invoiceStatus(r):r.data.status)===filter));


 if(k==='task'&&state.user.role!=='client'){


  const grouped=new Map();for(const r of matches){if(!grouped.has(r.client))grouped.set(r.client,[]);grouped.get(r.client).push(r)}


  $('#list').innerHTML=Array.from(grouped.values(),group=>'<section class="task-group"><h2>'+esc(group[0].clientName||'Client')+'</h2>'+group.map(row).join('')+'</section>').join('')||empty('No matching tasks.');


 }else displayLegacyRows($('#list'),matches.map(row),'No matching '+names[k].toLowerCase()+'.')


}





const opts=(values,current)=>values.map(v=>{const [id,name]=Array.isArray(v)?v:[v,v];return '<option value="'+esc(id)+'" '+(id===current?'selected':'')+'>'+esc(name)+'</option>'}).join('');


const select=(k,v,values,req=false)=>'<select name="'+k+'" '+(req?'required':'')+'>'+opts(values,v)+'</select>';

const label=(name,html,wide=false)=>'<label class="'+(wide?'wide':'')+'">'+esc(name)+html+'</label>';

function field(k,r){

 const v=r?.data[k]??r?.[k]??'';let h;

 if(k==='client')h=select(k,v,[['','Select client'],...rows('client').map(a=>[a.id,a.name])],true);

 else if(k==='bank'){const accounts=rows('bank').filter(a=>a.data.status==='Active'||a.id===v);h=select(k,v,[['','Select an active bank account'],...accounts.map(a=>[a.id,a.name])],true)}

 else if(k==='invoice'){const invoices=rows('invoice').filter(a=>a.id===v||(!['Draft','Void'].includes(a.data.status)&&balance(a)>0));h=select(k,v,[['','Manual credit — no invoice'],...invoices.map(a=>[a.id,a.name+' · '+money(Math.max(0,balance(a)))])])}

 else if(k==='category')h=select(k,v||'Other',['Salary','Payroll','Contractor','Software','Marketing','Operations','Travel','Other']);

 else if(k==='campaign')h=select(k,v,[['','None'],...rows('campaign').map(a=>[a.id,a.name])]);

 else if(k==='task')h=select(k,v,[['','None'],...rows('task').filter(a=>!r?.client||a.client===r.client).map(a=>[a.id,a.name])]);

 else if(k==='assignee')h=select(k,v,[['',r?.kind==='task'?'Unassigned (admins only)':r?.kind==='lead'?'No owner':'Unassigned'],...state.members.filter(m=>m.active&&(r?.kind==='lead'?adminRoles.includes(m.role):isTeamRole(m.role)||adminRoles.includes(m.role))).map(m=>[m.email,(m.display_name||m.email)+(adminRoles.includes(m.role)?' ('+(roleLabels[m.role]||m.role)+')':'')])]);

 else if(k==='currency')h=select(k,v||'PKR',['PKR','USD','GBP','AUD']);

 else if(k==='country'&&r?.kind==='client')h=select(k,v,[['','Not set'],...COUNTRIES.map(c=>[c.code,c.name])]);

 else if(k==='timezone'&&r?.kind==='client')h=select(k,v,[['','Workspace default (Pakistan time)'],...TIMEZONES.map(z=>[z.id,z.label])]);

 else if(k==='billingCurrency')h=select(k,v||'PKR',CLIENT_CURRENCIES);

 else if(k==='dateFormat')h=select(k,v||'DD/MM/YYYY',DATE_FORMATS.map(f=>[f.id,f.label]));

 else if(k==='accountType')h=select(k,v||'Bank account',['Bank account','Payoneer','Wise']);

 else if(k==='priority')h=select(k,v,[['','Normal'],'Low','Medium','High','Urgent']);

 else if(k==='type')h=select(k,v,['Creative','Campaign','Reporting','Strategy','Client approval','Other']);

 else if(k==='platform')h=select(k,v,['Meta Ads','Instagram','Google Ads','LinkedIn','Email / WhatsApp','Other']);

 else if(k==='budgetType')h=select(k,v,['Daily','Lifetime']);

 else if(k==='objective')h=select(k,v,['Lead generation','Sales','Traffic','Awareness']);

 else if(k==='cta')h=select(k,v,['Learn More','Get Quote','Sign Up','Shop Now','Book Now']);

 else if(['notes','social','audience','adCopy'].includes(k))h='<textarea name="'+k+'" '+(['audience','adCopy'].includes(k)?'rows="3"':'')+'>'+esc(v)+'</textarea>';

 else{const num=['amount','spend','impressions','clicks','results','budget','discount','taxRate','value','monthlyFee','cplTarget'].includes(k),date=['date','startDate','endDate','dueDate','completedOn','followUp'].includes(k),url=['website','instagram','facebook','linkedin','tiktok','url','displayUrl','destinationUrl','utmUrl','paymentUrl'].includes(k),whole=['impressions','clicks','results'].includes(k);h='<input name="'+k+'" type="'+(num?'number':url?'url':k==='phone'?'tel':date?'date':k==='email'?'email':'text')+'" '+(num?'min="0" '+(k==='taxRate'?'max="100" ':'')+'step="'+(whole?'1':'0.01')+'"':'')+' '+(k==='amount'?'required':'')+' value="'+esc(v)+'">'}

 if(r?.kind==='client'&&['website','instagram','facebook','linkedin','tiktok'].includes(k))h=h.replace('type="url"','type="text" inputmode="url" autocomplete="url"');
 return label(k==='amount'&&r?.kind==='bank'?'Opening balance (PKR)':labels[k]||k,h,['notes','url','social','audience','adCopy'].includes(k))

}

function openForm(title,body,buttons,onSave){form.innerHTML='<div class="line"><h2 id="dialog-title">'+esc(title)+'</h2><button type="button" data-close aria-label="Close">&times;</button></div>'+body+'<div class="err" role="alert"></div><div class="line">'+buttons+'</div>';dialog.showModal();form.onsubmit=async e=>{e.preventDefault();if(!onSave)return;const btn=e.submitter;if(btn)btn.disabled=true;try{await onSave(Object.fromEntries(new FormData(form)));dialog.close();await load()}catch(e){form.querySelector('.err').textContent=e.message}finally{if(btn)btn.disabled=false}}}


async function post(data){const r=await fetch('/api?route=crm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const d=await r.json();if(!r.ok){const error=Error(d.error||'The change could not be saved.');error.status=r.status;throw error}return d}


function editor(k,r,defaultClientId=''){if(k==='invoice'){invoiceEditor(r);return}if(['payment','expense'].includes(k)){financeRecordEditor(k,r||(k==='expense'&&defaultClientId?{kind:k,data:{client:defaultClientId}}:undefined));return}const initialRecord=r||(defaultClientId?{kind:k,name:'',client:defaultClientId,assignee:'',data:{status:types[k]?.[2]?.[0]||'',client:defaultClientId}}:null);const teamDelivery=isTeamRole(state.user.role)&&(k==='campaign'?canManageCampaigns(state.user.role):['creative','asset'].includes(k)),spec=types[k],full=writable(k)||teamDelivery,limited=!!r&&((isTeamRole(state.user.role)&&k==='task')||(state.user.role==='client'&&k==='task'));const info=r?spec[3].split(',').filter(key=>!(isTeamRole(state.user.role)&&k==='task'&&['date','notes'].includes(key))&&r.data[key]!==undefined&&r.data[key]!=='').map(key=>'<p><strong>'+esc(labels[key])+'</strong><br>'+(['url','website','instagram','facebook','linkedin','tiktok'].includes(key)&&/^https?:\/\//i.test(r.data[key])?'<a target="_blank" rel="noopener noreferrer" href="'+esc(r.data[key])+'">'+esc(r.data[key])+'</a>':esc(find(r.data[key])?.name??r.data[key]))+'</p>').join(''):'';


const status=label('Status',select('status',r?.data.status,limited&&k==='creative'&&state.user.role==='client'?['Approved','Changes requested']:spec[2]));


openForm(r?r.name:'Add '+spec[1].toLowerCase(),full?'<div class="fields">'+label('Name','<input required maxlength="180" name="name" value="'+esc(r?.name)+'">',true)+status+spec[3].split(',').filter(key=>!teamDelivery||!(r&&key==='client')).map(key=>field(key,initialRecord||{kind:k,data:{}})).join('')+'</div>':(r?.clientName?'<p class="muted">'+esc(r.clientName)+'</p>':'')+info+(r&&k==='task'&&isTeamRole(state.user.role)?field('date',r)+field('notes',r):'')+(limited?status:'<span class="tag">'+esc(r.data.status)+'</span>'),(r?.kind==='lead'&&full?'<button type="button" id="convert" class="secondary">Convert to client</button>':'')+(full||limited?'<button class="primary">Save changes</button>':''),v=>post({id:r?.id,version:r?.version,kind:k,name:v.name,client:v.client,assignee:v.assignee,data:teamDelivery&&r?{...r.data,...v}:v}));


if(k==='task'&&r){if(r.workerName)form.querySelector('.line').insertAdjacentHTML('afterend','<p class="muted">Assigned to '+esc(r.workerName)+'</p>');taskConversation(r)}


if(full&&r?.data.url?.startsWith('https://'))form.querySelector('.line:last-child').insertAdjacentHTML('afterbegin','<a target="_blank" rel="noopener noreferrer" href="'+esc(r.data.url)+'">Open asset</a>');


if(k==='client'&&form.elements.country){const country=form.elements.country;country.onchange=()=>{const c=countryByCode(country.value);if(!c)return;if(form.elements.timezone)form.elements.timezone.value=c.timezone;if(form.elements.billingCurrency)form.elements.billingCurrency.value=c.currency;if(form.elements.dateFormat)form.elements.dateFormat.value=c.dateFormat}}

if($('#convert'))$('#convert').onclick=async()=>{try{await post({action:'convert',id:r.id});dialog.close();location.hash='client';await load()}catch(e){form.querySelector('.err').textContent=e.message}};


const c=form.elements.client;if(c){if(r)c.disabled=true;const sync=()=>{for(const key of ['campaign','invoice','task']){const el=form.elements[key];if(!el)continue;const value=el.value;el.innerHTML=opts([['','None'],...rows(key).filter(x=>x.client===c.value).map(x=>[x.id,x.name])],value)}};c.onchange=sync;sync();if(r){const hidden=document.createElement('input');hidden.type='hidden';hidden.name='client';hidden.value=r.client;form.append(hidden)}}}


function financeRecordEditor(kind,r){

 const isPayment=kind==='payment',d=r?.data||{},date=d.date||localDateKey(),linkedInvoice=d.invoice?find(d.invoice):null;

 const accounts=rows('bank').filter(account=>account.data.status==='Active'||account.id===d.bank||account.id===linkedInvoice?.data.bank);

 const bankOptions=[['','Select active bank account'],...accounts.map(account=>[account.id,account.name+(account.data.status==='Active'?'':' · Closed')])];

 const accountId=d.bank||linkedInvoice?.data.bank||accounts[0]?.id||'';

 const invoiceInput=isPayment?field('invoice',{kind:'payment',data:d}).replace('<select name="invoice"','<select id="finance-invoice" name="invoice"'):'';

 const categoryInput=!isPayment?field('category',{kind:'expense',data:{category:d.category||'Other'}}):'';

 const accountField='<label class="wide">'+(isPayment?'Credit to bank account':'Debit from bank account')+'<select id="finance-bank-choice" name="bank-choice" required>'+opts(bankOptions,accountId)+'</select><input id="finance-bank" type="hidden" name="bank" value="'+esc(accountId)+'"><small id="finance-bank-help" class="finance-field-help">'+(isPayment?'Choose the account receiving this payment.':'This account will be debited for the expense.')+'</small></label>';

 const clientInput=!isPayment?field('client',{kind:'expense',data:{client:d.client||''}}):'';

 const campaignInput=!isPayment?field('campaign',{kind:'expense',data:{campaign:d.campaign||''}}):'';

 const methodInput=isPayment?label('Payment method',select('method',d.method||'Bank transfer',['Bank transfer','Card','JazzCash / Easypaisa','Cash']))+label('Transaction reference','<input name="reference" maxlength="160" value="'+esc(d.reference||'')+'" placeholder="Bank reference or receipt number">'):'';

 const recurringInput=!isPayment?'<label class="wide finance-recurring-field"><input type="checkbox" name="recurring" '+(d.recurring==='true'?'checked':'')+'><span>Recurring monthly expense</span></label>':'';

 const attachmentInput='<label class="wide">'+(isPayment?'Proof attachment':'Receipt upload')+'<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain"><small class="finance-field-help">Optional private upload · PDF, image, or text up to 50 MB.</small></label>';

 const body='<div class="fields"><input type="hidden" name="status" value="'+(isPayment?'Received':'Recorded')+'">'+label(isPayment?'Payment reason or reference':'Vendor / expense','<input required maxlength="180" name="name" value="'+esc(r?.name||d.vendor||'')+'" placeholder="'+(isPayment?'e.g. Client payment or manual credit':'e.g. December salary')+'">',true)+invoiceInput+categoryInput+clientInput+campaignInput+accountField+methodInput+label('Date','<input required name="date" type="date" value="'+esc(date)+'">')+label('Amount','<span id="finance-amount-currency">('+esc(d.currency||find(accountId)?.data.currency||'PKR')+')</span><input required name="amount" type="number" min="0.01" step="0.01" value="'+esc(d.amount??'')+'">')+recurringInput+attachmentInput+label('Notes / purpose','<textarea name="notes" rows="3" maxlength="4000">'+esc(d.notes||'')+'</textarea>',true)+'</div>';

 let createdRecordId='';

 openForm(r?(isPayment?'Payment details':'Edit expense'):(isPayment?'Record payment or credit':'Record expense or salary'),body,'<button class="primary">'+(r?'Save changes':isPayment?'Record payment':'Record expense')+'</button>',async v=>{
  const file=form.elements.receipt?.files?.[0];
  const saved=createdRecordId?{id:createdRecordId}:await post({id:r?.id,version:r?.version,kind,name:v.name,client:isPayment?undefined:(v.client||''),data:{status:isPayment?'Received':'Recorded',...(isPayment?{invoice:v.invoice||'',method:v.method,reference:v.reference}:{vendor:v.name,category:v.category,client:v.client||'',campaign:v.campaign||'',recurring:form.elements.recurring?.checked?'true':'false'}),bank:v.bank,date:v.date,amount:v.amount,currency:linkedInvoice?.data.currency||find(v.bank)?.data.currency||'PKR',notes:v.notes}});
  if(!createdRecordId)createdRecordId=saved.id||'';
  if(file&&saved.id){if(!window.GROWIZ_UPLOAD_FILE)throw Error('File storage is unavailable. Refresh the workspace and try again.');await window.GROWIZ_UPLOAD_FILE(file,{target:'record',recordId:saved.id,kind,visibility:'internal',purpose:isPayment?'payment-proof':'receipt'})}
  return saved
 });

 const bankChoice=form.elements['bank-choice'],bankValue=form.elements.bank,invoiceChoice=form.elements.invoice,bankHelp=$('#finance-bank-help'),amountCurrency=$('#finance-amount-currency');

 const syncAmountCurrency=()=>{const invoice=invoiceChoice?find(invoiceChoice.value):null,account=find(bankValue.value);if(amountCurrency)amountCurrency.textContent='('+(invoice?.data.currency||account?.data.currency||'PKR')+')'};

 bankChoice.onchange=()=>{bankValue.value=bankChoice.value;syncAmountCurrency()};

 if(isPayment&&invoiceChoice){

  const syncInvoiceBank=()=>{const invoice=find(invoiceChoice.value);if(!invoice){bankChoice.disabled=false;bankValue.value=bankChoice.value;bankHelp.textContent='Choose the account receiving this payment.';syncAmountCurrency();return}const receivingBank=find(invoice.data.bank||'');bankChoice.value=receivingBank?.id||'';bankValue.value=receivingBank?.id||'';bankChoice.disabled=true;bankHelp.textContent=receivingBank?.data.status==='Active'?'This invoice payment will be credited to '+receivingBank.name+'.':'This invoice needs an active receiving bank before a payment can be recorded.';syncAmountCurrency()};

  invoiceChoice.onchange=syncInvoiceBank;syncInvoiceBank();

 }

}

function bankEntryEditor(bankId=''){

 const accounts=rows('bank').filter(account=>account.data.status==='Active');

 if(!accounts.length){openForm('No active bank accounts','<p>Create an active bank account before recording a transaction.</p>','',null);return}

 const today=localDateKey(),selected=accounts.some(account=>account.id===bankId)?bankId:accounts[0].id;

 const body='<div class="fields">'+label('Entry type',select('direction','credit',[['credit','Credit · add funds'],['debit','Debit · deduct funds']],true))+label('Bank account',select('bank',selected,accounts.map(account=>[account.id,account.name]),true).replace('<select name="bank"','<select id="finance-entry-bank" name="bank"'))+label('Date','<input required name="date" type="date" value="'+today+'">')+label('Amount','<span id="finance-entry-currency">('+(accounts.find(account=>account.id===selected)?.data.currency||'PKR')+')</span><input required name="amount" type="number" min="0.01" step="0.01" inputmode="decimal">')+label('Reason / purpose','<textarea required name="reason" maxlength="500" rows="3" placeholder="What is this bank entry for?"></textarea>',true)+'</div><p class="finance-form-note">Debits are checked against the selected account&apos;s available balance. Posted entries remain in the bank ledger.</p>';

 openForm('Record bank entry',body,'<button class="primary">Post entry</button>',values=>post({action:'bankEntry',direction:values.direction,bank:values.bank,date:values.date,amount:Number(values.amount),reason:values.reason}));

 form.elements.bank.onchange=()=>{const account=accounts.find(item=>item.id===form.elements.bank.value);$('#finance-entry-currency').textContent='('+(account?.data.currency||'PKR')+')'};

}

function taskConversation(task){



 const thread=document.createElement('section');thread.className='thread';


 thread.innerHTML='<h3>Task conversation</h3><div class="messages" aria-live="polite">'+loadingMarkup('thread')+'</div><label>Message<textarea maxlength="4000" placeholder="Add instructions or an update"></textarea></label><div class="line"><small class="muted">Shared with the client and assigned team.</small><button type="button" class="secondary">Send message</button></div><p class="err" role="alert"></p>';


 form.append(thread);


 const list=thread.querySelector('.messages'),draft=thread.querySelector('textarea'),send=thread.querySelector('button'),error=thread.querySelector('.err');


 let pending=null,latest=0;


 async function refresh(){


  const seq=++latest;


  try{const res=await fetch('/api?route=crm&task='+encodeURIComponent(task.id)),data=await res.json();


   if(!res.ok)throw Error(data.error||'Could not load this conversation.');


   if(!thread.isConnected||seq!==latest)return;


   const bottom=list.scrollHeight-list.scrollTop-list.clientHeight<30;


   list.innerHTML=data.messages.map(m=>'<div class="message"><div><strong>'+esc(m.author)+'</strong> <span class="muted">'+esc(m.role)+'</span></div><time>'+esc(new Date(m.created).toLocaleString())+'</time><p>'+esc(m.body)+'</p></div>').join('')||'<p class="muted">No messages yet.</p>';


   if(bottom)list.scrollTop=list.scrollHeight;


  }catch(e){if(seq===latest)list.textContent=e.message}


 }


 send.onclick=async()=>{const text=draft.value.trim();if(!text){draft.focus();return}if(!pending||pending.text!==text)pending={text,id:crypto.randomUUID()};send.disabled=true;error.textContent='';


  try{await post({action:'message',id:task.id,messageId:pending.id,text});if(draft.value.trim()===text)draft.value='';pending=null;await refresh()}catch(e){error.textContent=e.message}finally{send.disabled=false}


 };


 refresh();const timer=setInterval(()=>{if(!document.hidden)refresh()},15000);dialog.addEventListener('close',()=>clearInterval(timer),{once:true});


}


function generatePassword(){


 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';


 let value='';while(!/[0-9]/.test(value)){value=Array.from(crypto.getRandomValues(new Uint8Array(20)),n=>alphabet[n%alphabet.length]).join('')}return value


}


function member(m){if(m?.role==='owner'||(m?.role==='admin'&&state.user.role!=='owner')){openForm(m.role==='owner'?'Workspace owner':'Workspace administrator','<p class="profile">'+esc(m.email)+'</p>','',null);return}const selectedClients=new Set((state.assignments||[]).filter(a=>a.member_email===m?.email).map(a=>a.client_id));const assignmentOptions=rows('client').map(client=>'<label class="member-client-option"><input type="checkbox" name="assignedClient" value="'+esc(client.id)+'" '+(selectedClients.has(client.id)?'checked':'')+'><span>'+esc(client.name)+'</span></label>').join('');openForm(m?'Manage access':'Grant access',label('Sign-in email','<input name="email" type="email" required '+(m?'readonly':'')+' value="'+esc(m?.email)+'">')+label('Display name','<input name="display_name" maxlength="100" autocomplete="off" value="'+esc(m?.display_name)+'">')+label('Role',select('role',m?.role||'team',state.user.role==='owner'?[['team','Team member'],['marketer','Marketer'],['designer','Designer'],['video_editor','Video editor'],['client','Client'],['admin','Admin']]:[['team','Team member'],['marketer','Marketer'],['designer','Designer'],['video_editor','Video editor'],['client','Client']]))+label('Client workspace',select('client',m?.client,[['','Select client'],...rows('client').map(r=>[r.id,r.name])]))+'<fieldset class="wide member-client-assignment" id="member-client-assignment"><legend>Assigned clients</legend><div class="member-client-options">'+(assignmentOptions||'<span class="muted">Add a client record to assign access.</span>')+'</div><small class="muted">Team members can access all delivery records and files for each selected client.</small></fieldset>'+label('Account access',select('active',m&&!m.active?'Disabled':'Enabled',['Enabled','Disabled']))+


 label(m?'New CRM password (optional)':'CRM password','<input type="text" name="password" minlength="8" maxlength="256" pattern=".*[0-9].*" autocomplete="off" spellcheck="false" '+(m?'':'required')+' aria-describedby="password-help">')+


 '<div class="password-actions"><button type="button" id="generate" class="secondary">Generate password</button><button type="button" id="copy-password" class="secondary">Copy</button></div><small id="password-help" class="muted">At least 8 characters and a number. Share privately. '+(state.passwordMode==='hosted'?'Hosted users also need Site access and sign in with this email first.':'Use this password to sign in with the email above.')+'</small>','<button class="primary">Save access</button>',v=>post({...v,clients:isTeamRole(v.role)?Array.from(form.querySelectorAll('input[name="assignedClient"]:checked'),input=>input.value):[],password:v.password||undefined,active:v.active==='Enabled',action:'member'}));


 const pw=form.elements.password;if(!m)pw.value=generatePassword();


 $('#generate').onclick=()=>{pw.value=generatePassword();pw.select()};


 $('#copy-password').onclick=async e=>{const btn=e.currentTarget;try{if(!pw.value)return;await navigator.clipboard.writeText(pw.value);btn.textContent='Copied'}catch{pw.select()}};


 const sync=()=>{const showClient=form.elements.role.value==='client',showTeam=isTeamRole(form.elements.role.value);form.elements.client.closest('label').hidden=!showClient;form.elements.client.required=showClient;$('#member-client-assignment').hidden=!showTeam};form.elements.role.onchange=sync;sync()}


document.addEventListener('click',e=>{const a=e.target.closest('button');if(!a)return;if(a.hasAttribute('data-close'))dialog.close();if(a.dataset.go)go(a.dataset.go);if(a.dataset.campaignStatus!==undefined){filter=a.dataset.campaignStatus;draw()}if(a.dataset.campaignView){campaignView=a.dataset.campaignView;draw()}if(a.dataset.bankEntry!==undefined){bankEntryEditor(a.dataset.bankEntry);return}if(a.dataset.id){const r=find(a.dataset.id);editor(r.kind,r)}if(a.dataset.email)member(state.members.find(m=>m.email===a.dataset.email))});function setMenu(open){document.body.classList.toggle('open',open);$('#menu')?.setAttribute('aria-expanded',String(open));window.dispatchEvent(new CustomEvent('growiz:menu',{detail:open}))}

document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.body.classList.contains('open')){setMenu(false);$('#menu')?.focus()}});

window.GROWIZ_NAVIGATE=go;
window.GROWIZ_CREATE_RECORD=(kind,clientId='')=>{if(!writable(kind))return;if(kind==='invoice'){if(!reactShell){invoiceEditor(clientId?{data:{client:clientId}}:undefined);return}if(window.GROWIZ_FINANCE_NEW_INVOICE)window.GROWIZ_FINANCE_NEW_INVOICE(clientId);else window.GROWIZ_FINANCE_PENDING_CLIENT=clientId;go('finance');return}editor(kind,undefined,clientId)};
window.GROWIZ_EDIT_RECORD=id=>{const record=find(id);if(record)editor(record.kind,record)};
window.GROWIZ_FINANCE_CREATE_PAYMENT=invoiceId=>{const invoice=find(invoiceId);if(!invoice||invoice.kind!=='invoice')return;const remaining=Math.max(0,Number(invoice.data.amount||0)-total(rows('payment').filter(payment=>payment.data.invoice===invoice.id),'amount'));editor('payment',{data:{invoice:invoice.id,bank:invoice.data.bank,date:localDateKey(),amount:remaining,currency:invoice.data.currency||'PKR',method:'Bank transfer'}})};
window.GROWIZ_REFRESH=load;
window.GROWIZ_CONFIRM_PAYMENT_REPORT=async(invoiceId,reportId)=>{const invoice=find(invoiceId);if(!invoice||invoice.kind!=='invoice')throw Error('Invoice unavailable.');try{await post({action:'confirmPaymentReport',id:invoice.id,version:invoice.version,reportId});await load()}catch(e){if(e.status===409)await load().catch(()=>{});throw e}};
if(!reactShell){
 const menu=$('#menu'),theme=$('#legacy-theme');
 menu.onclick=()=>{const open=!document.body.classList.contains('open');setMenu(open);if(open)$('nav button')?.focus()};
 $('#dismiss-menu').onclick=()=>{setMenu(false);menu.focus()};
 let themeWrite=Promise.resolve();
 theme.onchange=()=>{const choice=theme.value;if(!isThemeChoice(choice))return;window.GROWIZ_SET_THEME?.(choice);themeWrite=themeWrite.then(()=>post({action:'setTheme',theme:choice})).catch(()=>{const notice=document.createElement('p');notice.role='status';notice.textContent='Theme changed here, but could not sync to your profile.';app.prepend(notice)})};
 window.addEventListener('growiz:theme',()=>{theme.value=document.documentElement.dataset.themePreference||'system'});
 $('aside footer').addEventListener('click',event=>{const link=event.target.closest('a');if(link){event.preventDefault();void themeWrite.then(()=>location.assign(link.href))}});
}
window.onhashchange=()=>{if(state&&location.hash.slice(1)!==section)go(location.hash.slice(1))};load();


function invoiceEditor(r){


 const canEdit=writable('invoice'), d=r?.data||{}, paid=r?total(rows('payment').filter(x=>x.data.invoice===r.id),'amount'):0;


 const billTo=d.billTo||{name:r?.clientName||find(r?.client)?.name};


 const remittance=k=>k?Object.entries({Bank:k.name,'Account title':k.accountTitle,'Account number':k.accountNumber,IBAN:k.iban,'SWIFT / BIC':k.swift,'Routing / sort code':k.routingNumber,Branch:k.branch,'Branch code':k.branchCode,'Bank address':k.bankAddress,'Account holder address':k.holderAddress,'Payment email':k.paymentEmail}).filter(([,v])=>v).map(([l,v])=>'<div><strong>'+esc(l)+'</strong> '+esc(v)+'</div>').join(''):'No bank selected.';


 const lines=d.items?.length?d.items:[{description:r?r.name:'',qty:1,rate:r?d.amount:''}];


 const due=r?balance(r):0, status=r?invoiceStatus(r):'Pending';


 const actions=(r?'<button type="button" class="secondary" id="download-invoice">Download PDF</button>':'')+(r&&due>0&&!['Void','Draft','Paid'].includes(status)?(canEdit?'<button type="button" class="secondary" id="confirm-paid">Record full payment</button>':status!=='Payment reported'?'<button type="button" class="secondary" id="report-paid">Report as paid</button>':''):'')+(canEdit?'<button class="primary">Save invoice</button>':'');


 function serviceLine(item){


  return '<div class="service-line">'+label('Service','<input data-part="description" required maxlength="300" placeholder="e.g. Meta Ads management" value="'+esc(item.description)+'">')+label('Quantity','<input data-part="qty" type="number" min="1" step="1" required value="'+esc(item.qty)+'">')+label('Unit price (PKR)','<input data-part="rate" type="number" min="0" step="0.01" required value="'+esc(item.rate)+'">')+'<button type="button" class="plain" data-remove>Remove</button></div>';


 }


 function readLines(){return Array.from(form.querySelectorAll('.service-line'),line=>Object.fromEntries(Array.from(line.querySelectorAll('input'),i=>[i.dataset.part,i.dataset.part==='description'?i.value:Number(i.value)])))}


 const input=(key,type,value,required=false)=>'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+'>';


 const editFields='<div class="fields">'+label('Invoice number or title',input('name','text',r?.name,true),true)+field('client',r||{data:{}})+label('Issue status',select('status',d.status||'Pending',types.invoice[2]))+label('Issue date',input('date','date',d.date||localDateKey(),true))+label('Due date',input('due','date',d.due))+field('bank',r||{data:{}})+'</div><div id="bank-info" class="bank-info"></div><section><h3>Services</h3><div id="service-lines">'+lines.map(serviceLine).join('')+'</div><button type="button" class="secondary" id="add-service">Add service</button></section><strong id="invoice-total"></strong>'+field('notes',r||{data:{}});


 const summary=r?'<p class="muted">'+esc(status)+' &middot; Received '+money(paid)+' &middot; Outstanding '+money(status==='Void'?0:due)+'</p>':'';


 const view='<p>'+esc(billTo.name)+' &middot; Issued '+esc(d.date||'-')+' &middot; Due '+esc(d.due||'-')+'</p><h3>Services</h3>'+lines.map(item=>'<div class="line"><span>'+esc(item.description)+' &times; '+esc(item.qty)+'</span><strong>'+money(item.qty*item.rate)+'</strong></div>').join('')+'<p><strong>Total '+money(d.amount)+'</strong></p><h3>Payment details</h3><div class="bank-info">'+remittance(d.remittance)+'</div><p>'+esc(d.notes)+'</p>';


 openForm(r?r.name:'Create invoice',summary+(canEdit?editFields:view),actions,canEdit?v=>post({kind:'invoice',id:r?.id,version:r?.version,name:v.name,client:r?.client||v.client,data:{...v,items:readLines()}}):null);


 if(canEdit){


  if(r)form.elements.client.disabled=true;


  const calc=()=>{$('#invoice-total').textContent='Invoice total '+money(readLines().reduce((sum,l)=>sum+Math.round(l.rate*100)*l.qty,0)/100)};


  const bankPreview=()=>{const b=find(form.elements.bank.value);$('#bank-info').innerHTML=remittance(b?(b.id===d.bank&&d.remittance?d.remittance:{...b.data,name:b.name}):null)};


  $('#add-service').onclick=()=>{$('#service-lines').insertAdjacentHTML('beforeend',serviceLine({description:'',qty:1,rate:''}));calc()};


  $('#service-lines').onclick=e=>{if(e.target.hasAttribute('data-remove')&&readLines().length>1){e.target.closest('.service-line').remove();calc()}};


  $('#service-lines').oninput=calc;form.elements.bank.onchange=bankPreview;bankPreview();calc();


 }


 if(r){


  $('#download-invoice').onclick=async()=>{try{const {downloadInvoice}=await import('/invoice-pdf.mjs');await downloadInvoice(r,billTo,paid,d.status==='Draft'?state.businessProfile:undefined)}catch(e){form.querySelector('.err').textContent=e.message}};


  const action=$('#confirm-paid')||$('#report-paid');


  if(action)action.onclick=async()=>{const question=canEdit?'Record the saved outstanding balance of '+money(due)+' as received in the saved invoice bank?':'Report this invoice as paid to Growiz Media?';const ok=window.GROWIZ_CONFIRM?await window.GROWIZ_CONFIRM({title:canEdit?'Mark this invoice as received?':'Report this invoice as paid?',message:question,confirmLabel:canEdit?'Mark as received':'Report payment',tone:'default'}):confirm(question);if(!ok)return;action.disabled=true;try{await post({id:r.id,version:r.version,action:canEdit?'settleInvoice':'reportPayment'});dialog.close();await load()}catch(e){if(e.status===409)await load().catch(()=>{});form.querySelector('.err').textContent=e.message;action.disabled=false}};


 }


}
