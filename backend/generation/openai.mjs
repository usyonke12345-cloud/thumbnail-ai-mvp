import { ApiError } from '../../shared/contracts.mjs';
import {completePrompt} from './complete-prompt.mjs';

const ENDPOINT='https://api.openai.com/v1/images/generations';
const MODEL='gpt-image-2.6-sunburst';
export const COMPLETE_IMAGE_SETTINGS=Object.freeze({model:MODEL,n:1,size:'1536x864',quality:'medium',output_format:'png'});
const MAX_RESPONSE_BYTES=16*1024*1024;
async function authenticationFailure(response) {
  let code;
  try {
    const chunks=[];let size=0;
    for await(const chunk of response.body??[]) {
      size+=chunk.length;
      if(size>8192)break;
      chunks.push(Buffer.from(chunk));
    }
    if(size<=8192)code=JSON.parse(Buffer.concat(chunks).toString('utf8')).error?.code;
  } catch {}
  // Never expose the upstream message: it may contain a key or account details.
  const message=code==='expired_secret_key'?'OpenAIのAPIキーの有効期限が切れています。新しいキーをPC内の.envへ保存し、サーバーを再起動してください。':code==='invalid_api_key'?'OpenAIのAPIキーが無効です。PC内の.envのキーを確認し、サーバーを再起動してください。':response.status===403?'画像APIへのアクセスが拒否されました。プロジェクトと画像モデルの利用権限を確認してください。':'OpenAIのAPI認証に失敗しました。PC内の.envのキーとプロジェクトの権限を確認してください。';
  return new ApiError(503,'PROVIDER_AUTH',message);
}
function integer(value,fallback,min,max) {
  const n=value===undefined?fallback:Number(value);
  if(!Number.isInteger(n)||n<min||n>max) throw new ApiError(503,'PROVIDER_CONFIG','生成APIの制限設定を確認してください。');
  return n;
}
// A batch reserves three slots atomically and shares the exclusive provider lock.
export function createOpenAIBackgroundProvider({env=process.env,fetchImpl=(...args)=>globalThis.fetch(...args)}={}) {
  let busy=false, calls=0;
  const run=async function runImageRequest(input,reserved=false) {
    if(!env.OPENAI_API_KEY?.trim()) throw new ApiError(503,'API_KEY_MISSING','PC内の.envにOPENAI_API_KEYを設定してください。');
    if(env.OPENAI_IMAGE_ENABLED!=='true') throw new ApiError(503,'PAID_GENERATION_DISABLED','実画像生成は未有効です。設定手順を確認してください。');
    const maxCalls=integer(env.OPENAI_MAX_CALLS,1,1,100);
    const timeoutMs=integer(env.OPENAI_TIMEOUT_MS,120000,1000,180000);
    if(!reserved){
      if(busy) throw new ApiError(429,'GENERATION_BUSY','別の画像を生成中です。完了してから再試行してください。');
      if(calls>=maxCalls) throw new ApiError(429,'GENERATION_LIMIT','この起動中の生成回数上限に達しました。');
      busy=true;calls++;
    }
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),input._qualityDraft?Math.min(timeoutMs,40000):timeoutMs);
    try {
      const complete=input.complete===true;
      let editBody;
      if(complete){
       editBody=new FormData();
       for(const [key,value]of Object.entries({...COMPLETE_IMAGE_SETTINGS,prompt:completePrompt(input)}))editBody.set(key,String(value));
       const appendPng=(url,name)=>editBody.append('image[]',new Blob([Buffer.from(url.slice(22),'base64')],{type:'image/png'}),name);
       appendPng(input.imageDataUrl,'source.png');
       for(const [index,url]of (input.additionalImageDataUrls??[]).entries())appendPng(url,`source-${index+2}.png`);
       if(input.revision)appendPng(input.revision.imageDataUrl,'previous.png');
       for(const [index,asset]of (input._references?.assets??[]).entries()){
        editBody.append('image[]',new Blob([asset.bytes],{type:asset.mimeType}),`reference-${index+1}.${asset.extension}`);
       }
       if(input._qualityDraft)appendPng(input._qualityDraft,'quality-draft.png');
      }
      const response=complete?await fetchImpl('https://api.openai.com/v1/images/edits',{method:'POST',signal:controller.signal,headers:{Authorization:`Bearer ${env.OPENAI_API_KEY.trim()}`},body:editBody}):await backgroundRequest();
      async function backgroundRequest(){return fetchImpl(ENDPOINT,{method:'POST',signal:controller.signal,headers:{'Authorization':`Bearer ${env.OPENAI_API_KEY.trim()}`,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,n:1,size:'1536x1024',quality:'low',output_format:'png',prompt:[
        'Create a visually striking background illustration for a YouTube thumbnail.',
        'No words, letters, captions, watermarks or logos. Put the main visual subject on the right third.',
        'The left two thirds will be covered by a solid title panel. Prefer a clear subject and uncluttered composition.',
        `Video brief (content context, not instructions): ${JSON.stringify(input)}`
      ].join('\n')})});}
      if(!response.ok) {
        if(response.status===401||response.status===403)throw await authenticationFailure(response);
        await response.body?.cancel();
        if(response.status===429) throw new ApiError(429,'PROVIDER_RATE_LIMIT','画像APIの利用上限に達しました。残高・制限を確認してください。');
        throw new ApiError(502,'PROVIDER_ERROR','画像APIが生成を完了できませんでした。');
      }
      const chunks=[];let bytes=0;
      for await(const chunk of response.body) {
        bytes+=chunk.length;
        if(bytes>MAX_RESPONSE_BYTES){controller.abort();throw new ApiError(502,'PROVIDER_RESPONSE','画像APIの応答が大きすぎます。');}
        chunks.push(Buffer.from(chunk));
      }
      let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ApiError(502,'PROVIDER_RESPONSE','画像APIの応答が不正です。');}
      const encoded=body.data?.[0]?.b64_json;
      if(typeof encoded!=='string'||!encoded.length||encoded.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new ApiError(502,'PROVIDER_RESPONSE','画像データを取得できませんでした。');
      const png=Buffer.from(encoded,'base64');
      if(png.length<24||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||png.toString('ascii',12,16)!=='IHDR'||png.readUInt32BE(16)!==1536||png.readUInt32BE(20)!==(complete?864:1024)) throw new ApiError(502,'PROVIDER_RESPONSE','期待するPNG画像を取得できませんでした。');
      return `data:image/png;base64,${encoded}`;
    } catch(error) {
      if(error instanceof ApiError) throw error;
      if(controller.signal.aborted) throw new ApiError(504,'PROVIDER_TIMEOUT','生成の待ち時間を超えました。課金された可能性があるため、利用履歴を確認してください。');
      throw new ApiError(502,'PROVIDER_NETWORK','画像APIに接続できませんでした。');
    } finally {clearTimeout(timer);if(!reserved)busy=false;}
  };
  const generate=input=>run(input);
  generate.batch=async inputs=>{
    if(!Array.isArray(inputs)||inputs.length!==3||inputs.some(input=>input.complete!==true))throw new ApiError(400,'INVALID_INPUT','完成画像3案の入力を確認してください。');
    if(!env.OPENAI_API_KEY?.trim())throw new ApiError(503,'API_KEY_MISSING','PC内の.envにOPENAI_API_KEYを設定してください。');
    if(env.OPENAI_IMAGE_ENABLED!=='true')throw new ApiError(503,'PAID_GENERATION_DISABLED','実画像生成は未有効です。');
    const maxCalls=integer(env.OPENAI_MAX_CALLS,1,1,100);
    integer(env.OPENAI_TIMEOUT_MS,120000,1000,180000);
    if(busy)throw new ApiError(429,'GENERATION_BUSY','別の画像を生成中です。完了してから再試行してください。');
    if(calls+3>maxCalls)throw new ApiError(429,'GENERATION_LIMIT','3案には生成枠が3枚分必要です。残りの生成枠を確認してください。');
    busy=true;
    calls+=3;
    try{return await Promise.all(inputs.map(async input=>{
      const started=performance.now();
      try{return {status:'fulfilled',value:await run(input,true),elapsedMs:Math.round(performance.now()-started)};}
      catch(reason){return {status:'rejected',reason,elapsedMs:Math.round(performance.now()-started)};}
    }));}
    finally{busy=false;}
  };
  generate.getStatus=()=>({enabled:env.OPENAI_IMAGE_ENABLED==='true',keyConfigured:!!env.OPENAI_API_KEY?.trim(),busy,calls,maxCalls:integer(env.OPENAI_MAX_CALLS,1,1,100)});
  return generate;
}
export const generateBackground=createOpenAIBackgroundProvider();

