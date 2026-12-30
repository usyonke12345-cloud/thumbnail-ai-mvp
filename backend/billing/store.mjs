import {randomUUID} from 'node:crypto';
import {ApiError} from '../../shared/contracts.mjs';
import {liveUsage} from './live-usage.mjs';
import {TEST_PACK, LIVE_VERSION, CATALOG_VERSION, BASIC_HISTORY_LIMIT, storageAddOn, findPack, planTerm} from './catalog.mjs';
const fail=(status,code,message)=>{throw new ApiError(status,code,message);};
export function createBillingStore({db,live=false,clock=()=>Date.now(),onStorageChange=()=>{}}){
 const mode=live?"live":"test";
 // Only server-selected identifiers may be interpolated into SQL.
 db.exec(`CREATE TABLE IF NOT EXISTS billing_${mode}_orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES accounts(id),request_key TEXT NOT NULL,pack_id TEXT NOT NULL,catalog_version TEXT NOT NULL,credits INTEGER NOT NULL,amount INTEGER NOT NULL,currency TEXT NOT NULL,mode TEXT NOT NULL CHECK(mode='${mode}'),status TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,stripe_session_id TEXT UNIQUE,checkout_url TEXT,payment_intent_id TEXT UNIQUE,UNIQUE(user_id,request_key));
 CREATE TABLE IF NOT EXISTS billing_${mode}_wallets(user_id TEXT PRIMARY KEY REFERENCES accounts(id),available INTEGER NOT NULL DEFAULT 0 CHECK(available>=0),granted INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 0,CHECK(available+revoked=granted));
 CREATE TABLE IF NOT EXISTS billing_${mode}_credit_ledger(order_id TEXT NOT NULL REFERENCES billing_${mode}_orders(id),kind TEXT NOT NULL CHECK(kind IN('grant','revoke')),user_id TEXT NOT NULL REFERENCES accounts(id),quantity INTEGER NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(order_id,kind));
 CREATE TABLE IF NOT EXISTS billing_${mode}_events(event_id TEXT PRIMARY KEY,type TEXT NOT NULL,order_id TEXT,processed_at INTEGER NOT NULL);`);
 const usage=live?liveUsage(db):null;
 const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(error){db.exec('ROLLBACK');throw error;}};
 // The ledger records the original purchase once. Each calendar window replaces
 // the previous test allowance, even if the server was offline at the boundary.
 function summary(userId, now = clock()) {
  const testCredits = {...db.prepare(`SELECT available,granted,revoked FROM billing_${mode}_wallets WHERE user_id=?`).get(userId)
    ?? {available:0, granted:0, revoked:0}};
  const purchases = db.prepare(`SELECT o.pack_id, o.credits, o.status, g.created_at AS start_at, r.created_at AS revoked_at
    FROM billing_${mode}_orders o
    LEFT JOIN billing_${mode}_credit_ledger g ON g.order_id=o.id AND g.kind='grant'
    LEFT JOIN billing_${mode}_credit_ledger r ON r.order_id=o.id AND r.kind='revoke'
    WHERE o.user_id=? AND o.currency='usd' AND o.status IN ('paid','review')`).all(userId);
  let activePlan = null;
  let storage = {limit:BASIC_HISTORY_LIMIT,endsAt:null};
  let trialEligible = true;
  let expired = 0;
  for (const row of purchases) {
    const pack = findPack(row.pack_id);
    if (pack === storageAddOn) {
      if (row.status === 'paid' && row.start_at != null) {
        const term = planTerm(row.start_at, pack.months, now);
        if (term.month) storage = {limit:pack.limit,endsAt:term.endsAt};
      }
      continue;
    }
    trialEligible = false;
    if (!pack?.months || row.start_at == null) continue;
    const term = planTerm(row.start_at, pack.months, row.revoked_at ?? now);
    const periods = term.month ?? pack.months;
    testCredits.granted += (periods - 1) * row.credits;
    expired += (periods - 1) * row.credits;
    if (row.status !== 'paid') continue;
    if (term.month === null) {
      expired += row.credits;
      testCredits.available -= row.credits;
    } else {
      activePlan = {packId: pack.id, ...term};
    }
  }
  if (expired) testCredits.expired = expired;
  return {testCredits, activePlan, trialEligible, storage};
 }
 const balance = userId => live ? usage.balance(userId,clock()) : summary(userId).testCredits;
 const byRequest = (userId, key) => db.prepare(
   `SELECT * FROM billing_${mode}_orders WHERE user_id=? AND request_key=?`
 ).get(userId, key);
 const raw=id=>db.prepare(`SELECT * FROM billing_${mode}_orders WHERE id=?`).get(id);
 const customerOrder=id=>{
  const row=raw(id);
  return row?.status==='operator_grant'?null:row;
 };
 const view=row=>row?{id:row.id,packId:row.pack_id,credits:row.credits,amount:row.amount,currency:row.currency,mode,status:row.status,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),checkoutUrl:['open','pending'].includes(row.status)?row.checkout_url:null,retryKey:row.status==='creating'?row.request_key:null}:null;
 return {balance,raw,summary,byRequest,live,usage,
  grantOperatorTest(userId,reference){
   if(!live||typeof reference!=='string'||!/^[-a-zA-Z0-9_]{8,80}$/.test(reference))throw Error('A live operator test reference is required');
   return transaction(()=>{
    const requestKey='operator-test:'+reference;
    if(byRequest(userId,requestKey))return balance(userId);
    const now=clock(),id=randomUUID();
    db.prepare(`INSERT INTO billing_live_orders
     (id,user_id,request_key,pack_id,catalog_version,credits,amount,currency,mode,status,created_at,updated_at)
     VALUES(?,?,?,'operator-test',?,1,0,'internal','live','operator_grant',?,?)`).run(id,userId,requestKey,LIVE_VERSION,now,now);
    db.prepare("INSERT INTO billing_live_credit_ledger VALUES(?,'grant',?,1,?)").run(id,userId,now);
    return balance(userId);
   });
  },
  begin(userId, requestKey, packId = TEST_PACK.id) {
    if (typeof requestKey !== 'string' || !/^[-a-zA-Z0-9_]{16,120}$/.test(requestKey))
      fail(400,'IDEMPOTENCY_REQUIRED','購入受付のIDを確認してください。');
    const pack = findPack(packId);
    if (!pack || live && pack===TEST_PACK) fail(400,'INVALID_PURCHASE','プランを選び直してください。');
    return transaction(() => {
      const old = byRequest(userId, requestKey);
      if (old) {
        if (old.pack_id !== pack.id) fail(409,'PAYMENT_MISMATCH','この受付IDは別のプランに使用済みです。');
        return old;
      }
      const now = clock();
      if (pack.currency === 'usd') {
        const pending = db.prepare(`SELECT 1 FROM billing_${mode}_orders WHERE user_id=? AND currency='usd'
          AND status IN ('creating','open','pending')`).get(userId);
        if (pending) fail(409,'PAYMENT_PENDING','受付中の決済を購入履歴で確認してください。');
        const {trialEligible, activePlan, storage} = summary(userId, now);
        if (pack === storageAddOn) {
          if (storage.endsAt) fail(409,'PLAN_ACTIVE','保存枠は拡張済みです。終了後に再度購入できます。');
        } else {
          if (!pack.months && !trialEligible)
            fail(409,'TRIAL_USED','お試しは生成プランの初回購入時のみ選べます。');
          if (activePlan) fail(409,'PLAN_ACTIVE','期間中の生成プランがあります。終了後に次のプランを選べます。');
        }
      }
      const id = randomUUID();
      db.prepare(`INSERT INTO billing_${mode}_orders
        (id,user_id,request_key,pack_id,catalog_version,credits,amount,currency,mode,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,'${mode}','creating',?,?)`)
        .run(id,userId,requestKey,pack.id,live?LIVE_VERSION:CATALOG_VERSION,pack.credits,pack.amount,pack.currency,now,now);
      return raw(id);
    });
  },
  attach(orderId,sessionId,checkoutUrl){return transaction(()=>{const row=raw(orderId);if(!row||row.stripe_session_id&&row.stripe_session_id!==sessionId)fail(409,'PAYMENT_MISMATCH','決済の受付情報が一致しません。');db.prepare(`UPDATE billing_${mode}_orders SET stripe_session_id=?,checkout_url=?,status=CASE WHEN status='creating' THEN 'open' ELSE status END,updated_at=? WHERE id=?`).run(sessionId,checkoutUrl,clock(),orderId);return view(raw(orderId));});},
  owned(userId,id){const row=customerOrder(id);if(!row||row.user_id!==userId)fail(404,'NOT_FOUND','購入受付がありません。');return row;},
  order:(userId,id)=>{const row=customerOrder(id);if(!row||row.user_id!==userId)fail(404,'NOT_FOUND','購入受付がありません。');return view(row);},
  history:userId=>({orders:db.prepare(`SELECT * FROM billing_${mode}_orders WHERE user_id=? AND status<>'operator_grant' ORDER BY created_at DESC,id LIMIT 30`).all(userId).map(view),[live?'credits':'testCredits']:balance(userId)}),
  bySession:id=>db.prepare(`SELECT * FROM billing_${mode}_orders WHERE stripe_session_id=?`).get(id),
  byPaymentIntent:id=>db.prepare(`SELECT * FROM billing_${mode}_orders WHERE payment_intent_id=?`).get(id),
  processed:eventId=>!!db.prepare(`SELECT event_id FROM billing_${mode}_events WHERE event_id=?`).get(eventId),
  ignoreEvent(event){db.prepare(`INSERT OR IGNORE INTO billing_${mode}_events VALUES(?,?,NULL,?)`).run(event.id,event.type,clock());},
  settle(orderId,proof,event=null){return transaction(()=>{
   if(event&&db.prepare(`SELECT event_id FROM billing_${mode}_events WHERE event_id=?`).get(event.id))return view(raw(orderId));
   const row=customerOrder(orderId);if(!row||row.stripe_session_id&&row.stripe_session_id!==proof.sessionId||row.payment_intent_id&&proof.paymentIntentId&&row.payment_intent_id!==proof.paymentIntentId)fail(409,'PAYMENT_MISMATCH','決済の受付情報が一致しません。');
   let status=row.status;
   if(proof.review){
    const grant=db.prepare(`SELECT quantity FROM billing_${mode}_credit_ledger WHERE order_id=? AND kind='grant'`).get(orderId),revoke=db.prepare(`SELECT quantity FROM billing_${mode}_credit_ledger WHERE order_id=? AND kind='revoke'`).get(orderId);
    if(grant&&!revoke){db.prepare(`UPDATE billing_${mode}_wallets SET available=available-?,revoked=revoked+? WHERE user_id=?`).run(grant.quantity,grant.quantity,row.user_id);db.prepare(`INSERT INTO billing_${mode}_credit_ledger VALUES(?,'revoke',?,?,?)`).run(orderId,row.user_id,grant.quantity,clock());}status='review';
   }else if(proof.paid&&status!=='review'){
    const previous=db.prepare(`SELECT quantity FROM billing_${mode}_credit_ledger WHERE order_id=? AND kind='grant'`).get(orderId);
    if(!previous){db.prepare(`INSERT INTO billing_${mode}_wallets(user_id,available,granted,revoked) VALUES(?,?,?,0) ON CONFLICT(user_id) DO UPDATE SET available=available+excluded.available,granted=granted+excluded.granted`).run(row.user_id,row.credits,row.credits);db.prepare(`INSERT INTO billing_${mode}_credit_ledger VALUES(?,'grant',?,?,?)`).run(orderId,row.user_id,row.credits,clock());}status='paid';
   }else if(!['paid','review','expired'].includes(status))status=proof.expired?'expired':proof.open?'open':'pending';
   db.prepare(`UPDATE billing_${mode}_orders SET stripe_session_id=?,payment_intent_id=COALESCE(?,payment_intent_id),status=?,updated_at=? WHERE id=?`).run(proof.sessionId,proof.paymentIntentId??null,status,clock(),orderId);
   if(row.pack_id === storageAddOn.id && row.status !== status && ['paid','review'].includes(status)){
    const now = clock();
    onStorageChange(row.user_id,summary(row.user_id,now).storage,now);
   }
   if(event)db.prepare(`INSERT INTO billing_${mode}_events VALUES(?,?,?,?)`).run(event.id,event.type,orderId,clock());return view(raw(orderId));
  });},
  ledger:userId=>db.prepare(`SELECT order_id,kind,quantity FROM billing_${mode}_credit_ledger WHERE user_id=? ORDER BY created_at,rowid`).all(userId)
 };
}
