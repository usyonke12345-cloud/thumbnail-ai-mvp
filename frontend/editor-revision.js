import {isCompletePngDataUrl,MAX_COMPLETE_PNG_BYTES} from '../shared/complete-images.mjs';
import {sourcePhotoInputs} from '../shared/multi-photo.mjs';
import {hashBytes,toDataUrl} from './local-archive.js';
import {normalizeAdditionalPhoto} from './multi-photo.js';

export async function readRevisionParent(image,{request=fetch}={}){
 const saved=image.result?.imageDataUrl;
 if(isCompletePngDataUrl(saved))return saved;
 if(!/^[a-f0-9-]{36}$/.test(image.id))throw new Error('修正元の完成画像を確認できませんでした。');
 const response=await request('/api/v1/account/productions/'+image.id+'/image');
 if(!response.ok)throw new Error('修正元を開けませんでした。制作履歴を更新してください。');
 if(Number(response.headers.get('Content-Length'))>MAX_COMPLETE_PNG_BYTES)throw new Error('修正元のPNGが大きすぎます。');
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length>MAX_COMPLETE_PNG_BYTES||await hashBytes(bytes)!==image.imageSha256){
  throw new Error('修正元の完成画像が制作履歴と一致しません。');
 }
 const dataUrl=toDataUrl(bytes);
 if(!isCompletePngDataUrl(dataUrl))throw new Error('修正元のPNGを確認できませんでした。');
 return dataUrl;
}

export async function buildRevisionPayload({image,source,instruction,files=[],allowAdditional=true},{decode=normalizeAdditionalPhoto,readParent=readRevisionParent}={}){
 const comment=instruction.trim().replace(/[\r\n\t]+/g,' ');
 if(!comment)throw new Error('修正コメントを入力してください。');
 if(files.length>(allowAdditional?4:1))throw new Error(allowAdditional?'元写真は4枚まで選べます。':'運営者の試験生成では元写真を1枚使います。');
 const photos=source?.sourceImageDataUrl
  ?sourcePhotoInputs({imageDataUrl:source.sourceImageDataUrl,additionalImageDataUrls:source.additionalImageDataUrls})
  :await Promise.all(files.map(async file=>(await decode(file)).imageDataUrl));
 if(!photos.length)throw new Error('元写真を選んでください。');
 const expected=image.result?.sourcePhotoSha256s?.length;
 if(expected&&expected!==photos.length)throw new Error(`元の生成で使った写真を${expected}枚選んでください。`);
 const [imageDataUrl,...additionalImageDataUrls]=sourcePhotoInputs({imageDataUrl:photos[0],additionalImageDataUrls:photos.slice(1)});
 if(!allowAdditional&&additionalImageDataUrls.length)throw new Error('運営者の試験生成では元写真を1枚使います。');
 const {title,brief='',headline,headlineMode=headline?'manual':'auto',visualIntent=''}=source?.input??{};
 const videoTitle=title||image.title;
 if(typeof videoTitle!=='string'||!videoTitle.trim())throw new Error('この制作画像の動画タイトルを確認できません。');
 return {
  title:videoTitle,brief,headline:headlineMode==='manual'?headline:null,headlineMode,visualIntent,
  design:source?.design??'auto',composition:source?.composition??'auto',
  imageDataUrl,...(additionalImageDataUrls.length?{additionalImageDataUrls}:{}),
  referenceMode:'off',consent:true,
  revision:{parentImageId:image.id,imageDataUrl:await readParent(image),instruction:comment}
 };
}

export function createRevisionDialog({root,isBusy,allowAdditional,onGenerate,onComplete,readParent}){
 const fieldset=root.querySelector('fieldset'),form=root.querySelector('form');
 const preview=root.querySelector('#revision-image'),name=root.querySelector('#revision-title');
 const materials=root.querySelector('#revision-materials'),materialNote=root.querySelector('#revision-material-note');
 const main=root.querySelector('#revision-source-photo'),extra=root.querySelector('#revision-extra-photos');
 const comment=root.querySelector('#revision-comment'),consent=root.querySelector('#revision-consent');
 const close=root.querySelector('#revision-close'),button=root.querySelector('#revision-generate'),status=root.querySelector('#revision-status');
 let selection,running=false;
 close.addEventListener('click',()=>root.close());
 root.addEventListener('cancel',event=>{if(running)event.preventDefault();});
 root.addEventListener('close',()=>{
  selection=null;form.reset();preview.removeAttribute('src');
 });
 form.addEventListener('input',event=>{if(event.target!==consent)consent.checked=false;});
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(running||!selection||isBusy())return;
  if(!comment.value.trim()){status.textContent='修正コメントを入力してください。';comment.focus();return;}
  if(!selection.source?.sourceImageDataUrl&&!main.files.length){status.textContent='元写真を選んでください。';main.focus();return;}
  if(!consent.checked){status.textContent='送信と料金の確認にチェックしてください。';consent.focus();return;}
  const {image,source}=selection;
  const files=[...main.files,...extra.files];
  running=true;fieldset.disabled=true;
  button.textContent='修正版を生成しています…';status.textContent='送信内容を確認しています。';
  try{
   const payload=await buildRevisionPayload({image,source,instruction:comment.value,files,allowAdditional:allowAdditional()},{readParent});
   if(await onGenerate(payload,source?.projectName??'',status)){
    root.close();
    onComplete();
   }
  }catch(error){status.textContent=error.message;}
  finally{running=false;fieldset.disabled=false;consent.checked=false;button.textContent='修正版を1枚生成（有料）';}
 });
 return {open({image,source,instruction=''}) {
  if(root.open||isBusy())return;
  selection={image,source};
  form.reset();
  name.textContent=source?.input?.title||image.title||'選んだ制作画像';
  preview.src=image.result?.imageDataUrl??image.imageUrl;
  materials.hidden=!!source?.sourceImageDataUrl;
  extra.closest('label').hidden=!allowAdditional();
  materialNote.textContent=materials.hidden?'この作品の生成に使った写真を引き継ぎます。':'この作品の生成に使った元写真を選んでください。';
  status.textContent='';comment.value=instruction;
  root.showModal();
  comment.focus();
 }};
}
