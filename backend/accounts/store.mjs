import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {ApiError} from '../../shared/contracts.mjs';
import {isCompletePngDataUrl} from '../../shared/complete-images.mjs';
import {decodePng} from '../scoring/png.mjs';
import {createBillingStore} from '../billing/store.mjs';
import {BASIC_HISTORY_LIMIT} from '../billing/catalog.mjs';
import {createProductionHistory} from './production-history.mjs';
import {BACKUP_AGE_MS,DAY_MS,closureJournalPath,eraseAccountRows,openClosureJournal} from './closures.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
export function createAccountStore({filename,live=false,clock=()=>Date.now()}={}){
 if(!filename)throw Error('An account database path is required');
 if(filename!==':memory:')mkdirSync(dirname(filename),{recursive:true});
 const db=new DatabaseSync(filename);db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL,available INTEGER NOT NULL DEFAULT 0 CHECK(available>=0),held INTEGER NOT NULL DEFAULT 0 CHECK(held>=0),used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0),granted INTEGER NOT NULL DEFAULT 0 CHECK(granted>=0),CHECK(available+held+used=granted));
 CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(id),expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS credit_ledger(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(id),kind TEXT NOT NULL,quantity INTEGER NOT NULL,reference TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(user_id,kind,reference));
 CREATE TABLE IF NOT EXISTS generation_jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(id),request_key TEXT NOT NULL,body_hash TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity IN(1,3)),status TEXT NOT NULL,created_at INTEGER NOT NULL,finished_at INTEGER,response_json TEXT,error_json TEXT,UNIQUE(user_id,request_key));
 CREATE TABLE IF NOT EXISTS productions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(id),job_id TEXT NOT NULL REFERENCES generation_jobs(id),item_index INTEGER NOT NULL,title TEXT NOT NULL,created_at INTEGER NOT NULL,result_json TEXT NOT NULL,png BLOB NOT NULL,sha256 TEXT NOT NULL,UNIQUE(job_id,item_index));
 CREATE INDEX IF NOT EXISTS productions_owner ON productions(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS account_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS account_identities(provider TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES accounts(id),email TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(provider,subject),UNIQUE(user_id,provider));
 CREATE TABLE IF NOT EXISTS google_login_flows(state_hash TEXT PRIMARY KEY,browser_hash TEXT NOT NULL,nonce TEXT NOT NULL,verifier TEXT NOT NULL,mode TEXT NOT NULL,user_id TEXT REFERENCES accounts(id),session_hash TEXT,client_id TEXT NOT NULL,expires_at INTEGER NOT NULL);`);
 const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}};
 const credit=(userId,kind,quantity,reference)=>db.prepare('INSERT INTO credit_ledger VALUES(?,?,?,?,?,?)').run(randomUUID(),userId,kind,quantity,reference,clock());
 const balance=userId=>{const row=db.prepare('SELECT available,held,used,granted FROM accounts WHERE id=?').get(userId);if(!row)fail(401,'AUTH_REQUIRED','ログインしてください。');return live?billing.usage.balance(userId,clock()):{...row};};
 const publicAccount=row=>row?{id:row.id,email:row.email,createdAt:new Date(row.created_at).toISOString()}:null;
 function jobResponse(userId,job){
  if(job.status==='failed'){const saved=JSON.parse(job.error_json);throw new ApiError(saved.status,saved.code,saved.message);}
  if(job.status!=='complete')fail(409,'GENERATION_PENDING','この生成は処理中、または結果を確認中です。制作履歴を確認してください。同じ処理を再実行していません。');
  const value=JSON.parse(job.response_json),images=productions.replay(userId,job.id,clock());
  const restore=(result,index)=>{const image=images.find(row=>row.item_index===index);if(!image)fail(410,'PRODUCTION_DELETED','保存画像は削除されています。同じ生成を再実行していません。');return {...result,imageDataUrl:'data:image/png;base64,'+Buffer.from(image.png).toString('base64')};};
  return value.mode==='ai_complete_batch'?{...value,items:value.items.map((item,index)=>item.result?{...item,result:restore(item.result,index)}:item)}:restore(value,0);
 }
 const productions=transaction(()=> {
  const history=createProductionHistory(db);
  if(!history.initialized){
   // Existing owners receive a full download period from migration day.
   const now=clock();
   for(const {user_id} of db.prepare('SELECT DISTINCT user_id FROM productions').all())
    history.rebalance(user_id,{limit:BASIC_HISTORY_LIMIT,endsAt:null},now);
  }
  return history;
 });
 const sandboxBilling=createBillingStore({db,clock,onStorageChange:productions.rebalance});
 const billing=live?createBillingStore({db,clock,live:true,onStorageChange:productions.rebalance}):sandboxBilling;
 const closures=openClosureJournal(closureJournalPath(filename));
 const rebalance=(userId,now=clock())=>productions.rebalance(userId,billing.summary(userId,now).storage,now);
 function applyClosures(){
  const ids=closures.rows().filter(row=>db.prepare('SELECT 1 FROM accounts WHERE id=?').get(row.account_id));
  if(ids.length)transaction(()=>{for(const row of ids)eraseAccountRows(db,row.account_id);});
 }
 const sweepExpired=()=>productions.sweep(clock());
 try{applyClosures();sweepExpired();}catch(error){closures.close();db.close();throw error;}
 const cleanup=filename===':memory:'?null:setInterval(()=>{
  try{sweepExpired();}catch{console.error('Could not remove expired production images. Retrying in one minute.');}
 },60000).unref();
 return {close:()=>{clearInterval(cleanup);closures.close();db.close();},balance,billing,sweepExpired,
  reconcileClosures(){applyClosures();closures.prune(clock()-BACKUP_AGE_MS-DAY_MS);},
  closeAccount(userId){
   return transaction(()=>{
    const credits=balance(userId);
    if(credits.held)fail(409,'CLOSE_ACCOUNT_PENDING','結果を確認中の生成があります。制作履歴かお問い合わせ欄をご確認ください。');
    if(live&&db.prepare("SELECT 1 FROM billing_live_orders WHERE user_id=? AND status IN ('open','pending','creating')").get(userId))fail(409,'CLOSE_ACCOUNT_PENDING','確認中の注文があります。購入履歴をご確認ください。');
    if(!live&&db.prepare("SELECT 1 FROM billing_test_orders WHERE user_id=? AND status IN ('open','pending','creating')").get(userId))fail(409,'CLOSE_ACCOUNT_PENDING','確認中のテスト注文があります。購入履歴かお問い合わせ欄をご確認ください。');
    closures.record(userId,clock());
    eraseAccountRows(db,userId);
   });
  },
  accountByEmail:email=>db.prepare('SELECT * FROM accounts WHERE email=?').get(email),
  account:userId=>publicAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(userId)),
  googleIdentity:userId=>db.prepare("SELECT email FROM account_identities WHERE user_id=? AND provider='google'").get(userId),
  resolveGoogleIdentity(profile,linkUserId=null){return transaction(()=>{
   const existing=db.prepare("SELECT user_id FROM account_identities WHERE provider='google' AND subject=?").get(profile.subject);
   if(existing){if(linkUserId&&linkUserId!==existing.user_id)fail(409,'GOOGLE_IDENTITY_CONFLICT','このGoogleアカウントは別のアカウントに連携済みです。');db.prepare("UPDATE account_identities SET email=? WHERE provider='google' AND subject=?").run(profile.email,profile.subject);return publicAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(existing.user_id));}
   let userId=linkUserId;
   if(userId){if(!db.prepare('SELECT id FROM accounts WHERE id=?').get(userId))fail(401,'AUTH_REQUIRED','ログインしてください。');if(db.prepare("SELECT user_id FROM account_identities WHERE provider='google' AND user_id=?").get(userId))fail(409,'GOOGLE_IDENTITY_CONFLICT','このアカウントは別のGoogleアカウントに連携済みです。');}
   else{if(db.prepare('SELECT id FROM accounts WHERE email=?').get(profile.email))fail(409,'GOOGLE_EMAIL_EXISTS','同じメールの既存アカウントへログインしてから連携してください。');userId=randomUUID();db.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES(?,?,?,?)').run(userId,profile.email,'external-only',clock());}
   db.prepare("INSERT INTO account_identities VALUES('google',?,?,?,?)").run(profile.subject,userId,profile.email,clock());return publicAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(userId));
  });},
  addGoogleFlow(flow){transaction(()=>{db.prepare('DELETE FROM google_login_flows WHERE expires_at<=?').run(clock());db.prepare('INSERT INTO google_login_flows VALUES(?,?,?,?,?,?,?,?,?)').run(flow.stateHash,flow.browserHash,flow.nonce,flow.verifier,flow.mode,flow.userId,flow.sessionHash,flow.clientId,flow.expiresAt);});},
  consumeGoogleFlow(stateHash,browserHash){return transaction(()=>{db.prepare('DELETE FROM google_login_flows WHERE expires_at<=?').run(clock());const row=db.prepare('SELECT * FROM google_login_flows WHERE state_hash=? AND browser_hash=? AND expires_at>?').get(stateHash,browserHash,clock());if(!row)return null;db.prepare('DELETE FROM google_login_flows WHERE state_hash=?').run(stateHash);return row;});},
  create(email,passwordHash){try{const id=randomUUID();db.prepare('INSERT INTO accounts(id,email,password_hash,created_at) VALUES(?,?,?,?)').run(id,email,passwordHash,clock());return publicAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(id));}catch(error){if(error.code?.includes('SQLITE_CONSTRAINT')||(error.errcode&255)===19)fail(409,'ACCOUNT_CREATE_FAILED','登録を完了できませんでした。登録済みの場合はログインしてください。');throw error;}},
  session(tokenHash){const row=db.prepare('SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(tokenHash,clock());return publicAccount(row);},
  addSession(tokenHash,userId,expiresAt){transaction(()=>{db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(clock());db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash,userId,expiresAt);});},
  removeSession:tokenHash=>db.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash),
  rate(key,maximum,windowMs){return transaction(()=>{const now=clock();db.prepare('DELETE FROM account_limits WHERE expires_at<=?').run(now);const row=db.prepare('SELECT * FROM account_limits WHERE key=?').get(key);if(row&&row.count>=maximum)fail(429,'AUTH_RATE_LIMIT','操作が続いています。しばらく待ってからお試しください。');db.prepare('INSERT INTO account_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1').run(key,now+windowMs);});},
  grant(userId,quantity,reference){if(live)throw Error("Live credits require payment");if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000||typeof reference!=='string'||!reference.trim()||reference.length>160)throw Error('A positive grant and unique reference are required');return transaction(()=>{balance(userId);const previous=db.prepare("SELECT quantity FROM credit_ledger WHERE user_id=? AND kind='grant' AND reference=?").get(userId,reference);if(previous){if(previous.quantity!==quantity)throw Error('Grant reference already has a different quantity');return balance(userId);}credit(userId,'grant',quantity,reference);db.prepare('UPDATE accounts SET available=available+?,granted=granted+? WHERE id=?').run(quantity,quantity,userId);return balance(userId);});},
  begin(userId,requestKey,body,quantity){
   if(typeof requestKey!=='string'||!/^[a-zA-Z0-9_-]{16,120}$/.test(requestKey))fail(400,'IDEMPOTENCY_REQUIRED','生成の受付IDを確認してください。');
   return transaction(()=>{const digest=hash(JSON.stringify(body)),existing=db.prepare('SELECT * FROM generation_jobs WHERE user_id=? AND request_key=?').get(userId,requestKey);
    if(existing){if(existing.body_hash!==digest||existing.quantity!==quantity)fail(409,'IDEMPOTENCY_CONFLICT','同じ受付IDで入力や生成枚数を変更できません。');return {replay:true,job:existing};}
    if(db.prepare("SELECT id FROM generation_jobs WHERE user_id=? AND status IN('running','unknown')").get(userId))fail(409,'GENERATION_PENDING','処理中、または結果を確認中の生成があります。制作履歴を確認してください。');
    if(balance(userId).available<quantity)fail(402,'CREDITS_REQUIRED',`${quantity}枚分の生成枠が必要です。アカウントで残り枚数を確認してください。`);
    const id=randomUUID(),createdAt=clock();if(!live)db.prepare('UPDATE accounts SET available=available-?,held=held+? WHERE id=?').run(quantity,quantity,userId);credit(userId,'reserve',quantity,id);
    db.prepare("INSERT INTO generation_jobs(id,user_id,request_key,body_hash,quantity,status,created_at) VALUES(?,?,?,?,?,'running',?)").run(id,userId,requestKey,digest,quantity,createdAt);
    if(live)billing.usage.reserve(userId,id,quantity,createdAt);
    return {replay:false,job:{id,user_id:userId,quantity,status:'running',created_at:createdAt}};
   });
  },
  replay:job=>jobResponse(job.user_id,job),
  complete(job,title,response){
   // Validate and decode all successful outputs before changing credits. The
   // actual image bytes and credit settlement commit in one transaction.
   const value=structuredClone(response),items=value.mode==='ai_complete_batch'?value.items:[{result:value}],images=[];
   if(!Array.isArray(items)||items.length!==job.quantity)throw new ApiError(502,'PROVIDER_RESPONSE','生成枚数と応答が一致しません。');
   for(const [index,item]of items.entries()){if(!item.result)continue;const r=item.result;
    if(!isCompletePngDataUrl(r.imageDataUrl))throw new ApiError(502,'PROVIDER_RESPONSE','完成PNGを確認できませんでした。');
    const bytes=Buffer.from(r.imageDataUrl.slice(22),'base64');if(bytes.length<24||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)!==1536||bytes.readUInt32BE(20)!==864)throw new ApiError(502,'PROVIDER_RESPONSE','完成PNGの寸法を確認できませんでした。');
    try{decodePng(bytes);}catch{throw new ApiError(502,'PROVIDER_RESPONSE','完成PNGの内容を読み込めませんでした。');}
    delete r.imageDataUrl;images.push({index,result:r,bytes,id:randomUUID(),sha256:hash(bytes)});
   }
   return transaction(()=>{const saved=db.prepare('SELECT * FROM generation_jobs WHERE id=? AND user_id=?').get(job.id,job.user_id);if(saved?.status!=='running')fail(409,'GENERATION_STATE','生成の確定状態を確認してください。');
    for(const image of images)db.prepare('INSERT INTO productions VALUES(?,?,?,?,?,?,?,?,?)').run(image.id,job.user_id,job.id,image.index,title,clock(),JSON.stringify(image.result),image.bytes,image.sha256);
    if(images.length)rebalance(job.user_id);
    const used=images.length,returned=job.quantity-used;if(live)billing.usage.settle(job.id,used);else db.prepare('UPDATE accounts SET held=held-?,used=used+?,available=available+? WHERE id=?').run(job.quantity,used,returned,job.user_id);
    if(used)credit(job.user_id,'consume',used,job.id);if(returned)credit(job.user_id,'refund',returned,job.id);
    const settlement={jobId:job.id,credits:balance(job.user_id)};value.accountGeneration=settlement;
    db.prepare("UPDATE generation_jobs SET status='complete',finished_at=?,response_json=? WHERE id=?").run(clock(),JSON.stringify(value),job.id);
    return settlement;
   });
  },
  fail(job,error){return transaction(()=>{const saved=db.prepare('SELECT status FROM generation_jobs WHERE id=? AND user_id=?').get(job.id,job.user_id);if(saved?.status!=='running')return;
   const safe=error instanceof ApiError?{status:error.status,code:error.code,message:error.message}:{status:500,code:'GENERATION_FAILED',message:'生成または保存を完了できませんでした。制作履歴を確認してください。'};
   if(live)billing.usage.settle(job.id,0);else db.prepare('UPDATE accounts SET held=held-?,available=available+? WHERE id=?').run(job.quantity,job.quantity,job.user_id);credit(job.user_id,'refund',job.quantity,job.id);
   db.prepare("UPDATE generation_jobs SET status='failed',finished_at=?,error_json=? WHERE id=?").run(clock(),JSON.stringify(safe),job.id);
  });},
  recoverStale(){
   db.prepare("UPDATE generation_jobs SET status='unknown' WHERE status='running' AND created_at<?").run(clock()-10*60*1000);
   // A single live worker owns this disk. Past the provider deadline, a job
   // without a committed PNG must release its original period's reservation.
   if(live)for(const row of db.prepare("SELECT DISTINCT j.id FROM generation_jobs j JOIN billing_live_usage u ON j.id=u.job_id WHERE j.status='unknown' AND u.used IS NULL").all())this.refundUnknown(row.id);
  },
  refundUnknown(jobId){return transaction(()=>{const job=db.prepare("SELECT * FROM generation_jobs WHERE id=? AND status='unknown'").get(jobId);if(!job)throw Error('An unknown job is required');if(live)billing.usage.settle(job.id,0);else db.prepare('UPDATE accounts SET held=held-?,available=available+? WHERE id=?').run(job.quantity,job.quantity,job.user_id);credit(job.user_id,'refund',job.quantity,job.id);db.prepare("UPDATE generation_jobs SET status='failed',finished_at=?,error_json=? WHERE id=?").run(clock(),JSON.stringify({status:409,code:'GENERATION_RECONCILED',message:'結果の照合後に生成枠を戻しました。この受付は再実行していません。'}),job.id);return balance(job.user_id);});},
  history(userId){
   const now=clock(),{storage}=billing.summary(userId,now);
   const jobs=db.prepare('SELECT id,quantity,status,created_at FROM generation_jobs WHERE user_id=? ORDER BY created_at DESC LIMIT 20')
    .all(userId).map(row=>({id:row.id,quantity:row.quantity,status:row.status,createdAt:new Date(row.created_at).toISOString()}));
   return {...productions.list(userId,now),storage,jobs,credits:balance(userId)};
  },
  image(userId,id,{download=false}={}){return productions.image(userId,id,clock(),download);},
  removeImage(userId,id){return transaction(()=>{
   const result=db.prepare('DELETE FROM productions WHERE id=? AND user_id=?').run(id,userId);
   if(!result.changes)fail(404,'NOT_FOUND','制作画像がありません。');
   rebalance(userId);
  });},
  audit:userId=>db.prepare('SELECT kind,quantity,reference FROM credit_ledger WHERE user_id=? ORDER BY created_at,rowid').all(userId)
 };
}
