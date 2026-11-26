// View organization only: never alters editor values, saved records, consent,
// generation settings or request payloads, and never contacts a provider.
const workspace=document.querySelector('#editor-workspace');
const settings=document.querySelector('#editor-settings');
const settingLabel=document.querySelector('#editor-settings-label');
const activeSettings=document.querySelector('#editor-active-settings');
const empty=document.querySelector('#result-empty');
let previousFrozen=false,previousManual=false,previousFlags='';

function reveal(node){
  if(!node)return;
  for(let parent=node.parentElement;parent;parent=parent.parentElement){
    if(parent.tagName==='DETAILS')parent.open=true;
  }
}
function refreshEditorShell(){
  const additionalCount=document.querySelector('#additional-materials-count');
  const additionalList=document.querySelector('#multi-photo-input>div');
  if(additionalCount){const text=additionalList?.childElementCount?`（${additionalList.childElementCount}枚）`:'';if(additionalCount.textContent!==text)additionalCount.textContent=text;}
  const photoStatus=document.querySelector('#photo-input-status');
  const editingMessage=document.querySelector('#editor-status')?.textContent??'';
  const photoError=editingMessage.startsWith('写真を読み込めません：')?editingMessage:'';
  if(photoStatus){
    if(photoStatus.textContent!==photoError)photoStatus.textContent=photoError;
    if(photoStatus.hidden!==!photoError)photoStatus.hidden=!photoError;
  }
  const exportButton=document.querySelector('#export-generation-attempts');
  const exportRoot=document.querySelector('#attempt-export-actions');
  if(exportButton&&exportRoot&&exportButton.parentElement!==exportRoot)exportRoot.append(exportButton);

  const hasResult=!!document.querySelector('#ai-result')?.childElementCount||!!document.querySelector('#ai-three-results')?.childElementCount;
  if(empty&&empty.hidden!==hasResult)empty.hidden=hasResult;

  const manual=document.querySelector('#ai-headline-mode')?.value==='manual';
  const design=document.querySelector('#ai-design')?.value;
  const composition=document.querySelector('#ai-composition')?.value;
  const feedback=!!document.querySelector('#generation-feedback input[type="checkbox"]')?.checked;
  const frozen=!!document.querySelector('#validation-a pre')?.textContent.includes('固定ID：validation-a-');
  const layout=document.querySelector('#layout');
  const otherLayout=!!layout&&layout.value!=='single';
  const flags=[];
  if(manual)flags.push(['見出しを指定中','#ai-advanced-headline']);
  if(design&&design!=='auto'||composition&&composition!=='auto')flags.push(['構成を指定中','#ai-advanced-design']);
  if(feedback)flags.push(['評価メモを使用中','#generation-feedback']);
  if(frozen)flags.push(['比較用に入力を固定中','#validation-a']);
  if(otherLayout)flags.push(['無料編集の構図を使用中','#manual-editor-options']);
  const flagKey=flags.map(row=>row[0]).join(' / ');
  if(activeSettings&&flagKey!==previousFlags){
    activeSettings.replaceChildren(...flags.map(([text,selector])=>{
      const button=document.createElement('button');button.type='button';button.textContent=text;
      button.addEventListener('click',()=>{const target=document.querySelector(selector);reveal(target);if(target?.tagName==='DETAILS')target.open=true;target?.scrollIntoView({block:'center'});});
      return button;
    }));previousFlags=flagKey;
  }
  if(activeSettings&&activeSettings.hidden!==(flags.length===0))activeSettings.hidden=flags.length===0;
  const custom=manual||!!(design&&design!=='auto')||!!(composition&&composition!=='auto')||feedback;
  if(settingLabel&&settingLabel.textContent!==(custom?'設定あり':''))settingLabel.textContent=custom?'設定あり':'';
  if(manual&&!previousManual){reveal(document.querySelector('#ai-advanced-headline'));if(settings)settings.open=true;}
  if(frozen&&!previousFrozen)reveal(document.querySelector('#validation-a'));
  previousManual=manual;previousFrozen=frozen;
}
workspace?.addEventListener('input',refreshEditorShell);
workspace?.addEventListener('change',refreshEditorShell);
if(workspace)new MutationObserver(refreshEditorShell).observe(workspace,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden']});
refreshEditorShell();
