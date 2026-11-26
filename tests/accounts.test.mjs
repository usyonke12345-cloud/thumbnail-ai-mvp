import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {once} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {createAccountService,hashPassword} from '../backend/accounts/service.mjs';
import {makeServer} from '../backend/server.mjs';
import {ApiError} from '../shared/contracts.mjs';
import {createAccountClient} from '../frontend/account-client.js';
import {png,dataUrl} from './helpers/complete-png.mjs';

const input=()=>({title:'人工テストの動画',headlineMode:'auto',headline:null,referenceMode:'off',imageDataUrl:dataUrl(png(1280,720)),consent:true});
const result=(color=[20,30,40,255])=>({apiVersion:'1',mode:'ai_complete',imageDataUrl:dataUrl(png(1536,864,color)),width:1536,height:864,generation_version:'ai-complete-0.16.0',limitations:['人工の接続テスト。実生成ではありません。']});
async function fixture({complete=async()=>result(),batchComplete=async()=>({apiVersion:'1',mode:'ai_complete_batch',items:[0,1,2].map(index=>({index,label:'人工案',settings:{design:'auto',composition:'auto'},result:result([index*30,40,50,255])}))}),allowLocalDevelopment=false,clock=()=>Date.now()}={}){
 const store=createAccountStore({filename:':memory:',clock}),accounts={},server=makeServer({accounts,complete,batchComplete});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 Object.assign(accounts,createAccountService({origin,store,allowLocalDevelopment,clock}));
 async function request(path,{user,body,method=body===undefined?'GET':'POST',headers={},...options}={}){return fetch(origin+path,{...options,method,headers:{...(user?{Cookie:user.cookie,'X-Account-ID':user.id,'X-CSRF-Token':user.csrf}:{}),...(method!=='GET'?{Origin:origin,'Content-Type':'application/json'}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});}
 async function register(name){const response=await request('/api/v1/account/register',{body:{email:name+'@example.test',password:'Synthetic password only 123!'}});assert.equal(response.status,201);const data=await response.json();return {id:data.user.id,csrf:data.csrfToken,cookie:response.headers.get('set-cookie').split(';')[0],data};}
 return {origin,request,register,accounts,store,server,async close(){await new Promise(resolve=>server.close(resolve));store.close();}};
}

test('signup starts at zero, passwords are hashed, session cookies are private, and logout invalidates the server session',async()=>{
 const a=await fixture();try{const user=await a.register('owner');assert.deepEqual(user.data.credits,{available:0,held:0,used:0,granted:0});
 const row=a.store.accountByEmail('owner@example.test');assert.match(row.password_hash,/^scrypt-32768-8-3\$/);assert.ok(!JSON.stringify(user.data).includes('password'));assert.ok(!JSON.stringify(user.data).includes(user.cookie.split('=')[1]));
 const response=await a.request('/api/v1/account/login',{body:{email:'OWNER@example.test',password:'Synthetic password only 123!'}});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);assert.match(response.headers.get('set-cookie'),/Path=\//);
 const duplicate=await a.request('/api/v1/account/register',{body:{email:'owner@example.test',password:'Another synthetic password 456!'}});assert.equal(duplicate.status,409);
 const wrong=await a.request('/api/v1/account/login',{body:{email:'owner@example.test',password:'Synthetic wrong password'}});assert.equal(wrong.status,401);assert.equal((await wrong.json()).error.code,'LOGIN_FAILED');
 assert.equal((await a.request('/api/v1/account/logout',{user,method:'POST'})).status,200);assert.equal((await (await a.request('/api/v1/account/session',{headers:{Cookie:user.cookie}})).json()).user,null);
 }finally{await a.close();}
});

test('unauthenticated, cross-origin, missing-CSRF, and changed-account requests never reach generation',async()=>{
 let calls=0;const a=await fixture({complete:async()=>{calls++;return result();}});try{const user=await a.register('guarded');a.store.grant(user.id,4,'synthetic-grant');
 assert.equal((await a.request('/editor',{redirect:'manual'})).status,302);
 assert.equal((await a.request('/api/v1/complete-thumbnail',{body:input()})).status,401);
 for(const [headers,status]of [[{'X-CSRF-Token':'invalid'},403],[{Origin:'https://other.example'},403],[{'X-Account-ID':randomUUID()},409]])assert.equal((await a.request('/api/v1/complete-thumbnail',{user,body:input(),headers:{'Idempotency-Key':randomUUID(),...headers}})).status,status);
 assert.equal((await a.request('/api/v1/complete-thumbnail',{user,body:input()})).status,400);
 assert.equal(calls,0);assert.deepEqual(a.store.balance(user.id),{available:4,held:0,used:0,granted:4});
 assert.equal((await a.request('/api/v1/account/credits',{user,body:{quantity:100}})).status,404);
 assert.equal((await a.request('/api/v1/reference-library/collect',{user,body:{}})).status,403);
 assert.equal((await a.request('/editor-dev',{user})).status,404);
 }finally{await a.close();}
});

test('one generation consumes once, is recoverable after a lost response, and another user cannot read or delete its image',async()=>{
 let calls=0;const a=await fixture({complete:async()=>{calls++;return result();}});try{const owner=await a.register('image-owner'),other=await a.register('image-other');a.store.grant(owner.id,2,'synthetic-owner-grant');
 const key=randomUUID(),options={user:owner,body:input(),headers:{'Idempotency-Key':key}},first=await a.request('/api/v1/complete-thumbnail',options);assert.equal(first.status,200);const original=await first.json();
 const replay=await a.request('/api/v1/complete-thumbnail',options);assert.equal(replay.status,200);assert.deepEqual(await replay.json(),original);assert.equal(calls,1);
 assert.deepEqual(a.store.balance(owner.id),{available:1,held:0,used:1,granted:2});
 const conflict=await a.request('/api/v1/complete-thumbnail',{...options,body:{...input(),title:'changed'}});assert.equal(conflict.status,409);assert.equal(calls,1);
 const history=await (await a.request('/api/v1/account/productions',{user:owner})).json();assert.equal(history.images.length,1);assert.ok(!JSON.stringify(history).includes('imageDataUrl'));const image=history.images[0];
 assert.equal((await a.request(image.imageUrl,{user:other})).status,404);assert.equal((await a.request(image.imageUrl)).status,401);
 assert.equal((await a.request('/api/v1/account/productions/'+image.id,{user:other,method:'DELETE'})).status,404);
 const pngResponse=await a.request(image.imageUrl,{user:owner});assert.equal(pngResponse.status,200);assert.deepEqual(Buffer.from(await pngResponse.arrayBuffer()),Buffer.from(result().imageDataUrl.slice(22),'base64'));assert.equal(pngResponse.headers.get('cache-control'),'no-store');
 assert.equal((await (await a.request('/api/v1/account/productions',{user:other})).json()).images.length,0);
 assert.equal((await a.request('/api/v1/account/productions/'+image.id,{user:owner,method:'DELETE'})).status,200);assert.equal((await a.request(image.imageUrl,{user:owner})).status,404);assert.equal(a.store.balance(owner.id).used,1);
 assert.equal((await a.request('/api/v1/complete-thumbnail',options)).status,410);assert.equal(calls,1);
 }finally{await a.close();}
});

test('a batch reserves three atomically, duplicate pending requests do not dispatch, and only successful saved PNGs consume credits',async()=>{
 let calls=0,release;const gate=new Promise(resolve=>release=resolve),a=await fixture({batchComplete:async()=>{calls++;await gate;return {apiVersion:'1',mode:'ai_complete_batch',items:[0,1,2].map(index=>({index,label:'人工案',settings:{design:'auto',composition:'auto'},...(index===1?{error:{code:'PROVIDER_ERROR',message:'人工の失敗'}}:{result:result([index*30,20,40,255])})}))};}});
 try{const user=await a.register('batch');a.store.grant(user.id,2,'grant-two');let response=await a.request('/api/v1/complete-thumbnail-batch',{user,body:input(),headers:{'Idempotency-Key':randomUUID()}});assert.equal(response.status,402);assert.equal(calls,0);assert.equal(a.store.balance(user.id).held,0);
 a.store.grant(user.id,1,'grant-one');const options={user,body:input(),headers:{'Idempotency-Key':randomUUID()}},pending=a.request('/api/v1/complete-thumbnail-batch',options);
 for(let i=0;calls===0&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(calls,1);assert.deepEqual(a.store.balance(user.id),{available:0,held:3,used:0,granted:3});
 assert.equal((await a.request('/api/v1/complete-thumbnail-batch',options)).status,409);
 assert.equal((await a.request('/api/v1/complete-thumbnail',{user,body:input(),headers:{'Idempotency-Key':randomUUID()}})).status,409);
 release();response=await pending;assert.equal(response.status,200);const result=await response.json();assert.equal(result.items.filter(row=>row.result).length,2);assert.equal(calls,1);
 assert.deepEqual(a.store.balance(user.id),{available:1,held:0,used:2,granted:3});assert.equal(a.store.history(user.id).images.length,2);
 assert.deepEqual(a.store.audit(user.id).map(row=>[row.kind,row.quantity]),[['grant',2],['grant',1],['reserve',3],['consume',2],['refund',1]]);
 }finally{release();await a.close();}
});

test('API failures and invalid input return held credits without auto retry or saving invented images',async()=>{
 let calls=0;const a=await fixture({complete:async()=>{calls++;throw new ApiError(504,'PROVIDER_TIMEOUT','人工の期限超過');}});try{const user=await a.register('failure');a.store.grant(user.id,1,'one');
 assert.equal((await a.request('/api/v1/complete-thumbnail',{user,body:{...input(),consent:false},headers:{'Idempotency-Key':randomUUID()}})).status,400);assert.equal(calls,0);assert.equal(a.store.audit(user.id).length,1);
 const options={user,body:input(),headers:{'Idempotency-Key':randomUUID()}};assert.equal((await a.request('/api/v1/complete-thumbnail',options)).status,504);assert.equal((await a.request('/api/v1/complete-thumbnail',options)).status,504);assert.equal(calls,1);assert.equal(a.store.history(user.id).images.length,0);assert.deepEqual(a.store.balance(user.id),{available:1,held:0,used:0,granted:1});
 }finally{await a.close();}
});

test('grants, balance, sessions and job results survive a database reopen; abandoned attempts stay held until explicit reconciliation',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'samune-account-test-')),filename=join(folder,'accounts.sqlite');let now=Date.now(),store=createAccountStore({filename,clock:()=>now});
 try{const user=store.create('persist@example.test',await hashPassword('Synthetic persistent password 123!'));store.grant(user.id,4,'grant-once');store.grant(user.id,4,'grant-once');assert.throws(()=>store.grant(user.id,5,'grant-once'),/different quantity/);store.addSession('synthetic-session-hash',user.id,now+86400000);
 const first=store.begin(user.id,randomUUID(),input(),1);store.complete(first.job,'人工動画',result());const pendingKey=randomUUID(),pending=store.begin(user.id,pendingKey,input(),3);assert.equal(store.balance(user.id).held,3);store.close();now+=11*60*1000;store=createAccountStore({filename,clock:()=>now});store.recoverStale();
 assert.equal(store.session('synthetic-session-hash').id,user.id);assert.equal(store.history(user.id).images.length,1);assert.deepEqual(store.balance(user.id),{available:0,held:3,used:1,granted:4});assert.equal(store.history(user.id).jobs.find(row=>row.id===pending.job.id).status,'unknown');assert.throws(()=>store.replay(store.begin(user.id,pendingKey,input(),3).job),error=>error.code==='GENERATION_PENDING');
 store.refundUnknown(pending.job.id);assert.deepEqual(store.balance(user.id),{available:3,held:0,used:1,granted:4});assert.throws(()=>store.refundUnknown(pending.job.id),/unknown job/);
 now+=8*86400000;assert.equal(store.session('synthetic-session-hash'),null);
 }finally{store.close();const target=resolve(folder);assert.equal(dirname(target),resolve(tmpdir()));assert.ok(basename(target).startsWith('samune-account-test-'));await rm(target,{recursive:true,force:true});}
});

test('a public HTTPS configuration always uses secure host-only cookies and cannot enable the local development bypass',async()=>{
 const store=createAccountStore({filename:':memory:'});try{assert.throws(()=>createAccountService({store,origin:'https://example.test',allowLocalDevelopment:true}),/cannot be enabled/);
 const accounts=createAccountService({store,origin:'https://example.test'}),headers={},request={headers:{host:'example.test',origin:'https://example.test'},socket:{remoteAddress:'127.0.0.1'}};
 await accounts.authenticate(request,{setHeader:(key,value)=>headers[key]=value},{email:'secure@example.test',password:'Synthetic secure password 123!'},true);assert.match(headers['Set-Cookie'],/^__Host-samune_session=/);assert.match(headers['Set-Cookie'],/; Secure$/);assert.equal(accounts.localDevelopmentPage(request),false);
 }finally{store.close();}
});

test('the browser account transport keeps secrets out of storage and pins requests to the account loaded by the page',async()=>{
 const sent=[],session={enabled:true,user:{id:randomUUID()},csrfToken:'synthetic-csrf'};const client=createAccountClient({fetchImpl:async(path,options)=>{sent.push({path,options});return Response.json(path.endsWith('/session')?session:{ok:true});}});
 await client.request('/api/v1/complete-thumbnail',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});await client.request('/api/v1/complete-thumbnail-batch',{method:'POST',body:'{}'});
 assert.equal(sent.filter(row=>row.path.endsWith('/session')).length,1);for(const row of sent.slice(1)){assert.equal(row.options.headers.get('x-account-id'),session.user.id);assert.equal(row.options.headers.get('x-csrf-token'),session.csrfToken);assert.match(row.options.headers.get('idempotency-key'),/^[a-f0-9-]{36}$/);assert.equal(row.options.credentials,'same-origin');}assert.notEqual(sent[1].options.headers.get('idempotency-key'),sent[2].options.headers.get('idempotency-key'));
});

test('invalid PNGs are not charged or exposed as completed productions',async()=>{
 const a=await fixture({complete:async()=>{const corrupted=png();corrupted[corrupted.length-1]^=1;return {...result(),imageDataUrl:dataUrl(corrupted)};}});try{const user=await a.register('invalid-png');a.store.grant(user.id,1,'synthetic-credit');const response=await a.request('/api/v1/complete-thumbnail',{user,body:input(),headers:{'Idempotency-Key':randomUUID()}});assert.equal(response.status,502);assert.equal(a.store.history(user.id).images.length,0);assert.deepEqual(a.store.balance(user.id),{available:1,held:0,used:0,granted:1});}finally{await a.close();}
});

test('the development screen keeps its original generation path only with explicit loopback access and an exact same-origin request',async()=>{
 let calls=0;const a=await fixture({allowLocalDevelopment:true,complete:async()=>{calls++;return result();}});try{assert.equal((await a.request('/editor-dev')).status,200);const headers={Referer:a.origin+'/editor-dev'};assert.equal((await a.request('/api/v1/complete-thumbnail',{body:input(),headers})).status,200);assert.equal(calls,1);
 assert.equal((await a.request('/api/v1/complete-thumbnail',{body:input(),headers:{...headers,Origin:'https://other.example'}})).status,403);assert.equal(calls,1);
 }finally{await a.close();}
});

test('authentication rate limits persist in the server store and stop requests before password verification',async()=>{
 const a=await fixture();try{const key=createHash('sha256').update('ip:127.0.0.1').digest('hex');for(let i=0;i<30;i++)a.store.rate(key,30,60000);const response=await a.request('/api/v1/account/login',{body:{email:'unknown@example.test',password:'Synthetic wrong password 123!'}});assert.equal(response.status,429);assert.equal((await response.json()).error.code,'AUTH_RATE_LIMIT');}finally{await a.close();}
});
