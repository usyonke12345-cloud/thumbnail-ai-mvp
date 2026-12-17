import test from 'node:test';
import assert from 'node:assert/strict';
import {createCreationHistory} from '../frontend/creation-history.js';
import {createEntry,addToGallery} from '../frontend/complete-gallery-model.js';
import {png,dataUrl} from './helpers/complete-png.mjs';

function dom(){
 const document={createElement(tag){return {tag,children:[],textContent:'',events:{},append(...nodes){this.children.push(...nodes);},replaceChildren(...nodes){this.children=[...nodes];},setAttribute(){},addEventListener(name,handler){this.events[name]=handler;}};}};
 const root=document.createElement('section'),all=node=>[node,...node.children.flatMap(all)];return {document,root,find:fn=>all(root).find(fn),findAll:fn=>all(root).filter(fn)};
}
const payload={title:'制作した動画',headlineMode:'auto',headline:null,visualIntent:'自然な写真',imageDataUrl:dataUrl(png(1280,720))};
test('overflow has a dated owner download and no revision or thumbnail loading',async()=>{
 const id='00000000-0000-4000-8000-000000000004',view=dom();
 const storage={remote:true,async loadForExport(){return {images:[],groups:[],storage:{limit:7,endsAt:null},downloads:[
  {id,title:'前の作品',capturedAt:'2026-12-10T14:00:00Z',downloadUntil:'2027-01-17T15:00:00Z',imageUrl:'/api/v1/account/productions/'+id+'/image'},
  {id,title:'拒否',imageUrl:'https://untrusted.invalid/'}
 ]};}};
 await createCreationHistory({...view,storage,onRevise:()=>assert.fail()}).ready;
 assert.ok(view.find(x=>x.textContent==='保存中 0 / 7枚'));
 assert.ok(view.find(x=>x.tag==='small'&&x.textContent.includes('2027年1月18日')));
 assert.equal(view.findAll(x=>x.download).length,1);
 assert.equal(view.findAll(x=>x.tag==='img'||x.textContent==='作り直す').length,0);
});
const result={imageDataUrl:dataUrl(png()),generation_version:'ai-complete-0.16.0',limitations:['確認用の人工画像']};

test('history browsing and refresh only read saved images, preserve reviews, and offer PNG downloads in newest-first order',async()=>{
 const older=await createEntry(payload,result,{id:'old',capturedAt:'2026-11-20T01:00:00.000Z'}),newer=await createEntry({...payload,title:'<script>text only</script>'},{...result,imageDataUrl:dataUrl(png(1536,864,[10,20,30,255]))},{id:'new',capturedAt:'2026-11-22T01:00:00.000Z'});
 let state={groups:[older.group,newer.group],images:[older.image,newer.image],reviews:[{groupId:older.group.id,reason:'保存済みの人の判断'}]},reads=0;
 const before=structuredClone(state),storage={async loadForExport(){reads++;return structuredClone(state);},load(){assert.fail('Browsing must use the readonly snapshot');},add(){assert.fail('Browsing must not write');},review(){assert.fail('Browsing must not record an evaluation');}};
 const view=dom(),app=createCreationHistory({...view,storage});await app.ready;
 assert.deepEqual(view.findAll(x=>x.tag==='h3').map(x=>x.textContent),['<script>text only</script>','制作した動画']);
 const links=view.findAll(x=>x.tag==='a');assert.equal(links.length,2);assert.equal(links[0].href,newer.image.result.imageDataUrl);assert.equal(links[0].download,'thumbnail-new.png');
 assert.equal(view.findAll(x=>x.tag==='details').length,2);assert.equal(view.find(x=>x.tag==='details').open,undefined);
 const search=view.find(x=>x.type==='search');
 search.value='ＴＥＸＴ ONLY';search.events.input();
 assert.deepEqual(view.findAll(x=>x.tag==='h3').map(x=>x.textContent),['<script>text only</script>']);
 assert.equal(reads,1);
 search.value='';search.events.input();
 assert.deepEqual(state,before);await view.find(x=>x.tag==='button').events.click();assert.equal(reads,2);assert.deepEqual(state,before);
 await assert.rejects(()=>app.clear(),/一括削除できません/);assert.deepEqual(state,before);
});

test('new generation records appear in the same history without altering existing images or human reviews',async()=>{
 const first=await createEntry(payload,result,{id:'first',capturedAt:'2026-11-20T01:00:00Z'});
 let state={groups:[first.group],images:[first.image],reviews:[{groupId:first.group.id,reason:'元の評価'}]},writes=0;
 const review=structuredClone(state.reviews),view=dom(),storage={async loadForExport(){return structuredClone(state);},async add(entry){writes++;state=addToGallery(state,entry);return structuredClone(state);}};
 const app=createCreationHistory({...view,storage});await app.ready;await app.preflight(payload,'',1);assert.equal(writes,0);
 assert.equal(await app.remember(payload,{...result,imageDataUrl:dataUrl(png(1536,864,[200,30,40,255]))},{id:'second',capturedAt:'2026-11-22T01:00:00Z'}),true);
 assert.equal(view.findAll(x=>x.tag==='article').length,2);assert.equal(state.images[0].id,'first');assert.deepEqual(state.reviews,review);
 await app.rememberLegacy(result);assert.equal(state.images.length,2);assert.deepEqual(state.reviews,review);
 const feedback=await app.readForFeedback();assert.deepEqual(feedback.reviews,review);
});

test('an empty or unreadable history remains recoverable without generating or deleting data',async()=>{
 const view=dom();let failing=true;
 const app=createCreationHistory({...view,storage:{async loadForExport(){if(failing)throw Error('保存領域を確認');return {groups:[],images:[],reviews:[]};}}});
 await assert.rejects(()=>app.ready,/保存領域/);assert.match(view.find(x=>x.tag==='p'&&x.textContent.startsWith('制作履歴を読み込めません')).textContent,/保存領域/);
 failing=false;await view.find(x=>x.tag==='button').events.click();assert.ok(view.find(x=>x.tag==='p'&&x.textContent.includes('まだ制作画像はありません')));await app.preflight(payload,'',1);
});

test('account history uses private same-origin image routes, never uploads old browser PNGs, and deletes only after confirmation',async()=>{
 const id='11111111-1111-4111-8111-111111111111',view=dom();let confirmed=false,removed=0,addCalls=0,checks=0;
 const image={id,groupId:'group',capturedAt:'2026-11-23T00:00:00Z',imageUrl:'/api/v1/account/productions/'+id+'/image',result:{}},state={groups:[{id:'group',input:{title:'アカウントの作品'}}],images:[image],reviews:[],pendingJobs:[{status:'running'}]};
 const storage={remote:true,loadForExport:async()=>structuredClone(state),checkCapacity:async count=>checks+=count,add:async()=>{addCalls++;return {...structuredClone(state),added:true};},remove:async imageId=>{assert.equal(imageId,id);removed++;state.images=[];}};
 let selected;
 const app=createCreationHistory({...view,storage,onRevise:value=>selected=value,confirmRemove:()=>confirmed});await app.ready;assert.equal(view.find(x=>x.tag==='img').src,image.imageUrl);assert.ok(view.find(x=>x.tag==='p'&&x.textContent.includes('結果の確認中')));await app.rememberLegacy(result);assert.equal(addCalls,0);await app.preflight({},'',3);assert.equal(checks,3);await app.remember({},result);assert.equal(addCalls,1);
 view.find(x=>x.tag==='button'&&x.textContent==='作り直す').events.click();
 assert.deepEqual(selected,{image,group:state.groups[0],imageUrl:image.imageUrl});
 assert.equal(addCalls,1);
 const remove=view.find(x=>x.tag==='button'&&x.textContent==='この画像を削除');await remove.events.click();assert.equal(removed,0);confirmed=true;await remove.events.click();assert.equal(removed,1);assert.equal(view.findAll(x=>x.tag==='article').length,0);
});
