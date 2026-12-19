import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {catalog} from '../backend/billing/catalog.mjs';
import {mountBillingAccount} from '../frontend/account-billing.js';

test('Japanese and English pages quote the same USD prices and quotas as Checkout',async()=>{
 const {packs}=catalog({trialEligible:true,activePlan:null});
 for (const file of ['index.html','index.en.html']) {
  const html=await readFile(new URL('../frontend/'+file,import.meta.url),'utf8');
  const cards=[...html.matchAll(/<article class="price-card">([\s\S]*?)<\/article>/g)];
  assert.equal(cards.length,packs.length);
  for(const [i,plan] of packs.entries()){
   const card=cards[i][1];
   assert.ok(card.includes('class="price-amount">$'+(plan.amount/100).toFixed(2)+'</p>'));
   assert.ok(card.match(/class="price-quota">([^<]+)/)[1].includes(String(plan.credits)));
   if(plan.months)assert.ok(card.match(/<h3>([^<]+)/)[1].includes(String(plan.months)));
  }
  assert.ok(html.includes('href="/account#billing-test-panel"'));
  assert.ok(html.includes('+$1.49'));
 }
});
function page(){
 class Element{constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.handlers={};this.disabled=false;this.hidden=true;}setAttribute(name,value){this[name]=value;}append(...values){this.children.push(...values);}prepend(...values){this.children.unshift(...values);}replaceChildren(...values){this.children=values;}addEventListener(name,handler){this.handlers[name]=handler;}}
 const root=new Element('section'),document={createElement:tag=>new Element(tag),getElementById:id=>id==='billing-test-panel'?root:null},all=()=>{const nodes=[];function visit(node){nodes.push(node);node.children.forEach(visit);}visit(root);return nodes;};
 return {root,document,radio:id=>all().find(n=>n.type==='radio'&&n.value===id),find:text=>all().find(n=>n.textContent===text),checkbox:()=>all().find(n=>n.type==='checkbox'),texts:()=>all().map(n=>n.textContent).join('\n')};
}
async function fixture({configured=true,outcome='',storage,initialOrders=[],trialEligible=true,activePlan=null}={}){
 const view=page(),requests=[],navigations=[],replacements=[],state={orders:initialOrders,testCredits:{available:0,granted:0,revoked:0}};let fail=false,url='https://checkout.stripe.com/c/pay/cs_test_SYNTHETIC',confirmCalls=0;
 const client={async json(path,options){requests.push({path,options});if(path.endsWith('/status'))return {configured,...catalog({trialEligible,activePlan})};if(path.endsWith('/orders'))return structuredClone(state);if(path.endsWith('/confirm')){confirmCalls++;state.testCredits={available:10,granted:10,revoked:0};return {order:{status:'paid'},testCredits:state.testCredits};}if(path.endsWith('/checkout')){if(fail)throw Error('接続を確認できませんでした。');return {checkoutUrl:url};}throw Error('Unexpected test path');}};
 await mountBillingAccount({session:{enabled:true,user:{id:'synthetic-user'}},document:view.document,client,navigate:value=>navigations.push(value),location:{href:'http://127.0.0.1:3004/account'+outcome},history:{replaceState:(_a,_b,url)=>replacements.push(url)},storage});
 const consent=async()=>{view.checkbox().checked=true;await view.checkbox().handlers.change();};
 return {...view,requests,navigations,replacements,consent,confirmCalls:()=>confirmCalls,setFailure:value=>fail=value,setUrl:value=>url=value,state,click:()=>(view.find('テスト決済を始める')??view.find('テスト決済を続ける')).handlers.click()};
}

test('unconfigured purchases stay disabled, and anonymous users do not load billing APIs',async()=>{
 const app=await fixture({configured:false});await app.consent();assert.equal(app.find('テスト決済を始める').disabled,true);assert.match(app.texts(),/接続は準備中/);await app.click();assert.equal(app.requests.length,2);assert.equal(app.navigations.length,0);
 const anonymous=page();await mountBillingAccount({session:{enabled:true,user:null},document:anonymous.document,client:{json(){throw Error('must not load');}}});assert.equal(anonymous.root.hidden,true);
});

test('consent gates Checkout; a lost response retains the same idempotency key even when browser storage is blocked',async()=>{
 const app=await fixture({storage:{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}}});assert.equal(app.find('テスト決済を始める').disabled,true);await app.consent();app.setFailure(true);await app.click();app.setFailure(false);await app.click();const sent=app.requests.filter(r=>r.path.endsWith('/checkout'));assert.equal(sent.length,2);assert.equal(sent[0].options.headers['Idempotency-Key'],sent[1].options.headers['Idempotency-Key']);assert.deepEqual(JSON.parse(sent[1].options.body),{packId:'trial-15',testConsent:true});assert.deepEqual(app.navigations,['https://checkout.stripe.com/c/pay/cs_test_SYNTHETIC']);assert.match(app.texts(),/本番の画像生成には使えません/);
});

test('a checkout return asks the authenticated API to verify payment; cancellation grants nothing and an untrusted redirect never opens',async()=>{
 const returned=await fixture({outcome:'?checkout=returned&order='+randomUUID()});assert.equal(returned.confirmCalls(),1);assert.match(returned.texts(),/確認用の残高：10枚/);assert.match(returned.texts(),/本番の生成枠は変わりません/);assert.deepEqual(returned.replacements,['/account#billing-test-panel']);
 const cancelled=await fixture({outcome:'?checkout=cancelled&order='+randomUUID()});assert.equal(cancelled.confirmCalls(),0);assert.match(cancelled.texts(),/支払い完了を確認するまで/);
 const bad=await fixture();await bad.consent();bad.setUrl('https://checkout.stripe.com.evil.example/pay');await bad.click();assert.equal(bad.navigations.length,0);assert.match(bad.texts(),/接続先を確認できません/);
});

test('an interrupted checkout resumes the original order key after consent instead of querying a Session that does not exist',async()=>{
 const retryKey=randomUUID(),order={id:randomUUID(),packId:'test-10',currency:'jpy',credits:10,amount:1000,status:'creating',checkoutUrl:null,retryKey};
 const app=await fixture({initialOrders:[order],storage:{getItem:()=>randomUUID(),setItem(){}}});assert.equal(app.find('支払い状況を確認'),undefined);assert.equal(app.find('テスト決済を続ける').disabled,true);
 await app.consent();await app.find('テスト決済を続ける').handlers.click();const sent=app.requests.filter(r=>r.path.endsWith('/checkout'));assert.equal(sent.length,1);assert.equal(sent[0].options.headers['Idempotency-Key'],retryKey);assert.equal(app.confirmCalls(),0);assert.equal(app.navigations.length,1);
 assert.equal(JSON.parse(sent[0].options.body).packId,'test-10');
 assert.match(app.texts(),/1,000円/);
});

test('a checkout connection error refreshes the persisted order and makes the same receipt resumable',async()=>{
 const app=await fixture();await app.consent();app.setFailure(true);await app.click();const original=app.requests.find(r=>r.path.endsWith('/checkout')).options.headers['Idempotency-Key'];
 app.state.orders=[{id:randomUUID(),packId:'trial-15',currency:'usd',credits:15,amount:199,status:'creating',checkoutUrl:null,retryKey:original}];await app.click();assert.ok(app.find('テスト決済を続ける'));assert.match(app.texts(),/接続を確認できませんでした/);
 app.setFailure(false);await app.find('テスト決済を続ける').handlers.click();assert.ok(app.requests.filter(r=>r.path.endsWith('/checkout')).every(r=>r.options.headers['Idempotency-Key']===original));assert.equal(app.navigations.length,1);
});


test('selecting the six-month option changes the receipt, requires consent again and uses a new request key',async()=>{
 const app=await fixture();
 for(const amount of ['$1.99','$12.99','$76.99'])assert.ok(app.texts().includes(amount));
 await app.consent();
 app.setFailure(true);
 await app.click();
 const half=app.radio('half-100');
 half.checked=true;
 await half.handlers.change();
 assert.equal(app.checkbox().checked,false);
 assert.equal(app.find('テスト決済を始める').disabled,true);
 await app.consent();
 app.setFailure(false);
 await app.click();
 const sent=app.requests.filter(r=>r.path.endsWith('/checkout'));
 assert.equal(sent.length,2);
 assert.notEqual(sent[0].options.headers['Idempotency-Key'],sent[1].options.headers['Idempotency-Key']);
 assert.deepEqual(JSON.parse(sent[1].options.body),{packId:'half-100',testConsent:true});
});

test('the account shows the current month and dates in Japan, disabling unavailable offers',async()=>{
 const app=await fixture({trialEligible:false,activePlan:{
  packId:'half-100',month:2,months:6,nextResetAt:'2028-03-30T15:30:00Z',endsAt:'2028-07-30T15:30:00Z'
 }});
 assert.equal(app.radio('trial-15').disabled,true);
 assert.equal(app.radio('half-100').checked,true);
 assert.match(app.texts(),/6か月プランの2か月目/);
 assert.match(app.texts(),/2028年3月31日/);
 assert.match(app.texts(),/2028年7月31日/);
 assert.equal(app.find('テスト決済を始める').hidden,true);
 const addon=app.radio('storage-50');
 assert.equal(addon.disabled,false);
 addon.checked=true;
 await addon.handlers.change();
 assert.equal(app.find('テスト決済を始める').hidden,false);
 assert.ok(app.texts().includes('制作履歴を50枚に拡張（$1.49）のテスト決済'));
 assert.ok(app.texts().includes('保存枠のみを1か月分'));
 await app.consent();
 await app.click();
 assert.deepEqual(JSON.parse(app.requests.find(r=>r.path.endsWith('/checkout')).options.body),{packId:'storage-50',testConsent:true});
});

test('live consent binds the displayed price and mode, then refreshes the usable balance',async()=>{
 const {liveCatalog}=await import('../backend/billing/catalog.mjs');
 const config={...liveCatalog({activePlan:null,trialEligible:true}),configured:true,webhookConfigured:true};
 const app=page(),balance={textContent:''},get=app.document.getElementById;
 app.document.getElementById=id=>id==='credits-available'?balance:get(id);
 let payload,paid=false;
 const client={json:async(path,opts)=>{
  if(path.endsWith('/status'))return config;
  if(path.endsWith('/orders'))return {orders:[],credits:{available:paid?15:0,used:0,held:0,granted:paid?15:0}};
  payload=JSON.parse(opts.body);paid=true;return {status:'paid'};
 }};
 await mountBillingAccount({session:{enabled:true,user:{id:'owner'}},client,document:app.document,location:{href:'https://example.test/account'},storage:{}});
 const buy=app.find('Stripeの購入確認へ進む');
 assert.equal(buy.disabled,true);
 assert.doesNotMatch(app.texts(),/テスト決済|確認用の残高/);
 assert.match(app.texts(),/1\.99 USD/);
 app.checkbox().checked=true;app.checkbox().handlers.change();
 await buy.handlers.click();
 assert.deepEqual(payload,{packId:'trial-15',purchaseConsent:true,amount:199,currency:'usd',version:config.version});
 assert.equal(balance.textContent,'15枚');
});
