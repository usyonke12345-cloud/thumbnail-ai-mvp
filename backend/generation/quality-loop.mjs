import {ApiError} from '../../shared/contracts.mjs';
import {assessment} from './quality-review.mjs';
import {QUALITY_VERSION} from './quality-layouts.mjs';
import {prepareSourceFrame} from './source-framing.mjs';
import {renderFramedHeadline} from './framed-headline.mjs';
// One initial image, at most one correction. Provider/network failures are never retried.
export async function generateWithQuality(input,{generate,reviewer,onAudit=()=>{}}){
 const audit={version:QUALITY_VERSION,layoutId:null,imageCalls:0,reviews:[],status:'planning'};
 function accept(imageDataUrl,review,corrected){
  audit.status=review.pass?(corrected?'passed_corrected':'passed_first'):'accepted_layout_variation';
  return {imageDataUrl,layoutVariation:!review.pass};
 }
 function choose(first,initial,second,final){
  if(final.pass)return accept(second,final,true);
  if(initial.usable&&(!final.usable||initial.score>=final.score))return accept(first,initial,false);
  if(final.usable)return accept(second,final,true);
  audit.status='rejected';
  throw new ApiError(502,'QUALITY_REJECTED','品質確認を通過できませんでした。生成枠は消費しません。');
 }
 try{
  const plan=await reviewer.plan(input);
  const frame=prepareSourceFrame(input,plan);
  const localText=frame&&renderFramedHeadline(frame.geometry.copy,plan.headline,plan.typography,{overlay:frame.geometry.mode==='crop'});
  const planned={...input,_qualityPlan:plan,...(localText?{_sourceFrame:frame.geometry}:{})};
  async function render(settings){
   audit.imageCalls++;
   return generate(settings);
  }
  audit.layoutId=plan.layoutId;
  audit.framing=plan.framing;
  if(localText)audit.frame=frame.geometry;
  if(localText){
   const first=frame.finish(localText);
   const initial=assessment(await reviewer.review(planned,first));
   audit.reviews.push(initial);
   if(initial.pass)return accept(first,initial,false);
   // Use the existing checked generation route once if this framing is rejected.
   const fallback={...input,_qualityPlan:{...plan,framing:'preserve_frame'}};
   audit.imageCalls++;
   const alternative=await generate(fallback);
   const final=assessment(await reviewer.review(fallback,alternative));audit.reviews.push(final);
   return choose(first,initial,alternative,final);
  }
  const first=await render(planned);
  const initial=assessment(await reviewer.review(planned,first));audit.reviews.push(initial);
  if(initial.pass)return accept(first,initial,false);
  const corrected=await render({...planned,_qualityIssues:initial.defects.length?initial.defects:['weak_subject','poor_balance','unreadable_text'],_qualityDraft:first});
  const final=assessment(await reviewer.review(planned,corrected));audit.reviews.push(final);
  return choose(first,initial,corrected,final);
 }catch(error){if(audit.status!=='rejected')audit.status='failed';throw error;}
 finally{try{await onAudit(audit);}catch{}}
}
