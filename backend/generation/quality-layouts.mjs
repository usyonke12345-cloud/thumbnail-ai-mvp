import {readFileSync} from 'node:fs';
export const catalogue=JSON.parse(readFileSync(new URL('./samune-kobo-layouts.json',import.meta.url),'utf8'));
if(catalogue.patterns.length!==30||new Set(catalogue.patterns.map(p=>p.id)).size!==30)throw Error('Invalid layout catalogue');
export const QUALITY_VERSION='ai-complete-0.19.4';
export const visualChoices={
 framing:{
  scene_wide:'The setting leads. Preserve the broad scene and place the visible human or object at its edge when the source permits. If zooming out would invent content, fit the whole frame as an inset or choose another framing.',
  subject_close:'The subject leads. Use a noticeably tighter crop of the whole original image. Protect the face, hands and important objects from awkward cuts.',
  editorial_inset:'Fit the original frame inside an intentional graphic mat. Keep the mat clearly graphic and use it for the copy without redrawing the photo.',
  asymmetric_collage:'Use a dominant source photo plus smaller supporting panels with a clear scale difference. Use all supplied photos exactly once.',
  balanced_comparison:'Use balanced separate views of actual comparable subjects. Keep the visual scale comparable without fabricating another view.',
  preserve_frame:'Keep the photo framing where possible. Create hierarchy with an intentional type treatment and visible contrast between the main and supporting phrases.'
 },
 textZone:{
  upper_left:'Anchor the headline in the upper-left space, away from important faces and scenery.',
  upper_right:'Anchor the headline in the upper-right space, away from important faces and scenery.',
  left_middle:'Use a compact block around the middle of the left-side negative space, leaving the upper edge open.',
  right_middle:'Use a compact block around the middle of the right-side negative space, leaving the upper edge open.',
  top_center:'Use the central upper space as one headline zone with generous margins.',
  graphic_margin:'Place the headline in the planned graphic margin, keeping it outside the subject area.'
 },
 typography:{
  editorial_serif:'Use a readable editorial serif with a clear weight or size hierarchy, restrained ornament and purposeful whitespace.',
  solid_sans:'Use a clear heavy sans with compact spacing and a single dominant phrase.',
  quiet_caption:'Use restrained medium-weight text and open spacing in its own small, readable block.',
  accent_phrase:'Emphasize the most distinctive supported phrase with contrast in weight or color. Keep supporting words clearly secondary.'
 }
};
export const genreRules={
 'エンタメ':'Use one actual challenge or discovery; never invent stakes, scale or reactions.',
 'Vlog・旅行':'Retain the actual place and natural light. Use a calm readable headline and asymmetric source crops.',
 'ガジェット・レビュー':'Keep product geometry, labels and proportions exact. Emphasize only supported differences or prices.',
 '教育・ビジネス':'Communicate one supported learning point. Use clear hierarchy; do not invent outcomes or diagrams.',
 '筋トレ・スポーツ':'Preserve anatomy and technique. Emphasize the supplied record with its original units and qualifiers.',
 '料理・グルメ':'Preserve portions, ingredients and viewpoint. Natural appetizing light, no invented diners or hands.'
};
export function layoutCandidates(input){
 const n=1+(input.additionalImageDataUrls?.length??0);
 return catalogue.patterns.filter(p=>p.id!=='L04'||n>=2);
}
export function qualityInstructions(input){
 const p=input._qualityPlan;
 if(!p)return '';
 const pattern=catalogue.patterns.find(x=>x.id===p.layoutId);
 if(!pattern)return '';
 return [
  'CURATED LAYOUT PLAN: subordinate to all source fidelity, explicit placement/design, language, manual headline and revision constraints. Adapt the layout to available material; never fabricate material to fit it.',
  JSON.stringify({id:pattern.id,layout:pattern.layout,style:pattern.style,guardrail:pattern.guardrail,genreGuidance:genreRules[pattern.genre]}),
  ...Object.entries(visualChoices).map(([key,choices])=>choices[p[key]]).filter(Boolean),
  'Implement this concrete plan for framing, headline placement, and typography before generic layout suggestions or reference examples. Line wrapping or color alone cannot stand in for a requested framing or layout change. Explicit user settings and preservation of original photographic material still come first.',
  'Use 5% safe margins on the 16:9 canvas; avoid the bottom-right duration area. Make the focal subject and headline readable at 320x180. Never copy example text or creator branding.',
  'No-text patterns are visual guidance only: retain an explicitly supplied headline. Keep all supplied photographs represented in multi-photo mode. Preserve existing photo-edit permissions. Do not change faces or expressions.',
  ...(input._qualityIssues?.length?[
   'The last attached image is an imperfect draft, never a photographic source. Repair only the listed defects. Preserve the user’s original revision request if any. Use original source photographs to recover people, objects and scenery.',
   'CORRECTION CHECKLIST: '+input._qualityIssues.join(', ')
  ]:[])
 ].join('\n');
}
