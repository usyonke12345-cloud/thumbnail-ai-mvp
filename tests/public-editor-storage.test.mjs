import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {publicDraft,publicDraftSession,createPublicDraftSession,createAccountDraftSession} from '../frontend/editor-public-draft.js';
import {createRevisionDialog,readRevisionParent} from '../frontend/editor-revision.js';
import {hashBytes} from '../frontend/local-archive.js';
import {freezeValidationA} from '../backend/validation-a.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const draft=()=>({version:1,layout:'single',settings:[{zoom:1,x:.5,y:.5},{zoom:1.5,x:.3,y:.7}],files:[new Blob(['main'],{type:'image/png'}),new Blob(['second'],{type:'image/jpeg'})],title:'保存済みの動画',headline:'保存済みの見出し',visualIntent:'落ち着いた雰囲気',headlineMode:'manual',design:'editorial',referenceMode:'off',feedbackSettings:{enabled:true,scope:'project',reviewerId:'r01',excluded:[]},result:{imageDataUrl:dataUrl(png()),generation_version:'ai-complete-0.16.3',limitations:['以前の画像です']}});
const memory=()=>{let current=null,initialized=false;return {load:async()=>structuredClone(current),initialized:async()=>initialized,initialize:async value=>{if(!initialized){current=structuredClone(value);initialized=true;}return structuredClone(current);},save:async value=>{current=structuredClone(value);initialized=true;},clear:async()=>{current=null;initialized=true;}};};

test('the public draft retains the original input paired with the finished image after the current title changes',async()=>{
 const source={parentImageId:'production-123',sourceImageDataUrl:dataUrl(png(1280,720)),additionalImageDataUrls:[],input:{title:'元の動画',brief:'元の内容',headline:null,headlineMode:'auto',visualIntent:'元の雰囲気'},design:'auto',composition:'auto',projectName:''};
 const session=createPublicDraftSession({storage:memory(),readLegacy:async()=>null});
 await session.save({...draft(),title:'編集中の別の動画',resultSource:source});
 const restored=await session.load();
 assert.equal(restored.title,'編集中の別の動画');
 assert.deepEqual(restored.resultSource,source);
 await session.save({...restored,result:null});
 assert.equal((await session.load()).resultSource,undefined);
});

test('the revision dialog identifies its picture and uses its own comment, consent and single dispatch',async()=>{
 const label={},nodes=new Map(),generated=[];
 const element=()=>({files:[],checked:false,value:'',events:{},addEventListener(type,fn){this.events[type]=fn;},focus(){this.focused=true;},closest(){return label;},removeAttribute(key){delete this[key];},reset(){
  for(const node of nodes.values()){node.files=[];node.checked=false;node.value='';}
 }});
 const root={...element(),querySelector(key){if(!nodes.has(key))nodes.set(key,element());return nodes.get(key);},showModal(){this.open=true;},close(){this.open=false;this.events.close();}};
 const dialog=createRevisionDialog({root,isBusy:()=>false,allowAdditional:()=>false,onGenerate:async payload=>{generated.push(payload);return true;},onComplete(){}});
 const image={id:'saved-result',title:'以前の作品',result:{imageDataUrl:dataUrl(png())}};
 const input=nodes.get('#revision-comment'),consent=nodes.get('#revision-consent'),message=nodes.get('#revision-status');
 const submit=()=>nodes.get('form').events.submit({preventDefault(){}});
 dialog.open({image});
 assert.equal(input.focused,true);
 input.value='見出しを上へ。';
 await submit();
 assert.match(message.textContent,/元写真/);
 assert.equal(nodes.get('#revision-source-photo').focused,true);
 assert.equal(generated.length,0);
 root.close();
 const sourceImageDataUrl=dataUrl(png(1280,720));
 dialog.open({image,source:{sourceImageDataUrl}});
 assert.equal(nodes.get('#revision-materials').hidden,true);
 assert.equal(input.focused,true);
 await submit();assert.match(message.textContent,/コメント/);
 input.value=' 見出しを上へ。\n色は白。 ';
 await submit();assert.match(message.textContent,/同意|料金/);
 assert.equal(generated.length,0);
 consent.checked=true;
 await submit();
 assert.equal(generated.length,1);
 assert.equal(generated[0].imageDataUrl,sourceImageDataUrl);
 assert.deepEqual(generated[0].revision,{parentImageId:image.id,imageDataUrl:image.result.imageDataUrl,instruction:'見出しを上へ。 色は白。'});
 assert.equal(root.open,false);
});

test('historical account images use the identified private PNG and reject a changed parent',async()=>{
 const bytes=png(),image={id:'11111111-1111-4111-8111-111111111111',imageSha256:await hashBytes(bytes),imageUrl:'/irrelevant'};
 let path;
 const request=async url=>{path=url;return new Response(bytes);};
 assert.equal(await readRevisionParent(image,{request}),dataUrl(bytes));
 assert.equal(path,`/api/v1/account/productions/${image.id}/image`);
 await assert.rejects(()=>readRevisionParent({...image,imageSha256:'0'.repeat(64)},{request}),/一致しません/);
});

test('public migration preserves photos and result while keeping the development freeze and feedback only in the original draft',async()=>{
 const legacy=draft();legacy.layout='portrait';legacy.validationA=await freezeValidationA({title:'確認用動画',headlineMode:'auto',headline:null,brief:'',visualIntent:'自然な写真',imageDataUrl:dataUrl(png(1280,720)),referenceMode:'off'});
 const before=structuredClone(legacy),storage=memory();let reads=0;
 const session=createPublicDraftSession({storage,readLegacy:async()=>{reads++;return legacy;}});
 const copy=await session.load();
 assert.equal(copy.layout,'single');assert.equal(copy.referenceMode,'required');assert.equal(copy.validationA,null);assert.equal(copy.feedbackSettings.enabled,false);
 assert.deepEqual(copy.result,legacy.result);assert.equal(await copy.files[0].text(),'second');assert.deepEqual(copy.settings[0],legacy.settings[1]);
 assert.equal(copy.title,legacy.title);assert.equal(copy.headline,legacy.headline);assert.equal(copy.design,legacy.design);assert.deepEqual(legacy,before);
 await session.save({...copy,title:'公開用だけの変更'});legacy.title='開発用だけの変更';
 assert.equal((await session.load()).title,'公開用だけの変更');assert.equal(legacy.title,'開発用だけの変更');assert.equal(legacy.validationA.caseId,before.validationA.caseId);assert.equal(reads,1);
});

test('an existing public draft wins, and clearing it does not silently reimport the development draft',async()=>{
 const storage=memory();await storage.save(publicDraft({...draft(),title:'公開用の作業中'}));let reads=0;
 const session=createPublicDraftSession({storage,readLegacy:async()=>{reads++;return draft();}});
 assert.equal((await session.load()).title,'公開用の作業中');assert.equal(reads,0);
 await session.clear();assert.equal(await session.load(),null);assert.equal(reads,0);
 const fresh=memory(),empty=createPublicDraftSession({storage:fresh,readLegacy:async()=>{reads++;return null;}});
 assert.equal(await empty.load(),null);assert.equal(await empty.load(),null);assert.equal(reads,1);
});

test('migration respects an edit saved by another public tab while the legacy read is pending',async()=>{
 const storage=memory();let release;
 const session=createPublicDraftSession({storage,readLegacy:()=>new Promise(resolve=>release=resolve)});
 const loading=session.load();await new Promise(resolve=>setImmediate(resolve));
 await storage.save(publicDraft({...draft(),title:'別タブで保存した入力'}));release(draft());
 assert.equal((await loading).title,'別タブで保存した入力');assert.equal((await storage.load()).title,'別タブで保存した入力');
});

// Exercise the actual IndexedDB adapter: each database owns its own records,
// readonly transactions reject writes, and nested requests complete atomically.
function indexedDbFixture(legacy){
 const records=new Map([['thumbnail-photo-editor',new Map([['current',structuredClone(legacy)]])]]),events=[];
 return {records,events,api:{open(name){const request={};queueMicrotask(()=>{
  const created=!records.has(name);if(created)records.set(name,new Map());
  request.result={close(){},createObjectStore(){},transaction(storeName,mode){
   assert.equal(storeName,'draft');events.push({name,mode});const stored=records.get(name),working=mode==='readwrite'?structuredClone(stored):stored;let pending=0;
   const tx={objectStore(){const task=fn=>{pending++;const r={};queueMicrotask(()=>{r.result=fn();r.onsuccess?.({target:r});pending--;if(!pending)queueMicrotask(()=>{if(pending)return;if(mode==='readwrite')records.set(name,working);tx.oncomplete?.();});});return r;};
    return {get:key=>task(()=>structuredClone(working.get(key))),put(value,key){assert.equal(mode,'readwrite');return task(()=>working.set(key,structuredClone(value)));},delete(key){assert.equal(mode,'readwrite');return task(()=>working.delete(key));}};
   }};return tx;
  }};
  if(created)request.onupgradeneeded?.();request.onsuccess();
 });return request;}}};
}

test('the real public store never writes or deletes the original development database',async()=>{
 const legacy=draft(),before=structuredClone(legacy),fixture=indexedDbFixture(legacy),previous=globalThis.indexedDB;globalThis.indexedDB=fixture.api;
 try{
  const copy=await publicDraftSession.load();assert.equal(copy.feedbackSettings.enabled,false);
  await publicDraftSession.save({...copy,title:'公開用だけ更新'});assert.equal((await publicDraftSession.load()).title,'公開用だけ更新');
  await publicDraftSession.clear();assert.equal(await publicDraftSession.load(),null);
  assert.deepEqual(fixture.records.get('thumbnail-photo-editor').get('current'),before);
  assert.ok(fixture.events.some(x=>x.name==='thumbnail-public-photo-editor'&&x.mode==='readwrite'));
  assert.deepEqual(fixture.events.filter(x=>x.name==='thumbnail-photo-editor'),[{name:'thumbnail-photo-editor',mode:'readonly'}]);
 }finally{if(previous===undefined)delete globalThis.indexedDB;else globalThis.indexedDB=previous;}
});

test('account drafts stay separate even on the same browser and never import the shared development or old public draft',async()=>{
 const legacy=draft(),fixture=indexedDbFixture(legacy),previous=globalThis.indexedDB;fixture.records.set('thumbnail-public-photo-editor',new Map([['current',legacy]]));globalThis.indexedDB=fixture.api;
 try{const first=createAccountDraftSession('11111111-1111-4111-8111-111111111111'),second=createAccountDraftSession('22222222-2222-4222-8222-222222222222');assert.equal(await first.load(),null);assert.equal(await second.load(),null);
 await first.save({...draft(),title:'最初のアカウントの下書き'});await second.save({...draft(),title:'別のアカウントの下書き'});assert.equal((await first.load()).title,'最初のアカウントの下書き');assert.equal((await second.load()).title,'別のアカウントの下書き');await second.clear();assert.equal(await second.load(),null);assert.equal((await first.load()).title,'最初のアカウントの下書き');assert.ok(fixture.events.every(row=>row.name.startsWith('thumbnail-account-draft-')));assert.deepEqual(fixture.records.get('thumbnail-photo-editor').get('current'),legacy);
 }finally{if(previous===undefined)delete globalThis.indexedDB;else globalThis.indexedDB=previous;}
});

test('another open tab cannot restore a deleted draft with its old autosave',async()=>{
 const fixture=indexedDbFixture(null),previous=globalThis.indexedDB;
 globalThis.indexedDB=fixture.api;
 try{
  const accountId='11111111-1111-4111-8111-111111111111';
  const currentTab=createAccountDraftSession(accountId);
  const otherTab=createAccountDraftSession(accountId);
  await currentTab.save(draft());
  const oldDraft=await otherTab.load();
  await currentTab.clear();
  await assert.rejects(otherTab.save(oldDraft),{code:'DRAFT_CLEARED'});
  assert.equal(await currentTab.load(),null);
  await currentTab.save({...draft(),title:'新しい下書き'});
  await assert.rejects(otherTab.clear(),{code:'DRAFT_CLEARED'});
  assert.equal((await currentTab.load()).title,'新しい下書き');
 }finally{
  if(previous===undefined)delete globalThis.indexedDB;
  else globalThis.indexedDB=previous;
 }
});

test('the public clear button confirms, drains autosaves, and reloads only after a successful delete',async()=>{
 const source=await readFile(new URL('../frontend/editor.js',import.meta.url),'utf8');
 const start=source.indexOf("document.querySelector('#clear-draft').addEventListener('click'");
 const handler=source.slice(start,source.indexOf('function downloadLocal',start));
 const events=[];
 let clear,consent=false,deleteError,release;
 const button={disabled:false,addEventListener(type,callback){assert.equal(type,'click');clear=callback;}};
 const workspace={disabled:false},message={textContent:''};
 const nodes={'#clear-draft':button,'#editor-workspace':workspace,'#draft-delete-status':message};
 const scope={
  document:{querySelector:selector=>nodes[selector]},
  window:{confirm:()=>consent,location:{reload:()=>events.push('reload')}},
  restoring:false,
  saveTimer:42,
  saveQueue:new Promise(resolve=>{release=resolve;}),
  clearTimeout:timer=>{assert.equal(timer,42);events.push('cancel pending save');},
  async deleteDraft(){events.push('delete draft');if(deleteError)throw deleteError;}
 };
 runInNewContext(handler,scope);
 await clear({currentTarget:button});
 assert.deepEqual(events,[]);
 consent=true;
 deleteError=new Error('storage blocked');
 const failed=clear({currentTarget:button});
 assert.equal(workspace.disabled,true);
 assert.deepEqual(events,['cancel pending save']);
 release();
 await failed;
 assert.match(message.textContent,/削除できません/);
 assert.equal(workspace.disabled,false);
 assert.equal(button.disabled,false);
 deleteError=null;
 await clear({currentTarget:button});
 assert.deepEqual(events,['cancel pending save','delete draft','cancel pending save','delete draft','reload']);
});
