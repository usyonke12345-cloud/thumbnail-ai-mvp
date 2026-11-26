import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mountBillingAccount} from '../frontend/account-billing.js';
function page(){
 class Element{constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.handlers={};this.disabled=false;this.hidden=true;}setAttribute(name,value){this[name]=value;}append(...values){this.children.push(...values);}prepend(...values){this.children.unshift(...values);}replaceChildren(...values){this.children=values;}addEventListener(name,handler){this.handlers[name]=handler;}}
 const root=new Element('section'),document={createElement:tag=>new Element(tag),getElementById:id=>id==='billing-test-panel'?root:null},all=()=>{const nodes=[];function visit(node){nodes.push(node);node.children.forEach(visit);}visit(root);return nodes;};
 return {root,document,find:text=>all().find(n=>n.textContent===text),checkbox:()=>all().find(n=>n.type==='checkbox'),texts:()=>all().map(n=>n.textContent).join('\n')};
}
async function fixture({configured=true,outcome='',storage,initialOrders=[]}={}){
 const view=page(),requests=[],navigations=[],replacements=[],state={orders:initialOrders,testCredits:{available:0,granted:0,revoked:0}};let fail=false,url='https://checkout.stripe.com/c/pay/cs_test_SYNTHETIC',confirmCalls=0;
 const client={async json(path,options){requests.push({path,options});if(path.endsWith('/status'))return {configured,packs:[{credits:10,amount:1000}]};if(path.endsWith('/orders'))return structuredClone(state);if(path.endsWith('/confirm')){confirmCalls++;state.testCredits={available:10,granted:10,revoked:0};return {order:{status:'paid'},testCredits:state.testCredits};}if(path.endsWith('/checkout')){if(fail)throw Error('接続を確認できませんでした。');return {checkoutUrl:url};}throw Error('Unexpected test path');}};
 await mountBillingAccount({session:{enabled:true,user:{id:'synthetic-user'}},document:view.document,client,navigate:value=>navigations.push(value),location:{href:'http://127.0.0.1:3004/account'+outcome},history:{replaceState:(_a,_b,url)=>replacements.push(url)},storage});
 const consent=async()=>{view.checkbox().checked=true;await view.checkbox().handlers.change();};
 return {...view,requests,navigations,replacements,consent,confirmCalls:()=>confirmCalls,setFailure:value=>fail=value,setUrl:value=>url=value,state,click:()=>(view.find('テスト決済を始める')??view.find('テスト決済を続ける')).handlers.click()};
}

test('unconfigured purchases stay disabled, and anonymous users do not load billing APIs',async()=>{
 const app=await fixture({configured:false});await app.consent();assert.equal(app.find('テスト決済を始める').disabled,true);assert.match(app.texts(),/接続は準備中/);await app.click();assert.equal(app.requests.length,2);assert.equal(app.navigations.length,0);
 const anonymous=page();await mountBillingAccount({session:{enabled:true,user:null},document:anonymous.document,client:{json(){throw Error('must not load');}}});assert.equal(anonymous.root.hidden,true);
});

test('consent gates Checkout; a lost response retains the same idempotency key even when browser storage is blocked',async()=>{
 const app=await fixture({storage:{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}}});assert.equal(app.find('テスト決済を始める').disabled,true);await app.consent();app.setFailure(true);await app.click();app.setFailure(false);await app.click();const sent=app.requests.filter(r=>r.path.endsWith('/checkout'));assert.equal(sent.length,2);assert.equal(sent[0].options.headers['Idempotency-Key'],sent[1].options.headers['Idempotency-Key']);assert.deepEqual(JSON.parse(sent[1].options.body),{packId:'test-10',testConsent:true});assert.deepEqual(app.navigations,['https://checkout.stripe.com/c/pay/cs_test_SYNTHETIC']);assert.match(app.texts(),/本番の画像生成には使えません/);
});

test('a checkout return asks the authenticated API to verify payment; cancellation grants nothing and an untrusted redirect never opens',async()=>{
 const returned=await fixture({outcome:'?checkout=returned&order='+randomUUID()});assert.equal(returned.confirmCalls(),1);assert.match(returned.texts(),/確認用の残高：10枚/);assert.match(returned.texts(),/本番の生成枠は変わりません/);assert.deepEqual(returned.replacements,['/account']);
 const cancelled=await fixture({outcome:'?checkout=cancelled&order='+randomUUID()});assert.equal(cancelled.confirmCalls(),0);assert.match(cancelled.texts(),/支払い完了を確認するまで/);
 const bad=await fixture();await bad.consent();bad.setUrl('https://checkout.stripe.com.evil.example/pay');await bad.click();assert.equal(bad.navigations.length,0);assert.match(bad.texts(),/接続先を確認できません/);
});

test('an interrupted checkout resumes the original order key after consent instead of querying a Session that does not exist',async()=>{
 const retryKey=randomUUID(),order={id:randomUUID(),credits:10,amount:1000,status:'creating',checkoutUrl:null,retryKey};
 const app=await fixture({initialOrders:[order],storage:{getItem:()=>randomUUID(),setItem(){}}});assert.equal(app.find('支払い状況を確認'),undefined);assert.equal(app.find('決済画面を開き直す').disabled,true);
 await app.consent();await app.find('決済画面を開き直す').handlers.click();const sent=app.requests.filter(r=>r.path.endsWith('/checkout'));assert.equal(sent.length,1);assert.equal(sent[0].options.headers['Idempotency-Key'],retryKey);assert.equal(app.confirmCalls(),0);assert.equal(app.navigations.length,1);
});

test('a checkout connection error refreshes the persisted order and makes the same receipt resumable',async()=>{
 const app=await fixture();await app.consent();app.setFailure(true);await app.click();const original=app.requests.find(r=>r.path.endsWith('/checkout')).options.headers['Idempotency-Key'];
 app.state.orders=[{id:randomUUID(),credits:10,amount:1000,status:'creating',checkoutUrl:null,retryKey:original}];await app.click();assert.ok(app.find('決済画面を開き直す'));assert.match(app.texts(),/接続を確認できませんでした/);
 app.setFailure(false);await app.find('決済画面を開き直す').handlers.click();assert.ok(app.requests.filter(r=>r.path.endsWith('/checkout')).every(r=>r.options.headers['Idempotency-Key']===original));assert.equal(app.navigations.length,1);
});
