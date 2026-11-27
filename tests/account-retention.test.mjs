import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {createAccountService} from '../backend/accounts/service.mjs';
import {BACKUP_AGE_MS,closureJournalPath,DAY_MS} from '../backend/accounts/closures.mjs';
import {maintainAccounts} from '../backend/accounts/retention.mjs';
import {backupAccounts,restoreAccounts} from '../scripts/account-backup.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');

test('confirmed closure invalidates all sessions and restoration cannot revive deleted accounts',async()=>{
 const root=await mkdtemp(join(tmpdir(),'samune-close-test-'));
 const database=join(root,'source.sqlite'),journalPath=closureJournalPath(database);
 const store=createAccountStore({filename:database}),origin='https://app.example.test';
 const accounts=createAccountService({origin,store});
 try{
  const user=store.resolveGoogleIdentity({subject:'synthetic-closer',email:'closer@example.test'});
  const other=store.resolveGoogleIdentity({subject:'synthetic-other',email:'other@example.test'});
  store.grant(user.id,2,'test-only');
  const job=store.begin(user.id,randomUUID(),{},1).job;
  const issue=()=>{
   const token=randomBytes(32).toString('base64url');
   store.addSession(digest(token),user.id,Date.now()+DAY_MS);
   return {headers:{host:'app.example.test',origin,cookie:'__Host-samune_session='+token,'x-csrf-token':digest('csrf:'+token),'x-account-id':user.id}};
  };
  const request=issue(),secondSession=issue();
  const headers=new Map(),response={setHeader:(key,value)=>headers.set(key,value)};
  const confirmation={confirmation:'退会'};
  assert.throws(()=>accounts.closeAccount(request,response,{confirmation:'cancel'}),{status:400});
  const {headers:requestHeaders}=request;
  assert.throws(()=>accounts.closeAccount({headers:{...requestHeaders,'x-csrf-token':'invalid'}},response,confirmation),{status:403});
  assert.throws(()=>accounts.closeAccount(request,response,confirmation),{status:409});
  store.complete(job,'Synthetic thumbnail',{mode:'ai_complete',imageDataUrl:dataUrl(png(1536,864))});
  const imageId=store.history(user.id).images[0].id;
  const order=store.billing.begin(user.id,randomUUID());
  assert.throws(()=>accounts.closeAccount(request,response,confirmation),{status:409});
  store.billing.settle(order.id,{sessionId:'cs_test_synthetic',paid:true});
  const source=join(root,'snapshot'),destination=join(root,'restored');
  await backupAccounts({database,destination:source});
  assert.deepEqual(accounts.closeAccount(request,response,confirmation),{ok:true});
  assert.match(headers.get('Set-Cookie'),/Max-Age=0/);
  assert.equal(accounts.current(secondSession),null);
  assert.equal(store.account(user.id),null);
  assert.equal(store.image(user.id,imageId),undefined);
  assert.equal(store.googleIdentity(user.id),undefined);
  assert.equal(store.billing.raw(order.id),undefined);
  await assert.rejects(()=>restoreAccounts({source,destination}),/current closure journal/);
  await restoreAccounts({source,destination,journalPath});
  const restored=createAccountStore({filename:join(destination,'accounts','app.sqlite')});
  try{
   assert.equal(restored.account(user.id),null);
   assert.equal(restored.image(user.id,imageId),undefined);
   assert.equal(restored.billing.raw(order.id),undefined);
   assert.equal(restored.account(other.id).id,other.id);
  }finally{restored.close();}
 }finally{accounts.close();await rm(root,{recursive:true,force:true});}
});

test('managed backups run once a day and expire at 30 days',async()=>{
 const root=await mkdtemp(join(tmpdir(),'samune-retention-test-'));
 const database=join(root,'source.sqlite'),directory=join(root,'daily');
 const start=Date.parse('2026-11-28T00:00:00Z');
 let now=start;
 const clock=()=>now,store=createAccountStore({filename:database,clock});
 try{
  const run=()=>maintainAccounts({directory,database,store,clock});
  await run();
  await run();
  const first='daily-2026-11-28T00-00-00-000Z';
  assert.deepEqual(await readdir(directory),[first]);
  now=start+DAY_MS;
  await run();
  assert.equal((await readdir(directory)).length,2);
  now=start+BACKUP_AGE_MS;
  await assert.rejects(()=>restoreAccounts({source:join(directory,first),destination:join(root,'expired'),journalPath:closureJournalPath(database),clock}),/30-day restore window/);
  await run();
  const backups=await readdir(directory);
  assert.equal(backups.length,2);
  assert.ok(!backups.includes(first));
 }finally{store.close();await rm(root,{recursive:true,force:true});}
});
