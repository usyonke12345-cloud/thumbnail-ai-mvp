import {mountBillingAccount} from './account-billing.js';
import {accountClient} from './account-client.js';
import {mountGoogleAccount,googleOutcomeMessages} from './account-google.js';
const $=id=>document.getElementById(id),form=$('account-form'),status=$('account-status');let register=false;
// Preserve the pricing destination only for sign-in attempts from that section.
const billingHash = '#billing-test-panel';
const afterLogin = () => location.hash === billingHash ? '/account' + billingHash : '/editor';
function googleDestination() {
 try {
  const destination = sessionStorage.getItem('samune-login-destination');
  sessionStorage.removeItem('samune-login-destination');
  if (destination === billingHash) return '/account' + billingHash;
 } catch {}
 return afterLogin();
}
const notify=()=>{if(typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel('samune-account-session');channel.postMessage('changed');channel.close();}};
form.addEventListener('submit',async event=>{event.preventDefault();$('account-submit').disabled=$('account-toggle').disabled=true;status.textContent=register?'アカウントを作成しています。':'ログインしています。';try{const response=await fetch('/api/v1/account/'+(register?'register':'login'),{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({email:$('email').value,password:$('password').value})}),data=await response.json();if(!response.ok)throw Error(data.error?.message??'ログインできませんでした。');$('password').value='';notify();if(location.hash===billingHash)location.reload();else location.assign('/editor');}catch(error){status.textContent=error.message;}finally{$('account-submit').disabled=$('account-toggle').disabled=false;}});
$('account-toggle').addEventListener('click',()=>{register=!register;$('account-heading').textContent=register?'アカウントを作成':'ログイン';$('account-submit').textContent=register?'アカウントを作成':'ログイン';$('account-toggle').textContent=register?'ログインに戻る':'アカウントを作成する';$('password').autocomplete=register?'new-password':'current-password';$('password').minLength=register?15:1;$('password-help').hidden=!register;status.textContent='';});
$('account-logout').addEventListener('click',async()=>{const button=$('account-logout');button.disabled=true;try{await accountClient.json('/api/v1/account/logout',{method:'POST'});notify();location.replace('/account');}catch(error){status.textContent=error.message;button.disabled=false;}});
$('account-close-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const button=$('account-close-submit'),message=$('account-close-status'),confirmation=$('account-close-confirmation').value.trim();
 if(button.disabled)return;
 if(confirmation!=='退会'){message.textContent='確認欄に「退会」と入力してください。';return;}
 button.disabled=true;
 message.textContent='退会を処理しています。';
 try{
  await accountClient.json('/api/v1/account/close',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmation})});
  notify();
  location.replace('/account?closed=1');
 }catch(error){message.textContent=error.message;button.disabled=false;}
});
try{const session=await accountClient.session();if(!session.enabled){status.textContent='アカウント機能は準備中です。';}else if(session.user){$('account-heading').textContent='アカウント';$('account-summary').hidden=false;$('account-email').textContent=session.user.email;for(const key of ['available','held','used'])$('credits-'+key).textContent=session.credits[key]+'枚';status.textContent='';}else{form.hidden=false;status.textContent='';}
 const google=await mountGoogleAccount({session,navigate(url){
  try { sessionStorage.setItem('samune-login-destination',location.hash); } catch {}
  location.assign(url);
 }}),outcome=new URL(location.href).searchParams.get('google');
 if(outcome){history.replaceState(null,'','/account');if(outcome==='signed_in'&&session.user&&google?.linked){notify();location.replace(googleDestination());}else if(outcome==='linked'&&session.user&&google?.linked){notify();status.textContent='Googleを連携しました。制作履歴と生成枠は同じアカウントのものを使います。';}else if(googleOutcomeMessages[outcome])status.textContent=googleOutcomeMessages[outcome];}
 await mountBillingAccount({session});
 if(session.user)$('account-close').hidden=false;
 else if(session.enabled&&new URL(location.href).searchParams.get('closed')==='1'){
  status.textContent='退会が完了しました。';
  history.replaceState(null,'','/account');
 }
}catch(error){status.textContent=error.message;}
