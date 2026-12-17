import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createAccountStore} from '../backend/accounts/store.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const day=86400000;
const start=Date.parse('2027-03-01T01:00:00.000Z');
const result={mode:'ai_complete',imageDataUrl:dataUrl(png(1536,864))};
function create(store,owner,title,batch=false){
 const key=randomUUID();
 const {job}=store.begin(owner,key,{title},batch?3:1);
 store.complete(job,title,batch?{mode:'ai_complete_batch',items:[{result},{error:{}},{result:{...result}}]}:result);
 return store.begin(owner,key,{title},batch?3:1).job;
}
function upgrade(store,owner){
 const order=store.billing.begin(owner,randomUUID(),'storage-50');
 const proof={sessionId:'cs_test_'+randomUUID().replaceAll('-',''),paid:true};
 store.billing.settle(order.id,proof);
 return {order,proof};
}

test('last seven count only completed PNGs, with exactly 30 days to download and no cross-account access',()=>{
 let now=start;
 const store=createAccountStore({filename:':memory:',clock:()=>now});
 try{
  const user=store.create('seven@example.test','unused').id,other=store.create('other@example.test','unused').id;
  store.grant(user,20,'seed');
  const job=create(store,user,'oldest');
  const id=store.history(user).images[0].id;
  for(let i=1;i<=5;i++)create(store,user,String(i));
  now+=day;
  create(store,user,'two successes',true);
  const snapshot=store.history(user);
  assert.equal(snapshot.images.length,7);
  assert.equal(snapshot.images.filter(x=>x.title==='two successes').length,2);
  assert.equal(snapshot.downloads.length,1);
  assert.equal(snapshot.downloads[0].id,id);
  assert.equal(snapshot.downloads[0].downloadUntil,new Date(now+30*day).toISOString());
  assert.equal(store.image(user,id),undefined);
  assert.equal(store.image(other,id,{download:true}),undefined);
  assert.throws(()=>store.removeImage(other,id));
  now+=30*day-1;
  assert.ok(store.image(user,id,{download:true}));
  now++;
  assert.equal(store.image(user,id,{download:true}),undefined);
  assert.equal(store.history(user).downloads.length,0);
  assert.throws(()=>store.replay(job),{code:'PRODUCTION_DELETED'});
  upgrade(store,user);
  assert.equal(store.history(user).images.length,7);
  assert.equal(store.sweepExpired(),1);
  assert.equal(store.sweepExpired(),0);
  assert.equal(store.balance(user).used,8);
 }finally{store.close();}
});

test('50 means total, older deadlines stay fixed and an expired plan starts grace even while offline',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'samune-retention-')),filename=join(folder,'test.sqlite');
 let now=start;
 const open=()=>createAccountStore({filename,clock:()=>now});
 let store=open();
 try{
  const user=store.create('fifty@example.test','unused').id;
  store.grant(user,60,'seed');
  for(let i=0;i<8;i++)create(store,user,String(i));
  const first=store.history(user).downloads[0].id;
  const {order,proof}=upgrade(store,user);
  assert.ok(store.image(user,first));
  for(let i=8;i<=50;i++)create(store,user,String(i));
  const history=store.history(user);
  assert.equal(history.images.length,50);
  assert.equal(history.downloads.length,1);
  assert.equal(history.downloads[0].id,first);
  assert.equal(history.downloads[0].downloadUntil,new Date(start+30*day).toISOString());
  now+=10*day;
  store.billing.settle(order.id,proof);
  assert.equal(store.history(user).downloads[0].downloadUntil,history.downloads[0].downloadUntil);
  store.close();store=null;
  now=start+35*day;store=open();
  const expired=store.history(user);
  assert.equal(expired.images.length,7);
  assert.equal(expired.downloads.length,43);
  assert.equal(expired.downloads[0].downloadUntil,new Date(start+61*day).toISOString());
  assert.equal(store.image(user,first,{download:true}),undefined);
  const renewal=upgrade(store,user);
  assert.equal(store.history(user).images.length,50);
  assert.equal(store.history(user).downloads.length,0);
  store.billing.settle(renewal.order.id,{...renewal.proof,review:true,paid:false});
  assert.equal(store.history(user).downloads.length,43);
  assert.equal(store.history(user).downloads[0].downloadUntil,new Date(now+30*day).toISOString());
  store.closeAccount(user);
  now+=31*day;
  assert.equal(store.sweepExpired(),0);
 }finally{store?.close();await rm(folder,{recursive:true,force:true});}
});

test('migration grants the full download period to old files once, including after a restart',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'samune-storage-migration-')),filename=join(folder,'legacy.sqlite');
 let now=start,store;
 const open=()=>createAccountStore({filename,clock:()=>now});
 try{
  store=open();
  const user=store.create('old@example.test','unused').id;
  store.grant(user,10,'seed');
  for(let i=0;i<9;i++)create(store,user,String(i));
  store.close();store=null;
  // Recreate the pre-upgrade schema in this temporary fixture only.
  const db=new DatabaseSync(filename);
  try{db.exec('DROP TABLE production_downloads');}finally{db.close();}
  now+=365*day;store=open();
  const history=store.history(user);
  assert.equal(history.downloads.length,2);
  assert.equal(history.downloads[0].downloadUntil,new Date(now+30*day).toISOString());
  store.close();store=null;
  now+=10*day;store=open();
  assert.deepEqual(store.history(user).downloads,history.downloads);
  store.removeImage(user,history.images[0].id);
  assert.equal(store.history(user).images.length,7);
  assert.equal(store.history(user).downloads.length,1);
  now+=20*day;
  assert.equal(store.sweepExpired(),1);
  assert.equal(store.history(user).images.length,7);
 }finally{store?.close();await rm(folder,{recursive:true,force:true});}
});
