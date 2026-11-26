import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {ApiError} from '../shared/contracts.mjs';
import {createOpenAIBackgroundProvider} from '../backend/generation/openai.mjs';
import {generateCompleteBatch} from '../backend/generation/complete-batch.mjs';
import {validateComplete,generateComplete} from '../backend/generation/complete.mjs';
import {completePrompt} from '../backend/generation/complete-prompt.mjs';
import {makeServer} from '../backend/server.mjs';
import {createEntry,addToGallery,comparisonBundle,checkGenerationCapacity} from '../frontend/complete-gallery-model.js';
import {createCompleteReviewAnalysis} from '../backend/analysis/complete-review.mjs';
import {feedbackUsage} from '../backend/analysis/feedback-audit.mjs';
import {validateCompleteBundle} from '../frontend/complete-png-transfer.js';
import {runThreeVariants} from '../frontend/complete-batch.js';
import {png,dataUrl} from './helpers/complete-png.mjs';

const fixture=JSON.parse(await readFile(new URL('../docs/fixtures/four-photos.json',import.meta.url),'utf8'));
const directions=JSON.parse(await readFile(new URL('../docs/fixtures/three-variants.json',import.meta.url),'utf8'));
const input=()=>({...structuredClone(fixture.input),consent:true});
const image=index=>dataUrl(png(1536,864,[index*50+20,40,80,255]));

test('three paid slots are reserved before dispatch, requests overlap, partial failures keep successes and the provider stays exclusively locked',async()=>{
 let started=0,release;
 const gate=new Promise(resolve=>release=resolve),seen=[];
 const provider=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'synthetic',OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:'4'},fetchImpl:async(url,{body})=>{
  const index=started++;
  assert.equal(body.get('n'),'1');assert.equal(body.get('quality'),'medium');assert.equal(body.getAll('image[]').length,4);
  seen.push(body.get('prompt'));
  await gate;
  return index===1?new Response('{}',{status:429}):Response.json({data:[{b64_json:png(1536,864,[index*50+20,40,80,255]).toString('base64')}]});
 }});
 const pending=generateCompleteBatch(input(),{generateBatch:inputs=>provider.batch(inputs)});
 for(let index=0;started<3&&index<100;index++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(started,3);
 assert.equal(provider.getStatus().calls,3);assert.equal(provider.getStatus().busy,true);
 await assert.rejects(()=>provider(validateComplete(input())),error=>error.code==='GENERATION_BUSY');
 await assert.rejects(()=>provider.batch([validateComplete(input()),validateComplete(input()),validateComplete(input())]),error=>error.code==='GENERATION_BUSY');
 release();
 const response=await pending;
 assert.equal(started,3);assert.equal(new Set(seen).size,3);assert.equal(provider.getStatus().busy,false);
 assert.equal(response.items[1].error.code,'PROVIDER_RATE_LIMIT');assert.ok(response.items[0].result);assert.ok(response.items[2].result);
 assert.ok(response.items.every(item=>Number.isInteger(item.elapsedMs)&&item.elapsedMs>=0));
 await assert.rejects(()=>provider.batch([validateComplete(input()),validateComplete(input()),validateComplete(input())]),error=>error.code==='GENERATION_LIMIT');
 assert.equal(started,3);assert.equal(provider.getStatus().calls,3);
});

test('a window with fewer than three slots blocks the entire batch and invalid/missing-reference input never reaches the provider',async()=>{
 let calls=0;const provider=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'synthetic',OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:'2'},fetchImpl(){calls++;throw Error('Unexpected call');}});
 await assert.rejects(()=>generateCompleteBatch(input(),{generateBatch:inputs=>provider.batch(inputs)}),error=>error.code==='GENERATION_LIMIT');assert.equal(provider.getStatus().calls,0);assert.equal(calls,0);
 const generateBatch=async()=>{calls++;throw Error('Unexpected call');};
 await assert.rejects(()=>generateCompleteBatch({...input(),consent:false},{generateBatch}),error=>error.code==='CONSENT_REQUIRED');
 await assert.rejects(()=>generateCompleteBatch({...input(),referenceMode:'required'},{generateBatch,references:{store:{snapshot:async()=>({catalog:{records:[]}})}}}),error=>error.code==='REFERENCE_LIBRARY_INCOMPLETE');assert.equal(calls,0);
});

test('three directions honor explicit settings and successful outputs share one four-photo comparison group',async()=>{
 const response=await generateCompleteBatch(input(),{generateBatch:async inputs=>inputs.map((_,index)=>({status:'fulfilled',value:image(index),elapsedMs:10+index}))});
 assert.deepEqual(response.items.map(item=>item.settings),directions.expectedDirections);
 assert.deepEqual(response.items.map(item=>item.result.generation_version),directions.expectedVersions);
 let gallery={groups:[],images:[],reviews:[]};
 for(const item of response.items)gallery=addToGallery(gallery,await createEntry({...input(),...item.settings},item.result));
 assert.equal(gallery.groups.length,1);assert.equal(gallery.images.length,3);await validateCompleteBundle(comparisonBundle(gallery,gallery.groups[0].id));
 const analyzer=createCompleteReviewAnalysis();await analyzer.consume(comparisonBundle(gallery,gallery.groups[0].id));const analysis=analyzer.finish();
 assert.deepEqual(new Set(analysis.images.map(item=>item.result.generation_version)),new Set(directions.expectedVersions));
 assert.ok(analysis.images.every(item=>feedbackUsage(item).feedbackUsageKnown&&!feedbackUsage(item).feedbackUsed));
 const explicit={...input(),design:'editorial',composition:'text_right'};
 await generateCompleteBatch(explicit,{generateBatch:async inputs=>{assert.ok(inputs.every(value=>value.design==='editorial'&&value.composition==='text_right'));return inputs.map((_,index)=>({status:'fulfilled',value:image(index)}));}});
 const full={...gallery,images:Array.from({length:10},(_,index)=>({...gallery.images[0],id:'synthetic-'+index}))};
 await checkGenerationCapacity(full,input(),'');await assert.rejects(()=>checkGenerationCapacity(full,input(),'',3),/12枚/);
});

test('the batch HTTP entry accepts four photos and rejects frozen-A headers before dispatch',async()=>{
 let calls=0;const server=makeServer({batchComplete:async body=>{calls++;return generateCompleteBatch(body,{generateBatch:async inputs=>inputs.map((_,index)=>({status:'fulfilled',value:image(index)}))});}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{const url='http://127.0.0.1:'+server.address().port+'/api/v1/complete-thumbnail-batch',body=JSON.stringify(input());assert.ok(Buffer.byteLength(body)>16384);
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body});assert.equal(r.status,200);assert.equal((await r.json()).items.length,3);
  const frozen=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Validation-A-Case':'synthetic'},body});assert.equal(frozen.status,400);assert.equal(calls,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('the browser keeps downloadable successes and records separate API and save failures',async()=>{
 const response=await generateCompleteBatch(input(),{generateBatch:async()=>[{status:'fulfilled',value:image(0),elapsedMs:5},{status:'rejected',reason:new ApiError(429,'PROVIDER_RATE_LIMIT','Synthetic failure'),elapsedMs:6},{status:'fulfilled',value:image(2),elapsedMs:7}]});
 const saved=[],finished=[],nodes=[];
 const document={createElement:tag=>{const node={tag,children:[],style:{},append(...values){this.children.push(...values);},replaceChildren(...values){this.children=values;}};nodes.push(node);return node;}};
 let nextId=0;
 const summary=await runThreeVariants({payload:input(),projectName:'',document,root:document.createElement('section'),gallery:{remember:async(payload,result)=>{saved.push({payload,result});if(saved.length===2)throw Error('Synthetic storage failure');}},history:{start:async()=> 'attempt-'+nextId++,finish:async(id,value)=>finished.push({id,...value})},onResult(){},onStatus(){},fetchImpl:async()=>Response.json(response)});
 assert.equal(summary.successes,2);assert.equal(summary.saveErrors,1);assert.equal(saved.length,2);
 assert.deepEqual(finished.map(value=>value.status),['success','api_error','save_error']);
 assert.equal(nodes.filter(node=>node.tag==='a'&&node.href?.startsWith('data:image/png')).length,2);
 assert.equal(saved[0].payload.design,'photo_focus');assert.equal(saved[1].payload.design,'impact');
 assert.equal(saved[0].payload.composition,'auto');assert.equal(saved[1].payload.composition,'auto');
 assert.ok(finished.every(value=>value.elapsedMs>=0));
});

test('single-photo and four-photo edit requests differ in photographic treatment, letterforms and graphics while keeping model cost settings',async()=>{
 for(const count of [1,4]){
  const value=input();if(count===1)delete value.additionalImageDataUrls;
  const seen=[];
  const provider=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'synthetic',OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:'3'},fetchImpl:async(url,{body})=>{
   assert.equal(url,'https://api.openai.com/v1/images/edits');assert.equal(body.getAll('image[]').length,count);
   assert.equal(body.get('n'),'1');assert.equal(body.get('quality'),'medium');assert.equal(body.get('size'),'1536x864');assert.equal(body.get('model'),'gpt-image-2.6-sunburst');
   seen.push(body.get('prompt').split('BATCH ART DIRECTION: ')[1]);
   return Response.json({data:[{b64_json:png(1536,864,[20,40,80,255]).toString('base64')}]});
  }});
  await generateCompleteBatch(value,{generateBatch:inputs=>provider.batch(inputs)});
  assert.equal(seen.length,3);assert.equal(new Set(seen).size,3);
  assert.match(seen[0],/^natural\./);assert.match(seen[0],/wider photographic view/);assert.match(seen[0],/humanist Gothic/);assert.match(seen[0],/No color banner/);
  assert.match(seen[1],/^editorial\./);assert.match(seen[1],/intentional whitespace/);assert.match(seen[1],/serif\/Mincho/);assert.match(seen[1],/off-white/);
  assert.match(seen[2],/^message\./);assert.match(seen[2],/tighter whole-photo crop/);assert.match(seen[2],/bold upright/);assert.match(seen[2],/accent band/);
  assert.ok(seen.every(prompt=>prompt.includes('minimal-processing request')&&prompt.includes('not permission to add people')));
  const single=await generateComplete(value,{generate:async()=>image(0)});
  assert.equal(single.generation_version,count===1?'ai-complete-0.16.0':'ai-complete-0.16.2');
  assert.doesNotMatch(completePrompt(validateComplete(value)),/BATCH ART DIRECTION/);
 }
});

test('three art directions keep required atmosphere provenance, explicit wording/placement and revision scope',async()=>{
 const now=new Date('2026-11-07T00:00:00Z');
 const records=Array.from({length:100},(_,i)=>{const videoId='s'+String(i).padStart(10,'0'),sha256=(i+1).toString(16).padStart(64,'0');return {videoId,metadata:{videoId,channelId:'UC'+String(i).padStart(22,'0'),verification:'youtube_data_api',viewCount:'1000001',durationSeconds:400,publishedAt:'2026-10-01T00:00:00Z',checkedAt:now.toISOString()},asset:{sha256},observation:{thumbnailSha256:sha256,genres:['travel'],moods:['calm'],material:'multi_photo',typography:'Synthetic text',layout:'Synthetic layout '+i,when:'Synthetic space',avoid:'No invented people'},imageUse:{generationAllowed:false}};});
 const value={...input(),referenceMode:'required',visualIntent:'落ち着いた旅。写真は切り取りだけ。',headlineMode:'manual',headline:'旅の記録',design:'editorial',composition:'text_right',revision:{parentImageId:'synthetic-parent',imageDataUrl:image(0),instruction:'文字の余白だけ調整'}};
 const original=JSON.stringify(value);
 const response=await generateCompleteBatch(value,{references:{store:{snapshot:async()=>({catalog:{records}})},now},generateBatch:async inputs=>{
  assert.ok(inputs.every(input=>input.visualIntent===value.visualIntent&&input.headline===value.headline&&input.design==='editorial'&&input.composition==='text_right'));
  assert.ok(inputs.every(input=>input._references.context.poolSize===100&&input._references.context.candidates.length===5));
  for(const input of inputs){const prompt=completePrompt(input);assert.match(prompt,/MANUAL DESIGN/);assert.match(prompt,/render the supplied manual headline exactly/);assert.match(prompt,/retain the explicitly requested headline zone/);assert.match(prompt,/REVISION SCOPE/);assert.match(prompt,/NATURAL PHOTO FINISH/);}
  return inputs.map((_,index)=>({status:'fulfilled',value:image(index)}));
 }});
 assert.equal(JSON.stringify(value),original);assert.ok(response.items.every(item=>item.result.referenceContext.poolSize===100));
 assert.equal(new Set(response.items.map(item=>item.result.referenceContext.visualIntentSha256)).size,1);
 assert.throws(()=>validateComplete({...value,_batchDirection:{id:'natural'}}),error=>error.code==='INVALID_INPUT');
});

test('the real paid button dispatches the three-image flow only after consent and retains the one-image path',async()=>{
 const source=await readFile(new URL('../frontend/editor.js',import.meta.url),'utf8');
 const start=source.indexOf("document.querySelector('#ai-complete').addEventListener('click'");
 const end=source.indexOf('\n});',start)+5;
 let handler,calls=0;
 const nodes={
  '#ai-complete':{disabled:false,addEventListener(type,value){handler=value;}},
  '#ai-reference-mode':{value:'required'},'#ai-visual-intent':{value:'自然な写真'},
  '#ai-consent':{checked:false},'#ai-headline-mode':{value:'auto'},
  '#ai-title':{value:'人工タイトル'},'#project-name':{value:''},'#ai-generation-count':{value:'3'}
 };
 const scope={document:{querySelector:key=>nodes[key]},layout:{value:'single'},photos:[{}],headline:{value:''},aiStatus:{textContent:''},startThreeVariants:async()=>calls++};
 scope.editorRequest=scope.fetch;runInNewContext(source.slice(start,end),scope);
 await handler({currentTarget:nodes['#ai-complete']});assert.equal(calls,0);
 nodes['#ai-consent'].checked=true;await handler({currentTarget:nodes['#ai-complete']});assert.equal(calls,1);
});

test('health refresh keeps the three-image label and explains insufficient batch capacity',async()=>{
 const source=await readFile(new URL('../frontend/editor.js',import.meta.url),'utf8');
 const start=source.indexOf('async function checkAIStatus()'),end=source.indexOf('\ncheckAIStatus();',start);
 const control={},count={value:'3'},aiStatus={};
 let calls=2;
 const scope={document:{querySelector:key=>key==='#ai-complete'?control:count},aiStatus,fetch:async()=>({ok:true,json:async()=>({completeGeneration:{enabled:true,keyConfigured:true,busy:false,calls,maxCalls:15}})})};
 scope.editorRequest=scope.fetch;runInNewContext(source.slice(start,end),scope);
 await scope.checkAIStatus();assert.equal(control.disabled,false);assert.match(control.textContent,/3案.*3枚分.*残り13回/);
 calls=13;await scope.checkAIStatus();assert.equal(control.disabled,true);assert.match(aiStatus.textContent,/3枚分必要/);
 count.value='1';await scope.checkAIStatus();assert.equal(control.disabled,false);assert.match(control.textContent,/1枚.*残り2回/);
});

test('a rejected reference preflight removes waiting labels from every card and never saves a generated image',async()=>{
 const nodes=[];
 const document={createElement:tag=>{const node={tag,children:[],style:{},append(...values){this.children.push(...values);},replaceChildren(...values){this.children=values;}};nodes.push(node);return node;}};
 const root=document.createElement('section'),finished=[];let id=0,requests=0;
 const message='条件確認済み・観察済みの実例が99/100件です。生成は行っていません。';
 await assert.rejects(()=>runThreeVariants({payload:input(),projectName:'',document,root,gallery:{remember(){assert.fail('No image was generated');}},history:{start:async()=> 'attempt-'+id++,finish:async(id,value)=>finished.push({id,...value})},onResult(){assert.fail('No result to show');},onStatus(){},fetchImpl:async()=>{requests++;return Response.json({error:{code:'REFERENCE_LIBRARY_INCOMPLETE',message}},{status:503});}}),error=>error.apiError&&error.message===message);
 assert.equal(requests,1);assert.equal(finished.length,3);assert.ok(finished.every(item=>item.status==='api_error'));
 const text=node=>[node.textContent??'',...node.children.map(text)].join(' ');
 assert.doesNotMatch(text(root),/生成を待っています/);assert.match(root.children[0].textContent,/確認できませんでした/);
 for(const card of root.children.slice(1))assert.match(text(card),/99\/100件/);
});
