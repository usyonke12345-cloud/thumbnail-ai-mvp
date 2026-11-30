import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {generateComplete,validateComplete,COMPLETE_GENERATION_VERSION} from '../backend/generation/complete.mjs';
import {completePrompt} from '../backend/generation/complete-prompt.mjs';
import {generateCompleteBatch} from '../backend/generation/complete-batch.mjs';
import {COMPLETE_MOOD_EXAMPLES,COMPLETE_STYLE_STARTERS} from '../shared/complete-designs.mjs';
import {createOpenAIBackgroundProvider} from '../backend/generation/openai.mjs';
import {freezeValidationA} from '../backend/validation-a.mjs';
import {createEntry,comparisonBundle} from '../frontend/complete-gallery-model.js';
import {createCompleteReviewAnalysis} from '../backend/analysis/complete-review.mjs';
import {prepareFeedbackTrials} from '../backend/analysis/feedback-trials.mjs';
import {feedbackUsage} from '../backend/analysis/feedback-audit.mjs';
import {png,dataUrl} from './helpers/complete-png.mjs';

const source=png(1280,720),finished=png(),input={title:'人工タイトル：雨の日にゆっくり街を歩く',headlineMode:'auto',imageDataUrl:dataUrl(source),consent:true};

test('new editorial direction reaches one unchanged photo edit and its version survives private export and diagnostics without a fabricated headline or quality score',async()=>{
 let calls=0;const provider=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'test-key',OPENAI_IMAGE_ENABLED:'true'},fetchImpl:async(url,{body})=>{
  calls++;assert.match(url,/images\/edits$/);assert.deepEqual(Buffer.from(await body.get('image[]').arrayBuffer()),source);assert.equal(body.getAll('image[]').length,1);
  for(const [key,value]of Object.entries({model:'gpt-image-2.6-sunburst',quality:'medium',size:'1536x864',n:'1',output_format:'png'}))assert.equal(body.get(key),value);
  const prompt=body.get('prompt');assert.match(prompt,/HEADLINE EDITING/);assert.match(prompt,/one reason to watch/);assert.match(prompt,/Read the title field first/);assert.match(prompt,/TYPESETTING BASELINE/);assert.match(prompt,/REFERENCE PATTERN LIBRARY/);assert.match(prompt,/same people, exact facial features/);assert.match(prompt,/Never render these example details/);assert.ok(prompt.includes(JSON.stringify(input.title)));assert.ok(prompt.length<30000);
  return new Response(JSON.stringify({data:[{b64_json:finished.toString('base64')}]}));
 }});
 const result=await generateComplete(input,{generate:provider});assert.equal(result.generation_version,COMPLETE_GENERATION_VERSION);assert.equal(calls,1);
 await assert.rejects(()=>generateComplete(input,{generate:provider}),e=>e.code==='GENERATION_LIMIT');assert.equal(calls,1);
 const entry=await createEntry(input,result),bundle=comparisonBundle({groups:[entry.group],images:[entry.image],reviews:[]},entry.group.id),analysis=createCompleteReviewAnalysis();await analysis.consume(bundle);const data=analysis.finish();
 assert.equal(data.images[0].result.generation_version,COMPLETE_GENERATION_VERSION);assert.equal(data.images[0].feedbackUsed,false);assert.equal(data.images[0].feedbackUsageKnown,true);assert.equal(data.assessment,null);assert.equal(data.reviews.length,0);assert.equal(data.progress.completedHumanComparisons,0);assert.equal(data.groups[0].input.headline,null);
 assert.equal(prepareFeedbackTrials(data,'r01').pairs.length,0); // B is still frozen to its existing 0.6.1 protocol.
 assert.equal(feedbackUsage({result:{generation_version:'ai-complete-0.7.1'}}).feedbackUsageKnown,false);
});

test('manual copy and explicit placement exclude automatic copy examples and reference layout suggestions, including a revision with both source images',async()=>{
 const previous=png(),manual={...input,headlineMode:'manual',headline:'静かな朝\n雨を楽しむ',design:'editorial',composition:'text_right',revision:{instruction:'文字だけを少し小さく',parentImageId:'synthetic-parent',imageDataUrl:dataUrl(previous)}};
 let calls=0;const provider=createOpenAIBackgroundProvider({env:{OPENAI_API_KEY:'test-key',OPENAI_IMAGE_ENABLED:'true'},fetchImpl:async(url,{body})=>{
  calls++;const prompt=body.get('prompt');assert.match(prompt,/Render exactly the supplied headline/);assert.ok(prompt.includes(JSON.stringify(manual.headline)));assert.match(prompt,/right-headline composition/);assert.match(prompt,/DESIGN RECIPE: editorial/);assert.doesNotMatch(prompt,/ARTIFICIAL EDITING EXAMPLES|REFERENCE-DERIVED LAYOUT STUDIES|HEADLINE EDITING|TYPESETTING BASELINE/);
  const images=body.getAll('image[]');assert.equal(images.length,2);assert.deepEqual(Buffer.from(await images[0].arrayBuffer()),source);assert.deepEqual(Buffer.from(await images[1].arrayBuffer()),previous);
  return new Response(JSON.stringify({data:[{b64_json:finished.toString('base64')}]}));
 }});
 const result=await generateComplete(manual,{generate:provider});assert.equal(calls,1);assert.equal(result.revision.parentImageId,'synthetic-parent');assert.equal(result.feedbackApplied,undefined);
 // An auto type choice with explicit placement must not reintroduce alternate zones.
 const fixed=completePrompt(validateComplete({...input,composition:'text_top'}));assert.match(fixed,/top-headline composition/);assert.doesNotMatch(fixed,/REFERENCE-DERIVED LAYOUT STUDIES|UPPER FLANKS:|LOWER ANCHOR:/);
});

test('user-written language cues take priority over the interface, atmosphere presets and Japanese references',()=>{
 const request={...input,visualIntent:'Keep the photo natural and use a quiet editorial headline.'};
 const english=completePrompt(validateComplete(request));
 assert.match(english,/Read the visualIntent field first/);
 assert.match(english,/Do not translate it to Japanese or insert kana or kanji/);
 assert.match(english,/explicit request for the headline language in the current request takes priority/);
 assert.match(english,/Never infer it from the editor interface, reference thumbnails/);
 for(const visualIntent of [COMPLETE_MOOD_EXAMPLES[0].text,COMPLETE_STYLE_STARTERS.editorial.text]){
  const titleOnly=completePrompt(validateComplete({...input,title:'A walk through the rain',visualIntent}));
  assert.match(titleOnly,/Read the title field first/);
  assert.match(titleOnly,/visualIntent field contains a built-in style preset/);
 }
 const french=completePrompt(validateComplete({...input,brief:'Une promenade près de la mer.',visualIntent:''}));
 assert.match(french,/Read the brief field first/);
 assert.match(french,/ordinary letterforms, spacing, punctuation and diacritics/);
 assert.doesNotMatch(completePrompt(validateComplete(input)),/primary request field uses Latin letters/);
 const manual=completePrompt(validateComplete({...request,headlineMode:'manual',headline:'雨の日の散歩'}));
 assert.match(manual,/preserving its language, script, spelling and accents/);
 assert.doesNotMatch(manual,/Read the visualIntent field first/);
});

test('all three multi-photo requests carry the same language rule and preserve the separate batch designs',async()=>{
 const request={...input,visualIntent:'Show the actual coast. Use clean readable lettering.',referenceMode:'off',additionalImageDataUrls:[dataUrl(png(1280,720,[50,60,70,255]))]};
 let attempts=0;
 const result=await generateCompleteBatch(request,{generateBatch:async inputs=>{
  attempts+=inputs.length;
  for(const variant of inputs){
   const prompt=completePrompt(variant);
   assert.match(prompt,/Images 1 through 2/);
   assert.match(prompt,/Read the visualIntent field first/);
   assert.match(prompt,/Do not translate it to Japanese or insert kana or kanji/);
  }
  return inputs.map(()=>({status:'fulfilled',value:dataUrl(finished)}));
 }});
 assert.equal(attempts,3);
 assert.deepEqual(result.items.map(({settings})=>settings.design),['photo_focus','editorial','impact']);
});

test('A freeze binds the new headline editing file and prompt to the running generation version without sending a paid request',async()=>{
 const {consent,...value}=input,fixed=await freezeValidationA(value),file=fixed.service.files.find(x=>x.path==='backend/generation/complete-editorial.mjs');assert.ok(file);assert.equal(file.sha256,createHash('sha256').update(await readFile(new URL('../backend/generation/complete-editorial.mjs',import.meta.url))).digest('hex'));
 assert.equal(fixed.service.generationVersion,COMPLETE_GENERATION_VERSION);assert.equal(fixed.service.feedbackUsed,false);assert.match(fixed.servicePrompt,/HEADLINE EDITING/);assert.equal(fixed.servicePromptSha256,createHash('sha256').update(fixed.servicePrompt).digest('hex'));
 assert.doesNotMatch(fixed.chatgptPrompt,/TYPESETTING BASELINE|REFERENCE-DERIVED/);
});
