export const types={
 lead:['Pipeline','Lead',['New','Contacted','Proposal','Won','Lost'],'email,campaign,followUp,lostReason,notes'],
 client:['Clients','Client',['Onboarding','Active','Paused','Closed'],'contact,email,phone,address,country,timezone,billingCurrency,dateFormat,monthlyFee,cplTarget,metaAdAccountId,metaFxRate,website,instagram,facebook,linkedin,tiktok,social,notes'],
 task:['Tasks','Task',['Pending','In progress','In review','Complete'],'client,assignee,date,notes'],
 campaign:['Campaigns','Campaign',['Draft','Scheduled','Active','Paused','Complete'],'client,assignee,platform,date,startDate,endDate,budget,budgetType,spend,impressions,clicks,results,objective,audience,bidding,adCopy,headline,displayUrl,cta,destinationUrl,utmUrl,trackingSource,notes'],
 asset:['Business assets','Asset',['Draft','In review','Approved','Changes requested','Active','Archived'],'client,assignee,url,folder,task,notes'],
 creative:['Creatives','Creative',['Draft','In review','Approved','Changes requested','Active','Archived'],'client,assignee,campaign,url,folder,task,notes'],
 invoice:['Invoices','Invoice',['Pending','Draft','Payment reported','Void'],'client,date,due,bank,items,amount,subtotal,discount,taxRate,taxAmount,currency,number,recurring,paymentUrl,notes'],
 payment:['Payments','Payment',['Received'],'client,invoice,bank,date,amount,currency,invoiceAmount,invoiceCurrency,fxRate,method,reference,proof,notes'],
 expense:['Expenses','Expense',['Recorded'],'bank,date,amount,currency,vendor,category,client,campaign,recurring,receipt,notes'],
 bank:['Bank accounts','Bank account',['Active','Closed'],'accountType,accountTitle,accountNumber,iban,swift,branch,branchCode,bankAddress,holderAddress,routingNumber,paymentEmail,amount,currency']};
export const workTypes=['task','creative','campaign','asset'];
export const adminRoles=['owner','admin'];
export const teamRoles=['team','marketer','designer','video_editor'];
export const isTeamRole=role=>teamRoles.includes(role);
// Creative-only roles never see campaigns, ad budgets or client contact details.
export const creativeRoles=['designer','video_editor'];
export const isCreativeRole=role=>creativeRoles.includes(role);
export const canSeeCampaigns=role=>adminRoles.includes(role)||role==='client'||(isTeamRole(role)&&!isCreativeRole(role));
export const canManageCampaigns=role=>adminRoles.includes(role)||role==='team'||role==='marketer';
export const roleLabels={owner:'Owner',admin:'Admin',team:'Team member',marketer:'Marketer',designer:'Designer',video_editor:'Video editor',client:'Client'};
export const labels={address:'Billing address',due:'Due date',items:'Services',accountTitle:'Account title',accountNumber:'Account number',iban:'IBAN',swift:'SWIFT / BIC',branch:'Branch',accountType:'Account type',country:'Country',timezone:'Time zone',billingCurrency:'Billing currency',dateFormat:'Date format',branchCode:'Branch code',bankAddress:'Bank address',holderAddress:'Account holder address',routingNumber:'Routing / sort code / BSB',paymentEmail:'Payoneer / Wise email',contact:'Contact name',phone:'Phone number',website:'Website URL',instagram:'Instagram URL',facebook:'Facebook URL',linkedin:'LinkedIn URL',tiktok:'TikTok URL',social:'Other social profiles',client:'Client',assignee:'Responsible person',email:'Contact email',date:'Date',followUp:'Follow-up date',monthlyFee:'Monthly fee (PKR)',cplTarget:'Target cost per lead (PKR)',metaAdAccountId:'Meta ad account',metaFxRate:'PKR per 1 USD (only for USD ad accounts)',lostReason:'Lost reason',platform:'Ad platform',startDate:'Start date',endDate:'End date',budget:'Campaign budget (PKR)',budgetType:'Budget cadence',spend:'Ad spend (PKR)',impressions:'Impressions',clicks:'Clicks',results:'Conversions',objective:'Campaign objective',audience:'Target audience',bidding:'Bidding strategy',adCopy:'Primary ad copy',headline:'Ad headline',displayUrl:'Display URL',cta:'Ad call to action',destinationUrl:'Destination URL',utmUrl:'UTM destination URL',trackingSource:'Pixel / webhook source',discount:'Discount',taxRate:'Tax rate (%)',paymentUrl:'Hosted payment URL',notes:'Notes',url:'Asset URL',folder:'Folder',task:'Linked task',campaign:'Campaign',invoice:'Invoice',bank:'Bank account',amount:'Amount',currency:'Currency',vendor:'Vendor',category:'Category',method:'Payment method',reference:'Transaction reference',recurring:'Recurring'};
