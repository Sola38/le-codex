import english from "../lang/ui-en.js";
export const LANGUAGES=Object.freeze([{value:"fr",label:"Français"},{value:"en",label:"English"}]);
const catalogues=Object.freeze({fr:Object.freeze({}),en:english});
export function normalizeLanguage(value){return LANGUAGES.some(x=>x.value===value)?value:"fr"}
export function languageKey(world,user){return "le-codex-language-v1-"+String(world||"world")+"-"+String(user||"user")}
export function readLanguage(storage,world,user){try{return normalizeLanguage(storage.getItem(languageKey(world,user)))}catch{return "fr"}}
export function writeLanguage(storage,world,user,lang){try{const key=languageKey(world,user);storage.setItem(key,normalizeLanguage(lang));return storage.getItem(key)===normalizeLanguage(lang)}catch{return false}}
const escapeText=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const escapeAttribute=s=>escapeText(s).replace(/"/g,"&quot;").replace(/'/g,"&#39;");
export function createTranslator(language){
 const lang=normalizeLanguage(language),dict=catalogues[lang];
 function t(value){
  if(typeof value!=="string"||lang==="fr")return value;
  const key=value.trim().replace(/\s+/g," ");
  if(!Object.hasOwn(dict,key))return value;
  return value.replace(/^\s*[\s\S]*?\s*$/,()=>value.slice(0,value.length-value.trimStart().length)+dict[key]+value.slice(value.trimEnd().length));
 }
 // Only static, developer-authored markup fragments are passed here. Dynamic values
 // (campaign text, labels, titles, native fields) are never searched or translated.
 function markup(staticFragment){
  if(lang==="fr")return staticFragment;
  return staticFragment.replace(/\b(title|aria-label|placeholder)="([^"]+)"/g,(match,attr,value)=>{
   const translated=t(value);return translated===value?match:attr+'="'+escapeAttribute(translated)+'"';
  }).replace(/>([^<>]+)(?=<|$)/g,(match,value)=>{
   const translated=t(value);return translated===value?match:">"+escapeText(translated);
  });
 }
 function template(strings,...values){return strings.reduce((out,part,i)=>out+markup(part)+(i<values.length?String(values[i]):""),"")}
 function category(row,defaults){const standard=defaults.find(c=>c[0]===row?.[0]);return standard&&row[1]===standard[1]?t(standard[1]):row?.[1]||""}
 return {lang,t,markup,template,category};
}
