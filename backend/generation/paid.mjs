import {statfs} from 'node:fs/promises';
import {ApiError} from '../../shared/contracts.mjs';
import {requireVisualIntent} from '../../shared/complete-designs.mjs';
import {generateComplete} from './complete.mjs';
import {generateCompleteBatch} from './complete-batch.mjs';
import {createOpenAIBackgroundProvider} from './openai.mjs';
import {requiredReferencePool} from '../references/selection.mjs';
import {createQualityReviewer} from './quality-review.mjs';

export function createPaidGeneration({accounts,root,apiKey,fetchImage=fetch,qualityEnabled=false}){
 const reviewer=qualityEnabled?createQualityReviewer({apiKey,fetchImpl:fetchImage,timeoutMs:12000}):null;
 let busy=false;
 async function capacity(){
  const fs=await statfs(root);
  if(fs.bavail*fs.bsize<128*1024*1024)
   throw new ApiError(503,'STORAGE_BUSY','保存容量を確認中です。しばらくお待ちください。');
 }
 async function run(body,{references,userId},quantity){
  if(busy)throw new ApiError(429,'GENERATION_BUSY','別の画像を生成しています。しばらくお待ちください。');
  busy=true;
  try{
   await capacity();
   try{requireVisualIntent(body.visualIntent);}catch{throw new ApiError(400,'VISUAL_INTENT_REQUIRED','仕上がりのイメージを入力してください。');}
   if(body.revision){
    const parent=accounts.store.image(userId,body.revision.parentImageId);
    if(!parent||!Buffer.from(body.revision.imageDataUrl.slice(22),'base64').equals(parent))
     throw new ApiError(400,'INVALID_REVISION','制作履歴から修正元の画像を選び直してください。');
   }
   // Pin the catalogue for this job. Transport failures are never retried.
   const snapshot=await references.store.snapshot();
   let referenceMode='required';
   try{requiredReferencePool(snapshot.catalog,references.now);}
   catch(error){if(error.code!=='REFERENCE_LIBRARY_INCOMPLETE')throw error;referenceMode='auto';}
   const options={references:{...references,store:{snapshot:async()=>snapshot}}};
   const input={...body,referenceMode};
   accounts.store.rate('image-job:'+userId,12,60000);
   const quality=quantity===1&&reviewer?{reviewer,fallbackOnPlanFailure:true,onAudit:audit=>console.info('Thumbnail quality:',JSON.stringify(audit))}:undefined;
   const generate=createOpenAIBackgroundProvider({
    env:{OPENAI_API_KEY:apiKey,OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:String(quality?2:quantity),...(quality?{OPENAI_TIMEOUT_MS:'100000'}:{})},
    fetchImpl:async(url,init)=>{
     if(url!=='https://api.openai.com/v1/images/edits'||init.method!=='POST')throw new ApiError(503,'PROVIDER_CONFIG','生成先を確認できません。');
     return fetchImage(url,{...init,redirect:'error'});
    }
   });
   if(quantity===3)return await generateCompleteBatch(input,{...options,generateBatch:inputs=>generate.batch(inputs)});
   return await generateComplete(input,{...options,generate,quality});
  }finally{busy=false;}
 }
 return {
  capacity,
  status:()=>({enabled:true,keyConfigured:true,calls:0,maxCalls:0,busy}),
  complete:(body,options)=>run(body,options,1),
  batchComplete:(body,options)=>run(body,options,3)
 };
}
