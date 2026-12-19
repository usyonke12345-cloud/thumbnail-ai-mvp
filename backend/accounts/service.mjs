import {scrypt,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {runtimePaths} from '../runtime-paths.mjs';
import {ApiError} from '../../shared/contracts.mjs';
import {createAccountStore} from './store.mjs';
const derive=promisify(scrypt),digest=value=>createHash('sha256').update(value).digest('hex');
const SESSION_MS=7*24*60*60*1000;
const DUMMY_PASSWORD='scrypt-32768-8-3$'+'0'.repeat(32)+'$'+'0'.repeat(128);
const error=(status,code,message)=>{throw new ApiError(status,code,message);};
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export async function hashPassword(password,salt=randomBytes(16).toString('hex')){const key=await derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024});return 'scrypt-32768-8-3$'+salt+'$'+key.toString('hex');}
async function verify(password,stored){const [version,salt,key]=(stored??'').split('$');if(version!=='scrypt-32768-8-3'||!/^[a-f0-9]{32}$/.test(salt??'')||!/^[a-f0-9]{128}$/.test(key??''))return false;return equal(await hashPassword(password,salt),stored);}
export const defaultAccountDatabase=runtimePaths().accountDatabase;
export function createAccountService({origin,store=createAccountStore({filename:defaultAccountDatabase}),allowLocalDevelopment=false,clock=()=>Date.now()}={}){
 const url=new URL(origin),loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
 if(url.origin!==origin||!['http:','https:'].includes(url.protocol)||(!loopback&&url.protocol!=='https:')||url.username||url.password)throw Error('An exact HTTPS account origin is required (HTTP is allowed on loopback only)');
 if(allowLocalDevelopment&&!loopback)throw Error('Local development access cannot be enabled for a public origin');
 const cookieName=url.protocol==='https:'?'__Host-samune_session':'samune_local_session',cookieOptions=`Path=/; HttpOnly; SameSite=Strict${url.protocol==='https:'?'; Secure':''}`;
 let passwordOperations=0;store.recoverStale();
 const token=req=>{const value=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));return value.length===1&&/^[A-Za-z0-9_-]{43}$/.test(value[0].slice(cookieName.length+1))?value[0].slice(cookieName.length+1):null;};
 const current=req=>{const raw=token(req);return raw?store.session(digest(raw)):null;};
 function sameOrigin(req){if(req.headers.host!==url.host||req.headers.origin!==origin)error(403,'ORIGIN_REQUIRED','このサイトの画面から操作してください。');}
 function requireUser(req,mutating=false){const user=current(req);if(!user)error(401,'AUTH_REQUIRED','ログインしてください。');if(req.headers['x-account-id']!==undefined&&req.headers['x-account-id']!==user.id)error(409,'SESSION_CHANGED','ログイン中のアカウントが変わりました。画面を開き直してください。');if(mutating){sameOrigin(req);if(!equal(req.headers['x-csrf-token'],digest('csrf:'+token(req))))error(403,'CSRF_REQUIRED','ログイン状態を確認し、画面を開き直してください。');}return user;}
 const setSession=(req,res,user)=>{const old=token(req);if(old)store.removeSession(digest(old));const raw=randomBytes(32).toString('base64url');store.addSession(digest(raw),user.id,clock()+SESSION_MS);const previous=res.getHeader?.('Set-Cookie'),cookie=`${cookieName}=${raw}; Max-Age=${SESSION_MS/1000}; ${cookieOptions}`;res.setHeader('Set-Cookie',previous?[...(Array.isArray(previous)?previous:[previous]),cookie]:cookie);return {enabled:true,user,credits:store.balance(user.id),csrfToken:digest('csrf:'+raw)};};
 return {store,origin,close:()=>store.close(),current,requireUser,sameOrigin,issueSession:setSession,
  async confirmPassword(req,password){const user=requireUser(req,true);if(typeof password!=='string'||!password.length||Buffer.byteLength(password)>512)error(400,'PASSWORD_REQUIRED','現在のパスワードを入力してください。');store.rate(digest('reauth:'+user.id),6,15*60*1000);if(passwordOperations>=2)error(429,'AUTH_RATE_LIMIT','処理中です。少し待ってからお試しください。');passwordOperations++;try{const row=store.accountByEmail(user.email),stored=row?.password_hash?.startsWith('scrypt-')?row.password_hash:DUMMY_PASSWORD;if(!await verify(password,stored))error(401,'LOGIN_FAILED','現在のパスワードを確認してください。');return {user,sessionHash:digest(token(req))};}finally{passwordOperations--;}} ,
  development(req){if(!allowLocalDevelopment||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers.host!==url.host)return false;try{return new URL(req.headers.referer).origin===origin&&new URL(req.headers.referer).pathname==='/editor-dev';}catch{return false;}},
  localDevelopmentPage(req){return allowLocalDevelopment&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)&&req.headers.host===url.host;},
  me(req){const user=current(req);if(req.headers['x-account-id']!==undefined)requireUser(req);return {enabled:true,user,credits:user?store.balance(user.id):null,csrfToken:user?digest('csrf:'+token(req)):null};},
  async authenticate(req,res,body,register=false){
   sameOrigin(req);if(!body||Array.isArray(body)||Object.keys(body).some(key=>!['email','password'].includes(key))||typeof body.email!=='string'||body.email.length>254||typeof body.password!=='string'||Buffer.byteLength(body.password)>512)error(400,'INVALID_ACCOUNT','メールアドレスとパスワードを確認してください。');
   const email=body.email.trim().toLowerCase(),password=body.password;
   if(!/^[^\s@\u0000-\u001f]+@[^\s@\u0000-\u001f]+\.[^\s@\u0000-\u001f]+$/.test(email)||[...password].length>128||(register?[...password].length<15:!password.length))error(400,'INVALID_ACCOUNT','メールアドレスと15〜128文字のパスワードを入力してください。');
   const ip=req.socket.remoteAddress??'unknown';store.rate(digest('ip:'+ip),30,60*1000);store.rate(digest((register?'signup:':'login:')+email),register?5:10,15*60*1000);if(register)store.rate(digest('signup-ip:'+ip),5,60*60*1000);
   if(passwordOperations>=2)error(429,'AUTH_RATE_LIMIT','処理中です。少し待ってからお試しください。');passwordOperations++;
   try{let user;if(register){user=store.create(email,await hashPassword(password));}else{const row=store.accountByEmail(email),stored=row?.password_hash?.startsWith('scrypt-')?row.password_hash:DUMMY_PASSWORD;const match=await verify(password,stored);user=match&&row?store.account(row.id):null;if(!user)error(401,'LOGIN_FAILED','メールアドレスまたはパスワードが違います。');}return setSession(req,res,user);}finally{passwordOperations--;}
  },
  logout(req,res){requireUser(req,true);const raw=token(req);store.removeSession(digest(raw));res.setHeader('Set-Cookie',`${cookieName}=; Max-Age=0; ${cookieOptions}`);return {ok:true};},
  closeAccount(req,res,body){
   const user=requireUser(req,true);
   if(!body||Array.isArray(body)||Object.keys(body).length!==1||body.confirmation!=='退会')error(400,'CLOSE_ACCOUNT_CONFIRMATION','確認欄に「退会」と入力してください。');
   store.closeAccount(user.id);
   res.setHeader('Set-Cookie',`${cookieName}=; Max-Age=0; ${cookieOptions}`);
   return {ok:true};
  },
  async generation(req,body,count,run){const user=requireUser(req,true);store.recoverStale();const started=store.begin(user.id,req.headers['idempotency-key'],body,count);if(started.replay)return store.replay(started.job);
   try{const response=await run(user.id);const accountGeneration=store.complete(started.job,body.title,response);return {...response,accountGeneration};}catch(failure){store.fail(started.job,failure);throw failure;}
  }
 };
}
