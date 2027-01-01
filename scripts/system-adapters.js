/* Le Codex — read-only compatibility layer.
 * No rules, imports from game systems, writes, rolls, or dependencies.
 * Adapters recognize data shapes; an absent field is never invented.
 */
const own=(o,k)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.hasOwn(o,k);
const plainObject=o=>!!o&&typeof o==="object"&&!Array.isArray(o);
const safeKey=k=>typeof k==="string"&&/^[\p{L}\p{N}_-]{1,80}$/u.test(k)&&!["__proto__","prototype","constructor"].includes(k);
const folded=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[-_ ]/g,"");
const sensitive=p=>/(?:secret|private|hidden|confident|spoiler|unrevealed|prive|cache|masque|reserve|\bgm\b|\bmj\b|notes?mj|desc.*mj|notes?gm|gmnotes|keeper|meneur|maitre)/i.test(String(p).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]/g," "));
export const sensitiveNativePath=sensitive;
const concealed=o=>plainObject(o)&&(o.hidden===true||o.secret===true||o.private===true||o.gmOnly===true||o.visible===false);
const metadata=new Set(["id","uuid","img","icon","formula","type","source","slug","key","path","label","name","description","min","max","minimum","maximum","modifier","mod","mods","bonus","bonuses","cost","xp","experience","enabled","trained","proficient","career","class","group","category","order","sort","default","flags","total","base","derived","value","rank","ranks","level","niveau"]);
const commonSkillKeys=["skills","competences","proficiencies","skill"];
const generic={skillRoots:commonSkillKeys,skillType:[],statRoots:["characteristics","characteristic","caracteristiques","carac","attributes","attribute","attributs","abilities","ability","stats","statistiques","rings","anneaux"],descriptionRoots:[]};
const profiles=Object.freeze({
 starwarsffg:{skillRoots:["skills","competences"],statRoots:["characteristics","attributes","stats"],descriptionRoots:["biography","description","details"],skillType:[]},
 l5r5e:{skillRoots:["skills","competences"],statRoots:["rings","anneaux","attributes","stats"],descriptionRoots:["description","biography","background","notes"],skillType:[]},
 "cyberpunk-red-core":{skillRoots:["skills"],statRoots:["stats","attributes","characteristics"],descriptionRoots:["description","biography","notes","lifepath"],skillType:[],preferItems:true},
 cyberpunk2020:{skillRoots:["skills","competences"],statRoots:["stats","attributes","characteristics"],descriptionRoots:["description","biography","background","lifepath"],skillType:[]},
 cyberpunk:{skillRoots:["skills","competences"],statRoots:["stats","attributes","characteristics"],descriptionRoots:["description","biography","background","lifepath"],skillType:[]},
 cyberpunkred:{skillRoots:["skills"],statRoots:["stats","attributes"],descriptionRoots:["description","biography","lifepath"],skillType:[]},
 dnd5e:{skillRoots:["skills"],statRoots:["abilities"],descriptionRoots:["details","description","biography"],skillType:[]},
 "custom-system-builder":{skillRoots:["skills","competences","props.skills","props.competences","props.proficiencies"],statRoots:["props.stats","props.attributes","props.caracteristiques","props.characteristics","props.abilities","props.rings","stats","attributes"],descriptionRoots:["props","description"],skillType:[],customProps:true}
});
export function systemProfile(id){
 const p=Object.hasOwn(profiles,id)?profiles[id]:null;return p?{...generic,...p,id,skillRoots:[...new Set([...p.skillRoots,...generic.skillRoots])],statRoots:[...new Set([...p.statRoots,...generic.statRoots])]}: {...generic,id:"generic"};
}
function getAt(root,path){
 let v=root;for(const k of path.split(".")){if(!safeKey(k)||!own(v,k))return undefined;v=v[k]}return v;
}
const scalar=v=>typeof v==="number"&&Number.isFinite(v)||typeof v==="string"&&/^[+-]?\d+(?:[.,]\d+)?$/.test(v.trim());
const numeric=v=>scalar(v)?String(v).trim():null;
const humanize=s=>String(s??"").replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]/g," ").replace(/^./u,x=>x.toUpperCase());
const labels={rank:"Rang",ranks:"Rang",level:"Niveau",niveau:"Niveau",value:"Valeur",score:"Valeur",rating:"Valeur"};
function scalarIn(obj,key){
 const v=own(obj,key)?obj[key]:undefined;
 if(scalar(v))return numeric(v);
 if(plainObject(v)&&own(v,"value")&&scalar(v.value))return numeric(v.value);
 return null;
}
export function skillNumericValue(obj,{systemId="",embedded=false}={}){
 if(scalar(obj))return {label:"Valeur",value:numeric(obj)};
 if(!plainObject(obj))return null;
 const keys=systemId==="dnd5e"&&!embedded?["value"]:["niveau","level","rank","ranks","value","score","rating"];
 for(const k of keys){const v=scalarIn(obj,k);if(v!==null)return {label:systemId==="dnd5e"&&!embedded?"Multiplicateur de maîtrise":labels[k],value:v};}
 return null;
}
export function profileSkillItem(type,systemId){
 return ["competence","competencecreature","skill","skillitem","proficiency",...systemProfile(systemId).skillType].includes(folded(type));
}
const safeLabel=(v,fallback,localize)=>{
 if(typeof v!=="string"||!v.trim()||v.length>160||/[<>\u0000-\u001f]/.test(v))return fallback;
 try{const t=localize?.(v);return typeof t==="string"&&t.trim()&&t.length<=160&&!/[<>\u0000-\u001f]/.test(t)?t:v;}catch{return v}
};
function pathId(path){
 // Foundry embedded IDs remain unchanged; virtual IDs are stable and never use an array offset.
 const bytes=new TextEncoder().encode(path);
 let s="";for(const b of bytes)s+=String.fromCharCode(b);
 const encoded="sys7-"+btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
 return encoded.length<=100?encoded:null;
}
export function mappedSkillRows(system,systemId,localize){
 const p=systemProfile(systemId),rows=[],seen=new Set();let visits=0;
 function walk(obj,path,depth){
  if(!plainObject(obj)||concealed(obj)||depth>4||rows.length>=300||visits++>1500)return;
  for(const [key,value] of Object.entries(obj)){
   if(!safeKey(key)||sensitive(path+"."+key)||metadata.has(folded(key))||concealed(value))continue;
   const next=path+"."+key,id=pathId(next),v=skillNumericValue(value,{systemId}),named=plainObject(value)&&(typeof value.label==="string"||typeof value.name==="string");
   // A leaf must have a numeric value or explicit name; an unnamed group is not a skill.
   // Named groups without a value and with child objects are traversed instead.
   const hasChildren=plainObject(value)&&Object.entries(value).some(([k,x])=>!metadata.has(folded(k))&&plainObject(x));
   if(id&&(v||named&&!hasChildren)&&!seen.has(id)){
    seen.add(id);const name=safeLabel(plainObject(value)?value.label||value.name:null,humanize(key),localize);
    rows.push({id,path:"system."+next,name,value:v,item:null});
   }else if(plainObject(value))walk(value,next,depth+1);
   if(rows.length>=300||visits>1500)break;
  }
 }
 for(const root of p.skillRoots){const o=getAt(system,root);if(plainObject(o))walk(o,root,0);}
 return rows;
}
const fieldKey=s=>folded(s);
const allowedStatLeaves=new Set(["value","score","rank","rating","niveau","level","base","total","mod","modifier"]);
const excludedStatLeaves=new Set(["min","max","minimum","maximum","xp","cost","experience","order","sort","id","key","bonus","modifiers","mods","formula","label","type"]);
export function statFieldPath(path,systemId){
 if(typeof path!=="string"||!path.startsWith("system.")||sensitive(path))return false;
 const a=path.slice(7).split(".");if(!a.every(safeKey)||a.length>9||excludedStatLeaves.has(fieldKey(a.at(-1))))return false;
 const p=systemProfile(systemId);
 // Only a named characteristic container; flat CSB properties are offered as
 // explicitly selectable custom fields, never interpreted as automatic skills.
 if(p.customProps&&a.length===2&&a[0]==="props"&&!metadata.has(fieldKey(a[1])))return true;
 const root=p.statRoots.find(r=>a.join(".").startsWith(r+"."));
 if(!root)return false;
 const rest=a.slice(root.split(".").length);
 return rest.length===1&&!metadata.has(fieldKey(rest[0]))||rest.length>=2&&rest.length<=4&&allowedStatLeaves.has(fieldKey(rest.at(-1)))&&!rest.slice(0,-1).some(k=>metadata.has(fieldKey(k)));
}
export function numericFieldLabel(path,systemId){
 const a=path.slice(7).split("."),p=systemProfile(systemId),root=p.statRoots.find(r=>a.join(".").startsWith(r+"."));
 const rest=root?a.slice(root.split(".").length):a.slice(1);
 const tail=rest.at(-1),qualifiers={score:"Score",rank:"Rang",rating:"Valeur",niveau:"Niveau",level:"Niveau",base:"Base",total:"Total",mod:"Modificateur",modifier:"Modificateur"};
 const parts=rest.length>1&&tail==="value"?rest.slice(0,-1).map(humanize):rest.map((k,i)=>i===rest.length-1&&rest.length>1&&qualifiers[k]?qualifiers[k]:humanize(k));
 return (p.customProps&&!root?"Propriété · ":"Caractéristique · ")+parts.join(" · ");
}
export function mappedStatRows(system,systemId){
 const p=systemProfile(systemId),rows=[],seen=new Set();let visits=0;
 function walk(o,path,depth){
  if(!plainObject(o)||concealed(o)||depth>4||visits++>1500||rows.length>=160)return;
  for(const [k,v] of Object.entries(o)){
   if(!safeKey(k))continue;const next=path+"."+k,full="system."+next;
   if(sensitive(full)||concealed(v))continue;
   if(scalar(v)&&statFieldPath(full,systemId)&&!seen.has(full)){seen.add(full);rows.push({path:full,label:numericFieldLabel(full,systemId),value:numeric(v)});}
   else if(plainObject(v))walk(v,next,depth+1);
   if(rows.length>=160||visits>1500)break;
  }
 }
 for(const root of p.statRoots)walk(getAt(system,root),root,0);
 if(p.customProps&&plainObject(system?.props))for(const [k,v] of Object.entries(system.props)){
  const path="system.props."+k;if(scalar(v)&&statFieldPath(path,systemId)&&!seen.has(path)){seen.add(path);rows.push({path,label:numericFieldLabel(path,systemId),value:numeric(v)});}
  if(rows.length>=160)break;
 }
 return rows;
}
export function descriptionPriority(path,systemId){
 const roots=systemProfile(systemId).descriptionRoots;
 return roots.some(r=>path.startsWith("system."+r+".")||path==="system."+r)?0:1;
}
