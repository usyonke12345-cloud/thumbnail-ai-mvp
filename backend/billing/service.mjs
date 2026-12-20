import Stripe from 'stripe';
import {createHash} from 'node:crypto';
import {ApiError} from '../../shared/contracts.mjs';
import {catalog,liveCatalog,livePack,LIVE_VERSION,TEST_PACK,findPack} from './catalog.mjs';
import {readStripeTestConfiguration} from './config.mjs';
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
const checkoutEvents=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']);
const reviewEvents=new Set(['charge.refunded','charge.dispute.created']);
const objectId=value=>typeof value==='string'?value:value?.id;
function matchesSessionId(id,live){return (live?/^cs_live_[A-Za-z0-9]+$/:/^cs_test_[A-Za-z0-9]+$/).test(id??'');}
function metadataMatches(session,order){return session.client_reference_id===order.user_id&&session.metadata?.order_id===order.id&&session.metadata?.account_id===order.user_id&&session.metadata?.pack_id===order.pack_id&&session.metadata?.credits===String(order.credits)&&session.metadata?.environment===(order.mode??'test');}
export function verifyCheckoutSnapshot(session,order){
 const live=order.mode==='live';
 if(!session||!matchesSessionId(session.id,live)||session.livemode!==live||session.mode!=='payment'||!metadataMatches(session,order)||order.stripe_session_id&&session.id!==order.stripe_session_id||session.currency!==order.currency||session.amount_total!==order.amount)fail(409,'PAYMENT_MISMATCH','決済の金額・購入内容・アカウントを照合できませんでした。');
 const line=session.line_items?.data;if(!Array.isArray(line)||session.line_items.has_more===true||line.length!==1||line[0].quantity!==1||line[0].price?.currency!==order.currency||line[0].price?.unit_amount!==order.amount||line[0].amount_total!==order.amount)fail(409,'PAYMENT_MISMATCH','購入内容を照合できませんでした。');
 const intent=session.payment_intent,intentId=objectId(intent);if(intentId!==undefined&&intentId!==null&&!/^pi_[A-Za-z0-9]+$/.test(intentId))fail(409,'PAYMENT_MISMATCH','支払い情報を照合できませんでした。');
 const proof={sessionId:session.id,paymentIntentId:intentId??null,paid:false,expired:session.status==='expired',open:session.status==='open'&&session.payment_status==='unpaid',review:false};
 if(session.status==='complete'&&session.payment_status==='paid'){
  const charge=intent?.latest_charge;if(!intent||!intentId||typeof intent!=='object'||intent.livemode!==live||intent.status!=='succeeded'||intent.amount_received!==order.amount||intent.currency!==order.currency||!charge||typeof charge!=='object'||charge.livemode!==live||charge.paid!==true||charge.status!=='succeeded'||charge.amount!==order.amount||charge.currency!==order.currency||objectId(charge.payment_intent)!==intentId||!Number.isSafeInteger(charge.amount_refunded)||charge.amount_refunded<0)fail(409,'PAYMENT_UNCONFIRMED','支払い完了の確認待ちです。少し待ってから更新してください。');
  proof.review=charge.refunded===true||charge.amount_refunded>0||charge.disputed===true;proof.paid=!proof.review;
 }return proof;
}
// Use a fixed vocabulary only. Stripe exceptions, responses, URLs, account IDs and
// secrets must never appear in these diagnostics or in the public billing status.
function requestProblem(operation,error){
 const code=error?.statusCode;
 return operation+'_'+([401,403,429].includes(code)?code:'UNAVAILABLE');
}
async function salesProblems(stripe,origin){
 const [account,hooks]=await Promise.allSettled([
  stripe.accounts.retrieve(),
  stripe.webhookEndpoints.list({limit:100})
 ]);
 const problems=[];
 if(account.status==='rejected')problems.push(requestProblem('ACCOUNT',account.reason));
 else{
  if(account.value?.charges_enabled!==true)problems.push('CHARGES_DISABLED');
  if(account.value?.capabilities?.card_payments!=='active')problems.push('CARD_NOT_ACTIVE');
 }
 if(hooks.status==='rejected')problems.push(requestProblem('WEBHOOK',hooks.reason));
 else{
  const matches=hooks.value.data.filter(endpoint=>endpoint.livemode===true&&
   endpoint.url===origin+'/api/v1/billing/stripe/webhook');
  const enabled=matches.filter(endpoint=>endpoint.status==='enabled');
  const required=['checkout.session.completed','checkout.session.expired',...reviewEvents];
  if(!matches.length)problems.push('WEBHOOK_URL_NOT_FOUND');
  else if(!enabled.length)problems.push('WEBHOOK_DISABLED');
  else if(!enabled.some(endpoint=>Array.isArray(endpoint.enabled_events)&&
   required.every(type=>endpoint.enabled_events.includes(type)||endpoint.enabled_events.includes('*'))))
   problems.push('WEBHOOK_EVENTS_MISSING');
 }
 return problems;
}
export function createBillingService({accounts,checkCapacity,clock=()=>Date.now(),readConfiguration=readStripeTestConfiguration,makeStripe=config=>new Stripe(config.secretKey,{timeout:10000,maxNetworkRetries:0}),reportSales=message=>console.warn(message)}={}){
 const store=accounts.store.billing,live=store.live===true,mode=live?'live':'test';let cached;
 let lastReport='',nextReport=0;
 function report(reason){
  if(reason===lastReport && (reason==='READY'||clock()<nextReport))return;
  lastReport=reason;nextReport=clock()+60_000;
  try{reportSales('[Samune billing] '+reason);}catch{/* Diagnostics cannot change an order. */}
 }
 async function configured(){let config;try{config=await readConfiguration();}catch{fail(503,'PAYMENT_NOT_CONFIGURED','決済の接続は準備中です。');}if(!config)fail(503,'PAYMENT_NOT_CONFIGURED','決済の接続は準備中です。');if(live&&(!/^(sk|rk)_live_/.test(config.secretKey)||!config.webhookSecret)||!live&&/^(sk|rk)_live_/.test(config.secretKey))fail(503,'PAYMENT_NOT_CONFIGURED','決済の接続を確認してください。');
 const key=createHash('sha256').update(JSON.stringify(config)).digest('hex');if(cached?.key!==key)cached={key,config,stripe:makeStripe(config)};return cached;}
 // Only new checkouts depend on availability. Never block settlement of an existing order.
 async function checkSales(connection){
  if(!live)return;
  try{await checkCapacity?.();}catch(error){report('STORAGE_UNAVAILABLE');throw error;}
  if(connection.readyUntil>clock()){report('READY');return;}
  let problems;
  try{problems=await salesProblems(connection.stripe,accounts.origin);}
  catch{problems=['CHECK_UNAVAILABLE'];}
  if(problems.length){
   report(problems.join(' '));
   fail(503,'PAYMENT_NOT_CONFIGURED','現在、お支払いの受付を休止しています。しばらくお待ちください。');
  }
  connection.readyUntil=clock()+60_000;
  report('READY');
 }
 const retrieve=async(stripe,sessionId)=>{try{return await stripe.checkout.sessions.retrieve(sessionId,{expand:['line_items','payment_intent.latest_charge']});}catch{fail(503,'PAYMENT_CONNECTION','決済サービスで支払い状況を確認できませんでした。あとで更新してください。');}};
 async function synchronize(order,stripe,event=null){if(!order.stripe_session_id)fail(409,'PAYMENT_PENDING','決済の受付を確認中です。元の購入ボタンから再度確認してください。');const session=await retrieve(stripe,order.stripe_session_id);return store.settle(order.id,verifyCheckoutSnapshot(session,order),event);}
 return {
  async status(req){const user=accounts.requireUser(req);let config;try{const connection=await configured();await checkSales(connection);config=connection.config;}catch{}const summary=store.summary(user.id);if(live)return {...liveCatalog(summary),livePaymentsEnabled:!!config,configured:!!config,webhookConfigured:!!config?.webhookSecret,credits:store.balance(user.id)};return {...catalog(summary),configured:!!config,webhookConfigured:!!config?.webhookSecret,testCredits:summary.testCredits};},
  orders(req){const user=accounts.requireUser(req);return store.history(user.id);},
  async checkout(req,body){
   const user = accounts.requireUser(req,true);
   const product = findPack(body?.packId);
   const pack = live && product ? livePack(product) : product;
   const requestKey = req.headers['idempotency-key'];
   if (live) {
     if(!product || product===TEST_PACK || body.purchaseConsent!==true || body.version!==LIVE_VERSION ||
        body.amount!==pack.amount || body.currency!==pack.currency ||
        Object.keys(body).some(key=>!['packId','purchaseConsent','amount','currency','version'].includes(key)))
       fail(400,'INVALID_PURCHASE','料金と購入条件を再度ご確認ください。');
   } else if (!pack || body.testConsent !== true || Object.keys(body).some(key => !['packId','testConsent'].includes(key)))
     fail(400,'INVALID_PURCHASE','プランとテスト決済の確認欄を確認してください。');
   if (pack === TEST_PACK && (!requestKey || store.byRequest(user.id,requestKey)?.pack_id !== pack.id))
     fail(400,'INVALID_PURCHASE','旧プランの新規受付は終了しました。');
   const connection=await configured(),{stripe}=connection;
   await checkSales(connection);
   accounts.store.rate(createHash('sha256').update('checkout:'+user.id).digest('hex'),12,60000);
   const order = store.begin(user.id, requestKey, pack.id);
   if(order.stripe_session_id)return store.order(user.id,order.id);
   if(clock()-order.created_at>23*60*60000)fail(409,'PAYMENT_PENDING','古い受付の結果を確認する必要があります。新しい決済は作成していません。');
   const metadata={order_id:order.id,account_id:user.id,pack_id:order.pack_id,credits:String(order.credits),environment:mode};
   let session;try{session=await stripe.checkout.sessions.create({mode:'payment',...(pack.currency==='usd'?{adaptive_pricing:{enabled:false}}:{}),allowed_payment_method_types:['card'],client_reference_id:user.id,metadata,payment_intent_data:{metadata},line_items:[{price_data:{currency:order.currency,unit_amount:order.amount,product_data:{name:pack.name}},quantity:1}],allow_promotion_codes:false,success_url:accounts.origin+'/account?checkout=returned&order='+order.id,cancel_url:accounts.origin+'/account?checkout=cancelled&order='+order.id},{idempotencyKey:'samune-'+mode+'-checkout-'+order.id});}catch{fail(503,'PAYMENT_CONNECTION','決済の受付を確認できませんでした。同じ購入ボタンから再度お試しください。');}
   if(!session||session.livemode!==live||session.mode!=='payment'||session.currency!==order.currency||session.amount_total!==order.amount||!matchesSessionId(session.id,live)||!metadataMatches(session,order))fail(409,'PAYMENT_MISMATCH','決済の受付を照合できませんでした。');
   let url;try{url=new URL(session.url);}catch{fail(503,'PAYMENT_CONNECTION','決済画面を確認できませんでした。');}if(url.origin!=='https://checkout.stripe.com'||url.username||url.password)fail(503,'PAYMENT_CONNECTION','決済画面の接続先を確認できませんでした。');
   return store.attach(order.id,session.id,url.href);
  },
  async confirm(req,id){const user=accounts.requireUser(req,true),order=store.owned(user.id,id),{stripe}=await configured();accounts.store.rate(createHash('sha256').update('payment-confirm:'+user.id).digest('hex'),30,60000);const purchase=await synchronize(order,stripe);return {order:purchase,[live?'credits':'testCredits']:store.balance(user.id)};},
  async cancel(req,id) {
   const user = accounts.requireUser(req,true);
   const order = store.owned(user.id,id);
   if (!order.stripe_session_id || !['open','pending'].includes(order.status))
     fail(409,'PAYMENT_PENDING','購入履歴を更新してから、受付状況を確認してください。');
   accounts.store.rate(createHash('sha256').update('payment-cancel:'+user.id).digest('hex'),12,60000);
   const {stripe} = await configured();
   const session = await retrieve(stripe,order.stripe_session_id);
   const proof = verifyCheckoutSnapshot(session,order);
   if (proof.open) {
    try {
     await stripe.checkout.sessions.expire(session.id);
    } catch {
     // A payment can finish while the cancellation is in flight.
    }
   }
   const purchase = await synchronize(order,stripe);
   if (purchase.status === 'open') fail(503,'PAYMENT_CONNECTION','注文の取り消しを確認できませんでした。再度お試しください。');
   return {order:purchase,[live?'credits':'testCredits']:store.balance(user.id)};
  },
  async webhook(raw,signature){
   const {stripe,config}=await configured();if(!config.webhookSecret)fail(503,'WEBHOOK_NOT_CONFIGURED','決済通知の接続は未設定です。');
   let event;try{event=stripe.webhooks.constructEvent(raw,signature,config.webhookSecret);}catch{fail(400,'INVALID_PAYMENT_SIGNATURE','決済通知の署名を確認できませんでした。');}
   if(event.livemode!==live||typeof event.id!=='string'||!/^evt_[A-Za-z0-9]+$/.test(event.id)||typeof event.type!=='string')fail(400,'INVALID_PAYMENT_EVENT','この環境の決済通知ではありません。');
   if(store.processed(event.id))return {received:true};
   const object=event.data?.object;let order;
   if(checkoutEvents.has(event.type))order=store.bySession(object?.id)??store.raw(object?.metadata?.order_id??'');
   else if(reviewEvents.has(event.type))order=store.byPaymentIntent(objectId(object?.payment_intent)??'');
   else{store.ignoreEvent(event);return {received:true};}
   if(!order&&live&&reviewEvents.has(event.type)&&object?.metadata?.environment==='live'&&store.raw(object.metadata.order_id??''))fail(503,'PAYMENT_REVIEW_PENDING','決済の反映を確認中です。');
   if(!order){store.ignoreEvent(event);return {received:true};}
   const sessionId=order.stripe_session_id??object?.id;
   if(checkoutEvents.has(event.type)&&(!matchesSessionId(object?.id,live)||object.id!==sessionId))fail(400,'INVALID_PAYMENT_EVENT','決済通知を照合できません。');
   const session=await retrieve(stripe,sessionId),proof=verifyCheckoutSnapshot(session,order);
   if(reviewEvents.has(event.type)&&!proof.review)fail(503,'PAYMENT_REVIEW_PENDING','支払いの変更を確認中です。通知を再送してください。');
   store.settle(order.id,proof,event);return {received:true};
  }
 };
}
