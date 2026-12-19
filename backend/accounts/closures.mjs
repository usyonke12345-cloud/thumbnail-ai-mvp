import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const BACKUP_AGE_MS = 30 * DAY_MS;
export const closureJournalPath = database => database === ':memory:' ? database : database + '.closures.sqlite';

export function openClosureJournal(filename, {readOnly = false} = {}) {
 const journal = new DatabaseSync(filename,{readOnly});
 try {
  if(!readOnly) {
   journal.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS identity(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS closures(account_id TEXT PRIMARY KEY, closed_at INTEGER NOT NULL);');
   journal.prepare('INSERT INTO identity(id) SELECT ? WHERE NOT EXISTS(SELECT 1 FROM identity)').run(randomUUID());
  }
  const identity = journal.prepare('SELECT id FROM identity').all();
  if(identity.length !== 1)throw Error('The closure journal identity is invalid.');
  return {
   id:identity[0].id,
   record:(id,time)=>journal.prepare('INSERT OR IGNORE INTO closures VALUES(?,?)').run(id,time),
   rows:()=>journal.prepare('SELECT account_id FROM closures').all(),
   prune:before=>journal.prepare('DELETE FROM closures WHERE closed_at<?').run(before),
   copy:destination=>journal.prepare('VACUUM INTO ?').run(destination),
   close:()=>journal.close()
  };
 }catch(error){journal.close();throw error;}
}

export function eraseAccountRows(db,id) {
 if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='billing_live_orders'").get()){
  db.prepare('DELETE FROM billing_live_events WHERE order_id IN (SELECT id FROM billing_live_orders WHERE user_id=?)').run(id);
  for(const table of ['billing_live_credit_ledger','billing_live_wallets','billing_live_orders'])
   db.prepare('DELETE FROM '+table+' WHERE user_id=?').run(id);
 }
 db.prepare('DELETE FROM billing_test_events WHERE order_id IN (SELECT id FROM billing_test_orders WHERE user_id=?)').run(id);
 for(const table of ['billing_test_credit_ledger','billing_test_wallets','billing_test_orders','google_login_flows','account_identities','sessions','productions','generation_jobs','credit_ledger']){
  db.prepare('DELETE FROM '+table+' WHERE user_id=?').run(id);
 }
 db.prepare('DELETE FROM accounts WHERE id=?').run(id);
}
