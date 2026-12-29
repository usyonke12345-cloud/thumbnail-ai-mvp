import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomInt} from 'node:crypto';
import {generateComplete,validateComplete} from '../backend/generation/complete.mjs';
import {createOpenAIBackgroundProvider} from '../backend/generation/openai.mjs';
import {createQualityReviewer} from '../backend/generation/quality-review.mjs';

const [flag,inputPath,outputDir,baselinePath]=process.argv.slice(2);
const apiKey=process.env.OPENAI_API_KEY?.trim();
if(flag!=='--run-paid'||!inputPath||!outputDir||!apiKey){
 console.error('Usage: node scripts/compare-thumbnail-quality.mjs --run-paid INPUT.json OUTPUT_DIR [existing-baseline.png] (set OPENAI_API_KEY)');
 process.exit(1);
}
const input=JSON.parse(await readFile(inputPath,'utf8'));
validateComplete(input);
const existingBaseline=baselinePath?await readFile(baselinePath):null;
await mkdir(outputDir);
const methods=randomInt(2)?['baseline','improved']:['improved','baseline'];
const reviewer=createQualityReviewer({apiKey,timeoutMs:12000});
const rows=[];
for(const [index,method] of methods.entries()){
 const label=index===0?'X':'Y';
 if(method==='baseline'&&existingBaseline){
  await writeFile(join(outputDir,label+'.png'),existingBaseline);
  rows.push({label,method,reused:true,imageCalls:0});
  continue;
 }
 const env={OPENAI_API_KEY:apiKey,OPENAI_IMAGE_ENABLED:'true',OPENAI_MAX_CALLS:method==='baseline'?'1':'2',OPENAI_TIMEOUT_MS:'100000'};
 const generate=createOpenAIBackgroundProvider({env,fetchImpl:(url,options)=>fetch(url,{...options,redirect:'error'})});
 const row={label,method};
 const started=performance.now();
 let result;
 try{
  result=await generateComplete(input,{generate,...(method==='improved'?{quality:{reviewer,onAudit:audit=>{row.audit=audit;}}}:{})});
 }catch(error){
  row.error=error.code??'GENERATION_FAILED';
 }
 row.elapsedMs=Math.round(performance.now()-started);
 row.imageCalls=generate.getStatus().calls;
 if(result){
  row.version=result.generation_version;
  await writeFile(join(outputDir,label+'.png'),Buffer.from(result.imageDataUrl.slice(22),'base64'));
 }
 rows.push(row);
}
await writeFile(join(outputDir,'private-methods.json'),JSON.stringify(rows,null,2));
await writeFile(join(outputDir,'source.png'),Buffer.from(input.imageDataUrl.slice(22),'base64'));
for(const [i,url] of (input.additionalImageDataUrls??[]).entries()){
 await writeFile(join(outputDir,`source-${i+2}.png`),Buffer.from(url.slice(22),'base64'));
}
console.log('Share X.png, Y.png and source photos for review. Keep private-methods.json separate.');
if(rows.some(row=>row.error))process.exitCode=1;
