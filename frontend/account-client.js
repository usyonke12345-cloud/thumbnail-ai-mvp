export function createAccountClient({fetchImpl=(...args)=>globalThis.fetch(...args)}={}){
 let initial;
 async function session(){if(!initial)initial=fetchImpl('/api/v1/account/session',{cache:'no-store',credentials:'same-origin'}).then(async response=>{if(!response.ok)throw Error('ログイン状態を確認できません。画面を開き直してください。');return response.json();});return initial;}
 async function request(path,options={}){
  const state=await session();if(!state.enabled)return fetchImpl(path,options);
  if(!state.user)throw Error('ログインしてください。');
  const headers=new Headers(options.headers);headers.set('X-Account-ID',state.user.id);
  const method=(options.method??'GET').toUpperCase();
  if(!['GET','HEAD'].includes(method))headers.set('X-CSRF-Token',state.csrfToken);
  if(method==='POST'&&['/api/v1/complete-thumbnail','/api/v1/complete-thumbnail-batch'].includes(path)&&!headers.has('Idempotency-Key'))headers.set('Idempotency-Key',crypto.randomUUID());
  const response=await fetchImpl(path,{...options,headers,credentials:'same-origin',cache:'no-store'});
  if(response.status===401){globalThis.dispatchEvent?.(new Event('samune-session-ended'));}
  return response;
 }
 async function json(path,options){const response=await request(path,options),value=await response.json();if(!response.ok)throw Error(value.error?.message??'操作を完了できませんでした。');return value;}
 return {session,request,json};
}
export const accountClient=createAccountClient();
export async function mountAccountMenu(root){
 const session=await accountClient.session();if(!session.enabled||!root)return;
 const link=document.createElement('a');link.href='/account';link.className='editor-home-link';link.textContent='アカウント・残り枚数';root.replaceChildren(link);
 const leave=()=>location.replace('/account');globalThis.addEventListener('samune-session-ended',leave);
 const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('samune-account-session'):null;channel?.addEventListener('message',leave);
 const check=async()=>{if(document.visibilityState==='hidden')return;try{const response=await fetch('/api/v1/account/session',{cache:'no-store'});if(response.ok&&(await response.json()).user?.id!==session.user.id)leave();}catch{}};
 document.addEventListener('visibilitychange',check);globalThis.addEventListener('pageshow',event=>{if(event.persisted)leave();});
}
