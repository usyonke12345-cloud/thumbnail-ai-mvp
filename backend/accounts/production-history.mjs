import {BASIC_HISTORY_LIMIT} from '../billing/catalog.mjs';
import {DAY_MS} from './closures.mjs';

const grace = 30 * DAY_MS;
const urlFor = id => '/api/v1/account/productions/' + id + '/image';

// Pre-schedule the downgrade when a month is purchased. A missing sign-in
// or server restart must never shift the start of the download period.
export function createProductionHistory(db) {
  const initialized = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='production_downloads'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS production_downloads(
    production_id TEXT PRIMARY KEY REFERENCES productions(id) ON DELETE CASCADE,
    download_from INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS downloads_due ON production_downloads(download_from);`);

  // Caller owns the transaction. Only the newest seven have no deadline.
  // A renewal can restore files in grace but never one past its deadline.
  const forget = db.prepare('DELETE FROM production_downloads WHERE production_id=?');
  const schedule = db.prepare(`INSERT INTO production_downloads VALUES(?,?)
    ON CONFLICT(production_id) DO UPDATE SET download_from=excluded.download_from`);
  function rebalance(userId, storage, now) {
    const images = db.prepare(`SELECT p.id,d.download_from FROM productions p
      LEFT JOIN production_downloads d ON d.production_id=p.id
      WHERE p.user_id=? AND (d.download_from IS NULL OR d.download_from>?)
      ORDER BY p.created_at DESC,p.rowid DESC`).all(userId, now - grace);
    for (const [index, row] of images.entries()) {
      if (index < BASIC_HISTORY_LIMIT) {
        if (row.download_from != null) forget.run(row.id);
        continue;
      }
      const start = index < storage.limit ? Date.parse(storage.endsAt) :
        Math.min(now, row.download_from ?? now);
      if (start !== row.download_from) schedule.run(row.id, start);
    }
  }

  function sweep(now) {
    // Delete only production PNGs and their cascading deadlines. Job IDs
    // and the payment/credit journals are still needed for safe retries.
    return db.prepare(`DELETE FROM productions WHERE id IN (
      SELECT production_id FROM production_downloads WHERE download_from<=?
      ORDER BY download_from LIMIT 25
    )`).run(now - grace).changes;
  }

  function list(userId, now) {
    const images = db.prepare(`SELECT p.id,p.job_id,p.title,p.created_at,p.sha256,p.result_json
      FROM productions p LEFT JOIN production_downloads d ON d.production_id=p.id
      WHERE p.user_id=? AND (d.download_from IS NULL OR d.download_from>?)
      ORDER BY p.created_at DESC,p.rowid DESC`).all(userId, now).map(row=>({
        id:row.id, groupId:row.job_id, title:row.title, capturedAt:new Date(row.created_at).toISOString(),
        imageSha256:row.sha256, result:JSON.parse(row.result_json), imageUrl:urlFor(row.id)
      }));
    const downloads = db.prepare(`SELECT p.id,p.title,p.created_at,d.download_from FROM productions p
      JOIN production_downloads d ON d.production_id=p.id
      WHERE p.user_id=? AND d.download_from<=? AND d.download_from>?
      ORDER BY d.download_from,p.created_at,p.rowid`).all(userId,now,now-grace).map(row=>({
        id:row.id, title:row.title, capturedAt:new Date(row.created_at).toISOString(),
        downloadUntil:new Date(row.download_from + grace).toISOString(), imageUrl:urlFor(row.id)
      }));
    return {images, downloads};
  }

  function image(userId, id, now, download) {
    return db.prepare(`SELECT p.png FROM productions p
      LEFT JOIN production_downloads d ON d.production_id=p.id
      WHERE p.user_id=? AND p.id=? AND (d.download_from IS NULL OR d.download_from>?)`)
      .get(userId,id,download ? now - grace : now)?.png;
  }
  function replay(userId, jobId, now) {
    return db.prepare(`SELECT p.item_index,p.png FROM productions p
      LEFT JOIN production_downloads d ON d.production_id=p.id
      WHERE p.user_id=? AND p.job_id=? AND (d.download_from IS NULL OR d.download_from>?)`)
      .all(userId,jobId,now-grace);
  }
  return {initialized,rebalance,sweep,list,image,replay};
}
