import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {randomUUID} from 'node:crypto';
import {runtimePaths} from '../backend/runtime-paths.mjs';
import {deploymentConfiguration,inspectDeployment,startDeployment} from '../backend/deployment.mjs';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {readGoogleConfiguration} from '../backend/accounts/google-config.mjs';
import {readStripeTestConfiguration} from '../backend/billing/config.mjs';
import {readSupportContact} from '../backend/support-contact.mjs';
import {backupAccounts,restoreAccounts} from '../scripts/account-backup.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';
const envFor=root=>({THUMBNAIL_DEPLOY_PROFILE:'preview',THUMBNAIL_ACCOUNTS_ENABLED:'true',THUMBNAIL_ALLOW_LOCAL_DEV:'false',THUMBNAIL_ACCOUNT_ORIGIN:'https://app.example.test',THUMBNAIL_DATA_DIR:root,GOOGLE_OAUTH_CLIENT_ID:'123456789-synthetic.apps.googleusercontent.com',GOOGLE_OAUTH_CLIENT_SECRET:'synthetic-secret-not-real',STRIPE_TEST_SECRET_KEY:'sk_test_SYNTHETICneverReal',STRIPE_TEST_WEBHOOK_SECRET:'whsec_SYNTHETIConly'});
async function directory(){return mkdtemp(join(tmpdir(),'samune-migration-test-'));}
async function cleanup(root){assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.ok(basename(root).startsWith('samune-migration-test-'));await rm(root,{recursive:true,force:true});}

async function listenForPreview(app,host){
 app.server.listen(0,'127.0.0.1');
 await once(app.server,'listening');
 const origin='http://127.0.0.1:'+app.server.address().port;
 return (path,options={})=>new Promise((resolve,reject)=>{
  const req=httpRequest(origin+path,{method:options.method??'GET',headers:{Host:host,...options.headers}},res=>{
   const chunks=[];
   res.on('data',chunk=>chunks.push(chunk));
   res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
  });
  req.on('error',reject);
  req.end(options.body);
 });
}

test('private data paths can move together and invalid relative paths are rejected without changing local defaults',async()=>{
 const root=await directory();try{assert.match(runtimePaths({}).accountDatabase,/[\\/]data[\\/]private[\\/]accounts[\\/]app.sqlite$/);const moved=runtimePaths({THUMBNAIL_DATA_DIR:root});assert.equal(moved.accountDatabase,join(root,'accounts','app.sqlite'));assert.equal(moved.stripeTest,join(root,'auth','stripe-test.json'));assert.equal(moved.googleCredentials,join(root,'auth','google-oauth-client.json'));assert.ok(moved.references.href.endsWith('/recent-thumbnail-library/'));
 for(const value of ['', 'relative/private'])assert.throws(()=>runtimePaths({THUMBNAIL_DATA_DIR:value}),/absolute/);
 const auth=join(root,'auth');await mkdir(auth);await writeFile(moved.stripeTest,JSON.stringify({secretKey:'sk_test_SYNTHETICfromFile'}));assert.equal((await readStripeTestConfiguration({env:{THUMBNAIL_DATA_DIR:root}})).secretKey,'sk_test_SYNTHETICfromFile');await writeFile(moved.googleCredentials,JSON.stringify({web:{client_id:'123456789-synthetic.apps.googleusercontent.com',client_secret:'synthetic-google-secret',redirect_uris:['https://app.example.test/api/v1/account/google/callback']}}));assert.equal((await readGoogleConfiguration({origin:'https://app.example.test',env:{THUMBNAIL_DATA_DIR:root}})).redirectUri,'https://app.example.test/api/v1/account/google/callback');
 }finally{await cleanup(root);}
});

test('deployment checks refuse anonymous mode, development access, invalid origins, missing durable storage and paid activation',async()=>{
 const root=await directory();try{const valid=envFor(root);for(const patch of [{THUMBNAIL_DEPLOY_PROFILE:'production'},{THUMBNAIL_ACCOUNTS_ENABLED:'false'},{THUMBNAIL_ALLOW_LOCAL_DEV:'true'},{THUMBNAIL_ACCOUNT_ORIGIN:'http://app.example.test'},{THUMBNAIL_ACCOUNT_ORIGIN:'https://app.example.test/path'},{THUMBNAIL_DATA_DIR:''},{THUMBNAIL_DATA_DIR:'relative'},{OPENAI_IMAGE_ENABLED:'true'},{GENERATION_PROVIDER:'openai'},{PORT:'0'}])assert.throws(()=>deploymentConfiguration({...valid,...patch}));
 for(const patch of [{GOOGLE_OAUTH_CLIENT_SECRET:''},{STRIPE_TEST_SECRET_KEY:'sk_live_SYNTHETIC'},{STRIPE_TEST_WEBHOOK_SECRET:''}])await assert.rejects(()=>inspectDeployment({env:{...valid,...patch}}));
 const checked=await inspectDeployment({env:valid});assert.equal(checked.livePaymentsEnabled,false);assert.equal(checked.paidGenerationEnabled,false);assert.equal(checked.host,'0.0.0.0');assert.equal(checked.paths.root,root);
 }finally{await cleanup(root);}
});

test('the deployment launcher uses isolated durable storage, closes development routes, sets Secure cookies and blocks paid generation',async()=>{
 const root=await directory();let app;try{app=await startDeployment({env:envFor(root),listen:false});const request=await listenForPreview(app,'app.example.test');
 assert.equal((await request('/editor')).status,302);for(const path of ['/editor-dev','/review','/references','/data/private/accounts/app.sqlite','/.env'])assert.equal((await request(path)).status,404);
 const signup=await request('/api/v1/account/register',{method:'POST',headers:{Origin:'https://app.example.test','Content-Type':'application/json'},body:JSON.stringify({email:'deploy-owner@example.test',password:'Synthetic deployment password 123!'})});assert.equal(signup.status,201);assert.match(signup.headers.get('set-cookie'),/__Host-samune_session=.*Secure/);const state=await signup.json(),cookie=signup.headers.get('set-cookie').split(';')[0];app.accounts.store.grant(state.user.id,1,'synthetic-preview-only');
 const generated=await request('/api/v1/complete-thumbnail',{method:'POST',headers:{Origin:'https://app.example.test','Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':state.csrfToken,'X-Account-ID':state.user.id,'Idempotency-Key':randomUUID()},body:JSON.stringify({title:'Synthetic deployment',headlineMode:'auto',headline:null,referenceMode:'off',imageDataUrl:dataUrl(png(1280,720)),consent:true})});assert.equal(generated.status,503);assert.equal((await generated.json()).error.code,'PAID_GENERATION_DISABLED');assert.equal(app.accounts.store.balance(state.user.id).available,1);assert.equal(app.accounts.store.history(state.user.id).images.length,0);assert.ok((await stat(join(root,'accounts','app.sqlite'))).isFile());
 }finally{if(app)await app.close();await cleanup(root);}
});

for(const successful of [true,false]){
 test(`the operator preview caps durable dispatches at ten when the image API ${successful?'succeeds':'fails'}`,async()=>{
  const root=await directory(),env=envFor(root),origin=env.THUMBNAIL_ACCOUNT_ORIGIN;
  const ownerEmail='operator@example.test';
  const activeEnv={...env,THUMBNAIL_PREVIEW_OPERATOR_EMAIL:ownerEmail,THUMBNAIL_PREVIEW_IMAGE_API_KEY:'sk-synthetic-only'};
  const source=dataUrl(png(1280,720)),output=png();
  const revisedOutput=png(1536,864,[20,40,60,255]);
  const instruction='元写真の色はそのまま、見出しを上へ移動';
  let calls=0,app;
  const fetchImage=async(url,options)=>{
   calls++;
   assert.equal(url,'https://api.openai.com/v1/images/edits');
   assert.equal(options.redirect,'error');
   assert.equal(options.body.get('n'),'1');
   const images=options.body.getAll('image[]'),revising=successful&&calls===2;
   assert.equal(images.length,revising?2:1);
   if(revising){
    assert.deepEqual(Buffer.from(await images[0].arrayBuffer()),Buffer.from(source.slice(22),'base64'));
    assert.deepEqual(Buffer.from(await images[1].arrayBuffer()),output);
    assert.ok(options.body.get('prompt').includes(instruction));
   }
   const receipt='operator-image-preview-attempt'+(calls===1?'':`-${calls}`);
   assert.ok((await stat(join(root,receipt))).isFile());
   return successful?Response.json({data:[{b64_json:(revising?revisedOutput:output).toString('base64')}]}):new Response('',{status:500});
  };
  try{
   app=await startDeployment({env:activeEnv,listen:false,fetchImage});
   const ordinary=app.accounts.store.create('ordinary@example.test','external-only');
   app.accounts.store.grant(ordinary.id,3,'ordinary-test-credits');
   assert.equal(app.config.operatorPreviewEnabled,false);
   const owner=app.accounts.store.resolveGoogleIdentity({email:ownerEmail,subject:'verified-operator'});
   await app.close();
   app=await startDeployment({env:activeEnv,listen:false,fetchImage});
   assert.equal(app.config.operatorPreviewEnabled,true);
   let request=await listenForPreview(app,new URL(origin).host);
   const signedIn=user=>{
    let cookie;
    const session=app.accounts.issueSession({headers:{}},{setHeader(_name,value){cookie=value.split(';')[0];}},user);
    return {Cookie:cookie,Origin:origin,'X-CSRF-Token':session.csrfToken,'X-Account-ID':user.id,'Content-Type':'application/json'};
   };
   const ownerHeaders=signedIn(owner),ordinaryHeaders=signedIn(ordinary);
   const health=async(headers={})=>(await (await request('/api/v1/health',{headers})).json()).completeGeneration;
   const body={title:'Operator preview',headlineMode:'auto',headline:null,visualIntent:'自然な色と明るい見出し',referenceMode:'required',imageDataUrl:source,consent:true};
   const generate=(headers,{path='/api/v1/complete-thumbnail',input=body,key=randomUUID()}={})=>request(path,{method:'POST',headers:{...headers,'Idempotency-Key':key},body:JSON.stringify(input)});
   assert.equal((await health()).operatorPreview,undefined);
   assert.equal((await health(ordinaryHeaders)).operatorPreview,undefined);
   assert.equal((await health(ownerHeaders)).operatorPreview,true);
   assert.equal((await health(ownerHeaders)).maxCalls,10);
   assert.equal((await generate({Origin:origin,'Content-Type':'application/json'})).status,401);
   assert.equal((await generate(ordinaryHeaders)).status,403);
   assert.equal((await generate(ownerHeaders,{path:'/api/v1/complete-thumbnail-batch'})).status,403);
   assert.equal((await generate(ownerHeaders,{input:{...body,consent:false}})).status,400);
   assert.equal((await generate(ownerHeaders,{input:{...body,additionalImageDataUrls:[dataUrl(png(1280,720,[10,20,30,255]))]}})).status,400);
   assert.equal(calls,0);
   const key=randomUUID();
   const results=await Promise.all([generate(ownerHeaders,{key}),generate(ownerHeaders,{key})]);
   assert.ok(results.some(response=>response.status===(successful?200:502)));
   assert.equal(calls,1);
   const repeated=await generate(ownerHeaders,{key});
   assert.equal(repeated.status,successful?200:502);
   if(successful){
    const result=await repeated.json();
    assert.equal(result.imageDataUrl,dataUrl(output));
    assert.equal(result.referenceContext,undefined);
   }
   assert.equal(app.accounts.store.balance(owner.id).used,successful?1:0);
   assert.equal(app.accounts.store.history(owner.id).images.length,successful?1:0);
   const revision=successful?{parentImageId:app.accounts.store.history(owner.id).images[0].id,imageDataUrl:dataUrl(output),instruction}:null;
   assert.equal((await health(ownerHeaders)).calls,1);
   await app.close();
   app=await startDeployment({env:activeEnv,listen:false,fetchImage});
   request=await listenForPreview(app,new URL(origin).host);
   assert.equal((await health(ownerHeaders)).calls,1);
   assert.equal((await health(ownerHeaders)).maxCalls,10);
   if(revision){
    for(const invalid of [{...revision,parentImageId:randomUUID()},{...revision,imageDataUrl:dataUrl(revisedOutput)}]){
     const rejected=await generate(ownerHeaders,{input:{...body,revision:invalid}});
     assert.equal(rejected.status,400);
     assert.equal((await rejected.json()).error.code,'INVALID_REVISION');
    }
    assert.equal(calls,1);
    assert.equal(app.accounts.store.balance(owner.id).available,9);
   }
   for(let expectedCalls=2;expectedCalls<=10;expectedCalls++){
    const revising=revision&&expectedCalls===2;
    const result=await generate(ownerHeaders,revising?{input:{...body,revision}}:undefined);
    assert.equal(result.status,successful?200:502);
    if(revising){
     const saved=await result.json();
     assert.equal(saved.revision.parentImageId,revision.parentImageId);
     assert.equal(saved.imageDataUrl,dataUrl(revisedOutput));
     const productions=app.accounts.store.history(owner.id).images;
     assert.equal(productions.length,2);
     assert.ok(productions.some(row=>row.id===revision.parentImageId));
    }
    assert.equal(calls,expectedCalls);
   }
   assert.equal((await health(ownerHeaders)).calls,10);
   assert.equal((await health(ownerHeaders)).maxCalls,10);
   const exhausted=await generate(ownerHeaders);
   assert.equal(exhausted.status,successful?402:429);
   assert.equal((await exhausted.json()).error.code,successful?'CREDITS_REQUIRED':'GENERATION_LIMIT');
   assert.equal(calls,10);
   assert.equal(app.accounts.store.balance(owner.id).granted,10);
  }finally{if(app)await app.close();await cleanup(root);}
 });
}

test('an existing operator dispatch consumes the first slot and nine new credits are granted once',async()=>{
 const root=await directory(),env=envFor(root),ownerEmail='operator@example.test';
 const activeEnv={...env,THUMBNAIL_PREVIEW_OPERATOR_EMAIL:ownerEmail,THUMBNAIL_PREVIEW_IMAGE_API_KEY:'sk-synthetic-only'};
 let app;
 try{
  app=await startDeployment({env,listen:false});
  const store=app.accounts.store;
  const owner=store.resolveGoogleIdentity({email:ownerEmail,subject:'verified-operator'});
  store.grant(owner.id,1,'operator-image-preview-1');
  const {job}=store.begin(owner.id,randomUUID(),{},1);
  store.complete(job,'First operator image',{imageDataUrl:dataUrl(png())});
  await writeFile(join(root,'operator-image-preview-attempt'),'');
  await app.close();
  app=null;

  for(let launch=0;launch<2;launch++){
   app=await startDeployment({env:activeEnv,listen:false,fetchImage:()=>assert.fail('No image API dispatch expected')});
   const request=await listenForPreview(app,new URL(env.THUMBNAIL_ACCOUNT_ORIGIN).host);
   let cookie;
   app.accounts.issueSession({headers:{}},{setHeader(_name,value){cookie=value.split(';')[0];}},owner);
   const response=await request('/api/v1/health',{headers:{Cookie:cookie,'X-Account-ID':owner.id}});
   const status=(await response.json()).completeGeneration;
   assert.equal(status.calls,1);
   assert.equal(status.maxCalls,10);
   assert.equal(status.accountCredits.available,9);
   assert.equal(status.accountCredits.used,1);
   await app.close();
   app=null;
  }
 }finally{if(app)await app.close();await cleanup(root);}
});

test('the Render URL boots without provider keys and checkout waits for the public signing secret',async()=>{
 const root=await directory();
 let app;
 try{
  const origin='https://samune-preview.onrender.com';
  const env={...envFor(root),RENDER:'true',RENDER_EXTERNAL_URL:origin};
  for(const name of ['THUMBNAIL_ACCOUNT_ORIGIN','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','STRIPE_TEST_SECRET_KEY','STRIPE_TEST_WEBHOOK_SECRET'])delete env[name];
  assert.equal(deploymentConfiguration({...env,THUMBNAIL_ACCOUNT_ORIGIN:'https://app.example.test'}).origin,'https://app.example.test');
  assert.throws(()=>deploymentConfiguration({...env,RENDER:'false'}),/HTTPS origin/);
  app=await startDeployment({env,listen:false});
  assert.equal(app.config.origin,origin);
  assert.equal(app.config.googleReady,false);
  assert.equal(app.config.stripeTestReady,false);
  const request=await listenForPreview(app,new URL(origin).host);
  for(const [path,lang,links] of [
   ['/','ja',['/account','/help','/privacy','/help#contact']],
   ['/en','en',['/account','/en/help','/en/privacy','/en/help#contact']],
   ['/help','ja',['/account','/editor','/en/help','/privacy']],
   ['/en/help','en',['/account','/editor','/help','/en/privacy']],
   ['/privacy','ja',['/account','/editor','/en/privacy','/help#contact']],
   ['/en/privacy','en',['/account','/editor','/privacy','/en/help#contact']],
   ['/account','ja',['/editor','/help#login','/privacy','/help#contact']]
  ]){
   const page=await request(path);
   assert.equal(page.status,200,path);
   assert.match(page.headers.get('content-type'),/^text\/html/);
   const html=await page.text();
   assert.ok(html.includes(`<html lang="${lang}">`),path);
   for(const link of links)assert.ok(html.includes(`href="${link}"`),`${path} → ${link}`);
   if(path.endsWith('/help')){
    assert.ok(html.includes('id="contact"'),path);
    assert.ok(html.includes('data-support-contact'),path);
    assert.ok(!html.includes('mailto:'),path);
   }
  }
  assert.equal((await request('/api/v1/health')).status,200);
  assert.equal((await (await request('/api/v1/account/google/status')).json()).enabled,false);
  const signup=await request('/api/v1/account/register',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'preview-owner@example.test',password:'Synthetic preview password 102!'})});
  assert.equal(signup.status,201);
  const cookie=signup.headers.get('set-cookie').split(';')[0];
  const billing=async()=> (await request('/api/v1/account/billing/status',{headers:{Cookie:cookie}})).json();
  env.STRIPE_TEST_SECRET_KEY='sk_test_SYNTHETICneverReal';
  assert.equal((await billing()).configured,false);
  env.STRIPE_TEST_WEBHOOK_SECRET='whsec_SYNTHETIConly';
  const status=await billing();
  assert.equal(status.configured,true);
  assert.equal(status.webhookConfigured,true);
  assert.equal(status.livePaymentsEnabled,false);
 }finally{
  if(app)await app.close();
  await cleanup(root);
 }
});

test('the help pages show only the configured public contact and escape it as HTML',async()=>{
 const root=await directory();
 let app;
 try{
  const contact={THUMBNAIL_PUBLIC_OPERATOR:'工房 <&> "$&"',THUMBNAIL_SUPPORT_EMAIL:'help+preview@example.test'};
  const env={...envFor(root),...contact};
  assert.equal(readSupportContact({THUMBNAIL_SUPPORT_EMAIL:contact.THUMBNAIL_SUPPORT_EMAIL}),null);
  assert.equal(readSupportContact({...contact,THUMBNAIL_SUPPORT_EMAIL:'help@example.test?bcc=other@example.test'}),null);
  app=await startDeployment({env,listen:false});
  const request=await listenForPreview(app,new URL(env.THUMBNAIL_ACCOUNT_ORIGIN).host);
  for(const [path,label] of [['/help','運営者'],['/en/help','Operated by']]){
   const html=await (await request(path)).text();
   assert.ok(html.includes('href="mailto:help%2Bpreview@example.test">help+preview@example.test</a>'),path);
   assert.ok(html.includes(label+' <strong>工房 &lt;&amp;&gt; &quot;$&amp;&quot;</strong>'),path);
   assert.ok(!html.includes('data-support-contact'),path);
   assert.ok(!html.includes(env.GOOGLE_OAUTH_CLIENT_SECRET),path);
  }
  const home=await (await request('/')).text();
  assert.ok(!home.includes(contact.THUMBNAIL_SUPPORT_EMAIL));
 }finally{
  if(app)await app.close();
  await cleanup(root);
 }
});

test('a live WAL database backup restores accounts, Google identity, saved PNG and both ledgers without overwriting an existing destination',async()=>{
 const root=await directory(),source=join(root,'original.sqlite'),backup=join(root,'backup'),restored=join(root,'restored');let store;
 try{store=createAccountStore({filename:source});const user=store.resolveGoogleIdentity({subject:'synthetic-google-subject',email:'snapshot@example.test'});store.grant(user.id,3,'synthetic-source');const input={title:'Synthetic saved image'},job=store.begin(user.id,randomUUID(),input,1).job;store.complete(job,input.title,{apiVersion:'1',mode:'ai_complete',imageDataUrl:dataUrl(png(1536,864)),width:1536,height:864,generation_version:'ai-complete-0.16.0',limitations:[]});const order=store.billing.begin(user.id,randomUUID());store.billing.attach(order.id,'cs_test_BACKUP','https://checkout.stripe.com/c/pay/cs_test_BACKUP');store.billing.settle(order.id,{sessionId:'cs_test_BACKUP',paymentIntentId:'pi_BACKUP',paid:true});
 const before={credits:store.balance(user.id),test:store.billing.balance(user.id),history:store.history(user.id),ledger:store.billing.ledger(user.id)};const result=await backupAccounts({database:source,destination:backup});assert.equal(result.integrityVerified,true);assert.equal(result.credentialsIncluded,false);assert.deepEqual(store.balance(user.id),before.credits);await assert.rejects(()=>backupAccounts({database:source,destination:backup}),error=>error.code==='EEXIST');
 const restoredResult=await restoreAccounts({source:backup,journalPath:source+'.closures.sqlite',destination:restored});assert.equal(restoredResult.restored,true);const migrated=createAccountStore({filename:runtimePaths({THUMBNAIL_DATA_DIR:restored}).accountDatabase});try{assert.deepEqual(migrated.balance(user.id),before.credits);assert.deepEqual(migrated.billing.balance(user.id),before.test);assert.deepEqual(migrated.history(user.id),before.history);assert.deepEqual(migrated.billing.ledger(user.id),before.ledger);assert.equal(migrated.googleIdentity(user.id).email,'snapshot@example.test');}finally{migrated.close();}
 await assert.rejects(()=>restoreAccounts({source:backup,journalPath:source+'.closures.sqlite',destination:restored}),error=>error.code==='EEXIST');const bytes=await readFile(join(backup,'accounts.sqlite'));bytes[50]^=1;await writeFile(join(backup,'accounts.sqlite'),bytes);await assert.rejects(()=>restoreAccounts({source:backup,journalPath:source+'.closures.sqlite',destination:join(root,'bad-restore')}),/hash mismatch/);await assert.rejects(()=>stat(join(root,'bad-restore')),error=>error.code==='ENOENT');
 }finally{store?.close();await cleanup(root);}
});

test('container packaging copies only runtime source and excludes credentials, private state and development work',async()=>{
 const docker=await readFile(new URL('../Dockerfile',import.meta.url),'utf8'),ignore=await readFile(new URL('../.dockerignore',import.meta.url),'utf8');assert.match(docker,/USER node/);assert.match(docker,/node:26-bookworm-slim/);assert.ok(!/COPY\s+\.\s+/.test(docker));assert.ok(!/COPY\s+(?:\.env|data|work)/.test(docker));assert.ok(ignore.startsWith('**\n'));assert.ok(!ignore.includes('!data/'));assert.ok(!ignore.includes('!.env'));assert.ok(!ignore.includes('!work/'));
});
