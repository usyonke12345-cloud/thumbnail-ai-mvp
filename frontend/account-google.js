import {accountClient} from './account-client.js';
export const googleOutcomeMessages={cancelled:'Googleログインをキャンセルしました。',expired:'Googleログインの確認期限が切れたか、画面が変わりました。もう一度お試しください。',existing:'同じメールアドレスのアカウントが登録されています。メールとパスワードでログインし、アカウント画面からGoogleを連携してください。',conflict:'このGoogleアカウントは別のアカウントに連携済みです。',failed:'Googleログインを完了できませんでした。もう一度お試しください。',unavailable:'Googleログインは準備中です。'};
export async function mountGoogleAccount({session,document=globalThis.document,fetchImpl=(...args)=>globalThis.fetch(...args),client=accountClient,navigate=url=>location.assign(url)}={}){
 if(!session.enabled)return;
 const $=id=>document.getElementById(id),status=$('account-status');
 let config={enabled:false,linked:false,email:null};try{const response=await fetchImpl('/api/v1/account/google/status',{cache:'no-store',credentials:'same-origin'});if(response.ok)config=await response.json();}catch{}
 if(session.user){$('google-link-panel').hidden=false;$('google-link-status').textContent=config.linked?'Google連携済み'+(config.email?'：'+config.email:''):config.enabled?'Googleアカウントを連携できます。':'Google連携は準備中です。';$('google-link-fields').hidden=!config.enabled||config.linked;}
 else{$('google-login-panel').hidden=false;$('google-login').disabled=!config.enabled;$('google-availability').textContent=config.enabled?'Googleアカウントで登録・ログインできます。':'Googleログインは準備中です。';}
 async function start(mode){const button=$(mode==='login'?'google-login':'google-link');if(button.disabled)return;button.disabled=true;status.textContent='Googleのログイン画面を開いています。';
  try{const body={mode,...(mode==='link'?{password:$('google-link-password').value}:{})},options={method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)};
   const response=mode==='link'?await client.request('/api/v1/account/google/start',options):await fetchImpl('/api/v1/account/google/start',options),data=await response.json();if(!response.ok)throw Error(data.error?.message??'Googleログインを開始できませんでした。');
   const target=new URL(data.authorizationUrl);if(target.origin!=='https://accounts.google.com'||target.pathname!=='/o/oauth2/v2/auth')throw Error('Googleログインの接続先を確認できませんでした。');navigate(target.href);
  }catch(error){status.textContent=error.message;button.disabled=false;}finally{$('google-link-password').value='';}
 }
 $('google-login').addEventListener('click',()=>start('login'));$('google-link').addEventListener('click',()=>start('link'));
 return config;
}
