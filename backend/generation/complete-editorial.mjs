import {COMPLETE_MOOD_EXAMPLES,COMPLETE_STYLE_STARTERS} from '../../shared/complete-designs.mjs';

const stylePresets=new Set([...COMPLETE_MOOD_EXAMPLES,...Object.values(COMPLETE_STYLE_STARTERS)].map(({text})=>text));

function languageInstructions({title,brief,visualIntent,revision}){
 const style=(visualIntent??'').trim();
 // A built-in style can be written in a different language from the user's request.
 const fields=[...(stylePresets.has(style)?[]:[['visualIntent',style]]),['brief',brief],['title',title]];
 const source=fields.find(([,text])=>/\p{L}/u.test(text??''));
 const letters=source?.[1].match(/\p{L}/gu)??[];
 const latin=letters.length>0&&letters.every(letter=>/\p{Script=Latin}/u.test(letter));
 return [
  'HEADLINE LANGUAGE AND SCRIPT: An explicit request for the headline language in the current request takes priority. Otherwise match the language and writing system of the current user-written request. Never infer it from the editor interface, reference thumbnails or observations, past feedback, built-in atmosphere presets, or these instructions.',
  ...(revision?['REVISION LANGUAGE: preserve the previous headline language for a style-only edit. Change language only when the current request explicitly asks for it or supplies new wording to use.']:[]),
  source?`Read the ${source[0]} field first for the language of the request. If it is only a name, a short style label, or has no clear language, use the other user-written context. In mixed input use the prose of the request rather than embedded brand names or isolated words.`:'Use the language of meaningful user-written context. If no language is identifiable, keep the supplied names or numbers without inventing a translation.',
  ...(stylePresets.has(style)?['The visualIntent field contains a built-in style preset. Use it for appearance only.']:[]),
  ...(latin?['The primary request field uses Latin letters. For a headline in a Latin-alphabet language, use its ordinary letterforms, spacing, punctuation and diacritics. Do not translate it to Japanese or insert kana or kanji.']:[]),
  'Adapt the requested type family to the chosen writing system. Japanese Gothic and Mincho are styles for Japanese headlines only. Do not imitate Japanese glyphs or add bilingual copy unless requested. Before returning the image, check that every new headline word reads naturally in the requested language.'
 ].join('\n');
}

export function headlineInstructions(input){
 if(input.headlineMode!=='auto')return 'Render exactly the supplied headline, preserving its language, script, spelling and accents, with natural line breaks and strong hierarchy. Use typography native to the supplied characters. Do not rewrite, translate or add a hook to manual copy. The headline is the only text to render.';
 return [
  languageInstructions(input),
  'Choose one short thumbnail headline from the video title and optional brief, then render it. HEADLINE EDITING: communicate one reason to watch: a specific action, discovery, difficulty, stated outcome or atmosphere of this video. Preserve the most distinctive supported detail when shortening. A generic topic label, place, drink or activity name alone is insufficient when it loses that detail.',
  'Keep the wording concise and natural for its language. Preserve the meaning and distinctive detail without imposing another language\'s word count or spacing.',
  'Ground every factual part of the headline in the current title or brief; do not invent results, numbers, claims, quotes, before/after events or a causal link. If the brief and title conflict, use only their compatible facts. The photograph informs placement and mood, not evidence of unmentioned events. A simple diary title can remain a clear diary headline; do not force suspense or exaggeration.',
  'DISTINCTIVE FACTS: identify the detail that makes this video different before shortening it. Retain a named shop, destination, product or person when that identity is central to the subject; do not replace it with a generic category. Do not copy incidental channel names, tags or every proper noun. Preserve central numbers together with their units, qualifiers and ranges exactly: a time range is not an exact result. Give the central supported detail visual emphasis rather than highlighting an unimportant lead-in.',
  'Use one main phrase with one key phrase emphasized by size or weight. A short lead-in may share the same headline block only when needed to explain it. Do not copy the whole title, add a second slogan, channel name or tiny summary line. The chosen headline is the only text to render.',
  'ARTIFICIAL EDITING EXAMPLES: apply the editing relationship only. If an ordinary walk turns into a discovery, lead with the discovery. If a first workshop reveals a surprisingly difficult step, lead with that step. For a quiet day in the rain, the actual unhurried experience can be the appeal. For a day spent eating at one named restaurant, keep the restaurant and the all-day premise. For a runner identified by a time range, keep the range and its units rather than inventing a finish time. Never render these example details unless they are supported by the current input.',
  'Before rendering, check that the chosen words still convey this video\'s distinctive appeal, retain its central named identity or number where relevant, are supported by its input and suit its requested atmosphere. If shortening removed that information, restore it instead of adding decoration or making up a stronger claim.'
 ].join('\n');
}
