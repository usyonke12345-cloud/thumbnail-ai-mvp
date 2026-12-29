import {crc32,deflateSync} from 'node:zlib';
import {decodePng} from '../scoring/png.mjs';

const width=1536,height=864;
const background=[19,29,35,255];
const signature=Buffer.from('89504e470d0a1a0a','hex');
const read=url=>decodePng(Buffer.from(url.slice(22),'base64'));

function chunk(type,data){
 const body=Buffer.concat([Buffer.from(type,'ascii'),data]);
 const result=Buffer.alloc(body.length+8);
 result.writeUInt32BE(data.length);
 body.copy(result,4);
 result.writeUInt32BE(crc32(body),result.length-4);
 return result;
}

function pngUrl(rgba){
 const header=Buffer.alloc(13);
 header.writeUInt32BE(width);
 header.writeUInt32BE(height,4);
 header[8]=8;
 header[9]=6;
 const stride=width*4;
 const scanlines=Buffer.alloc((stride+1)*height);
 for(let y=0;y<height;y++)rgba.copy(scanlines,y*(stride+1)+1,y*stride,(y+1)*stride);
 const png=Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(scanlines)),chunk('IEND',Buffer.alloc(0))]);
 return 'data:image/png;base64,'+png.toString('base64');
}

export function prepareSourceFrame(input,plan){
 if(input.revision||input.design!=='auto'||input.composition!=='auto'||input.additionalImageDataUrls?.length||
    !['scene_wide','editorial_inset','subject_close'].includes(plan.framing))return null;
 const source=read(input.imageDataUrl);
 const close=plan.framing==='subject_close';
 const rightCopy=['upper_right','right_middle'].includes(plan.textZone)||(close&&plan.textZone==='top_center'&&plan.cropAnchor==='left');
 const photo=close?{x:0,y:0,width,height}:{x:rightCopy?56:520,y:153,width:960,height:540};
 const copy=close?
  {x:rightCopy?width-752:56,y:plan.textZone.endsWith('_middle')?272:78,width:696,height:288}:
  {x:rightCopy?1092:76,y:132,width:368,height:556};
 const scale=close?0.86:1;
 const anchor={left:0,center:0.5,right:1}[plan.cropAnchor]??0.5;
 const photoPixels=Buffer.alloc(photo.width*photo.height*4);
 for(let y=0;y<photo.height;y++){
  const sy=Math.max(0,source.height*((1-scale)*0.34+scale*(y+0.5)/photo.height)-0.5);
  const y0=Math.floor(sy),y1=Math.min(y0+1,source.height-1),dy=sy-y0;
  for(let x=0;x<photo.width;x++){
   const sx=Math.max(0,source.width*((1-scale)*anchor+scale*(x+0.5)/photo.width)-0.5);
   const x0=Math.floor(sx),x1=Math.min(x0+1,source.width-1),dx=sx-x0;
   const tl=(y0*source.width+x0)*4,tr=(y0*source.width+x1)*4;
   const bl=(y1*source.width+x0)*4,br=(y1*source.width+x1)*4;
   const to=(y*photo.width+x)*4;
   const sample=(index,c)=>{
    const alpha=source.rgba[index+3]/255;
    return source.rgba[index+c]*alpha+background[c]*(1-alpha);
   };
   for(let c=0;c<3;c++){
    const top=sample(tl,c)*(1-dx)+sample(tr,c)*dx;
    const bottom=sample(bl,c)*(1-dx)+sample(br,c)*dx;
    photoPixels[to+c]=Math.round(top*(1-dy)+bottom*dy);
   }
   photoPixels[to+3]=255;
  }
 }
 const blank=()=>Buffer.alloc(width*height*4,Buffer.from(background));
 const place=(canvas,pixels,rect)=>{
  const rowBytes=rect.width*4;
  for(let y=0;y<rect.height;y++)pixels.copy(canvas,((rect.y+y)*width+rect.x)*4,y*rowBytes,(y+1)*rowBytes);
 };
 return {
  geometry:{photo,copy,mode:close?'crop':'fit'},
  finish(image){
   const generated=read(image);
   if(generated.width!==width||generated.height!==height)throw Error('Unexpected output dimensions');
   const pixels=Buffer.from(generated.rgba.buffer,generated.rgba.byteOffset,generated.rgba.byteLength);
   const canvas=close?Buffer.from(photoPixels):blank();
   for(let y=0;y<copy.height;y++){
    const start=((copy.y+y)*width+copy.x)*4;
    if(!close)pixels.copy(canvas,start,start,start+copy.width*4);
    else for(let i=start;i<start+copy.width*4;i+=4){
     const alpha=pixels[i+3]/255;
     if(alpha===0)continue;
     for(let c=0;c<3;c++)canvas[i+c]=Math.round(pixels[i+c]*alpha+canvas[i+c]*(1-alpha));
    }
   }
   if(!close)place(canvas,photoPixels,photo);
   return pngUrl(canvas);
  }
 };
}
