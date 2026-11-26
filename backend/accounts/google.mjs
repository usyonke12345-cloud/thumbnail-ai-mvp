import {OAuth2Client} from 'google-auth-library';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {ApiError} from '../../shared/contracts.mjs';
import {readGoogleConfiguration} from './google-config.mjs';
const random=()=>randomBytes(32).toString('base64url'),hash=value=>createHash('sha256').update(value).digest('hex');
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
function defaultClient(config){
 const client=new OAuth2Client({clientId:config.clientId,clientSecret:config.clientSecret,redirectUri:config.redirectUri});
 client.transporter.interceptors.request.add({resolved:options=>({...options,retry:false,timeout:10000,maxContentLength:128*1024})});
 return client;
}
export function verifiedGoogleProfile(payload,{clientId,nonce,clock=()=>Date.now()}){
 if(!payload||!['accounts.google.com','https://accounts.google.com'].includes(payload.iss)||payload.aud!==clientId||payload.azp!==undefined&&payload.azp!==clientId||!Number.isFinite(payload.exp)||payload.exp*1000<=clock()||!Number.isFinite(payload.iat)||payload.iat*1000>clock()+60000||!equal(payload.nonce,nonce)||typeof payload.sub!=='string'||!/^[-a-zA-Z0-9_]{1,255}$/.test(payload.sub)||payload.email_verified!==true||typeof payload.email!=='string'||payload.email.length>254||!/^([^\s@\x00-\x1f]+)@([^\s@\x00-\x1f]+)\.[^\s@\x00-\x1f]+$/.test(payload.email))fail(401,'GOOGLE_TOKEN_INVALID','Googleの本人確認を完了できませんでした。もう一度お試しください。');
 return {subject:payload.sub,email:payload.email.trim().toLowerCase()};
}
export function appendCookie(res,value){const existing=res.getHeader?.('Set-Cookie');res.setHeader('Set-Cookie',[...(Array.isArray(existing)?existing:existing?[existing]:[]),value]);}
export function createGoogleLogin({accounts,clock=()=>Date.now(),readConfiguration=()=>readGoogleConfiguration({origin:accounts.origin}),makeClient=defaultClient}={}){
 const secure=accounts.origin.startsWith('https:'),cookieName=secure?'__Host-samune_google_flow':'samune_google_flow',cookieOptions=`Path=/; HttpOnly; SameSite=Lax${secure?'; Secure':''}`;
 let cached;
 const browserToken=req=>{const rows=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(cookieName+'='));return rows.length===1&&/^[A-Za-z0-9_-]{43}$/.test(rows[0].slice(cookieName.length+1))?rows[0].slice(cookieName.length+1):null;};
 async function configured(){let config;try{config=await readConfiguration();}catch{fail(503,'GOOGLE_NOT_CONFIGURED','Googleログインは準備中です。');}if(!config)fail(503,'GOOGLE_NOT_CONFIGURED','Googleログインは準備中です。');const key=hash(JSON.stringify(config));if(cached?.key!==key)cached={key,config,client:makeClient(config)};return cached;}
 return {
  async status(req){let enabled;try{await configured();enabled=true;}catch{enabled=false;}const user=accounts.current(req),identity=user?accounts.store.googleIdentity(user.id):null;return {enabled,linked:!!identity,email:identity?.email??null};},
  async start(req,res,body){
   accounts.sameOrigin(req);if(!body||Array.isArray(body)||Object.keys(body).some(key=>!['mode','password'].includes(key))||!['login','link'].includes(body.mode)||body.mode==='login'&&body.password!==undefined)fail(400,'INVALID_GOOGLE_REQUEST','Googleログインの操作を確認してください。');
   if(body.mode==='link'&&(typeof body.password!=='string'||![...body.password].length||[...body.password].length>128))fail(400,'PASSWORD_REQUIRED','現在のパスワードを入力してください。');
   const {config,client}=await configured();accounts.store.rate(hash('google-start:'+req.socket.remoteAddress),20,60000);
   let proof=null;if(body.mode==='link'){proof=await accounts.confirmPassword(req,body.password);if(accounts.store.googleIdentity(proof.user.id))fail(409,'GOOGLE_ALREADY_LINKED','このアカウントはGoogle連携済みです。');}else if(accounts.current(req))fail(409,'GOOGLE_ALREADY_SIGNED_IN','別のアカウントで入る場合は、先にログアウトしてください。');
   const state=random(),browser=random(),nonce=random(),verifier=random(),challenge=createHash('sha256').update(verifier).digest('base64url');
   accounts.store.addGoogleFlow({stateHash:hash(state),browserHash:hash(browser),nonce,verifier,mode:body.mode,userId:proof?.user.id??null,sessionHash:proof?.sessionHash??null,clientId:config.clientId,expiresAt:clock()+5*60000});
   appendCookie(res,`${cookieName}=${browser}; Max-Age=300; ${cookieOptions}`);
   const authorizationUrl=client.generateAuthUrl({scope:['openid','email'],access_type:'online',prompt:'select_account',response_type:'code',state,nonce,code_challenge:challenge,code_challenge_method:'S256'});
   return {authorizationUrl};
  },
  async callback(req,res){
   const redirect=label=>{res.writeHead(303,{Location:'/account?google='+label,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();};
   try{
    if(req.headers.host!==new URL(accounts.origin).host)fail(400,'GOOGLE_STATE_INVALID','Googleログインを開始し直してください。');
    const params=new URL(req.url,accounts.origin).searchParams,state=params.get('state'),browser=browserToken(req);
    if(!state||!/^[A-Za-z0-9_-]{43}$/.test(state)||!browser||['state','code','error'].some(key=>params.getAll(key).length>1))fail(400,'GOOGLE_STATE_INVALID','Googleログインを開始し直してください。');
    const flow=accounts.store.consumeGoogleFlow(hash(state),hash(browser));if(!flow)fail(400,'GOOGLE_STATE_INVALID','Googleログインを開始し直してください。');
    appendCookie(res,`${cookieName}=; Max-Age=0; ${cookieOptions}`);
    if(params.has('error'))return redirect(params.get('error')==='access_denied'?'cancelled':'failed');
    const code=params.get('code');if(!code||code.length>4096)fail(400,'GOOGLE_STATE_INVALID','Googleログインを開始し直してください。');
    const {config,client}=await configured();if(flow.client_id!==config.clientId)fail(400,'GOOGLE_STATE_INVALID','Googleログインを開始し直してください。');
    const {tokens}=await client.getToken({code,codeVerifier:flow.verifier,redirect_uri:config.redirectUri});
    if(typeof tokens?.id_token!=='string'||tokens.id_token.length>16384)fail(401,'GOOGLE_TOKEN_INVALID','Googleの本人確認を完了できませんでした。');
    const ticket=await client.verifyIdToken({idToken:tokens.id_token,audience:config.clientId});
    const profile=verifiedGoogleProfile(ticket.getPayload(),{clientId:config.clientId,nonce:flow.nonce,clock});
    if(flow.mode==='link'&&accounts.store.session(flow.session_hash)?.id!==flow.user_id)fail(401,'GOOGLE_LINK_EXPIRED','ログインし直してGoogle連携をお試しください。');
    const user=accounts.store.resolveGoogleIdentity(profile,flow.mode==='link'?flow.user_id:null);
    if(flow.mode==='link')accounts.store.removeSession(flow.session_hash);
    accounts.issueSession(req,res,user);return redirect(flow.mode==='link'?'linked':'signed_in');
   }catch(error){
    // SDK errors may contain client secrets, codes and tokens. Never forward,
    // log or persist them. Only a fixed local outcome label is returned.
    const labels={GOOGLE_STATE_INVALID:'expired',GOOGLE_EMAIL_EXISTS:'existing',GOOGLE_IDENTITY_CONFLICT:'conflict',GOOGLE_LINK_EXPIRED:'expired',GOOGLE_NOT_CONFIGURED:'unavailable'};
    return redirect(labels[error.code]??'failed');
   }
  }
 };
}
