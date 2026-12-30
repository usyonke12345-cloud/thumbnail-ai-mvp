import {ApiError} from '../../shared/contracts.mjs';
import {findPack, planTerm} from './catalog.mjs';

// A hold belongs to the original order and month, even across a reset or refund.
// Completed holds record only the number of PNGs committed to history.
export function liveUsage(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS billing_live_usage(
    job_id TEXT NOT NULL REFERENCES generation_jobs(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL REFERENCES billing_live_orders(id) ON DELETE CASCADE,
    period INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 3),
    used INTEGER CHECK(used BETWEEN 0 AND quantity), PRIMARY KEY(job_id,order_id));
    CREATE INDEX IF NOT EXISTS live_usage_by_order ON billing_live_usage(order_id,period)`);
  function snapshot(userId,now) {
    const rows=db.prepare(`SELECT o.id,o.pack_id,o.credits,o.status,g.created_at AS start_at,
      u.period,COALESCE(SUM(u.used),0) AS used,
      COALESCE(SUM(CASE WHEN u.used IS NULL THEN u.quantity ELSE 0 END),0) AS held
      FROM billing_live_orders o
      JOIN billing_live_credit_ledger g ON g.order_id=o.id AND g.kind='grant'
      LEFT JOIN billing_live_usage u ON u.order_id=o.id
      WHERE o.user_id=? AND o.credits>0 GROUP BY o.id,u.period`).all(userId);
    const buckets=new Map();
    let used=0,held=0,available=0;
    for(const row of rows){
      held+=row.held;
      used+=row.used;
      if(row.status!=='paid'&&row.status!=='operator_grant')continue;
      const pack=findPack(row.pack_id);
      if(!pack&&row.status!=='operator_grant')continue;
      const period=pack?.months ? planTerm(row.start_at,pack.months,now).month : 0;
      if(period==null)continue;
      const bucket=buckets.get(row.id)??{id:row.id,period,remaining:row.credits,test:row.status==='operator_grant'};
      if(row.period===period)bucket.remaining-=row.used+row.held;
      buckets.set(row.id,bucket);
    }
    // Spend operator test credits first, then expiring monthly credits.
    const funds=[...buckets.values()].sort((a,b)=>Number(b.test)-Number(a.test)||b.period-a.period);
    for(const item of funds)available+=item.remaining;
    return {funds,credits:{available,held,used,granted:available+held+used}};
  }
  function reserve(userId,jobId,quantity,now){
    for(const item of snapshot(userId,now).funds){
      const take=Math.min(quantity,item.remaining);
      if(take>0)db.prepare('INSERT INTO billing_live_usage VALUES(?,?,?,?,NULL)').run(jobId,item.id,item.period,take);
      quantity-=take;
      if(!quantity)return;
    }
    throw new ApiError(402,'CREDITS_REQUIRED','生成枠が足りません。料金プランをご確認ください。');
  }
  function settle(jobId,count){
    const holds=db.prepare(`SELECT u.* FROM billing_live_usage u JOIN billing_live_orders o ON o.id=u.order_id
      WHERE u.job_id=? AND u.used IS NULL ORDER BY (o.status='operator_grant') DESC,u.period DESC`).all(jobId);
    for(const row of holds){
      const used=Math.min(row.quantity,count);
      db.prepare('UPDATE billing_live_usage SET used=? WHERE job_id=? AND order_id=?').run(used,jobId,row.order_id);
      count-=used;
    }
    if(count||!holds.length)throw Error('Missing live generation hold');
  }
  return {balance:(id,now)=>snapshot(id,now).credits,reserve,settle};
}
