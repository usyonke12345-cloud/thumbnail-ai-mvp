import {DatabaseSync} from 'node:sqlite';
import {readFile,writeFile,mkdir,copyFile,chmod,stat} from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runtimePaths} from '../backend/runtime-paths.mjs';
import {BACKUP_AGE_MS,closureJournalPath,openClosureJournal} from '../backend/accounts/closures.mjs';
import {createAccountStore} from '../backend/accounts/store.mjs';
const tables=['accounts','sessions','credit_ledger','generation_jobs','productions','account_identities','google_login_flows','billing_test_orders','billing_test_wallets','billing_test_credit_ledger','billing_test_events'];
async function digest(filename){
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(filename))hash.update(chunk);
 return hash.digest('hex');
}
function verifyDatabase(filename){const db=new DatabaseSync(filename,{readOnly:true});try{if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Database integrity check failed.');const present=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));if(tables.some(name=>!present.has(name)))throw Error('This is not a complete account database.');const live=['billing_live_orders','billing_live_wallets','billing_live_credit_ledger','billing_live_events','billing_live_usage'];if(live.some(name=>present.has(name))&&!live.every(name=>present.has(name)))throw Error('Live payment records are incomplete.');return Object.fromEntries([...tables,...live.filter(name=>present.has(name))].map(name=>[name,db.prepare('SELECT COUNT(*) AS n FROM '+name).get().n]));}finally{db.close();}}
export async function backupAccounts({database=runtimePaths().accountDatabase,destination,clock=Date.now}={}){
 if(!destination||!isAbsolute(destination))throw Error('Supply a new absolute private backup directory.');await stat(database);
 const journal=openClosureJournal(closureJournalPath(database),{readOnly:true});
 const journalId=journal.id;journal.close();
 const createdAt=new Date(clock()).toISOString();
 await mkdir(destination,{mode:0o700});
 const target=join(destination,'accounts.sqlite'),db=new DatabaseSync(database,{readOnly:true});try{db.prepare('VACUUM INTO ?').run(target);}finally{db.close();}
 await chmod(target,0o600);const counts=verifyDatabase(target),{size:bytes}=await stat(target),manifest={version:'account-backup-1.1.0',createdAt,journalId,database:{path:'accounts.sqlite',bytes,sha256:await digest(target)},counts,excluded:['current closure journal','API keys and OAuth secrets','reference library and cached thumbnails','browser drafts and local development archives']};
 await writeFile(join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});return {backupCreated:true,bytes,integrityVerified:true,credentialsIncluded:false};
}
export async function restoreAccounts({source,destination,journalPath,clock=Date.now}={}){
 if(!source||!isAbsolute(source)||!destination||!isAbsolute(destination)||!journalPath||!isAbsolute(journalPath))throw Error('Supply absolute backup, new private data and current closure journal paths.');
 const manifestFile=join(source,'manifest.json');if((await stat(manifestFile)).size>16384)throw Error('Invalid backup manifest.');let manifest;try{manifest=JSON.parse(await readFile(manifestFile,'utf8'));}catch{throw Error('Invalid backup manifest.');}
 if(!['account-backup-1.0.0','account-backup-1.1.0'].includes(manifest.version)||manifest.database?.path!=='accounts.sqlite'||!/^[a-f0-9]{64}$/.test(manifest.database?.sha256??''))throw Error('Invalid backup manifest.');
 const age=clock()-Date.parse(manifest.createdAt);
 if(!Number.isFinite(age)||age<0||age>=BACKUP_AGE_MS)throw Error('Backup is outside the 30-day restore window.');
 const original=join(source,'accounts.sqlite');if((await stat(original)).size!==manifest.database.bytes||await digest(original)!==manifest.database.sha256)throw Error('Backup hash mismatch. Destination was not changed.');verifyDatabase(original);
 const journal=openClosureJournal(journalPath,{readOnly:true});
 try{
  if(manifest.version==='account-backup-1.1.0'&&manifest.journalId!==journal.id)throw Error('This backup requires the current closure journal for the same database.');
  await mkdir(destination,{mode:0o700});
  const directory=join(destination,'accounts');
  await mkdir(directory,{mode:0o700});
  const target=join(directory,'app.sqlite'),targetJournal=closureJournalPath(target);
  journal.copy(targetJournal);
  await chmod(targetJournal,0o600);
  await copyFile(original,target,constants.COPYFILE_EXCL);
  await chmod(target,0o600);
  createAccountStore({filename:target,clock}).close();
  verifyDatabase(target);
 }finally{journal.close();}
 return {restored:true,integrityVerified:true,credentialsRestored:false,requiresNewServerConfiguration:true};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const [action,...values]=process.argv.slice(2),args=new Map();for(let i=0;i<values.length;i+=2){if(!['--database','--from','--to','--journal'].includes(values[i])||!values[i+1]||args.has(values[i]))throw Error('Use backup --to NEW_DIRECTORY [--database FILE], or restore --from BACKUP --to NEW_DATA_DIRECTORY --journal CURRENT_JOURNAL.');args.set(values[i],values[i+1]);}
  if(action==='backup'&&!args.has('--from')&&!args.has('--journal'))console.log(JSON.stringify(await backupAccounts({database:args.get('--database'),destination:args.get('--to')})));
  else if(action==='restore'&&!args.has('--database'))console.log(JSON.stringify(await restoreAccounts({source:args.get('--from'),destination:args.get('--to'),journalPath:args.get('--journal')})));
  else throw Error('Use backup or restore.');
 }catch(error){console.error(error.code==='EEXIST'?'Destination already exists. Nothing was overwritten.':error.message);process.exitCode=1;}
}
