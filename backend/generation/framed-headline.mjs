import {Resvg} from '@resvg/resvg-js';
import {outline} from './font.mjs';

const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const noLineStart=/^[、。！？）」』】,.!?)]/u;

function wrap(text,size,maxWidth){
 const graphemes=Array.from(segmenter.segment(text),part=>part.segment);
 if(graphemes.some(char=>outline(char,size,0,0,'#fff').bounds===null))return null;
 const lines=[];
 let line='';
 for(const char of graphemes){
  if(line&&outline(line+char,size,0,0,'#fff').bounds.width>maxWidth&&!noLineStart.test(char)){
   const breakAt=line.lastIndexOf(' ');
   if(breakAt>0){
    lines.push(line.slice(0,breakAt));
    line=line.slice(breakAt+1);
   }else{
    lines.push(line.trim());
    line='';
   }
  }
  if(line||char!==' ')line+=char;
 }
 if(line.trim())lines.push(line.trim());
 return lines;
}

export function renderFramedHeadline(copy,text,typography,{overlay=false}={}){
 const headline=text?.replace(/\s+/gu,' ').trim();
 if(!headline)return null;
 const inset=20,maxWidth=copy.width-2*inset;
 const phraseLines=headline.split(/(?<=[、。！？.!?])\s*/u).filter(Boolean);
 const endSize=32;
 const usePhrases=phraseLines.length>=2&&phraseLines.length<=3&&phraseLines.every(line=>{
  const bounds=outline(line,endSize,0,0,'#fff').bounds;
  return bounds!==null&&bounds.width<=maxWidth;
 });
 for(let size=overlay?96:typography==='quiet_caption'?64:76;size>=endSize;size-=4){
  const lines=usePhrases?phraseLines:wrap(headline,size,maxWidth);
  if(lines===null)return null;
  if(lines.length>4||lines.length*size*1.2>copy.height-2*inset)continue;
  const shapes=lines.map((line,index)=>outline(line,size,0,0,typography==='accent_phrase'&&index===lines.length-1?'#c9e5d8':'#f5f3ea',overlay?{color:'#18232c',width:3}:null));
  if(shapes.some(shape=>!shape.bounds||shape.bounds.width>maxWidth))continue;
  const lineHeight=size*1.2;
  const top=copy.y+(copy.height-shapes.length*lineHeight)/2;
  const svg=shapes.map(({svg,bounds},index)=>
   `<g transform="translate(${copy.x+inset-bounds.x} ${top+index*lineHeight-bounds.topY})">${svg}</g>`
  ).join('');
  const matte=overlay?'':'<rect width="1536" height="864" fill="#131d23"/>';
  const renderer=new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1536" height="864">${matte}${svg}</svg>`,{font:{loadSystemFonts:false}});
  return 'data:image/png;base64,'+renderer.render().asPng().toString('base64');
 }
 return null;
}
