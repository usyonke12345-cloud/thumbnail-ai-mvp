// These are requested directions and experimental ideas, never measured or approved PNGs.
export const MAX_VISUAL_INTENT_LENGTH=300;
export function normalizeVisualIntent(value){
 if(value===undefined)return '';
 if(typeof value!=='string'||[...value].length>MAX_VISUAL_INTENT_LENGTH||/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value))throw new Error('仕上がりのイメージは300文字以内の文章で指定してください。');
 return value.trim();
}
export function requireVisualIntent(value){
 const text=normalizeVisualIntent(value);
 if(!text)throw new Error('仕上がりのイメージを入力してください。例：落ち着いた旅。自然な写真と穏やかな文字。');
 return text;
}
export function normalizeVideoBrief(value){
 if(value===undefined)return '';
 if(typeof value!=='string'||[...value].length>1000||/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value))throw new Error('動画内容の補足は1000文字以内の文章で指定してください。');
 return value.trim()?value:'';
}
export const COMPLETE_MOOD_EXAMPLES=Object.freeze([
 {label:'落ち着いた旅',text:'ゆっくりした旅の雰囲気。写真を自然に見せ、文字も穏やかに。'},
 {label:'明るい日常',text:'明るく爽やかな日常。親しみやすく、飾りすぎない感じ。'},
 {label:'上品・洗練',text:'上品で洗練された感じ。すっきりした誌面のような雰囲気。'},
 {label:'映画のような雰囲気',text:'映画のタイトルのような雰囲気。写真の空気感を大切に。'},
 {label:'柔らかく親しみやすい',text:'柔らかく親しみやすい感じ。子どもっぽくせず自然に。'},
 {label:'わかりやすい解説',text:'内容がすぐ伝わる、わかりやすい解説のイメージ。'},
 {label:'力強くシンプル',text:'力強くシンプルに。大げさな装飾や派手すぎる色は避けたい。'},
 {label:'懐かしく温かい',text:'懐かしく温かい感じ。写真は自然なままで、落ち着いた雰囲気。'}
].map(x=>Object.freeze(x)));
export const COMPLETE_STYLE_STARTERS=Object.freeze({
 natural:Object.freeze({label:'写真を生かす',text:'元写真の空気感と人物の表情を大切に。色は自然なまま、読みやすい短い文字を控えめに入れる。'}),
 editorial:Object.freeze({label:'余白を生かす',text:'静かな誌面のように、写真と見出しの間に余白を作る。装飾と色数を抑え、落ち着いた字体を使う。'}),
 message:Object.freeze({label:'見どころを強調',text:'動画の見どころが一目で伝わる短い見出しに。いちばん伝えたい言葉を大きさとアクセント色で強調する。'})
});
// Legacy experimental seeds retained for import compatibility. From generation
// 0.8.0 these are not sent: the server uses its versioned reference pattern bank.
export const COMPLETE_PATTERN_SEEDS=Object.freeze([
 {id:'quiet_caption',typography:'Upright humanist sans-serif, medium weight and open counters.',layout:'A compact edge caption using an existing quiet area; keep the scene dominant.',context:'Quiet travel or everyday life.'},
 {id:'editorial_open',typography:'Sturdy editorial serif or Japanese Mincho, regular to semibold.',layout:'An asymmetrical short headline in open space, with restrained hierarchy.',context:'Refined lifestyle or thoughtful stories.'},
 {id:'airy_diary',typography:'Open, softly rounded sans-serif, medium weight; no childish bubble lettering.',layout:'A light compact text block in a corner or edge with safe margins.',context:'Friendly, bright daily-life footage.'},
 {id:'cinematic_title',typography:'Upright cinematic serif or restrained sans-serif, with readable spacing and sturdy strokes.',layout:'A single line or short two-line title in existing negative space.',context:'Atmospheric personal stories; no invented dramatic events.'},
 {id:'clear_teaching',typography:'Typeset semibold Japanese Gothic or sans-serif, open counters and consistent stroke widths; one heavier key phrase.',layout:'One short hierarchical block in clear space beside the subject, with a smaller lead-in only if it is needed for meaning; no fabricated number badges.',context:'Explanations and practical tutorials with a specific supported takeaway.'},
 {id:'bold_contrast',typography:'Typeset upright bold Gothic or condensed sans-serif, straight baselines and crisp solid strokes; no distressed brush texture.',layout:'An upper heading may flank the existing subject when both upper corners are clear; otherwise use one compact side block. Do not move the subject to manufacture a split heading.',context:'Direct, energetic topics; create impact with a key phrase rather than stickers.'},
 {id:'understated_minimal',typography:'Clean geometric sans-serif, regular to medium weight; do not use tiny or hairline text.',layout:'One compact offset headline using the photo as the main visual.',context:'Simple, contemporary, uncluttered presentation.'},
 {id:'warm_classic',typography:'Readable upright slab serif or softly shaped Gothic with solid strokes.',layout:'A short heading near a naturally quiet edge with warm neutral lettering.',context:'Warm, nostalgic tone without repainting the photograph.'},
 {id:'relaxed_handwritten',typography:'Readable relaxed hand-lettering with open counters, sturdy strokes and moderate natural irregularity. Keep it personal rather than exaggerated comic or aggressive brush lettering.',layout:'A short two-line heading in existing open space beside the actual subject. Let the available space determine the side; avoid faces and hands, and use at most one modest underline only if it supports the mood.',context:'Use only when a personal diary or relaxed travel atmosphere actually calls for hand-lettering. Calmness alone does not require script, and it must not turn a Japanese story into a one-word English topic label.'}
].map(x=>Object.freeze({...x,status:'experimental'})));
export const COMPLETE_DESIGNS=Object.freeze({
 photo_focus:Object.freeze({
  label:'写真を主役にする',fontLabel:'直立したすっきりしたサンセリフ',layoutLabel:'写真全面＋上か脇の短い見出し',fontClass:'design-sans',layoutClass:'design-inset-top',
  typography:'Use upright humanist sans-serif lettering with straight baselines, open counters and medium weight, similar to Helvetica or Arial. Use Japanese Gothic letterforms for Japanese text. No italics, rounded bubble letters, comic lettering, brush strokes, exaggerated outlines or extruded 3D letters.',
  placement:'FULL-SCENE / COMPACT HEADLINE: keep the attached photographic scene full-bleed. Use a compact headline in clear space above or beside the subject, with about 5% inset from the frame edges. Keep the photo dominant. Use only a subtle local dark gradient behind the words when needed; no separate portrait cut-out or large side panel.',
  treatment:'Keep the existing environmental context, perspective and natural photographic colors. Only crop or scale the whole photograph; do not isolate or relocate the person.'
 }),
 editorial:Object.freeze({
  label:'落ち着いた誌面風',fontLabel:'誌面風のセリフ／明朝',layoutLabel:'上部の見出し＋大きな写真',fontClass:'design-serif',layoutClass:'design-top',
  typography:'Use upright editorial serif lettering with visible serifs, moderate stroke contrast and regular or semibold weight, similar to Georgia. Use Japanese Mincho letterforms for Japanese text. Keep sturdy readable strokes; no italic, script, comic lettering, brush strokes, heavy outlines or extruded 3D letters.',
  placement:'EDITORIAL / TOP HEADLINE: place the headline in a compact upper strip, at most one quarter of the frame height, with about 5% edge insets. Keep the photograph dominant across the remaining frame, keeping the subject visible. Use a restrained off-white strip only if the upper photo has no unobstructed space. No lower caption, giant side billboard or cut-out portrait.',
  treatment:'Use a quiet editorial hierarchy and one compact text block. Preserve the actual photograph, pose and environment; do not replace the scene with a magazine collage.'
 }),
 impact:Object.freeze({
  label:'文字を大きく見せる',fontLabel:'直立した細長い太字サンセリフ',layoutLabel:'横の大きな見出し＋写真',fontClass:'design-condensed',layoutClass:'design-side',
  typography:'Use upright condensed sans-serif lettering with narrow straight-sided glyphs, a flat baseline and bold weight. Use condensed Japanese Gothic letterforms for Japanese text. Keep the letterforms visibly narrower and heavier than a regular humanist sans-serif. No italics, bubble letters, comic lettering, brush strokes or extruded 3D letters.',
  placement:'SIDE HEADLINE / TYPOGRAPHIC HIERARCHY: use a large stacked headline in unobstructed space on the left or right, opposite the actual subject in the photograph. Choose the side from the photograph instead of always moving the person right. Keep text within roughly 40% of the width and about 5% edge insets. Keep the photograph full-bleed; no top strip or lower caption, and no giant empty text panel.',
  treatment:'Create impact through type scale and narrow letterforms, not saturated colors, stickers or a relocated portrait. For quiet lifestyle content, keep the scene and palette calm even with a large headline.'
 })
});

const placements=Object.freeze({
 text_left:{label:'文字を左・主役を右',prompt:'Create a left-headline composition: place the headline in the left-side space and keep the existing subject visible toward the right through whole-photo cropping only.'},
 text_right:{label:'文字を右・主役を左',prompt:'Create a right-headline composition: place the headline in the right-side space and keep the existing subject visible toward the left through whole-photo cropping only.'},
 text_top:{label:'見出しを上・主役を大きく',prompt:'Create a top-headline composition: place the headline across the upper space while keeping the existing photographic subject visible below.'}
});
export function completeDesignInstructions(design='auto',composition='auto',{revision=false}={}){
 if(design==='recompose'){
  if(composition!=='auto'&&!placements[composition])throw new Error('Unknown complete design or composition.');
  const zone={text_left:'Put the headline on the left and arrange the source subject on the right.',text_right:'Put the headline on the right and arrange the source subject on the left.',text_top:'Put the headline above the source subject.'}[composition];
  return [
   revision?'MATERIAL REVISION: the original photograph remains the sole source for photographic material. Apply the requested change to the previous thumbnail without rebuilding its composition unless requested.':'MATERIAL RECOMPOSITION: use the attached photograph as the sole photographic source. Build a new thumbnail composition from its existing people, objects and scene portions rather than merely placing text over the full photograph.',
   revision?'REVISION SCOPE: preserve the previous design\'s existing material arrangement unless the current revision explicitly requests changing it. Do not force a new cutout or a new composition for a typography-only revision. Recover source appearance from the original photograph.':'REQUIRED SPATIAL EDIT: isolate at least one existing person, coherent group of people or useful object from its original background, then change its position or size relative to the backdrop. A whole-photo crop, color change or text overlay alone does not satisfy this request. Do not silently fall back to the unchanged full scene with a headline.',
   revision?'Keep the previous arrangement and its subject scale unless changing them is part of the current revision. Show each source person once.':'Choose one coherent material arrangement: a source-person or group cutout over a source-scene crop, a source-person cutout beside a useful source-object detail, or a source-person/group cutout against a restrained neutral graphic background. Plan the subject silhouette and background separately before placing the words. Use only arrangements supported by visible source material; do not force every element into a collage. Show each person once, including in any background crop. If the source has no useful separate object, use its person or group rather than inventing a prop.',
   'LAYOUT: '+(zone?zone+' This explicit placement replaces other headline zones; do not add another caption.':'Choose subject scale, placement and one headline zone together from the video meaning and desired atmosphere. Do not always use the same side-headline layout.'),
   'TYPOGRAPHY: choose one readable typeset Gothic/sans-serif, serif/Mincho or restrained personal lettering family that suits the actual message and atmosphere. Give the supported reason to watch a clear hierarchy. Do not default to huge white-and-yellow Gothic, aggressive brush texture, sticker outlines or unnecessary arrows.',
   'PHOTOGRAPH: cut out, crop, scale and reposition only material already visible in the original photograph. Preserve each person\'s identity, expression, pose, hair, natural skin and clothing, and the shapes of source objects. Keep edges and lighting coherent. Use source scenery or a neutral graphic backdrop, never an invented location, activity, replacement person or before/after event. Keep faces and important material clear of the words.',
   'Output one coherent finished thumbnail, not a contact sheet or multiple alternatives. These are image-editing directions, not a guarantee of pixel-identical cutouts or a report of actual selected regions.',
   ...(revision?[]:['BEFORE OUTPUT: check that a source subject or object is visibly isolated and placed at a different position or size relative to the backdrop; faces, pose, clothes and source-object shapes must still match the original. If only typography, global cropping or color changed, revise the material arrangement within this same image edit before returning. Do not print this checklist or claim a successful cutout in text.'])
  ].join('\n');
 }
 const recipe=COMPLETE_DESIGNS[design];
 if(design!=='auto'&&!recipe||composition!=='auto'&&!placements[composition])throw new Error('Unknown complete design or composition.');
 const override=placements[composition];
 const describe=(id,value)=>[
  `DESIGN RECIPE: ${id}`,
  `TYPOGRAPHY: ${value.typography}`,
  `LAYOUT: ${override?`${override.prompt} This explicit placement replaces the recipe's default headline zone. Do not also add a top strip or bottom caption.`:revision?'Keep the previous headline zone unless the revision asks to change it.':value.placement}`,
  `PHOTOGRAPH: ${value.treatment}`
 ].join('\n');
 return recipe?describe(design,recipe):[
  'AUTO ART DIRECTION: inspect the attached photograph and video context, then choose a composition suited to this actual image. The user has not selected a design recipe.',
  'PHOTO: identify the actual subject, faces, hands and important objects, their occupied areas, and unobstructed low-detail space. Keep the photographed scene and subject positions intact. Do not create empty space by relocating a person or inventing a background.',
  'CONTEXT: match the typography and visual hierarchy to the topic and mood in the video title and brief. Quiet everyday or travel footage needs restrained lettering; a tutorial may need stronger hierarchy. Do not assume every video needs dramatic advertising.',
  `LAYOUT: ${override?`${override.prompt} This explicit placement is a user constraint; choose type size and line breaks to fit that zone without covering faces or key objects.`:revision?'Keep the previous headline zone unless the revision asks to change it.':'Consider upper, left and right headline zones. Choose the zone that best preserves the subject and scene while keeping the words legible. Fit text size, line breaks, alignment and safe margins to the available space.'}`,
  'TYPOGRAPHY: choose one coherent font style and weight to suit the context, headline length and photographic space. Readable sans-serif, serif/Mincho or condensed bold are examples, not a closed list of three templates. Do not select a layout by a preset rotation or merely recolor the same poster.',
  'TYPESETTING BASELINE: construct the chosen letterform family faithfully, with open counters and sturdy readable strokes. Gothic uses consistent typeset strokes; serif/Mincho uses visible serifs and moderate stroke contrast; personal hand-lettering must stay readable. Do not flatten all families into bold Gothic or choose decorative script solely because the content is calm. Font descriptions are visual directions, not a font-file guarantee. Avoid brush distress, swollen glyphs, extreme skew, 3D extrusion and layered sticker outlines.',
  'HIERARCHY: use one meaningful headline with a clear reading order. Depending on its chosen family it may be one equally weighted line, a compact two-line block, or a main phrase with a quieter necessary lead-in. Use size, weight and spacing coherently rather than always the same two-tier poster. Keep enough type size to read; quiet does not mean vague or tiny. White, dark or warm neutral lettering and an optional restrained accent are available. Neither a yellow key phrase nor a second text color is mandatory. Add a thin edge or soft short shadow only where local contrast requires it.',
  'READABILITY: use the least intrusive local treatment needed. Prefer clear existing space and readable letterforms. Avoid a broad cloudy blur, heavy glow or dark halo around the headline. Do not darken or blur the whole photograph or add a large empty panel.',
  'Make these choices within this single image edit. Output only the finished thumbnail, without layout labels, explanations or invented comparison panels.'
 ].join('\n');
}
export function completeDesignSummary(design='auto',composition='auto'){
 if(design==='recompose')return `初回の再構成では、写真内の人物・小物などを少なくとも1つ切り抜き、背景に対する位置か大きさを変えるよう指示します。${placements[composition]?`配置の希望：${placements[composition].label}。`:'配置と字体はAIに任せています。'}AIによる画像編集なので描き直しが起きる場合があります。切り抜きの画素保持は保証されず、実行されたかと人物・素材の自然さを完成画像で確認します。`;
 const recipe=COMPLETE_DESIGNS[design],override=placements[composition];
 return recipe?`${recipe.fontLabel}。配置の希望：${override?.label??recipe.layoutLabel}。${override?'構図を固定しています。配置も変える場合は「写真と内容に合わせてAIが決める」を選んでください。':''}`:
  `写真の主役・文字を置ける余白と動画の内容から、AIが字体・文字サイズ・配置を決めます。${override?'構図を固定しているため、見出しの位置はこの指定を優先します。':'配置もAIに任せています。'}実際の字体・位置・選択理由は未取得で、完成画像で確認します。`;
}
