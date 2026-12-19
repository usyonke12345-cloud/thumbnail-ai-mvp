import {galleryStorage} from './complete-gallery-store.js';
import {createEntry,createLegacyEntry,checkGenerationCapacity,projectOf} from './complete-gallery-model.js';
import {isCompletePngDataUrl} from '../shared/complete-images.mjs';

// Uses the existing image records; never creates reviews or rewrites them while
// browsing. The development comparison/export UI lives on its own page.
export function createCreationHistory({root,document=globalThis.document,storage=galleryStorage,onRevise,confirmRemove=message=>globalThis.confirm?.(message)??false}){
 const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;return node;};
 const heading=el('h2','過去の制作履歴'),note=el('p','このブラウザで作った画像を、いつでも確認・保存できます。'),refresh=el('button','履歴を更新'),status=el('p'),list=el('div');
 if(storage.remote)note.textContent=onRevise?'ログイン中のアカウントで制作した画像を、作り直したりPNGで保存したりできます。':'ログイン中のアカウントで制作した画像です。画像を開いたり、PNGを保存できます。';
 heading.id='creation-history-title';refresh.type='button';status.setAttribute('role','status');list.className='creation-history-grid';
 const searchLabel=el('label','制作履歴を検索'),search=el('input');
 searchLabel.className='creation-history-search';searchLabel.hidden=true;
 search.type='search';search.placeholder='動画タイトル・案件名';
 searchLabel.append(search);
 const capacity=el('div'),downloads=el('details');
 capacity.className='history-capacity';downloads.className='history-downloads';
 capacity.hidden=downloads.hidden=true;
 const top=el('div');top.className='creation-history-heading';top.append(heading,refresh);
 root.replaceChildren(top,note,...(storage.remote?[capacity,downloads]:[]),searchLabel,status,list);
 const read=()=>storage.loadForExport?storage.loadForExport():storage.load();
 let state={groups:[],images:[],reviews:[]};
 const japanTime=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
 function removeButton(item){
  const remove=el('button','この画像を削除');remove.type='button';
  remove.addEventListener('click',async()=>{
   if(!confirmRemove('この制作画像を削除しますか？ 元に戻せません。生成枠は戻りません。'))return;
   remove.disabled=true;
   try{await storage.remove(item.id);await reload();}
   catch(error){status.textContent=error.message;remove.disabled=false;}
  });
  return remove;
 }
 function renderStorage(){
  capacity.hidden=downloads.hidden=true;
  if(!storage.remote||!state.storage)return;
  const {limit,endsAt}=state.storage;
  capacity.hidden=false;
  const plans=el('a',endsAt?'保存期限を確認':document.documentElement?.dataset?.checkout==='live'?'50枚に拡張':'50枚に拡張（テスト）');
  plans.href='/account#billing-test-panel';
  const end=endsAt?'　'+japanTime.format(new Date(endsAt))+'（日本時間）に7枚に戻ります。':'';
  capacity.replaceChildren(el('strong','保存中 '+state.images.length+' / '+limit+'枚'),plans,
   el('p','上限を超えた古い画像は30日間ダウンロードでき、その後削除されます。'+end));
  const pending=state.downloads??[];
  if(!pending.length)return;
  downloads.hidden=false;
  downloads.replaceChildren(el('summary','ダウンロード期限のある画像（'+pending.length+'枚）'),
   el('p','期限は日本時間です。必要な画像は期限までに保存してください。'));
  for(const item of pending){
   if(item.imageUrl!=='/api/v1/account/productions/'+item.id+'/image'||!/^[a-f0-9-]{36}$/.test(item.id))continue;
   const row=el('div'),copy=el('div'),link=el('a','PNGを保存');
   copy.append(el('strong',item.title),el('small',japanTime.format(new Date(item.capturedAt))+' 作成'),
    el('small',japanTime.format(new Date(item.downloadUntil))+' まで'));
   link.href=item.imageUrl;link.download='thumbnail-'+item.id+'.png';
   row.append(copy,link);if(storage.remove)row.append(removeButton(item));downloads.append(row);
  }
 }
 function render(){
  list.replaceChildren();
  const groups=new Map(state.groups.map(row=>[row.id,row]));
  const normalized=text=>text.normalize('NFKC').toLocaleLowerCase().trim();
  const query=normalized(search.value??'');
  searchLabel.hidden=!state.images.length;
  const images=state.images.filter(item=>{
   const group=groups.get(item.groupId);
   return !query||normalized(group?[projectOf(group),group.input?.title].filter(Boolean).join(' '):'以前の制作').includes(query);
  }).sort((a,b)=>(b.capturedAt??'').localeCompare(a.capturedAt??'')||a.id.localeCompare(b.id));
  for(const item of images){
   const group=groups.get(item.groupId),card=el('article'),title=el('h3',group?projectOf(group):'以前の制作'),date=el('p'),link=el('a','PNGを保存');
   const time=Date.parse(item.capturedAt);date.textContent=Number.isFinite(time)?new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short'}).format(new Date(time)):'作成日時は未確認です';
   const imageUrl=storage.remote&&/^\/api\/v1\/account\/productions\/[a-f0-9-]{36}\/image$/.test(item.imageUrl??'')?item.imageUrl:item.result?.imageDataUrl;
   if(isCompletePngDataUrl(imageUrl)||storage.remote&&imageUrl===item.imageUrl&&/^\/api\/v1\/account\/productions\/[a-f0-9-]{36}\/image$/.test(imageUrl??'')){
    const image=el('img');image.src=imageUrl;image.alt=title.textContent+'の完成画像';image.loading='lazy';
    const large=el('details'),summary=el('summary','大きく見る'),full=el('img');full.src=imageUrl;full.alt=image.alt;full.loading='lazy';large.append(summary,full);
    link.href=imageUrl;link.download='thumbnail-'+item.id.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,100)+'.png';
    card.append(image,title,date);
    if(onRevise){
     const revise=el('button','作り直す');revise.type='button';revise.className='result-revision';
     revise.setAttribute('aria-label',title.textContent+'を作り直す');
     revise.addEventListener('click',()=>onRevise({image:item,group,imageUrl}));
     card.append(revise);
    }
    card.append(link,large);
    if(storage.remote&&storage.remove)card.append(removeButton(item));
   }else card.append(title,date,el('p','画像を読み込めませんでした。'));
   list.append(card);
  }
  status.textContent=query?`検索結果 ${images.length}枚 / 全${state.images.length}枚`:images.length?`${images.length}枚の制作画像`:'まだ制作画像はありません。生成した画像はここに残ります。';
  if(state.pendingJobs?.length)status.textContent+=` ${state.pendingJobs.length}件の生成が処理中、または結果の確認中です。「履歴を更新」で確認してください。`;
 }
 async function reload(){state=await read();renderStorage();render();return state;}
 let ready=reload().catch(error=>{status.textContent='制作履歴を読み込めません：'+error.message;throw error;});
 // Display the read error without producing an unhandled startup rejection.
 ready.catch(()=>{});
 search.addEventListener('input',render);
 refresh.addEventListener('click',async()=>{refresh.disabled=true;try{ready=reload();await ready;}catch(error){status.textContent='制作履歴を更新できません：'+error.message;}finally{refresh.disabled=false;}});
 return {get ready(){return ready;},
  imageId({jobId,imageSha256,id}){
   return state.images.find(item=>item.imageSha256===imageSha256&&(storage.remote?item.groupId===jobId:item.id===id))?.id;
  },
  async readForFeedback(){await ready;return read();},
  async preflight(payload,name,count=1){await ready;if(storage.remote){await storage.checkCapacity(count);return;}state=await read();await checkGenerationCapacity(state,payload,name,count);},
  async remember(payload,result,options){await ready;state=await storage.add(storage.remote?undefined:await createEntry(payload,result,options));renderStorage();render();return state.added;},
  async rememberLegacy(result){if(storage.remote)return;await ready;state=await storage.add(await createLegacyEntry(result));render();},
  async clear(){throw new Error('制作履歴はこの画面から一括削除できません。');}
 };
}
