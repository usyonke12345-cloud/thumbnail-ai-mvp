import test from 'node:test';
import assert from 'node:assert/strict';
import {generateComplete} from '../backend/generation/complete.mjs';
import {createOpenAIBackgroundProvider} from '../backend/generation/openai.mjs';
import {createQualityReviewer} from '../backend/generation/quality-review.mjs';
import {catalogue,layoutCandidates} from '../backend/generation/quality-layouts.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';
import {decodePng} from '../backend/scoring/png.mjs';
import {prepareSourceFrame} from '../backend/generation/source-framing.mjs';

const source=dataUrl(png(1280,720));
const first=png();
const corrected=png(1536,864,[50,70,80,255]);
const input={title:'モスで一日',headline:'モスで一日',design:'photo_focus',composition:'text_top',imageDataUrl:source,consent:true};
const scores=Object.fromEntries(Object.keys(catalogue.global_rules.score).map(key=>[key,92]));
const reply=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
const plan={layoutId:'F01',supported:true,framing:'subject_close',textZone:'top_center',typography:'accent_phrase',cropAnchor:'center'};

function setup(findings){
 const prompts=[],images=[],audits=[],checks=[];
 const fetchImpl=async (url,options)=>{
  if(url.endsWith('/chat/completions')){
   const body=JSON.parse(options.body);
   checks.push(body);
   const value=findings.shift();
   return value===null?new Response(null,{status:403}):reply(value);
  }
  assert.ok(url.endsWith('/images/edits'));
  prompts.push(options.body.get('prompt'));
  images.push(options.body.getAll('image[]').map(file=>file.name));
  return Response.json({data:[{b64_json:(images.length===1?first:corrected).toString('base64')}]});
 };
 const generate=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'test',OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:'2'},fetchImpl});
 const quality={reviewer:createQualityReviewer({apiKey:'test',fetchImpl}),onAudit:entry=>audits.push(entry)};
 return {generate,quality,prompts,images,audits,checks};
}

test('same input: baseline uses one image call; improved selects food layout and returns only the verified repair',async()=>{
 const baseline=setup([]);
 const improved=setup([plan,{scores,defects:['layout_not_followed']},{scores,defects:[]}]);
 const before=await generateComplete(input,{generate:baseline.generate});
 const after=await generateComplete(input,improved);
 assert.equal(before.generation_version,'ai-complete-0.18.0');
 assert.equal(after.generation_version,'ai-complete-0.19.5');
 assert.equal(before.imageDataUrl,dataUrl(first));
 assert.equal(after.imageDataUrl,dataUrl(corrected));
 assert.equal(after.revision,undefined);
 assert.equal(baseline.checks.length,0);
 assert.equal(improved.checks.length,3);
 assert.deepEqual(improved.images,[['source.png'],['source.png','quality-draft.png']]);
 assert.match(improved.prompts[0],/"id":"F01".*Natural appetizing light/);
 assert.match(improved.prompts[1],/CORRECTION CHECKLIST: layout_not_followed/);
 assert.match(improved.prompts[0],/noticeably tighter crop/);
 assert.match(improved.checks[1].messages[0].content,/noticeably tighter crop/);
 for(const prompt of improved.prompts){
  assert.match(prompt,/モスで一日/);
  assert.match(prompt,/place the headline across the upper space/);
 }
 assert.equal(improved.audits[0].status,'passed_corrected');
});

test('passing first image is returned without a second paid image call',async()=>{
 const path=setup([plan,{scores,defects:[]}]);
 assert.equal((await generateComplete(input,path)).imageDataUrl,dataUrl(first));
 assert.equal(path.images.length,1);
});

test('photo and mat are restored from the prepared source while the generated copy is kept in its own zone',()=>{
 const frame=prepareSourceFrame({...input,design:'auto',composition:'auto'},{...plan,framing:'scene_wide'});
 const result=decodePng(Buffer.from(frame.finish(dataUrl(corrected)).slice(22),'base64'));
 const {photo,copy}=frame.geometry;
 const pixel=(x,y)=>Array.from(result.rgba.slice((y*1536+x)*4,(y*1536+x)*4+4));
 assert.deepEqual(pixel(photo.x+10,photo.y+10),[36,80,120,255]);
 assert.deepEqual(pixel(copy.x+10,copy.y+10),[50,70,80,255]);
 assert.deepEqual(pixel(0,0),[19,29,35,255]);
 assert.equal(prepareSourceFrame(input,plan),null);
});

test('automatic inset writes the exact manual headline locally and avoids the image API',async()=>{
 const path=setup([{...plan,framing:'scene_wide',headline:'untrusted alternative'},{scores,defects:[]}]);
 const result=await generateComplete({...input,design:'auto',composition:'auto'},path);
 assert.equal(path.images.length,0);
 assert.match(path.checks[1].messages[0].content,/exact planned headline is "モスで一日"/);
 assert.ok(decodePng(Buffer.from(result.imageDataUrl.slice(22),'base64')).rgba.some(channel=>channel===245));
});

test('close crop fills the canvas with source pixels and overlays lettering without a solid panel',async()=>{
 const path=setup([{...plan,framing:'subject_close',headline:'モスで一日',cropAnchor:'right',textZone:'upper_left'},{scores,defects:[]}]);
 const result=await generateComplete({...input,design:'auto',composition:'auto'},path);
 const {rgba}=decodePng(Buffer.from(result.imageDataUrl.slice(22),'base64'));
 const pixel=(x,y)=>Array.from(rgba.slice((y*1536+x)*4,(y*1536+x)*4+4));
 assert.deepEqual(pixel(0,0),[36,80,120,255]);
 assert.deepEqual(pixel(1535,863),[36,80,120,255]);
 assert.deepEqual(pixel(60,90),[36,80,120,255]);
 assert.ok(rgba.some((channel,index)=>index%4===0&&channel===201&&rgba[index+1]===229&&rgba[index+2]===216));
 assert.equal(path.images.length,0);
 assert.equal(path.audits[0].frame.mode,'crop');
});

test('a safe off-center portrait selects full-canvas framing even with a wide catalogue layout',async()=>{
 const selection={...plan,layoutId:'L01',framing:'scene_wide',personInPhoto:{side:'right',spaceOpposite:true,safeToZoom:true}};
 const fit={...input,design:'auto',composition:'auto'};
 const close=await setup([selection]).quality.reviewer.plan(fit);
 assert.equal(close.framing,'subject_close');
 assert.equal(close.cropAnchor,'right');
 assert.equal(close.textZone,'upper_left');
 const wide=await setup([{...selection,personInPhoto:{...selection.personInPhoto,safeToZoom:false}}]).quality.reviewer.plan(fit);
 assert.equal(wide.framing,'scene_wide');
 assert.equal((await setup([selection]).quality.reviewer.plan(input)).framing,'scene_wide');
});

test('invalid plans, unavailable reviews and repeated defects never publish an unchecked image',async()=>{
 for(const [findings,code,attempts] of [
  [[{...plan,layoutId:'L04'}],'QUALITY_PLAN_UNAVAILABLE',0],
  [[{...plan,framing:'asymmetric_collage'}],'QUALITY_PLAN_UNAVAILABLE',0],
  [[plan,null],'QUALITY_UNAVAILABLE',1],
  [[plan,{scores,defects:['wrong_text']},{scores,defects:['source_changed']}],'QUALITY_REJECTED',2]
 ]){
  const path=setup(findings);
  await assert.rejects(generateComplete(input,path),error=>error.code===code);
  assert.equal(path.images.length,attempts);
 }
 assert.equal(layoutCandidates({additionalImageDataUrls:[source]}).length,30);
});

test('public fallback preserves one ordinary generation if the planner is unavailable',async()=>{
 const path=setup([null]);
 path.quality.fallbackOnPlanFailure=true;
 const result=await generateComplete(input,path);
 assert.equal(result.generation_version,'ai-complete-0.18.0');
 assert.equal(path.images.length,1);
 assert.equal(path.checks.length,1);
});

test('a high-quality repair is returned when its only remaining difference is the automatic layout',async()=>{
 const path=setup([plan,{scores,defects:['source_changed']},{scores,defects:['layout_not_followed']}]);
 const result=await generateComplete(input,path);
 assert.equal(result.imageDataUrl,dataUrl(corrected));
 assert.ok(result.limitations.some(note=>note.includes('構図には違い')));
 assert.equal(path.audits[0].status,'accepted_layout_variation');
 assert.equal(path.images.length,2);
});

test('automatic layout differences do not waive explicit instructions or a low quality score',async()=>{
 const low=Object.fromEntries(Object.keys(scores).map(key=>[key,75]));
 for(const final of [
  {scores,defects:['layout_not_followed','explicit_constraint_violated']},
  {scores:low,defects:['layout_not_followed']}
 ]){
  const path=setup([plan,{scores,defects:['source_changed']},final]);
  await assert.rejects(generateComplete(input,path),error=>error.code==='QUALITY_REJECTED');
 }
});
