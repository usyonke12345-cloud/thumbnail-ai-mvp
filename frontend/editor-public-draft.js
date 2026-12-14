import {validateDraft,loadDraft as readDevelopmentDraft} from './editor-draft.js';
import {additionalPhotoInputs,sourcePhotoInputs} from '../shared/multi-photo.mjs';

function revisionSource(value){
 if(!value||typeof value.parentImageId!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(value.parentImageId))return null;
 try{
  additionalPhotoInputs([value.sourceImageDataUrl]);
  const [, ...additionalImageDataUrls]=sourcePhotoInputs({imageDataUrl:value.sourceImageDataUrl,additionalImageDataUrls:value.additionalImageDataUrls});
  const {title,brief,headline,headlineMode,visualIntent}=value.input;
  if(typeof title!=='string'||!title.trim()||title.length>120||typeof brief!=='string'||brief.length>1000||typeof visualIntent!=='string'||visualIntent.length>600)return null;
  if(!['auto','manual'].includes(headlineMode)||headlineMode==='manual'&&(typeof headline!=='string'||!headline.trim()||[...headline].length>80))return null;
  const {parentImageId,sourceImageDataUrl,design,composition,projectName}=value;
  return {parentImageId,sourceImageDataUrl,additionalImageDataUrls,input:{title,brief,headline:headlineMode==='auto'?null:headline,headlineMode,visualIntent},design,composition,projectName};
 }catch{return null;}
}

// Public editing has its own draft. Import the old draft once, without writing
// to it or carrying development-only A freezes and feedback into generation.
export function publicDraft(value){
 const draft=validateDraft(value),portrait=draft.layout==='portrait';
 const result=validateDraft({...draft,layout:'single',referenceMode:'required',validationA:null,
  feedbackSettings:{...draft.feedbackSettings,enabled:false},
  files:portrait?[draft.files[1],draft.files[0]]:draft.files,
  settings:portrait?[draft.settings[1],draft.settings[0]]:draft.settings});
 const source=result.result&&revisionSource(value.resultSource);
 return source?{...result,resultSource:source}:result;
}
export function createPublicDraftSession({storage,readLegacy=readDevelopmentDraft}){
 return {
  async load(){
   const current=await storage.load();if(current)return publicDraft(current);
   if(await storage.initialized())return null;
   const previous=await readLegacy();
   const installed=await storage.initialize(previous?publicDraft(previous):null);
   return installed?publicDraft(installed):null;
  },
  save:value=>storage.save(publicDraft(value)),
  clear:()=>storage.clear()
 };
}
async function database(name){return new Promise((resolve,reject)=>{
 const request=indexedDB.open(name,1);
 request.onupgradeneeded=()=>request.result.createObjectStore('draft');
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
 request.onblocked=()=>reject(new Error('別の公開用エディターを閉じて、再度お試しください。'));
});}
async function operation(mode,action,name){const db=await database(name);try{return await new Promise((resolve,reject)=>{
 const tx=db.transaction('draft',mode);let result;
 tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error('公開用の下書きを保存できません。'));
 action(tx.objectStore('draft'),value=>result=value);
});}finally{db.close();}}
function draftStorage(name){
 const operationFor=(mode,action)=>operation(mode,action,name);
 let seenClearVersion;
 // The check and write must share a transaction with deletion. A tab holding
 // an older draft cannot write it back after a different tab has cleared it.
 async function writeCurrent(update){
  const version=await operationFor('readwrite',(store,set)=>{
   store.get('clearVersion').onsuccess=event=>{
    const currentVersion=event.target.result??0;
    if(seenClearVersion!==undefined&&currentVersion!==seenClearVersion){set(null);return;}
    set(update(store,currentVersion));
    store.put(true,'initialized');
   };
  });
  if(version===null)throw Object.assign(new Error('別のタブで下書きが削除されました。このタブを再読み込みしてください。'),{code:'DRAFT_CLEARED'});
  seenClearVersion=version;
 }
 return {
  load:async()=>{
   const {value,version}=await operationFor('readonly',(store,set)=>{
    store.get('clearVersion').onsuccess=event=>{
     const version=event.target.result??0;
     store.get('current').onsuccess=record=>set({value:record.target.result,version});
    };
   });
   seenClearVersion=version;
   return value;
  },
  initialized:()=>operationFor('readonly',(store,set)=>{store.get('initialized').onsuccess=event=>set(event.target.result===true);}),
  initialize:value=>operationFor('readwrite',(store,set)=>{
   // Recheck in the transaction so another public tab's edits are not replaced.
   store.get('current').onsuccess=event=>{const existing=event.target.result;if(existing){set(existing);store.put(true,'initialized');return;}
    store.get('initialized').onsuccess=ready=>{if(ready.target.result!==true&&value){store.put(value,'current');set(value);}else set(null);store.put(true,'initialized');};
   };
  }),
  save:value=>writeCurrent((store,version)=>{store.put(value,'current');return version;}),
  clear:()=>writeCurrent((store,version)=>{
   store.delete('current');
   store.put(version+1,'clearVersion');
   return version+1;
  })
 };
}
export const publicDraftSession=createPublicDraftSession({storage:draftStorage('thumbnail-public-photo-editor')});
export function createAccountDraftSession(userId){if(!/^[a-f0-9-]{36}$/.test(userId))throw Error('ログイン状態を確認してください。');return createPublicDraftSession({storage:draftStorage('thumbnail-account-draft-'+userId),readLegacy:async()=>null});}
