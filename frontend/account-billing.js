import {accountClient} from './account-client.js';
const labels={creating:'受付を確認中',open:'支払い待ち',pending:'支払い確認中',paid:'テスト分を反映済み',expired:'受付期限切れ',review:'支払いの確認が必要です'};
export async function mountBillingAccount({session,document=globalThis.document,client=accountClient,navigate=url=>location.assign(url),location=globalThis.location,history=globalThis.history,storage}={}){
 if(!session.enabled||!session.user)return;
 const root=document.getElementById('billing-test-panel');if(!root)return;
 const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;return node;},title=el('h2','生成枠の購入テスト'),notice=el('p','テスト環境です。実際のお金は動きません。反映される確認用の枚数は、本番の画像生成には使えません。'),price=el('p'),wallet=el('p'),status=el('p'),list=el('div'),buy=el('button','テスト決済を始める'),refresh=el('button','購入履歴を更新'),consent=el('input'),consentLabel=el('label','テスト用の残高に反映されることを確認しました。');
 root.hidden=false;notice.className='test-payment-notice';price.className='test-payment-price';wallet.className='test-payment-wallet';status.setAttribute('role','status');buy.type=refresh.type='button';buy.disabled=true;refresh.className='secondary';consent.type='checkbox';consentLabel.className='test-payment-consent';consentLabel.prepend(consent);root.replaceChildren(title,notice,price,wallet,consentLabel,buy,refresh,status,list);
 const key='samune-test-checkout:'+session.user.id;let requestKey,orders=[],configured=false,busy=false;
 try{storage??=globalThis.sessionStorage;const saved=storage?.getItem(key);if(/^[-a-zA-Z0-9_]{16,120}$/.test(saved??''))requestKey=saved;}catch{}
 const remember=value=>{requestKey=value;try{if(value)storage?.setItem(key,value);else storage?.removeItem(key);}catch{}};
 function target(url){const parsed=new URL(url);if(parsed.origin!=='https://checkout.stripe.com'||parsed.username||parsed.password)throw Error('決済画面の接続先を確認できませんでした。');return parsed.href;}
 function render(){
  list.replaceChildren();for(const order of orders){const card=el('article'),heading=el('h3',`${order.credits}枚分・${new Intl.NumberFormat('ja-JP').format(order.amount)}円（テスト）`),state=el('p',labels[order.status]??'確認中');card.append(heading,state);
   if(order.status==='creating'){const resume=el('button','決済画面を開き直す');resume.type='button';resume.className='secondary';resume.disabled=!configured||busy||!consent.checked;resume.addEventListener('click',()=>{if(!resume.disabled)return startCheckout(order);});card.append(resume);}
   else if(['open','pending'].includes(order.status)){const check=el('button','支払い状況を確認');check.type='button';check.className='secondary';check.addEventListener('click',async()=>{check.disabled=true;try{await confirm(order.id);}catch(error){status.textContent=error.message;check.disabled=false;}});card.append(check);}
   if(order.checkoutUrl){const link=el('a','このテスト決済を続ける');try{link.href=target(order.checkoutUrl);card.append(link);}catch{}}
   list.append(card);
  }
  buy.disabled=!configured||busy||!consent.checked;const open=orders.find(row=>['open','pending','creating'].includes(row.status));buy.textContent=open?'テスト決済を続ける':'テスト決済を始める';
 }
 async function load(){const [config,data]=await Promise.all([client.json('/api/v1/account/billing/status'),client.json('/api/v1/account/billing/orders')]);configured=config.configured;orders=data.orders;const pack=config.packs[0];price.textContent=`${pack.credits}枚分・${new Intl.NumberFormat('ja-JP').format(pack.amount)}円（テスト表示額）`;wallet.textContent=`確認用の残高：${data.testCredits.available}枚`;if(!configured)status.textContent='テスト決済の接続は準備中です。正式な販売価格は未定です。';render();}
 async function confirm(id){const data=await client.json('/api/v1/account/billing/orders/'+encodeURIComponent(id)+'/confirm',{method:'POST'});if(['paid','expired','review'].includes(data.order.status))remember(null);await load();status.textContent=data.order.status==='paid'?'支払い完了を確認し、確認用の残高へ反映しました。本番の生成枠は変わりません。':labels[data.order.status]??'確認中です。';}
 consent.addEventListener('change',render);
 refresh.addEventListener('click',async()=>{refresh.disabled=true;status.textContent='';try{await load();}catch(error){status.textContent=error.message;}finally{refresh.disabled=false;}});
 async function startCheckout(open=orders.find(row=>['open','pending','creating'].includes(row.status))){
  if(!configured||busy||!consent.checked)return;busy=true;status.textContent='決済画面を開いています。';render();
  try{if(open?.checkoutUrl){navigate(target(open.checkoutUrl));return;}if(open?.retryKey)remember(open.retryKey);if(!requestKey)remember(crypto.randomUUID());const order=await client.json('/api/v1/account/billing/checkout',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':requestKey},body:JSON.stringify({packId:'test-10',testConsent:true})});if(!order.checkoutUrl){remember(null);await load();status.textContent=labels[order.status]??'購入履歴を確認してください。';return;}navigate(target(order.checkoutUrl));}
  catch(error){try{await load();}catch{}status.textContent=error.message;}
  finally{busy=false;render();}
 }
 buy.addEventListener('click',()=>{if(!buy.disabled)return startCheckout();});
 try{await load();const params=new URL(location.href).searchParams,outcome=params.get('checkout'),orderId=params.get('order');if(outcome){history.replaceState(null,'','/account');if(outcome==='returned'&&/^[a-f0-9-]{36}$/.test(orderId??''))await confirm(orderId);else if(outcome==='cancelled')status.textContent='決済画面から戻りました。支払い完了を確認するまで残高は増えません。';}}catch(error){status.textContent=error.message;}
}
