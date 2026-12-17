import {accountClient} from './account-client.js';
// Public attempts are durably audited by server jobs. Do not put another
// account's titles into the original shared development IndexedDB database.
export function createAccountAttemptStorage(){const records=new Map();return {load:async()=>[...records.values()].map(value=>structuredClone(value)),put:async value=>records.set(value.id,structuredClone(value))};}
export function createAccountHistoryStorage(client=accountClient){
 async function read(){const data=await client.json('/api/v1/account/productions'),groups=new Map();for(const row of data.images)groups.set(row.groupId,{id:row.groupId,input:{title:row.title}});return {groups:[...groups.values()],images:data.images,storage:data.storage,downloads:data.downloads??[],reviews:[],pendingJobs:data.jobs.filter(row=>['running','unknown'].includes(row.status))};}
 return {remote:true,loadForExport:read,
  async add(){return {...await read(),added:true};},
  async checkCapacity(count){const session=await client.json('/api/v1/account/session');if(session.credits.available<count)throw Error(`${count}枚分の生成枠が必要です。アカウントで残り枚数を確認してください。`);},
  remove:id=>client.json('/api/v1/account/productions/'+encodeURIComponent(id),{method:'DELETE'})
 };
}
