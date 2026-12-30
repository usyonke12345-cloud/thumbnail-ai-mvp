import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Stripe from 'stripe';
import {startDeployment,inspectDeployment} from '../backend/deployment.mjs';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {LIVE_VERSION} from '../backend/billing/catalog.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const origin='https://paid.example.test',prefix='/api/v1/account/billing';
const settings=root=>({
 THUMBNAIL_DEPLOY_PROFILE:'live',THUMBNAIL_DATA_DIR:root,THUMBNAIL_ACCOUNT_ORIGIN:origin,
 THUMBNAIL_ACCOUNTS_ENABLED:'true',THUMBNAIL_ALLOW_LOCAL_DEV:'false',
 GOOGLE_OAUTH_CLIENT_ID:'123456789-synthetic.apps.googleusercontent.com',GOOGLE_OAUTH_CLIENT_SECRET:'synthetic-secret-not-real',
 THUMBNAIL_PUBLIC_OPERATOR:'Synthetic & Shop',THUMBNAIL_SUPPORT_EMAIL:'shop@example.test',
 STRIPE_LIVE_SECRET_KEY:'rk_live_'+'SYNTHETICneverReal',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_'+'SYNTHETIConly',
 THUMBNAIL_PREVIEW_IMAGE_API_KEY:'sk-synthetic-image'
});
test('an operator test grant is idempotent, isolated, refundable and consumed by a saved PNG',()=>{
 const store=createAccountStore({filename:':memory:',live:true});
 try{
  const owner=store.create('operator@example.test','unused');
  const other=store.create('other@example.test','unused');
  const reference='close-up-check-01';
  assert.equal(store.billing.grantOperatorTest(owner.id,reference).available,1);
  assert.equal(store.billing.grantOperatorTest(owner.id,reference).available,1);
  assert.equal(store.balance(other.id).available,0);
  assert.equal(store.billing.summary(owner.id).trialEligible,true);
  assert.deepEqual(store.billing.history(owner.id).orders,[]);
  const internal=store.billing.byRequest(owner.id,'operator-test:'+reference);
  assert.throws(()=>store.billing.settle(internal.id,{paid:true}),error=>error.code==='PAYMENT_MISMATCH');
  const failed=store.begin(owner.id,randomUUID(),{},1).job;
  assert.equal(store.balance(owner.id).held,1);
  store.fail(failed,new Error('test failure'));
  assert.equal(store.balance(owner.id).available,1);
  const saved=store.begin(owner.id,randomUUID(),{},1).job;
  store.complete(saved,'Operator test',{mode:'ai_complete',imageDataUrl:dataUrl(png()),width:1536,height:864,generation_version:'test'});
  assert.deepEqual(store.balance(owner.id),{available:0,held:0,used:1,granted:1});
  assert.equal(store.billing.grantOperatorTest(owner.id,reference).available,0);
  store.closeAccount(owner.id);
 }finally{store.close();}
});
test('live launch requires separate Stripe secrets, a seller, Google and image credentials',async()=>{
 const env=settings(tmpdir());
 for(const patch of [{STRIPE_LIVE_SECRET_KEY:'sk_test_SYNTHETICfake'},{STRIPE_LIVE_WEBHOOK_SECRET:''},
 {STRIPE_TEST_WEBHOOK_SECRET:env.STRIPE_LIVE_WEBHOOK_SECRET},{THUMBNAIL_SUPPORT_EMAIL:''},
 {THUMBNAIL_PREVIEW_IMAGE_API_KEY:''},{GOOGLE_OAUTH_CLIENT_SECRET:''}]){
  await assert.rejects(inspectDeployment({env:{...env,...patch},requireIntegrations:false}));
 }
});
test('live sales isolate test money, verify signed payment once, and debit only saved PNGs',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sales-test-')),env=settings(root);
 let session,attempts=0,failedCall=0;
 let rejectQuality=false;
 let chargesEnabled=false;
 const stripe={
  accounts:{retrieve:async()=>({charges_enabled:chargesEnabled,capabilities:{card_payments:'active'}})},
  webhookEndpoints:{list:async()=>({data:[{livemode:true,url:origin+'/api/v1/billing/stripe/webhook',enabled_events:['*'],status:'enabled'}]})},
  webhooks:new Stripe(env.STRIPE_LIVE_SECRET_KEY).webhooks,checkout:{sessions:{
  async create(params,opts){
   assert.ok(opts.idempotencyKey.startsWith('samune-live-'));
   assert.equal(params.metadata.environment,'live');
   const price=params.line_items[0].price_data;
   assert.equal(price.unit_amount,199);
   assert.ok(!price.product_data.name.includes('テスト'));
   session={id:'cs_live_abc123',livemode:true,mode:'payment',currency:'usd',amount_total:199,
    metadata:params.metadata,client_reference_id:params.client_reference_id,url:'https://checkout.stripe.com/c/pay/cs_live_abc123',
    line_items:{data:[{quantity:1,price,amount_total:199}]},status:'open',payment_status:'unpaid'};
   return session;
  },
  async retrieve(id){assert.equal(id,session.id);return session;}
 }}};
 const output=png(),fetchImage=async (url,opts)=>{
   if(url==='https://api.openai.com/v1/chat/completions'){
    const request=JSON.parse(opts.body);
    const fields=request.response_format.json_schema.schema.properties;
    const content=fields.layoutId?{layoutId:'L01',supported:true,framing:'preserve_frame',textZone:'upper_left',typography:'quiet_caption',cropAnchor:'center'}:{
     scores:Object.fromEntries(Object.keys(fields.scores.properties).map(key=>[key,92])),
     defects:rejectQuality?['wrong_text']:[]
    };
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]});
   }
   assert.equal(url,'https://api.openai.com/v1/images/edits');
   assert.equal(opts.redirect,'error');
   if(++attempts===failedCall)return new Response('',{status:429});
   return Response.json({data:[{b64_json:output.toString('base64')}]});
 };
 let app;
 try{
  const paths=(await inspectDeployment({env})).paths;
  const preview=createAccountStore({filename:paths.accountDatabase});
  const owner=preview.create('owner@example.test','never-used');
  preview.grant(owner.id,10,'operator');
  const testOrder=preview.billing.begin(owner.id,randomUUID(),'trial-15');
  preview.billing.settle(testOrder.id,{paid:true,sessionId:'cs_test_EXAMPLE'});
  preview.close();
  app=await startDeployment({env,listen:false,fetchImage,makeStripe:()=>stripe});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  const request=(path,{method='GET',headers={},body}={})=>new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port:app.server.address().port,path,method,headers:{...headers,Host:new URL(origin).host}},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode})));
    });
    req.on('error',reject);req.end(body);
  });
  const login=user=>{
   let cookie;
   const state=app.accounts.issueSession({headers:{}},{setHeader(_name,v){cookie=v.split(';')[0];}},user);
   return {Cookie:cookie,Origin:origin,'X-CSRF-Token':state.csrfToken,'X-Account-ID':user.id,'Content-Type':'application/json'};
  };
  const headers=login(owner),other=login(app.accounts.store.create('other@example.test','never-used'));
  const post=(path,input,who=headers,key=randomUUID())=>request(path,{method:'POST',headers:{...who,'Idempotency-Key':key},body:JSON.stringify(input)});
  const get=async path=>(await request(path,{headers})).json();
  const balance=async()=>(await get('/api/v1/account/session')).credits;
  assert.equal((await get(prefix+'/status')).configured,false);
  chargesEnabled=true;
  const status=await get(prefix+'/status');
  assert.equal(status.mode,'live');assert.equal(status.storageAddOn.testOnly,false);
  assert.equal(status.trialEligible,true);assert.equal(status.credits.available,0);assert.ok(!status.testCredits);
  for(const path of ['/','/en','/account','/commerce','/privacy','/en/privacy','/help','/en/help','/editor']){
   const html=await (await request(path,{headers})).text();
   assert.match(html,/data-checkout="live"/,path);
   assert.doesNotMatch(html,/テスト決済|テスト注文|テスト用の残高|Only test checkout|test payments|<!--live:/i,path);
   if(path==='/commerce')assert.match(html,/Synthetic &amp; Shop/);
   if(path==='/')assert.match(html,/href="\/commerce"/);
  }
  const input={title:'Trip',headlineMode:'auto',headline:null,visualIntent:'写真の色を生かした旅行記',referenceMode:'required',imageDataUrl:dataUrl(png(1280,720)),consent:true};
  const single='/api/v1/complete-thumbnail';
  assert.equal((await post(single,input)).status,402);assert.equal(attempts,0);
  const payload={packId:'trial-15',purchaseConsent:true,version:LIVE_VERSION,amount:199,currency:'usd'};
  for(const bad of [{packId:'trial-15',testConsent:true},{...payload,amount:1},{...payload,version:'old'},{...payload,packId:'test-10'}])
   assert.equal((await post(prefix+'/checkout',bad)).status,400);
  const key=randomUUID();
  const order=await (await post(prefix+'/checkout',payload,headers,key)).json();
  assert.equal(order.mode,'live',JSON.stringify(order));assert.equal(order.status,'open');
  assert.equal((await (await post(prefix+'/checkout',payload,headers,key)).json()).id,order.id);
  const confirm=prefix+'/orders/'+order.id+'/confirm';
  assert.equal((await post(confirm,{},other)).status,404);
  assert.equal((await post(confirm,{})).status,200);assert.equal((await balance()).available,0);
  const notify=(livemode=true,signature=true,refund=false)=>{
   const payload=JSON.stringify({id:refund?'evt_REVIEW':'evt_PAID',type:refund?'charge.refunded':'checkout.session.completed',livemode,
    data:{object:refund?{payment_intent:'pi_abc'}:{id:session.id,metadata:session.metadata}}});
   const signed=stripe.webhooks.generateTestHeaderString({payload,secret:env.STRIPE_LIVE_WEBHOOK_SECRET});
   return request('/api/v1/billing/stripe/webhook',{method:'POST',body:payload,headers:{'Content-Type':'application/json','stripe-signature':signature?signed:'bad'}});
  };
  assert.equal((await notify(false)).status,400);assert.equal((await notify(true,false)).status,400);
  const charge={livemode:true,amount:199,currency:'usd',paid:true,status:'succeeded',amount_refunded:0,payment_intent:'pi_abc'};
  Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:{id:'pi_abc',status:'succeeded',livemode:false,amount_received:199,currency:'usd',latest_charge:charge}});
  assert.equal((await post(confirm,{})).status,409);
  session.payment_intent.livemode=true;
  assert.equal((await notify()).status,200);
  assert.equal((await notify()).status,200);
  assert.equal((await post(confirm,{})).status,200);
  assert.equal((await balance()).available,15);
  assert.equal((await post(single,input,other)).status,402);
  const genKey=randomUUID(),result=await (await post(single,input,headers,genKey)).json();
  assert.equal(result.accountGeneration?.credits.available,14,JSON.stringify(result.error));
  assert.equal(result.generation_version,'ai-complete-0.19.5');
  assert.equal((await post(single,input,headers,genKey)).status,200);assert.equal(attempts,1);
  const parent=app.accounts.store.history(owner.id).images[0];
  assert.equal((await post(single,{...input,revision:{parentImageId:randomUUID(),instruction:'文字を大きく',imageDataUrl:dataUrl(output)}})).status,400);
  assert.equal((await post(single,{...input,revision:{parentImageId:parent.id,instruction:'文字を大きく',imageDataUrl:result.imageDataUrl}})).status,200);
  failedCall=3;
  assert.equal((await post(single,input)).status,429);assert.equal((await balance()).available,13);
  failedCall=5;
  const batch=await (await post(single+'-batch',input)).json();
  assert.equal(batch.accountGeneration?.credits.available,11,JSON.stringify(batch.error));
  assert.equal((await balance()).used,4);
  rejectQuality=true;
  const priorAttempts=attempts;
  const rejected=await post(single,input);
  assert.equal(rejected.status,502);
  assert.equal((await rejected.json()).error.code,'QUALITY_REJECTED');
  assert.equal(attempts-priorAttempts,2);
  assert.equal((await balance()).available,11);
  assert.equal((await balance()).held,0);
  charge.amount_refunded=199;
  assert.equal((await notify(true,true,true)).status,200);
  assert.equal((await balance()).available,0);assert.equal((await balance()).held,0);
  app.accounts.store.closeAccount(owner.id);
 }finally{if(app)await app.close();await rm(root,{recursive:true,force:true});}
});

test('monthly live allowances reset on the anniversary, keep trial credits and settle against the original month',async()=>{
 const root=await mkdtemp(join(tmpdir(),'paid-month-')),filename=join(root,'paid.sqlite');
 let now=Date.parse('2028-01-31T10:00:00+09:00');
 const open=()=>createAccountStore({filename,live:true,clock:()=>now});
 let store=open();
 try{
  const {id}=store.create('paid-user@example.test','unused');
  const buy=pack=>{
   const order=store.billing.begin(id,randomUUID(),pack);
   store.billing.settle(order.id,{sessionId:'cs_live_'+pack.replace('-',''),paid:true});
  };
  const credits=()=>store.balance(id).available;
  buy('trial-15');buy('half-100');buy('storage-50');
  assert.equal(credits(),115);
  assert.equal(store.history(id).storage.limit,50);
  const task=store.begin(id,randomUUID(),{},3).job;
  assert.equal(credits(),112);
  store.close();store=open();
  assert.equal(credits(),112);
  now=Date.parse('2028-02-29T10:00:00+09:00');
  assert.equal(credits(),115);
  assert.equal(store.history(id).storage.limit,7);
  store.fail(task,Error());
  assert.equal(credits(),115);
  assert.equal(store.balance(id).held,0);
  assert.equal(store.billing.summary(id).activePlan.month,2);
  now=Date.parse('2028-07-31T10:00:00+09:00');
  assert.equal(credits(),15);
  const stale=store.begin(id,randomUUID(),{},1).job;
  now+=11*60*1000;store.recoverStale();
  assert.equal(credits(),15);assert.equal(store.balance(id).held,0);
  assert.equal(store.history(id).jobs.find(job=>job.id===stale.id).status,'failed');
  assert.equal(store.billing.summary(id).activePlan,null);
  assert.throws(()=>buy('trial-15'),{code:'TRIAL_USED'});
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});
