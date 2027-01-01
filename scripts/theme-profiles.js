/* Personal, portable named themes. No campaign or native document data. */
import {THEME_PALETTES,normalizeImmersion,normalizeStyleOverrides} from "./appearance.js";
import {archiveAppearance} from "./portability.js";
export const MAX_PROFILES=40,MAX_THEME_BYTES=32768,MAX_PROFILE_STORE_BYTES=512*1024;
const NAME_MAX=60;
const visualKeys=["theme","bg","fg","navbg","topbg","footerbg","highlight","font","titleFont","navFont","size","frame","slide","materialStrength","immersiveEffects","effectLevel","transitions","materialKind","ambienceKind"];
const byteLength=s=>new TextEncoder().encode(s).byteLength;
const isRecord=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const keyName=s=>s.normalize("NFKC").toLocaleLowerCase("fr");
export function themeProfileName(x){
 if(typeof x!=="string")throw Error("Saisis un nom de thème.");
 const name=x.trim().normalize("NFC");
 if(!name||name.length>NAME_MAX||/[\p{Cc}\p{Cf}]/u.test(name))throw Error("Nom de thème invalide (1 à 60 caractères, sans caractères de contrôle).");
 return name;
}
export function profileAppearance(p={}){
 const a=archiveAppearance(p),theme=a.theme||"paper",t=THEME_PALETTES[theme];
 return {theme,bg:a.bg||t[0],fg:a.fg||t[2],navbg:a.navbg||t[5],topbg:a.topbg||t[6],footerbg:a.footerbg||t[9],highlight:a.highlight||t[8],font:a.font||"Georgia",titleFont:a.titleFont||"Georgia",navFont:a.navFont||"Arial",size:a.size??17,frame:a.frame||"brush",slide:a.slide||"brush",...normalizeImmersion(a),...normalizeStyleOverrides(a)};
}
function strictProfile(p){
 if(!isRecord(p)||Object.keys(p).some(k=>!["name","appearance"].includes(k))||!isRecord(p.appearance))throw Error("Profil de thème invalide.");
 const name=themeProfileName(p.name),a=p.appearance, normalized=profileAppearance(a);
 // Only accepted visual keys; each must survive validation without coercion.
 if(Object.keys(a).length!==visualKeys.length||visualKeys.some(k=>!Object.hasOwn(a,k)||a[k]!==normalized[k])||Object.keys(a).some(k=>!visualKeys.includes(k)))throw Error("Paramètres du thème incomplets ou non autorisés.");
 return {name,appearance:normalized};
}
export function parseThemeProfiles(raw){
 if(raw===null||raw===undefined)return [];
 if(typeof raw!=="string"||byteLength(raw)>MAX_PROFILE_STORE_BYTES)throw Error("Bibliothèque de thèmes trop volumineuse.");
 let a;try{a=JSON.parse(raw);}catch{throw Error("Bibliothèque de thèmes illisible.");}
 if(!Array.isArray(a)||a.length>MAX_PROFILES)throw Error("Bibliothèque de thèmes invalide.");
 const result=a.map(strictProfile),names=new Set();
 for(const p of result){const k=keyName(p.name);if(names.has(k))throw Error("Noms de thèmes en double.");names.add(k);}
 return result;
}
const index=(profiles,name)=>profiles.findIndex(p=>keyName(p.name)===keyName(name));
export function addThemeProfile(profiles,name,appearance,{renameConflict=false}={}){
 if(profiles.length>=MAX_PROFILES)throw Error("Limite de 40 thèmes personnels atteinte.");
 let n=themeProfileName(name);
 if(index(profiles,n)!==-1){
  if(!renameConflict)throw Error("Ce nom existe déjà. Choisis un autre nom ou mets le thème à jour.");
  const base=n;let i=2;
  do{const suffix=" ("+i+")";i++;n=base.slice(0,NAME_MAX-suffix.length).trimEnd()+suffix;}while(index(profiles,n)!==-1);
 }
 const profile={name:n,appearance:profileAppearance(appearance)};
 return {profiles:[...profiles,profile],profile};
}
export function editThemeProfile(profiles,selected,{name,appearance}={}){
 const i=index(profiles,themeProfileName(selected));
 if(i<0)throw Error("Choisis un thème existant.");
 const n=name===undefined?profiles[i].name:themeProfileName(name);
 const other=index(profiles,n);
 if(other!==-1&&other!==i)throw Error("Ce nom existe déjà.");
 const profile={name:n,appearance:appearance===undefined?profiles[i].appearance:profileAppearance(appearance)};
 return {profiles:profiles.map((p,j)=>j===i?profile:p),profile};
}
export function removeThemeProfile(profiles,selected){
 const i=index(profiles,themeProfileName(selected));
 if(i<0)throw Error("Choisis un thème existant.");
 return profiles.filter((_,j)=>j!==i);
}
export function exportThemeProfile(p){
 const profile=strictProfile(p);
 return JSON.stringify({format:"le-codex-theme",version:1,...profile},null,2);
}
export function importThemeProfile(raw){
 if(typeof raw!=="string"||byteLength(raw)>MAX_THEME_BYTES)throw Error("Fichier de thème trop volumineux (32 Ko maximum).");
 let a;try{a=JSON.parse(raw);}catch{throw Error("Le fichier ne contient pas un JSON valide.");}
 if(!isRecord(a)||a.format!=="le-codex-theme"||a.version!==1||Object.keys(a).some(k=>!["format","version","name","appearance"].includes(k)))throw Error("Ce fichier n’est pas un thème Codex V1.");
 return strictProfile({name:a.name,appearance:a.appearance});
}
export function themeProfileFilename(name){
 const safe=themeProfileName(name).normalize("NFD").replace(/\p{M}/gu,"").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60)||"personnalise";
 return "Codex-theme-"+safe+".json";
}
