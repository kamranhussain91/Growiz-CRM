import assert from 'node:assert/strict';
import test from 'node:test';
import {database} from './database.mjs';
import {api} from './api.mjs';

function setup(){
 const db=database(':memory:'),env={DB:db,OWNER_EMAIL:'owner@sample.test'},origin='https://sample.test';
 const call=async(user,body)=>{const res=await api(new Request(origin+'/api',{method:body?'POST':'GET',headers:{Origin:origin,'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@sample.test'},body:body&&JSON.stringify(body)}),env);return {status:res.status,data:await res.json()}};
 const write=async(body,user='owner')=>{const r=await call(user,body);assert.equal(r.status,200,JSON.stringify(r.data));return r.data.id};
 const read=id=>JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(id).data);
 const ledgerCents=bank=>db.sql.prepare("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents ELSE -amount_cents END),0) AS c FROM finance_transactions WHERE bank=?").get(bank).c;
 return {db,call,write,read,ledgerCents};
}

test('client local settings: country, time zone, billing currency and date format are validated and saved',async()=>{
 const {call,write,read}=setup();
 const id=await write({kind:'client',name:'Dubai Dental',data:{status:'Active',country:'ae',timezone:'Asia/Dubai',billingCurrency:'aed',dateFormat:'DD/MM/YYYY'}});
 const data=read(id);
 assert.equal(data.country,'AE');assert.equal(data.timezone,'Asia/Dubai');assert.equal(data.billingCurrency,'AED');assert.equal(data.dateFormat,'DD/MM/YYYY');
 assert.equal((await call('owner',{kind:'client',name:'Bad zone',data:{status:'Active',timezone:'Mars/Base'}})).status,400);
 assert.equal((await call('owner',{kind:'client',name:'Bad currency',data:{status:'Active',billingCurrency:'XYZ'}})).status,400);
 assert.equal((await call('owner',{kind:'client',name:'Bad country',data:{status:'Active',country:'ZZ'}})).status,400);
 assert.equal((await call('owner',{kind:'client',name:'Bad format',data:{status:'Active',dateFormat:'DD.MM.YY'}})).status,400);
});

test('international invoice into a PKR bank: finance records the PKR received, the invoice settles in its own currency',async()=>{
 const {call,write,read,ledgerCents,db}=setup();
 const client=await write({kind:'client',name:'London Clinic',data:{status:'Active',billingCurrency:'GBP'}});
 await write({action:'member',email:'uk@sample.test',display_name:'UK Client',role:'client',client});
 const pkr=await write({kind:'bank',name:'Meezan Bank',data:{status:'Active',amount:0,currency:'PKR',accountTitle:'Growiz Media',iban:'PK00MEZN0000',swift:'MEZNPKKA',bankAddress:'Lahore, Pakistan',holderAddress:'Lahore'}});
 // Invoices in AED, EUR, CAD and GBP can use the PKR account; remittance details travel with the invoice.
 for(const currency of ['AED','EUR','CAD'])await write({kind:'invoice',name:`Retainer ${currency}`,client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank:pkr,currency,items:[{description:'Ads',qty:1,rate:100}]}});
 const invoice=await write({kind:'invoice',name:'Dec retainer',client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank:pkr,currency:'GBP',items:[{description:'Meta Ads management',qty:1,rate:1000}]}});
 assert.equal(read(invoice).remittance.swift,'MEZNPKKA');assert.equal(read(invoice).remittance.bankAddress,'Lahore, Pakistan');
 assert.equal((await call('owner',{kind:'invoice',name:'Bad',client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank:pkr,currency:'JPY',items:[{description:'x',qty:1,rate:1}]}})).status,400);
 // Part payment: £400 arrived as Rs 140,000.
 assert.equal((await call('owner',{kind:'payment',name:'Part',data:{status:'Received',invoice,bank:pkr,date:'2026-12-05',amount:140000}})).status,400);
 const part=await write({kind:'payment',name:'Part',data:{status:'Received',invoice,bank:pkr,date:'2026-12-05',amount:140000,invoiceAmount:400}});
 const p=read(part);assert.equal(p.currency,'PKR');assert.equal(p.invoiceAmount,400);assert.equal(p.invoiceCurrency,'GBP');assert.equal(p.fxRate,350);
 assert.equal(ledgerCents(pkr),14000000);
 // Settling the rest needs the PKR received.
 const version=()=>db.sql.prepare('SELECT version FROM records WHERE id=?').get(invoice).version;
 const missing=await call('owner',{action:'settleInvoice',id:invoice,version:version()});
 assert.equal(missing.status,400);assert.match(missing.data.error,/PKR/);
 await write({action:'settleInvoice',id:invoice,version:version(),bankAmount:213000});
 const payments=db.sql.prepare("SELECT data FROM records WHERE kind='payment' AND json_extract(data,'$.invoice')=?").all(invoice).map(row=>JSON.parse(row.data));
 assert.equal(payments.length,2);assert.equal(payments.reduce((sum,item)=>sum+item.invoiceAmount,0),1000);
 assert.equal(ledgerCents(pkr),35300000);
 // The client sees amounts in GBP only, never the PKR or the rate.
 const seen=(await call('uk')).data.records.filter(record=>record.kind==='payment');
 assert.deepEqual(seen.map(item=>[item.data.amount,item.data.currency]).sort(),[[400,'GBP'],[600,'GBP']]);
 assert.ok(seen.every(item=>item.data.fxRate===undefined&&item.data.invoiceAmount===undefined));
 // Overpaying the invoice amount is refused.
 assert.equal((await call('owner',{kind:'payment',name:'Extra',data:{status:'Received',invoice,bank:pkr,date:'2026-12-06',amount:1000,invoiceAmount:1}})).status,400);
});

test('client-reported transfer on a USD invoice into a PKR bank is confirmed with the PKR received',async()=>{
 const {call,write,read,ledgerCents,db}=setup();
 const client=await write({kind:'client',name:'Toronto Realty',data:{status:'Active'}});
 await write({action:'member',email:'ca@sample.test',display_name:'CA Client',role:'client',client});
 const pkr=await write({kind:'bank',name:'HBL',data:{status:'Active',amount:0,currency:'PKR'}});
 const invoice=await write({kind:'invoice',name:'Setup',client,data:{status:'Pending',date:'2026-12-01',due:'2026-12-15',bank:pkr,currency:'USD',items:[{description:'Setup',qty:1,rate:500}]}});
 const proof={id:'proof-1',name:'swift.pdf',type:'application/pdf',size:100,visibility:'client'};
 db.sql.prepare("UPDATE records SET data=json_set(data,'$.attachments',json(?)),version=version+1 WHERE id=?").run(JSON.stringify([proof]),invoice);
 const v=()=>db.sql.prepare('SELECT version FROM records WHERE id=?').get(invoice).version;
 await write({action:'reportPayment',id:invoice,version:v(),amount:500,date:'2026-12-03',reference:'SWIFT-1',proof},'ca');
 const report=read(invoice).paymentReports[0];
 assert.equal((await call('owner',{action:'confirmPaymentReport',id:invoice,version:v(),reportId:report.id})).status,400);
 await write({action:'confirmPaymentReport',id:invoice,version:v(),reportId:report.id,bankAmount:139500});
 assert.equal(ledgerCents(pkr),13950000);
 const payment=db.sql.prepare("SELECT data FROM records WHERE kind='payment'").all().map(row=>JSON.parse(row.data))[0];
 assert.equal(payment.amount,139500);assert.equal(payment.invoiceAmount,500);assert.equal(payment.invoiceCurrency,'USD');
});

test('editing a client profile keeps settings saved outside the form (Conversions API, meeting label, Meta sharing)',async()=>{
 const {write,read,db}=setup();
 const id=await write({kind:'client',name:'Keep Settings',data:{status:'Active',contact:'A'}});
 db.sql.prepare("UPDATE records SET data=json_set(data,'$.capiDatasetId','4242','$.capiEnabled','true','$.leadMeetingLabel','Site visit','$.metaShareSpend','true') WHERE id=?").run(id);
 const version=db.sql.prepare('SELECT version FROM records WHERE id=?').get(id).version;
 await write({id,version,kind:'client',name:'Keep Settings',data:{status:'Active',contact:'B',country:'GB'}});
 const data=read(id);
 assert.equal(data.contact,'B');assert.equal(data.country,'GB');
 assert.equal(data.capiDatasetId,'4242');assert.equal(data.capiEnabled,'true');assert.equal(data.leadMeetingLabel,'Site visit');assert.equal(data.metaShareSpend,'true');
});
