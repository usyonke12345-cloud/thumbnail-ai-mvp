import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import Stripe from 'stripe';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {createAccountService} from '../backend/accounts/service.mjs';
import {createBillingService,verifyCheckoutSnapshot} from '../backend/billing/service.mjs';
import {readStripeTestConfiguration,validateStripeTestConfiguration} from '../backend/billing/config.mjs';
import {importStripeTest} from '../scripts/import-stripe-test.mjs';
import {priceScenario,usdPlanScenario} from '../scripts/price-scenarios.mjs';
import {makeServer} from '../backend/server.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const TEST_KEY='sk_test_SYNTHETICneveraRealKey',WEBHOOK='whsec_SYNTHETIConly',digest=x=>createHash('sha256').update(x).digest('hex');
const sdk=new Stripe(TEST_KEY),purchase={packId:'month-100',testConsent:true},prefix='/api/v1/account/billing';

test('the official Stripe SDK serializes Checkout for its Endive API using allowed_payment_method_types',async()=>{
 const store=createAccountStore({filename:':memory:'});try{
  const user=store.create('sdk-transport@example.test','synthetic-unused-password'),requests=[];
  const stripe=new Stripe(TEST_KEY,{maxNetworkRetries:0,httpClient:Stripe.createFetchHttpClient(async(url,options)=>{
   const fields=new URLSearchParams(options.body),headers=new Headers(options.headers);requests.push({fields,headers});assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');assert.equal(options.method,'POST');
   // Stripe rejects this removed input before executing the endpoint on Endive.
   if(fields.has('payment_method_types[0]'))return new Response(JSON.stringify({error:{type:'invalid_request_error',param:'payment_method_types',message:'Removed Checkout input in Endive API'}}),{status:400});
   assert.equal(fields.get('allowed_payment_method_types[0]'),'card');assert.equal(fields.get('line_items[0][price_data][unit_amount]'),'1299');
   assert.equal(fields.get('line_items[0][price_data][currency]'),'usd');
   assert.equal(fields.get('adaptive_pricing[enabled]'),'false');
   const metadata=Object.fromEntries(['order_id','account_id','pack_id','credits','environment'].map(key=>[key,fields.get('metadata['+key+']')]));
   return new Response(JSON.stringify({id:'cs_test_TRANSPORT',livemode:false,mode:'payment',currency:'usd',amount_total:1299,client_reference_id:fields.get('client_reference_id'),metadata,url:'https://checkout.stripe.com/c/pay/cs_test_TRANSPORT'}),{status:200});
  })});
  const billing=createBillingService({accounts:{store,origin:'http://127.0.0.1:3004',requireUser:()=>user},readConfiguration:async()=>({secretKey:TEST_KEY}),makeStripe:()=>stripe});
  const result=await billing.checkout({headers:{'idempotency-key':randomUUID()}},purchase);assert.equal(result.status,'open');assert.equal(requests.length,1);assert.equal(requests[0].headers.get('Stripe-Version'),'2026-11-18.endive');assert.equal(requests[0].headers.get('Idempotency-Key'),'samune-test-checkout-'+result.id);assert.equal(store.billing.balance(user.id).available,0);
 }finally{store.close();}
});

async function fixture({filename=':memory:',start=Date.now()}={}){
 let now=start,configured=true,createCalls=0,imageCalls=0,lostResponse=false,hook,creationPatch;
 const clock=()=>now,store=createAccountStore({filename,clock}),accounts={store},sessions=new Map(),providerKeys=new Map(),createdRequests=[];
 const fake={webhooks:sdk.webhooks,checkout:{sessions:{
  async create(body,options){createCalls++;createdRequests.push(structuredClone({body,options}));let session=providerKeys.get(options.idempotencyKey);if(!session){const suffix=String(providerKeys.size+1);
   const {currency,unit_amount}=body.line_items[0].price_data;
   session={id:'cs_test_SYN'+suffix,livemode:false,mode:'payment',client_reference_id:body.client_reference_id,metadata:body.metadata,currency,amount_total:unit_amount,status:'open',payment_status:'unpaid',payment_intent:null,line_items:{has_more:false,data:[{quantity:1,amount_total:unit_amount,price:{currency,unit_amount}}]},url:'https://checkout.stripe.com/c/pay/cs_test_SYN'+suffix};providerKeys.set(options.idempotencyKey,session);sessions.set(session.id,session);}
   if(hook){const fn=hook;hook=null;await fn(session);}if(lostResponse){lostResponse=false;throw Error('SYNTHETIC_UPSTREAM_SECRET '+TEST_KEY);}return {...structuredClone(session),...creationPatch};
  },async expire(id){
    const session=sessions.get(id);
    assert.equal(session.status,'open');
    session.status='expired';
   },async retrieve(id,options){assert.deepEqual(options,{expand:['line_items','payment_intent.latest_charge']});if(!sessions.has(id))throw Error('not found '+TEST_KEY);return structuredClone(sessions.get(id));}
 }}};
 const billing=createBillingService({accounts,clock,readConfiguration:async()=>configured?{secretKey:TEST_KEY,webhookSecret:WEBHOOK}:null,makeStripe:()=>fake});
 const server=makeServer({accounts,billingFactory:()=>billing,complete:async()=>{imageCalls++;throw Error('Image provider must not be called');}});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 Object.assign(accounts,createAccountService({origin,store,clock}));
 function user(name){const account=store.resolveGoogleIdentity({subject:'synthetic-'+name,email:name+'@example.test'}),raw=randomUUID().replaceAll('-','')+'01234567890';store.addSession(digest(raw),account.id,now+7*86400000);return {id:account.id,cookie:'samune_local_session='+raw,csrf:digest('csrf:'+raw)};}
 async function request(path,{user,body,method=body===undefined?'GET':'POST',headers={},...options}={}){return fetch(origin+path,{...options,method,headers:{...(user?{Cookie:user.cookie,'X-Account-ID':user.id,'X-CSRF-Token':user.csrf}:{}),...(method!=='GET'?{Origin:origin,'Content-Type':'application/json'}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}
 async function checkout(user,key=randomUUID(),packId=purchase.packId){const response=await request(prefix+'/checkout',{user,body:{...purchase,packId},headers:{'Idempotency-Key':key}});assert.equal(response.status,200);return response.json();}
 function pay(order){const session=sessions.get(store.billing.raw(order.id).stripe_session_id),suffix=session.id.slice(8),intentId='pi_'+suffix;session.status='complete';session.payment_status='paid';session.payment_intent={id:intentId,livemode:false,status:'succeeded',amount_received:session.amount_total,currency:session.currency,latest_charge:{id:'ch_'+suffix,livemode:false,paid:true,status:'succeeded',amount:session.amount_total,currency:session.currency,payment_intent:intentId,refunded:false,amount_refunded:0,disputed:false}};return session;}
 const event=(session,type='checkout.session.completed',id='evt_'+randomUUID().replaceAll('-',''))=>({id,type,livemode:false,data:{object:session}});
 async function deliver(value,{signature,raw=JSON.stringify(value),timestamp}={}){return fetch(origin+'/api/v1/billing/stripe/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':signature??sdk.webhooks.generateTestHeaderString({payload:raw,secret:WEBHOOK,...(timestamp?{timestamp}:{})})},body:raw});}
 return {store,accounts,billing,sessions,user,request,checkout,pay,event,deliver,createdRequests,setConfigured:v=>configured=v,setLost:()=>lostResponse=true,setHook:v=>hook=v,setCreationPatch:v=>creationPatch=v,advance:ms=>now+=ms,counts:()=>({createCalls,imageCalls,providerSessions:providerKeys.size}),async close(){await new Promise(resolve=>server.close(resolve));store.close();}};
}

test('an authenticated test checkout fixes the price on the server and only a verified payment grants separate test credits once',async()=>{
 const a=await fixture();try{const user=a.user('owner'),order=await a.checkout(user);assert.equal(order.amount,1299);assert.equal(order.credits,100);assert.equal(order.mode,'test');assert.equal(a.store.billing.balance(user.id).available,0);
 const sent=a.createdRequests[0];assert.equal(sent.body.line_items[0].price_data.unit_amount,1299);assert.equal(sent.body.line_items[0].quantity,1);assert.equal(sent.body.allow_promotion_codes,false);assert.ok(!('expires_at'in sent.body));assert.equal(sent.body.payment_intent_data.metadata.account_id,user.id);
 const confirm=()=>a.request(prefix+'/orders/'+order.id+'/confirm',{user,method:'POST'});
 assert.equal((await (await confirm()).json()).testCredits.available,0);const paid=a.pay(order),notification=a.event(paid);assert.equal((await a.deliver(notification)).status,200);
 await Promise.all([a.deliver(notification),a.deliver(a.event(paid)),confirm(),confirm()]);assert.equal(a.store.billing.balance(user.id).available,100);assert.equal(a.store.billing.ledger(user.id).length,1);assert.deepEqual(a.store.balance(user.id),{available:0,held:0,used:0,granted:0});assert.equal(a.store.audit(user.id).length,0);
 const generation=await a.request('/api/v1/complete-thumbnail',{user,body:{title:'Synthetic',headlineMode:'auto',headline:null,referenceMode:'off',imageDataUrl:dataUrl(png(1280,720)),consent:true},headers:{'Idempotency-Key':randomUUID()}});assert.equal(generation.status,402);assert.equal(a.counts().imageCalls,0);
 const own=await (await a.request(prefix+'/orders',{user})).json();assert.equal(own.orders[0].status,'paid');assert.equal(own.orders[0].checkoutUrl,null);assert.ok(!JSON.stringify(own).includes(TEST_KEY));
 }finally{await a.close();}
});

test('billing endpoints require the owner, Origin, CSRF, consent and fixed pack, and never expose another account order',async()=>{
 const a=await fixture();try{const owner=a.user('guard-owner'),other=a.user('guard-other');assert.equal((await a.request(prefix+'/status')).status,401);
 for(const body of [{...purchase,amount:1},{...purchase,credits:1000},{...purchase,mode:'live'},{...purchase,testConsent:false},{packId:'test-10'}])assert.equal((await a.request(prefix+'/checkout',{user:owner,body,headers:{'Idempotency-Key':randomUUID()}})).status,400);
 for(const [headers,status]of [[{Origin:'https://elsewhere.example'},403],[{'X-CSRF-Token':''},403],[{'X-Account-ID':other.id},409]])assert.equal((await a.request(prefix+'/checkout',{user:owner,body:purchase,headers:{'Idempotency-Key':randomUUID(),...headers}})).status,status);
 assert.equal(a.counts().createCalls,0);const order=await a.checkout(owner),response=await a.request(prefix+'/orders/'+order.id+'/confirm',{user:other,method:'POST'});assert.equal(response.status,404);assert.equal((await (await a.request(prefix+'/orders',{user:other})).json()).orders.length,0);
 }finally{await a.close();}
});

test('a lost Checkout response retries the same server order and Stripe key without making a second checkout; ambiguous old requests are stopped',async()=>{
 const a=await fixture();try{const user=a.user('retry'),key=randomUUID();a.setLost();const failed=await a.request(prefix+'/checkout',{user,body:purchase,headers:{'Idempotency-Key':key}});assert.equal(failed.status,503);assert.ok(!(await failed.text()).includes(TEST_KEY));
 const history=await (await a.request(prefix+'/orders',{user})).json();assert.equal(history.orders.length,1);assert.equal(history.orders[0].retryKey,key);const order=await a.checkout(user,key),again=await a.checkout(user,key);assert.equal(order.id,again.id);assert.deepEqual(a.counts(),{createCalls:2,providerSessions:1,imageCalls:0});assert.deepEqual(a.createdRequests[0],a.createdRequests[1]);
 const abandoned=a.store.billing.begin(user.id,randomUUID());a.advance(24*3600000);const old=await a.request(prefix+'/checkout',{user,body:{...purchase,packId:'test-10'},headers:{'Idempotency-Key':abandoned.request_key}});assert.equal(old.status,409);assert.equal(a.counts().providerSessions,1);
 }finally{await a.close();}
});

test('signed webhook fulfillment still completes without a browser return and cannot be downgraded if it arrives before Session attachment',async()=>{
 const a=await fixture();try{const user=a.user('race');a.setHook(async session=>{const order={id:session.metadata.order_id};a.store.billing.attach(order.id,session.id,session.url);a.pay(order);assert.equal((await a.deliver(a.event(session))).status,200);});const order=await a.checkout(user);assert.equal(order.status,'paid');assert.equal(a.store.billing.balance(user.id).available,100);
 const other=a.user('early');
 const before=a.store.billing.begin(other.id,randomUUID(),purchase.packId),session={...structuredClone(a.sessions.values().next().value),id:'cs_test_EARLY',client_reference_id:other.id,metadata:{...a.sessions.values().next().value.metadata,order_id:before.id,account_id:other.id},payment_intent:null};a.sessions.set(session.id,session);session.payment_intent=structuredClone(a.sessions.values().next().value.payment_intent);session.payment_intent.id='pi_EARLY';session.payment_intent.latest_charge.payment_intent='pi_EARLY';assert.equal((await a.deliver(a.event(session))).status,200);assert.equal(a.store.billing.raw(before.id).status,'paid');a.store.billing.attach(before.id,session.id,session.url);assert.equal(a.store.billing.raw(before.id).status,'paid');assert.equal(a.store.billing.balance(other.id).available,100);
 }finally{await a.close();}
});

test('unpaid, expired, forged, changed-body, stale and live notifications cannot grant credits or reveal upstream secrets',async()=>{
 const a=await fixture();try{const user=a.user('signatures'),order=await a.checkout(user),session=a.sessions.get(a.store.billing.raw(order.id).stripe_session_id);session.status='expired';assert.equal((await a.deliver(a.event(session,'checkout.session.expired'))).status,200);assert.equal(a.store.billing.raw(order.id).status,'expired');assert.equal(a.store.billing.balance(user.id).available,0);
 const paid=a.pay(order),value=a.event(paid),raw=JSON.stringify(value),signature=sdk.webhooks.generateTestHeaderString({payload:raw,secret:WEBHOOK});
 assert.equal((await a.deliver(value,{signature:'t=1,v1=forged'})).status,400);assert.equal((await a.deliver(value,{signature,raw:raw+' '})).status,400);assert.equal((await a.deliver(value,{timestamp:Math.floor(Date.now()/1000)-600})).status,400);assert.equal((await a.deliver({...value,livemode:true})).status,400);assert.equal(a.store.billing.balance(user.id).available,0);
 assert.equal((await a.deliver(value)).status,200);session.status='open';session.payment_status='unpaid';assert.equal((await a.deliver(a.event(session,'checkout.session.async_payment_failed'))).status,200);assert.equal(a.store.billing.raw(order.id).status,'paid');assert.equal(a.store.billing.balance(user.id).available,100);
 }finally{await a.close();}
});

test('snapshot verification rejects amount, owner, currency, quantity, pagination, live objects and unexpanded payment proofs',async()=>{
 const a=await fixture();try{const user=a.user('snapshots'),order=await a.checkout(user),paid=a.pay(order),row=a.store.billing.raw(order.id);assert.equal(verifyCheckoutSnapshot(paid,row).paid,true);
 for(const mutate of [s=>s.amount_total=1,s=>s.currency='jpy',s=>s.client_reference_id=randomUUID(),s=>s.metadata.account_id=randomUUID(),s=>s.metadata.credits='101',s=>s.mode='subscription',s=>s.livemode=true,s=>s.line_items.data[0].quantity=2,s=>s.line_items.has_more=true,s=>s.line_items.data[0].price.unit_amount=1,s=>s.payment_intent=null,s=>s.payment_intent=s.payment_intent.id,s=>s.payment_intent.latest_charge='ch_unexpanded',s=>s.payment_intent.latest_charge.livemode=true,s=>s.payment_intent.amount_received=1]){const changed=structuredClone(paid);mutate(changed);assert.throws(()=>verifyCheckoutSnapshot(changed,row),error=>[409].includes(error.status));}
 a.setCreationPatch({livemode:true});assert.equal((await a.request(prefix+'/checkout',{user:a.user('bad-creation'),body:purchase,headers:{'Idempotency-Key':randomUUID()}})).status,409);
 assert.equal(a.store.billing.balance(user.id).available,0);
 }finally{await a.close();}
});

test('partial refunds and disputes revoke a test grant once, never real credits, and later stale paid events cannot restore it',async()=>{
 const a=await fixture();try{const user=a.user('refund');a.store.grant(user.id,3,'synthetic-real-wallet');for(const kind of ['refund','dispute']){const order=await a.checkout(user),session=a.pay(order);assert.equal((await a.deliver(a.event(session))).status,200);assert.equal(a.store.billing.balance(user.id).available,100);
 const charge=session.payment_intent.latest_charge,event=a.event(kind==='refund'?charge:{payment_intent:session.payment_intent.id},kind==='refund'?'charge.refunded':'charge.dispute.created');assert.equal((await a.deliver(event)).status,503);assert.equal(a.store.billing.processed(event.id),false);assert.equal(a.store.billing.balance(user.id).available,100);if(kind==='refund')charge.amount_refunded=1;else charge.disputed=true;
 assert.equal((await a.deliver(event)).status,200);assert.equal((await a.deliver(event)).status,200);assert.equal(a.store.billing.balance(user.id).available,0);assert.equal(a.store.billing.raw(order.id).status,'review');charge.amount_refunded=0;charge.disputed=false;assert.equal((await a.deliver(a.event(session))).status,200);assert.equal(a.store.billing.balance(user.id).available,0);}
 assert.deepEqual(a.store.balance(user.id),{available:3,held:0,used:0,granted:3});assert.equal(a.store.billing.ledger(user.id).length,4);
 }finally{await a.close();}
});

test('test wallet survives database reopening with real credits, Google identity and order isolation intact',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'samune-billing-test-')),filename=join(directory,'app.sqlite');let a;try{a=await fixture({filename});const user=a.user('durable'),order=await a.checkout(user);a.pay(order);assert.equal((await a.request(prefix+'/orders/'+order.id+'/confirm',{user,method:'POST'})).status,200);await a.close();a=null;const store=createAccountStore({filename});try{assert.equal(store.billing.balance(user.id).available,100);assert.equal(store.billing.order(user.id,order.id).status,'paid');assert.equal(store.billing.ledger(user.id).length,1);assert.equal(store.balance(user.id).available,0);assert.equal(store.googleIdentity(user.id).email,'durable@example.test');}finally{store.close();}}finally{if(a)await a.close();assert.equal(dirname(resolve(directory)),resolve(tmpdir()));assert.ok(basename(directory).startsWith('samune-billing-test-'));await rm(directory,{recursive:true,force:true});}
});

test('missing Stripe configuration keeps the purchase disabled and creates no provider call or order',async()=>{
 const a=await fixture();try{const user=a.user('unconfigured');a.setConfigured(false);const status=await (await a.request(prefix+'/status',{user})).json();assert.equal(status.configured,false);assert.equal(status.livePaymentsEnabled,false);assert.equal(status.mode,'test');assert.equal((await a.request(prefix+'/checkout',{user,body:purchase,headers:{'Idempotency-Key':randomUUID()}})).status,503);assert.equal(a.store.billing.history(user.id).orders.length,0);assert.equal(a.counts().createCalls,0);}finally{await a.close();}
});

test('key setup validates test mode with a read-only fixed Stripe request before atomic private save and preserves settings on failure',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'samune-billing-setup-')),destination=join(directory,'private','stripe-test.json');try{assert.equal(await readStripeTestConfiguration({env:{},filename:destination}),null);
 for(const key of ['sk_live_SYNTHETIC','pk_test_SYNTHETIC','sk_test_','not-a-key'])assert.throws(()=>validateStripeTestConfiguration({secretKey:key}));
 let calls=0;const fetchImpl=async(url,options)=>{calls++;assert.equal(url,'https://api.stripe.com/v1/balance');assert.equal(options.method,undefined);assert.equal(options.headers.Authorization,'Bearer '+TEST_KEY);return {ok:true,json:async()=>({object:'balance',livemode:false})};};
 const result=await importStripeTest({destination,value:{secretKey:TEST_KEY,webhookSecret:WEBHOOK},fetchImpl});assert.deepEqual(result,{saved:true,mode:'test',webhookConfigured:true});assert.equal(calls,1);assert.ok(!JSON.stringify(result).includes(TEST_KEY));assert.equal((await readStripeTestConfiguration({env:{},filename:destination})).secretKey,TEST_KEY);const before=await readFile(destination,'utf8');
 for(const fetchImpl of [async()=>{throw Error(TEST_KEY);},async()=>({ok:false}),async()=>({ok:true,json:async()=>({object:'balance',livemode:true})})]){await assert.rejects(()=>importStripeTest({destination,value:{secretKey:TEST_KEY},fetchImpl}),error=>!error.message.includes(TEST_KEY));assert.equal(await readFile(destination,'utf8'),before);}
 await writeFile(destination,'invalid');await assert.rejects(()=>readStripeTestConfiguration({env:{},filename:destination}),/Invalid/);
 }finally{assert.equal(dirname(resolve(directory)),resolve(tmpdir()));assert.ok(basename(directory).startsWith('samune-billing-setup-'));await rm(directory,{recursive:true,force:true});}
});

test('price planning counts failed attempts and states that scenarios are assumptions instead of measured cost or profit',()=>{
 const result=priceScenario({attemptCostYen:45,successRate:.9});assert.equal(result.cardFeeYen,36);assert.equal(result.expectedGenerationCostYen,500);assert.equal(result.amountBeforeOtherExpensesYen,464);assert.equal(result.measured,false);assert.throws(()=>priceScenario({attemptCostYen:NaN}));assert.throws(()=>priceScenario({attemptCostYen:20,successRate:0}));
});

test('USD price planning counts every monthly allowance and flags plans whose output cost alone exceeds revenue',()=>{
 const halfYear=usdPlanScenario({priceUsd:45,imagesPerPeriod:300,periods:6});
 assert.equal(halfYear.totalImages,1800);
 assert.equal(halfYear.maxTotalCostPerImageUsd.toFixed(4),'0.0241');
 assert.equal(halfYear.estimatedOutputOnlyUsd.toFixed(2),'49.90');
 assert.equal(halfYear.afterPaymentAndOutputUsd.toFixed(2),'-6.52');
 const trial=usdPlanScenario({priceUsd:1,imagesPerPeriod:15,paymentFeeRate:.056});
 assert.equal(trial.maxTotalCostPerImageUsd.toFixed(4),'0.0629');
 assert.throws(()=>usdPlanScenario({priceUsd:45,imagesPerPeriod:300,periods:0}));
});


test('USD plans, trial eligibility, receipt recovery and expiry are enforced by the server',async()=>{
 const app=await fixture();
 try {
  const user=app.user('plans');
  const status=async()=> (await app.request(prefix+'/status',{user})).json();
  const snapshot=await status();
  assert.deepEqual(snapshot.packs.map(p=>[p.id,p.amount,p.currency,p.credits,p.months]),[
   ['trial-15',199,'usd',15,0],['month-100',1299,'usd',100,1],['half-100',7699,'usd',100,6]
  ]);
  const request=(packId,key=randomUUID())=>app.request(prefix+'/checkout',{
   user,body:{packId,testConsent:true},headers:{'Idempotency-Key':key}
  });
  for(const id of ['test-10','annual','unknown']) assert.equal((await request(id)).status,400);
  const key=randomUUID();
  const replies=await Promise.all([request('trial-15',key),request('trial-15')]);
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
  const order=await replies.find(r=>r.ok).json();
  const original=app.store.billing.raw(order.id);
  assert.equal((await request('half-100',original.request_key)).status,409);
  assert.equal((await request('month-100')).status,409);
  const paid=app.pay(order);
  await app.deliver(app.event(paid));
  assert.equal((await status()).trialEligible,false);
  assert.equal((await request('trial-15')).status,409);
  assert.equal((await status()).testCredits.available,15);
  const month=await app.checkout(user);
  await app.deliver(app.event(app.pay(month)));
  assert.equal((await status()).testCredits.available,115);
  assert.equal((await request('half-100')).status,409);
  assert.equal(app.counts().providerSessions,2);
  assert.equal(app.store.balance(user.id).available,0);
  app.advance(32*86400000);
  assert.equal(app.store.billing.balance(user.id).available,15);
  assert.equal(app.store.billing.summary(user.id).activePlan,null);
 } finally { await app.close(); }
});

test('six prepaid windows use Japan time, the original anniversary, no carryover and an exclusive end',async()=>{
 const start=Date.parse('2028-01-31T00:30:00+09:00');
 const app=await fixture({start});
 try {
  const user=app.user('sixmonths');
  const order=await app.checkout(user,randomUUID(),'half-100');
  assert.equal(order.amount,7699);
  assert.equal(app.createdRequests[0].body.mode,'payment');
  const paid=app.pay(order);
  const summary=()=>app.store.billing.summary(user.id);
  const grant=()=>app.deliver(app.event(paid));
  await grant();
  assert.equal(summary().trialEligible,false);
  assert.equal(summary().activePlan.month,1);
  assert.equal(summary().activePlan.nextResetAt,'2028-02-28T15:30:00.000Z');
  app.advance(29*86400000-1);
  assert.equal(summary().activePlan.month,1);
  app.advance(1);
  await grant();
  assert.deepEqual(summary().testCredits,{available:100,granted:200,expired:100,revoked:0});
  assert.equal(summary().activePlan.nextResetAt,'2028-03-30T15:30:00.000Z');
  app.advance(31*86400000);
  assert.equal(summary().activePlan.month,3);
  app.advance(91*86400000);
  assert.equal(summary().activePlan.month,6);
  assert.equal(summary().activePlan.endsAt,'2028-07-30T15:30:00.000Z');
  assert.equal(summary().activePlan.nextResetAt,null);
  assert.equal(summary().testCredits.available,100);
  app.advance(31*86400000);
  assert.equal(summary().activePlan,null);
  assert.deepEqual(summary().testCredits,{available:0,granted:600,expired:600,revoked:0});
  await grant();
  assert.equal(summary().testCredits.available,0);
  assert.equal(app.store.billing.ledger(user.id).length,1);
 } finally { await app.close(); }
});

test('unpaid checkout can be cancelled only by its owner; a payment that completed first is preserved',async()=>{
 const app=await fixture();
 try {
  const user=app.user('cancel');
  const cancel=(owner,order)=>app.request(prefix+'/orders/'+order.id+'/cancel',{user:owner,method:'POST'});
  const trial=await app.checkout(user,randomUUID(),'trial-15');
  assert.equal((await cancel(app.user('other'),trial)).status,404);
  assert.equal((await (await cancel(user,trial)).json()).order.status,'expired');
  const half=await app.checkout(user,randomUUID(),'half-100');
  const session=app.pay(half);
  assert.equal((await (await cancel(user,half)).json()).order.status,'paid');
  assert.equal(app.store.billing.balance(user.id).available,100);
  app.advance(65*86400000);
  session.payment_intent.latest_charge.amount_refunded=1;
  await app.deliver(app.event(session.payment_intent.latest_charge,'charge.refunded'));
  assert.equal(app.store.billing.summary(user.id).activePlan,null);
  app.advance(95*86400000);
  assert.deepEqual(app.store.billing.balance(user.id),{available:0,granted:300,expired:200,revoked:100});
 } finally { await app.close(); }
});

test('storage is a separate prepaid month and does not affect trial, credit or six-month eligibility',async()=>{
 const app=await fixture({start:Date.parse('2028-01-31T00:05:00+09:00')});
 try{
  const user=app.user('history-owner'),other=app.user('other-history');
  const status=async(who=user)=>(await (await app.request(prefix+'/status',{user:who})).json());
  assert.deepEqual((await status()).storage,{limit:7,endsAt:null});
  const order=await app.checkout(user,randomUUID(),'storage-50');
  const sent=app.createdRequests[0].body;
  assert.equal(sent.mode,'payment');
  assert.equal(sent.line_items[0].price_data.unit_amount,149);
  assert.equal(sent.line_items[0].price_data.currency,'usd');
  assert.equal(sent.metadata.credits,'0');
  assert.equal((await status()).storage.limit,7);
  const session=app.pay(order);
  await Promise.all([app.deliver(app.event(session)),app.deliver(app.event(session))]);
  const active=await status();
  assert.deepEqual(active.storage,{limit:50,endsAt:'2028-02-28T15:05:00.000Z'});
  assert.equal(active.trialEligible,true);
  assert.equal(active.testCredits.available,0);
  assert.equal(active.activePlan,null);
  assert.equal((await status(other)).storage.limit,7);
  const repeat=await app.request(prefix+'/checkout',{user,body:{packId:'storage-50',testConsent:true},headers:{'Idempotency-Key':randomUUID()}});
  assert.equal(repeat.status,409);
  const half=await app.checkout(user,randomUUID(),'half-100');
  await app.deliver(app.event(app.pay(half)));
  assert.equal((await status()).testCredits.available,100);
  app.advance(29*86400000);
  Object.assign(user,app.user('history-owner'));
  assert.equal((await status()).storage.limit,7);
  const renew=await app.checkout(user,randomUUID(),'storage-50');
  const paid=app.pay(renew);
  await app.deliver(app.event(paid));
  assert.equal((await status()).storage.limit,50);
  const charge=paid.payment_intent.latest_charge;
  charge.refunded=true;charge.amount_refunded=149;
  await app.deliver(app.event(charge,'charge.refunded'));
  const after=await status();
  assert.equal(after.activePlan.packId,'half-100');
  assert.equal(after.storage.limit,7);
  assert.equal(after.testCredits.available,100);
  assert.equal(app.store.balance(user.id).available,0);
 }finally{await app.close();}
});

test('a pre-existing yen checkout resumes with its original price and can still settle',async()=>{
 const app=await fixture();
 try {
  const user=app.user('yen');
  const key=randomUUID();
  app.store.billing.begin(user.id,key);
  const order=await app.checkout(user,key,'test-10');
  assert.equal(order.currency,'jpy');
  assert.equal(order.amount,1000);
  await app.deliver(app.event(app.pay(order)));
  assert.equal(app.store.billing.balance(user.id).available,10);
  assert.equal(app.store.billing.summary(user.id).trialEligible,true);
 } finally { await app.close(); }
});
