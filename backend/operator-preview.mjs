import {open,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {ApiError} from '../shared/contracts.mjs';
import {generateComplete} from './generation/complete.mjs';
import {createOpenAIBackgroundProvider} from './generation/openai.mjs';

const imageEndpoint='https://api.openai.com/v1/images/edits';

export async function createOperatorPreview({accounts,root,email,apiKey,fetchImage=fetch}){
 const account=accounts.store.accountByEmail(email);
 if(!account||accounts.store.googleIdentity(account.id)?.email!==email)return null;

 // This receipt lives beside the account database, outside its restore snapshots.
 const receipt=join(root,'operator-image-preview-attempt');
 async function attempted(){
  try{await stat(receipt);return true;}
  catch(error){if(error.code==='ENOENT')return false;throw error;}
 }
 if(!await attempted())accounts.store.grant(account.id,1,'operator-image-preview-1');

 const generate=createOpenAIBackgroundProvider({
  env:{OPENAI_API_KEY:apiKey,OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:'1'},
  async fetchImpl(url,options){
   if(url!==imageEndpoint||options.method!=='POST')throw new ApiError(503,'PROVIDER_CONFIG','試験用の画像API設定を確認してください。');
   let handle;
   try{handle=await open(receipt,'wx',0o600);}
   catch(error){
    if(error.code==='EEXIST')throw new ApiError(429,'GENERATION_LIMIT','運営者の試験生成は1回までです。');
    throw new ApiError(503,'PROVIDER_CONFIG','試験生成の回数を記録できませんでした。');
   }
   try{await handle.sync();}finally{await handle.close();}
   return fetchImage(url,{...options,redirect:'error'});
  }
 });

 return {
  accountId:account.id,
  async status(credits){
   const calls=Number(await attempted());
   return {...generate.getStatus(),calls,maxCalls:calls||Math.min(1,credits.available),operatorPreview:true};
  },
  async complete(body){
   if(body.additionalImageDataUrls?.length||body.revision||body.feedback){
    throw new ApiError(400,'INVALID_INPUT','試験生成は写真1枚を使います。追加写真・修正元・評価メモを外してください。');
   }
   if(await attempted())throw new ApiError(429,'GENERATION_LIMIT','運営者の試験生成は1回までです。');
   return generateComplete({...body,referenceMode:'off'},{generate});
  }
 };
}
