import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {COMPLETE_STYLE_STARTERS} from '../shared/complete-designs.mjs';
const source=(await readFile(new URL('../frontend/editor-shell.js',import.meta.url),'utf8')).replace("import {COMPLETE_STYLE_STARTERS} from '../shared/complete-designs.mjs';",'');

function app(){
 class Node{
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.parentElement=null;this.hidden=false;this.open=false;this.textContent='';this.events={};}
  get childElementCount(){return this.children.length;}
  append(...nodes){for(const node of nodes){if(node.parentElement)node.parentElement.children=node.parentElement.children.filter(x=>x!==node);node.parentElement=this;this.children.push(node);}}
  replaceChildren(...nodes){for(const node of this.children)node.parentElement=null;this.children=[];this.append(...nodes);}
  addEventListener(type,fn){this.events[type]=fn;}
  scrollIntoView(){this.scrolled=true;}
 }
 const nodes={};for(const id of ['editor-workspace','editor-settings','editor-settings-label','editor-active-settings','result-empty','attempt-export-actions','export-generation-attempts','ai-result','ai-three-results','ai-headline-mode','ai-design','ai-composition','layout','validation-a','ai-advanced-headline','ai-advanced-design','generation-feedback','manual-editor-options','ai-consent','headline','photo-input-status','editor-status'])nodes['#'+id]=new Node();
 for(const id of ['editor-settings','ai-advanced-headline','ai-advanced-design','manual-editor-options'])nodes['#'+id].tagName='DETAILS';
 nodes['#editor-workspace'].disabled=true;nodes['#ai-consent'].checked=true;nodes['#headline'].value='保存されていた見出し';
 nodes['#ai-headline-mode'].value='auto';nodes['#ai-design'].value=nodes['#ai-composition'].value='auto';nodes['#layout'].value='single';nodes['#editor-active-settings'].hidden=true;
 nodes['#generation-feedback input[type="checkbox"]']=Object.assign(new Node('input'),{checked:false});nodes['#validation-a pre']=new Node('pre');
 const diagnostics=new Node('details'),validation=new Node('details'),generation=new Node();
 diagnostics.append(validation,nodes['#manual-editor-options']);validation.append(nodes['#validation-a']);
 nodes['#editor-settings'].append(nodes['#ai-advanced-headline'],nodes['#ai-advanced-design'],nodes['#generation-feedback']);
 generation.append(nodes['#export-generation-attempts']);let externalCalls=0;
 const scope={document:{querySelector:key=>nodes[key]??null,createElement:tag=>new Node(tag)},MutationObserver:class{constructor(callback){this.callback=callback;}observe(){}},fetch(){externalCalls++;throw Error('The view must not request anything');},localStorage:{getItem(){throw Error('The view must not read stored records');},setItem(){throw Error('The view must not write stored records');}}};
 runInNewContext(source,Object.assign(scope,{COMPLETE_STYLE_STARTERS}));
 return {nodes,diagnostics,validation,refresh:()=>scope.refreshEditorShell(),node:tag=>new Node(tag),externalCalls:()=>externalCalls};
}

test('compact editor reveals restored fixed/manual states without changing saved inputs, consent or draft locking',()=>{
 const a=app(),n=a.nodes;
 assert.equal(n['#export-generation-attempts'].parentElement,n['#attempt-export-actions']);assert.equal(n['#editor-active-settings'].hidden,true);
 n['#ai-headline-mode'].value='manual';n['#generation-feedback input[type="checkbox"]'].checked=true;
 n['#validation-a pre'].textContent='固定ID：validation-a-'+'a'.repeat(64);a.refresh();
 assert.equal(n['#editor-settings'].open,true);assert.equal(a.diagnostics.open,true);assert.equal(a.validation.open,true);
 assert.equal(n['#editor-active-settings'].hidden,false);assert.equal(n['#editor-active-settings'].children.length,3);
 assert.equal(n['#headline'].value,'保存されていた見出し');assert.equal(n['#ai-consent'].checked,true);assert.equal(n['#editor-workspace'].disabled,true);
 assert.ok(n['#validation-a pre'].textContent.endsWith('a'.repeat(64)));
 n['#editor-settings'].open=false;a.diagnostics.open=false;a.validation.open=false;a.refresh();
 assert.equal(n['#editor-settings'].open,false);assert.equal(a.diagnostics.open,false);
 const fixed=n['#editor-active-settings'].children.find(x=>x.textContent.includes('固定中'));fixed.events.click();
 assert.equal(a.diagnostics.open,true);assert.equal(a.validation.open,true);assert.equal(n['#validation-a'].scrolled,true);assert.equal(a.externalCalls(),0);
});

test('compact result presentation preserves previous-image notices and exposes nondefault layout without generating',()=>{
 const a=app(),n=a.nodes;assert.equal(n['#result-empty'].hidden,false);
 const notice=a.node('p'),image=a.node('img');notice.textContent='以前の画像です。今回の成功は未確認です。';image.src='synthetic-previous-image';n['#ai-result'].append(notice,image);a.refresh();
 assert.equal(n['#result-empty'].hidden,true);assert.equal(notice.textContent,'以前の画像です。今回の成功は未確認です。');assert.equal(image.src,'synthetic-previous-image');
 n['#ai-result'].replaceChildren();n['#ai-three-results'].append(a.node('article'));a.refresh();assert.equal(n['#result-empty'].hidden,true);
 n['#ai-three-results'].replaceChildren();n['#layout'].value='portrait';a.refresh();assert.equal(n['#result-empty'].hidden,false);
 const layout=n['#editor-active-settings'].children.find(x=>x.textContent.includes('無料編集'));layout.events.click();
 assert.equal(n['#manual-editor-options'].open,true);assert.equal(a.diagnostics.open,true);assert.equal(n['#layout'].value,'portrait');assert.equal(n['#ai-consent'].checked,true);assert.equal(a.externalCalls(),0);
});

test('main photo errors stay visible next to upload controls when the legacy editor is collapsed',()=>{
 const a=app(),n=a.nodes;assert.equal(n['#photo-input-status'].hidden,true);
 n['#editor-status'].textContent='写真を読み込めません：PNG・JPEG・WebPの20MB以内の写真を選んでください。前の写真は保持しています。';a.refresh();
 assert.equal(n['#photo-input-status'].hidden,false);assert.equal(n['#photo-input-status'].textContent,n['#editor-status'].textContent);assert.equal(n['#manual-editor-options'].open,false);
 n['#editor-status'].textContent='写真から配置3案を作りました。';a.refresh();assert.equal(n['#photo-input-status'].hidden,true);assert.equal(n['#ai-consent'].checked,true);assert.equal(a.externalCalls(),0);
});
