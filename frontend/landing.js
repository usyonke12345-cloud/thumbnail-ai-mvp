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
function selectExample(selected,{focus=false}={}){
  for(const tab of tabs){
    const active=tab===selected;
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex=active?0:-1;
    const panel=document.getElementById(tab.getAttribute('aria-controls'));
    if(panel)panel.hidden=!active;
  }
  if(focus)selected.focus();
}
for(const tab of tabs){
  tab.addEventListener('click',()=>selectExample(tab));
  tab.addEventListener('keydown',event=>{
    const index=tabs.indexOf(tab);
    const next=event.key==='ArrowRight'?(index+1)%tabs.length:event.key==='ArrowLeft'?(index+tabs.length-1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:null;
    if(next===null)return;
    event.preventDefault();selectExample(tabs[next],{focus:true});
  });
}
