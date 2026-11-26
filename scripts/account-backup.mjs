import {DatabaseSync} from 'node:sqlite';
import {readFile,writeFile,mkdir,copyFile,chmod,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runtimePaths} from '../backend/runtime-paths.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex'),tables=['accounts','sessions','credit_ledger','generation_jobs','productions','account_identities','google_login_flows','billing_test_orders','billing_test_wallets','billing_test_credit_ledger','billing_test_events'];
function verifyDatabase(filename){const db=new DatabaseSync(filename,{readOnly:true});try{if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Database integrity check failed.');const present=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));if(tables.some(name=>!present.has(name)))throw Error('This is not a complete account database.');return Object.fromEntries(tables.map(name=>[name,db.prepare('SELECT COUNT(*) AS n FROM '+name).get().n]));}finally{db.close();}}
export async function backupAccounts({database=runtimePaths().accountDatabase,destination}={}){
 if(!destination||!isAbsolute(destination))throw Error('Supply a new absolute private backup directory.');await stat(database);await mkdir(destination,{mode:0o700});
 const target=join(destination,'accounts.sqlite'),db=new DatabaseSync(database,{readOnly:true});try{db.prepare('VACUUM INTO ?').run(target);}finally{db.close();}
 await chmod(target,0o600);const counts=verifyDatabase(target),bytes=await readFile(target),manifest={version:'account-backup-1.0.0',createdAt:new Date().toISOString(),database:{path:'accounts.sqlite',bytes:bytes.length,sha256:digest(bytes)},counts,excluded:['API keys and OAuth secrets','reference library and cached thumbnails','browser drafts and local development archives']};
 await writeFile(join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});return {backupCreated:true,bytes:bytes.length,integrityVerified:true,credentialsIncluded:false};
}
export async function restoreAccounts({source,destination}={}){
 if(!source||!isAbsolute(source)||!destination||!isAbsolute(destination))throw Error('Supply absolute backup and new private data directories.');
 const manifestFile=join(source,'manifest.json');if((await stat(manifestFile)).size>16384)throw Error('Invalid backup manifest.');let manifest;try{manifest=JSON.parse(await readFile(manifestFile,'utf8'));}catch{throw Error('Invalid backup manifest.');}
 if(manifest.version!=='account-backup-1.0.0'||manifest.database?.path!=='accounts.sqlite'||!/^[a-f0-9]{64}$/.test(manifest.database?.sha256??''))throw Error('Invalid backup manifest.');
 const original=join(source,'accounts.sqlite'),bytes=await readFile(original);if(bytes.length!==manifest.database.bytes||digest(bytes)!==manifest.database.sha256)throw Error('Backup hash mismatch. Destination was not changed.');verifyDatabase(original);
 await mkdir(destination,{mode:0o700});const directory=join(destination,'accounts');await mkdir(directory,{mode:0o700});const target=join(directory,'app.sqlite');await copyFile(original,target,constants.COPYFILE_EXCL);await chmod(target,0o600);verifyDatabase(target);
 return {restored:true,integrityVerified:true,credentialsRestored:false,requiresNewServerConfiguration:true};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const [action,...values]=process.argv.slice(2),args=new Map();for(let i=0;i<values.length;i+=2){if(!['--database','--from','--to'].includes(values[i])||!values[i+1]||args.has(values[i]))throw Error('Use backup --to NEW_DIRECTORY [--database FILE], or restore --from BACKUP --to NEW_DATA_DIRECTORY.');args.set(values[i],values[i+1]);}
  if(action==='backup'&&!args.has('--from'))console.log(JSON.stringify(await backupAccounts({database:args.get('--database'),destination:args.get('--to')})));
  else if(action==='restore'&&!args.has('--database'))console.log(JSON.stringify(await restoreAccounts({source:args.get('--from'),destination:args.get('--to')})));
  else throw Error('Use backup or restore.');
 }catch(error){console.error(error.code==='EEXIST'?'Destination already exists. Nothing was overwritten.':error.message);process.exitCode=1;}
}
