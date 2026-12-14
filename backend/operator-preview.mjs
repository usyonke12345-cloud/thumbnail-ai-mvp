import {open,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from '../shared/contracts.mjs';
import {generateComplete} from './generation/complete.mjs';
import {createOpenAIBackgroundProvider} from './generation/openai.mjs';

const imageEndpoint='https://api.openai.com/v1/images/edits';
const attemptLimit=10;
const limitError=()=>new ApiError(429,'GENERATION_LIMIT',`運営者の試験生成は合計${attemptLimit}回までです。`);

export async function createOperatorPreview({accounts,root,email,apiKey,fetchImage=fetch}){
 const account=accounts.store.accountByEmail(email);
 if(!account||accounts.store.googleIdentity(account.id)?.email!==email)return null;

 // Keep the original receipt as slot one. All slots live outside database snapshots.
 const receipts=Array.from({length:attemptLimit},(_,index)=>
  join(root,'operator-image-preview-attempt'+(index===0?'':`-${index+1}`)));
 async function usedAttempts(){
  const used=await Promise.all(receipts.map(async receipt=>{
   try{await stat(receipt);return true;}
   catch(error){if(error.code==='ENOENT')return false;throw error;}
  }));
  return used.filter(Boolean).length;
 }
 const used=await usedAttempts();
 if(used===0)accounts.store.grant(account.id,1,'operator-image-preview-1');
 if(used<attemptLimit)accounts.store.grant(account.id,9,'operator-image-preview-2-through-10');

 const generate=createOpenAIBackgroundProvider({
  env:{OPENAI_API_KEY:apiKey,OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:String(attemptLimit)},
  async fetchImpl(url,options){
   if(url!==imageEndpoint||options.method!=='POST')throw new ApiError(503,'PROVIDER_CONFIG','試験用の画像API設定を確認してください。');
   for(const receipt of receipts){
    let handle;
    try{handle=await open(receipt,'wx',0o600);}
    catch(error){
     if(error.code==='EEXIST')continue;
     throw new ApiError(503,'PROVIDER_CONFIG','試験生成の回数を記録できませんでした。');
    }
    try{await handle.sync();}finally{await handle.close();}
    return fetchImage(url,{...options,redirect:'error'});
   }
   throw limitError();
  }
 });

 return {
  accountId:account.id,
  async status(credits){
   const calls=await usedAttempts();
   return {...generate.getStatus(),calls,maxCalls:Math.min(attemptLimit,calls+credits.available),operatorPreview:true};
  },
  async complete(body){
   if(body.additionalImageDataUrls?.length||body.feedback){
    throw new ApiError(400,'INVALID_INPUT','試験生成は元写真1枚を使います。追加写真と評価メモを外してください。');
   }
   if(body.revision){
    const parent=accounts.store.image(account.id,body.revision.parentImageId);
    if(!parent||!Buffer.from(body.revision.imageDataUrl.slice(22),'base64').equals(parent)){
     throw new ApiError(400,'INVALID_REVISION','制作履歴から修正元の完成画像を確認できませんでした。');
    }
   }
   if(await usedAttempts()>=attemptLimit)throw limitError();
   return generateComplete({...body,referenceMode:'off'},{generate});
  }
 };
}
