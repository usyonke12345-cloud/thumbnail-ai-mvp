import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {generateKeyPairSync,sign,randomUUID,createHash} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {OAuth2Client} from 'google-auth-library';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {createAccountService} from '../backend/accounts/service.mjs';
import {createGoogleLogin} from '../backend/accounts/google.mjs';
import {parseGoogleClientDocument,readGoogleConfiguration} from '../backend/accounts/google-config.mjs';
import {importGoogleClient} from '../scripts/import-google-oauth.mjs';
import {makeServer} from '../backend/server.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const CLIENT_ID='123456789-synthetic-client.apps.googleusercontent.com',CLIENT_SECRET='synthetic-client-secret-never-real';
const signJwt=(payload,key=privateKey)=>{const encoded=[{alg:'RS256',kid:'synthetic-key',typ:'JWT'},payload].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');return encoded+'.'+sign('RSA-SHA256',Buffer.from(encoded),key).toString('base64url');};
const flowCookie=response=>response.headers.getSetCookie().find(x=>x.startsWith('samune_google_flow=')).split(';')[0];
const sessionCookie=response=>response.headers.getSetCookie().find(x=>x.startsWith('samune_local_session='))?.split(';')[0];
async function fixture(){
 let now=Date.now(),configured=true,profile={subject:'google-subject-one',email:'google-one@example.test'},patch={},signatureKey=privateKey,exchangeFailure=false,exchanges=0;
 const store=createAccountStore({filename:':memory:',clock:()=>now}),accounts={},starts=new Map();
 const server=makeServer({accounts,googleLoginFactory:()=>createGoogleLogin({accounts,clock:()=>now,readConfiguration:async()=>configured?{clientId:CLIENT_ID,clientSecret:CLIENT_SECRET,redirectUri:origin+'/api/v1/account/google/callback'}:null,makeClient:config=>{
  const client=new OAuth2Client(config),generate=client.generateAuthUrl.bind(client);
  client.generateAuthUrl=options=>{const url=generate(options);starts.set(options.state,new URL(url));return url;};
  // Only network distribution is replaced. The production Google library still
  // parses and verifies the locally RSA-signed token, issuer, audience and time.
  client.getFederatedSignonCertsAsync=async()=>({certs:{'synthetic-key':publicKey.export({type:'spki',format:'pem'})}});
  client.getToken=async options=>{exchanges++;if(exchangeFailure)throw Error('SYNTHETIC_UPSTREAM_SECRET '+CLIENT_SECRET);const state=options.code.replace(/^synthetic-code:/,''),url=starts.get(state);assert.ok(url);assert.equal(options.redirect_uri,config.redirectUri);assert.equal(createHash('sha256').update(options.codeVerifier).digest('base64url'),url.searchParams.get('code_challenge'));const issued=Math.floor(Date.now()/1000);return {tokens:{id_token:signJwt({iss:'https://accounts.google.com',aud:config.clientId,sub:profile.subject,email:profile.email,email_verified:true,iat:issued,exp:issued+3600,nonce:url.searchParams.get('nonce'),...patch},signatureKey),access_token:'synthetic-unused-access-token'}};};
  return client;
 }})});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;Object.assign(accounts,createAccountService({origin,store,clock:()=>now}));
 async function request(path,{user,body,headers={},method=body===undefined?'GET':'POST'}={}){return fetch(origin+path,{redirect:'manual',method,headers:{...(user?{Cookie:user.cookie,'X-Account-ID':user.id,'X-CSRF-Token':user.csrf}:{}),...(method==='POST'?{Origin:origin,'Content-Type':'application/json'}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}
 async function register(name){const response=await request('/api/v1/account/register',{body:{email:name+'@example.test',password:'Synthetic password to link 123!'}});assert.equal(response.status,201);const data=await response.json();return {id:data.user.id,csrf:data.csrfToken,cookie:sessionCookie(response)};}
 async function start(options={}){const response=await request('/api/v1/account/google/start',{body:{mode:'login'},...options});assert.equal(response.status,200);const value=await response.json(),url=new URL(value.authorizationUrl);return {response,url,state:url.searchParams.get('state'),cookie:flowCookie(response)};}
 async function finish(flow,{cookie=flow.cookie,query=''}={}){return request('/api/v1/account/google/callback?state='+flow.state+'&code='+encodeURIComponent('synthetic-code:'+flow.state)+query,{headers:{Cookie:cookie}});}
 return {origin,store,accounts,request,register,start,finish,exchanges:()=>exchanges,setConfigured:value=>configured=value,setProfile:value=>profile=value,setPatch:value=>patch=value,setSignatureKey:value=>signatureKey=value,setFailure:value=>exchangeFailure=value,advance:ms=>now+=ms,async close(){await new Promise(resolve=>server.close(resolve));store.close();}};
}

test('Google configuration stays disabled without credentials and never leaks client secrets or makes upstream calls',async()=>{
 const app=await fixture();try{app.setConfigured(false);const status=await (await app.request('/api/v1/account/google/status')).json();assert.deepEqual(status,{enabled:false,linked:false,email:null});const response=await app.request('/api/v1/account/google/start',{body:{mode:'login'}});assert.equal(response.status,503);assert.ok(!JSON.stringify(await response.json()).includes(CLIENT_SECRET));assert.equal(app.exchanges(),0);app.setConfigured(true);assert.equal((await (await app.request('/api/v1/account/google/status')).json()).enabled,true);assert.equal(app.exchanges(),0);}finally{await app.close();}
});

test('Google login uses state, browser binding, nonce and PKCE with only sign-in scopes; a new account has zero credits',async()=>{
 const app=await fixture();try{const flow=await app.start();assert.equal(flow.url.origin,'https://accounts.google.com');assert.equal(flow.url.pathname,'/o/oauth2/v2/auth');assert.equal(flow.url.searchParams.get('scope'),'openid email');assert.equal(flow.url.searchParams.get('access_type'),'online');assert.equal(flow.url.searchParams.get('prompt'),'select_account');assert.equal(flow.url.searchParams.get('code_challenge_method'),'S256');assert.ok(!flow.url.href.includes(CLIENT_SECRET));assert.match(flow.response.headers.getSetCookie()[0],/HttpOnly; SameSite=Lax/);
 const callback=await app.finish(flow);assert.equal(callback.status,303);assert.equal(callback.headers.get('location'),'/account?google=signed_in');assert.equal(callback.headers.get('referrer-policy'),'no-referrer');assert.match(callback.headers.getSetCookie().find(x=>x.startsWith('samune_local_session=')),/HttpOnly; SameSite=Strict/);
 const cookie=sessionCookie(callback),me=await (await app.request('/api/v1/account/session',{headers:{Cookie:cookie}})).json();assert.equal(me.user.email,'google-one@example.test');assert.deepEqual(me.credits,{available:0,held:0,used:0,granted:0});assert.equal(app.exchanges(),1);assert.ok(!JSON.stringify(me).includes('access_token'));assert.ok(!JSON.stringify(me).includes('id_token'));assert.deepEqual(await (await app.request('/api/v1/account/google/status',{headers:{Cookie:cookie}})).json(),{enabled:true,linked:true,email:'google-one@example.test'});
 assert.equal((await app.finish(flow)).headers.get('location'),'/account?google=expired');assert.equal(app.exchanges(),1);
 app.setProfile({subject:'google-subject-one',email:'changed-google-email@example.test'});const returning=await app.finish(await app.start()),returned=await (await app.request('/api/v1/account/session',{headers:{Cookie:sessionCookie(returning)}})).json();assert.equal(returned.user.id,me.user.id);assert.equal(app.store.googleIdentity(me.user.id).email,'changed-google-email@example.test');assert.equal(returned.credits.granted,0);
 }finally{await app.close();}
});

test('Google cannot log in or auto-merge an existing email; explicit password-confirmed linking keeps the exact account, balance and PNG history',async()=>{
 const app=await fixture();try{const user=await app.register('existing'),before=app.store.account(user.id);app.store.grant(user.id,3,'synthetic-existing-grant');const input={title:'以前の人工制作',headlineMode:'auto',consent:true,imageDataUrl:dataUrl(png(1280,720))},job=app.store.begin(user.id,randomUUID(),input,1);app.store.complete(job.job,input.title,{apiVersion:'1',mode:'ai_complete',generation_version:'ai-complete-0.16.0',imageDataUrl:dataUrl(png()),limitations:['人工テスト']});const credits=app.store.balance(user.id),images=app.store.history(user.id).images;
 app.setProfile({subject:'link-subject',email:'existing@example.test'});const attempt=await app.start(),rejected=await app.finish(attempt);assert.equal(rejected.headers.get('location'),'/account?google=existing');assert.equal(sessionCookie(rejected),undefined);assert.equal(app.store.googleIdentity(user.id),undefined);assert.deepEqual(app.store.balance(user.id),credits);
 const wrong=await app.request('/api/v1/account/google/start',{user,body:{mode:'link',password:'Wrong password 123!'}});assert.equal(wrong.status,401);const csrf=await app.request('/api/v1/account/google/start',{user,body:{mode:'link',password:'Synthetic password to link 123!'},headers:{'X-CSRF-Token':'wrong'}});assert.equal(csrf.status,403);
 const linking=await app.start({user,body:{mode:'link',password:'Synthetic password to link 123!'}}),linked=await app.finish(linking);assert.equal(linked.headers.get('location'),'/account?google=linked');const linkedCookie=sessionCookie(linked),me=await (await app.request('/api/v1/account/session',{headers:{Cookie:linkedCookie}})).json();assert.deepEqual(me.user,before);assert.deepEqual(me.credits,credits);assert.deepEqual(app.store.history(user.id).images,images);
 assert.equal((await (await app.request('/api/v1/account/session',{headers:{Cookie:user.cookie}})).json()).user,null);
 const returning=await app.start(),again=await app.finish(returning);const returned=await (await app.request('/api/v1/account/session',{headers:{Cookie:sessionCookie(again)}})).json();assert.equal(returned.user.id,user.id);assert.deepEqual(returned.credits,credits);assert.equal(app.store.audit(user.id).filter(row=>row.kind==='grant').length,1);
 }finally{await app.close();}
});

test('another browser, unknown state, and expired flow cannot exchange a code, while the rightful browser can still finish',async()=>{
 const app=await fixture();try{const flow=await app.start(),wrong=await app.finish(flow,{cookie:'samune_google_flow='+'x'.repeat(43)});assert.equal(wrong.headers.get('location'),'/account?google=expired');assert.equal(app.exchanges(),0);
 const unknown=await app.request('/api/v1/account/google/callback?state='+'x'.repeat(43)+'&code=synthetic',{headers:{Cookie:flow.cookie}});assert.equal(unknown.headers.get('location'),'/account?google=expired');assert.equal(app.exchanges(),0);assert.equal((await app.finish(flow)).headers.get('location'),'/account?google=signed_in');
 const expired=await app.start();app.advance(301000);assert.equal((await app.finish(expired)).headers.get('location'),'/account?google=expired');assert.equal(app.exchanges(),1);
 }finally{await app.close();}
});

test('the official library and nonce checks reject bad signature, audience, issuer, time, unverified email and replayed nonce without creating accounts',async()=>{
 const app=await fixture();try{const invalid=[{aud:'other-client'},{iss:'https://other.example'},{exp:Math.floor(Date.now()/1000)-600},{nonce:'different-nonce'},{nonce:'あ'.repeat(43)},{email_verified:false},{sub:''},{azp:'other-client'},{iat:Math.floor(Date.now()/1000)+120}];
 for(const patch of invalid){app.setPatch(patch);const flow=await app.start(),response=await app.finish(flow);assert.equal(response.headers.get('location'),'/account?google=failed',JSON.stringify(patch));assert.equal(sessionCookie(response),undefined);assert.equal(app.store.accountByEmail('google-one@example.test'),undefined);}
 app.setPatch({});app.setSignatureKey(generateKeyPairSync('rsa',{modulusLength:2048}).privateKey);const flow=await app.start();assert.equal((await app.finish(flow)).headers.get('location'),'/account?google=failed');assert.equal(app.store.accountByEmail('google-one@example.test'),undefined);
 }finally{await app.close();}
});

test('Google identity cannot be moved to another local account, and linking fails after the original session logs out',async()=>{
 const app=await fixture();try{const first=await app.finish(await app.start()),owner=await (await app.request('/api/v1/account/session',{headers:{Cookie:sessionCookie(first)}})).json(),other=await app.register('different');app.store.grant(other.id,2,'synthetic-other-grant');
 const flow=await app.start({user:other,body:{mode:'link',password:'Synthetic password to link 123!'}});assert.equal((await app.finish(flow)).headers.get('location'),'/account?google=conflict');assert.equal(app.store.googleIdentity(other.id),undefined);assert.equal(app.store.googleIdentity(owner.user.id).email,'google-one@example.test');assert.equal(app.store.balance(other.id).available,2);
 app.setProfile({subject:'unused-subject',email:'unused@example.test'});const pending=await app.start({user:other,body:{mode:'link',password:'Synthetic password to link 123!'}});assert.equal((await app.request('/api/v1/account/logout',{user:other,method:'POST'})).status,200);assert.equal((await app.finish(pending)).headers.get('location'),'/account?google=expired');assert.equal(app.store.googleIdentity(other.id),undefined);
 }finally{await app.close();}
});

test('provider errors and cancellation return only safe fixed labels, never credentials, authorization codes or raw errors',async()=>{
 const app=await fixture();try{app.setFailure(true);const flow=await app.start(),failed=await app.finish(flow);assert.equal(failed.headers.get('location'),'/account?google=failed');assert.ok(!JSON.stringify([...failed.headers]).includes(CLIENT_SECRET));assert.equal(await failed.text(),'');app.setFailure(false);const cancel=await app.start(),count=app.exchanges();const response=await app.request('/api/v1/account/google/callback?state='+cancel.state+'&error=access_denied',{headers:{Cookie:cancel.cookie}});assert.equal(response.headers.get('location'),'/account?google=cancelled');assert.equal(app.exchanges(),count);
 }finally{await app.close();}
});

test('a downloaded Web client imports privately, rejects wrong type/redirects, and activates configuration without changing other settings',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'samune-google-test-')),filename=join(directory,'download.json'),destination=join(directory,'private','google.json'),origin='http://127.0.0.1:3004',document={web:{client_id:CLIENT_ID,client_secret:CLIENT_SECRET,redirect_uris:[origin+'/api/v1/account/google/callback']}};
 try{await writeFile(filename,JSON.stringify(document));const imported=await importGoogleClient({filename,destination,origin});assert.equal(imported.saved,true);assert.ok(!JSON.stringify(imported).includes(CLIENT_SECRET));assert.equal((await readGoogleConfiguration({origin,env:{},filename:destination})).clientId,CLIENT_ID);const before=await readFile(destination,'utf8');assert.throws(()=>parseGoogleClientDocument({installed:document.web},origin),/Web application/);assert.throws(()=>parseGoogleClientDocument({web:{...document.web,redirect_uris:[]}},origin),/exact authorized redirect/);
 await writeFile(filename,JSON.stringify({web:{...document.web,redirect_uris:[]}}));await assert.rejects(()=>importGoogleClient({filename,destination,origin}),/No settings were changed/);assert.equal(await readFile(destination,'utf8'),before);await writeFile(filename,'invalid secret '+CLIENT_SECRET);await assert.rejects(()=>importGoogleClient({filename,destination,origin}),error=>!error.message.includes(CLIENT_SECRET));assert.equal(await readFile(destination,'utf8'),before);
 }finally{const target=resolve(directory);assert.equal(dirname(target),resolve(tmpdir()));assert.ok(basename(target).startsWith('samune-google-test-'));await rm(target,{recursive:true,force:true});}
});
