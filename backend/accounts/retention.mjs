import {lstat,mkdir,readdir,rename,rmdir,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {backupAccounts} from '../../scripts/account-backup.mjs';
import {BACKUP_AGE_MS} from './closures.mjs';

const managedName=/^daily-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z(\.pending)?$/;
const missing=error=>{if(error.code!=='ENOENT')throw error;};
async function removeSnapshot(path){
 const status=await lstat(path).catch(missing);
 if(!status)return;
 if(!status.isDirectory())throw Error('Invalid managed backup directory.');
 for(const file of ['manifest.json','accounts.sqlite','accounts.sqlite-wal','accounts.sqlite-shm','accounts.sqlite-journal']){
  await unlink(join(path,file)).catch(missing);
 }
 await rmdir(path).catch(missing);
}

export async function maintainAccounts({directory,database,store,clock=Date.now}){
 store.reconcileClosures();
 const now=clock(),iso=new Date(now).toISOString();
 await mkdir(directory,{recursive:true,mode:0o700});
 if(!(await lstat(directory)).isDirectory())throw Error('The managed backup directory is not a regular directory.');
 let backedUpToday=false;
 for(const entry of await readdir(directory,{withFileTypes:true})){
  const match=managedName.exec(entry.name);
  if(!entry.isDirectory()||!match)continue;
  const [,date,hours,minutes,seconds,millis,pending]=match;
  const stamp=Date.parse(`${date}T${hours}:${minutes}:${seconds}.${millis}Z`);
  if(pending||now-stamp>=BACKUP_AGE_MS)await removeSnapshot(join(directory,entry.name));
  else if(date===iso.slice(0,10))backedUpToday=true;
 }
 if(backedUpToday)return;
 const destination=join(directory,'daily-'+iso.replace(/[:.]/g,'-'));
 const pending=destination+'.pending';
 try{
  await backupAccounts({database,destination:pending,clock:()=>now});
  await rename(pending,destination);
 }catch(error){
  if(error.code!=='EEXIST')await removeSnapshot(pending);
  throw error;
 }
}
