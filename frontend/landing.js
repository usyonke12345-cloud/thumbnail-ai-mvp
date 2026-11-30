// Presentation only. No file uploads or generation requests originate here.
// Language storage is isolated from editor drafts, photos and paid consent.
const languageKey='thumbnail-landing-language';
const currentLanguage=document.documentElement.lang==='en'?'en':'ja';
const pageUrl=new URL(window.location.href);
const supported=value=>value==='ja'||value==='en';
const requestedLanguage=pageUrl.searchParams.get('lang');
let savedLanguage=null;
try{savedLanguage=window.localStorage.getItem(languageKey);}catch{}
const chosenLanguage=supported(requestedLanguage)?requestedLanguage:pageUrl.pathname==='/'&&supported(savedLanguage)?savedLanguage:currentLanguage;
try{window.localStorage.setItem(languageKey,chosenLanguage);}catch{}
if(chosenLanguage!==currentLanguage){
  pageUrl.pathname=chosenLanguage==='en'?'/en':'/';
  pageUrl.searchParams.delete('lang');
  window.location.replace(pageUrl.href);
}
const tabs=[...document.querySelectorAll('[data-example]')];
const source=document.getElementById('example-source');
const toggleSource=document.getElementById('toggle-source');
const tryExample=document.getElementById('try-example');
let selected=tabs.find(tab=>tab.getAttribute('aria-selected')==='true');
let sourceVisible=false;

function updateExample(){
  for(const tab of tabs){
    const active=tab===selected;
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex=active?0:-1;
    const panel=document.getElementById(tab.getAttribute('aria-controls'));
    if(panel)panel.hidden=!active||sourceVisible;
  }
  if(source)source.hidden=!sourceVisible;
  if(toggleSource)toggleSource.setAttribute('aria-pressed',String(sourceVisible));
  if(tryExample&&selected)tryExample.href='/editor?style='+encodeURIComponent(selected.dataset.example);
}

function selectExample(tab,{focus=false}={}){
  selected=tab;
  sourceVisible=false;
  updateExample();
  if(focus)tab.focus();
}
if(toggleSource&&source){
  toggleSource.hidden=false;
  toggleSource.addEventListener('click',()=>{sourceVisible=!sourceVisible;updateExample();});
}
if(tryExample&&selected){
  tryExample.hidden=false;
  tryExample.addEventListener('click',()=>{
    try{window.sessionStorage.setItem('samune-starter-style',selected.dataset.example);}catch{}
  });
}
updateExample();
for(const tab of tabs){
  tab.addEventListener('click',()=>selectExample(tab));
  tab.addEventListener('keydown',event=>{
    const index=tabs.indexOf(tab);
    const next=event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:null;
    if(next===null)return;
    event.preventDefault();selectExample(tabs[next],{focus:true});
  });
}
