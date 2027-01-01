import {MATERIAL_CHOICES,AMBIENCE_CHOICES} from "./appearance.js";
import {LAYOUT_MODES} from "./layout.js";
import {storedArtCrop} from "./art-crop.js";
/* Le Codex — portable JSON archives. No native document writes. */
export const ARCHIVE_LIMIT=15*1024*1024;
const arr=x=>Array.isArray(x)?x:[];
const obj=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
const cp=x=>JSON.parse(JSON.stringify(x));
const id=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(x);
const str=(x,n=ARCHIVE_LIMIT)=>typeof x==="string"?x.slice(0,n):"";
const icon=x=>typeof x==="string"&&/^[a-z0-9-]{1,60}$/.test(x)?x:"book-open";
const num=(x,min,max,def=0)=>Number.isFinite(x)?Math.max(min,Math.min(max,x)):def;
const unique=(xs,key)=>{const seen=new Set();return xs.filter(x=>{const k=key(x);if(seen.has(k))return false;seen.add(k);return true;});};
const keys=new Set(["__proto__","prototype","constructor"]);
const sourceTypes=new Set(["JournalEntry","Actor","Item","Scene","RollTable","Cards","Playlist"]);
const frames=new Set(["brush","fade","corner","bevel","medal","archive","film","layer","chrome","stream","gears","none"]);
const themes=new Set(["paper","magic","night","future","neutral","steam","forest","rokugan","space","cyberpunk"]);
const sourceIdentity=r=>JSON.stringify([r.type||"JournalEntry",r.pack||"",r.docId,r.pageId||"",r.unresolved?r.originWorld||"?":""]);
function requireShape(ok,message){if(!ok)throw Error(message);}
function guard(x,depth=0){
 if(depth>32)throw Error("Archive trop profondément imbriquée.");
 if(x&&typeof x==="object")for(const [k,v] of Object.entries(x)){
  if(keys.has(k))throw Error("Clé interdite dans l’archive.");
  guard(v,depth+1);
 }
}
export function archiveAppearance(p){
 const out={};if(!obj(p))return out;
 if(themes.has(p.theme))out.theme=p.theme;
 for(const k of ["bg","fg","navbg","topbg","footerbg","highlight"])if(typeof p[k]==="string"&&/^#[0-9a-f]{6}$/i.test(p[k]))out[k]=p[k];
 for(const k of ["font","titleFont","navFont"])if(typeof p[k]==="string"&&/^[\p{L}\p{N} _-]{1,70}$/u.test(p[k]))out[k]=p[k];
 if(Number.isFinite(p.size))out.size=num(p.size,15,22,17);
 for(const k of ["frame","slide"])if(frames.has(p[k]))out[k]=p[k];
 if(Number.isFinite(p.materialStrength))out.materialStrength=Math.round(num(p.materialStrength,0,50));
 for(const k of ["immersiveEffects","transitions"])if(typeof p[k]==="boolean")out[k]=p[k];
 if(["light","balanced","immersive"].includes(p.effectLevel))out.effectLevel=p.effectLevel;
 if(MATERIAL_CHOICES.includes(p.materialKind))out.materialKind=p.materialKind;
 if(AMBIENCE_CHOICES.includes(p.ambienceKind))out.ambienceKind=p.ambienceKind;
 if(LAYOUT_MODES.includes(p.layoutMode))out.layoutMode=p.layoutMode;
 for(const k of ["immersiveNav","immersiveRail"])if(typeof p[k]==="boolean")out[k]=p[k];
 return out;
}
export function makeArchive(s,{mode="all",category="",entries=[],home=false,appearance=false,personal={},origin={},label=()=>""}={}){
 const candidates=arr(s.data).filter(e=>!e.sharedNative);
 const dependencies=new Set(mode==="category"&&category==="networks"?arr(s.network?.boards).flatMap(b=>arr(b.nodes).map(n=>n.entry)):mode==="category"&&category==="history"?arr(s.timeline?.events).flatMap(e=>arr(e.links)):[]);
 const selected=candidates.filter(e=>mode==="all"||mode==="category"&&(e.cat===category||dependencies.has(e.id))||mode==="entries"&&entries.includes(e.id));
 const ids=new Set(selected.map(e=>e.id)),cats=new Set(selected.map(e=>e.cat));
 if(mode==="category")cats.add(category);
 if(mode==="all")for(const c of arr(s.cats))cats.add(c[0]);
 // Keep the entire tree for exported categories, and only links within the selection.
 const data=selected.map(e=>{const {codexPublication,...portable}=cp(e);return {...portable,rel:arr(e.rel).filter(r=>ids.has(r[0])),pins:arr(e.pins).filter(p=>ids.has(p.target)),...(e.source?{importSourceLabel:str(label(e),200)}:{})};});
 const tm=cp(s.timeline||{timelines:[],events:[]}),nm=cp(s.network||{boards:[]});
 const events=arr(tm.events).filter(e=>mode==="all"||mode==="category"&&category==="history"||arr(e.links).some(x=>ids.has(x))).map(e=>({...e,links:arr(e.links).filter(x=>ids.has(x))}));
 const tids=new Set(events.flatMap(e=>arr(e.timelines)));
 const timelines=arr(tm.timelines).filter(t=>mode==="all"||mode==="category"&&category==="history"||tids.has(t.id));
 const boards=arr(nm.boards).map(b=>({...b,nodes:arr(b.nodes).filter(n=>ids.has(n.entry)),edges:arr(b.edges).filter(e=>ids.has(e.from)&&ids.has(e.to))})).filter(b=>mode==="all"||b.nodes.length||mode==="category"&&category==="networks");
 const groupIds=new Set();
 if(mode==="entries"){
  const byId=new Map(arr(s.groups).map(g=>[g.id,g]));
  for(const entry of selected){let g=byId.get(entry.group);while(g&&!groupIds.has(g.id)){groupIds.add(g.id);g=byId.get(g.parent);}}
 }
 const prefs={};
 if(home&&mode==="all"&&s.prefs?.home)prefs.home={...cp(s.prefs.home),featured:arr(s.prefs.home.featured).filter(x=>ids.has(x))};
 if(appearance){prefs.appearance=archiveAppearance(s.prefs);prefs.personal=archiveAppearance(personal);}
 return {format:"le-codex-archive",version:1,moduleVersion:"1.0.0",origin:{world:str(origin.world,160),system:str(origin.system,160)},created:new Date().toISOString(),mode,cats:cp(arr(s.cats).filter(c=>cats.has(c[0]))),groups:cp(arr(s.groups).filter(g=>cats.has(g.cat)&&(mode!=="entries"||groupIds.has(g.id)))),data,timeline:{timelines,events},network:{boards},prefs};
}
function sourceRef(s,origin){
 if(!obj(s))return null;
 const type=s.type||"JournalEntry";
 requireShape(sourceTypes.has(type)&&id(s.docId)&&(!s.pageId||type==="JournalEntry"&&id(s.pageId))&&(!s.pack||typeof s.pack==="string"&&/^[A-Za-z0-9_.-]{1,240}$/.test(s.pack)),"Référence native invalide.");
 return {type,pack:s.pack||"",docId:s.docId,pageId:s.pageId||"",...(s.unresolved?{unresolved:true,originWorld:str(s.originWorld,160)||origin.world||"?"}:{})};
}
// All fields enter through a whitelist; rich content uses the Codex's sanitizer.
export function readArchive(text,helpers){
 requireShape(typeof text==="string"&&text.length<=ARCHIVE_LIMIT,"Archive trop volumineuse (15 Mo maximum).");
 let a;try{a=JSON.parse(text);}catch{throw Error("Le fichier n’est pas un JSON valide.");}
 guard(a);
 requireShape(obj(a)&&a.format==="le-codex-archive"&&a.version===1,"Format d’archive Codex non reconnu.");
 requireShape(Array.isArray(a.cats)&&Array.isArray(a.groups)&&Array.isArray(a.data)&&a.cats.length<=500&&a.groups.length<=10000&&a.data.length<=10000,"Structure de bibliothèque invalide ou trop volumineuse.");
 const origin={world:str(a.origin?.world,160),system:str(a.origin?.system,160)};
 const cats=a.cats.map(c=>{requireShape(Array.isArray(c)&&id(c[0])&&str(c[1],160).trim(),"Rubrique invalide.");return [c[0],str(c[1],160),icon(c[2]),c[3]===true];});
 const catIds=new Set(cats.map(c=>c[0]));requireShape(catIds.size===cats.length,"Identifiants de rubrique dupliqués.");
 const groups=a.groups.map(g=>{requireShape(obj(g)&&id(g.id)&&catIds.has(g.cat)&&(!g.parent||id(g.parent))&&str(g.name,100).trim(),"Sous-catégorie invalide.");return {id:g.id,cat:g.cat,parent:g.parent||"",name:str(g.name,100),icon:icon(g.icon),order:num(g.order,0,99999),hidden:g.hidden===true};});
 const gm=new Map(groups.map(g=>[g.id,g]));requireShape(gm.size===groups.length,"Sous-catégories dupliquées.");
 for(const g of groups){let p=g,seen=new Set();while(p){requireShape(!seen.has(p.id)&&p.cat===g.cat,"Arborescence cyclique ou incohérente.");seen.add(p.id);if(!p.parent)break;p=gm.get(p.parent);requireShape(p,"Parent de sous-catégorie manquant.");}}
 const data=a.data.map(e=>{
  requireShape(obj(e)&&id(e.id)&&catIds.has(e.cat)&&(!e.group||gm.get(e.group)?.cat===e.cat),"Fiche ou classement invalide.");
  const source=e.source?sourceRef(e.source,origin):null;
  const textHTML=helpers.cleanRich(typeof e.textHTML==="string"?str(e.textHTML):helpers.escapeHTML(str(e.text)).replace(/\r?\n/g,"<br>"));
  const secretHTML=helpers.cleanRich(typeof e.secretHTML==="string"?str(e.secretHTML):helpers.escapeHTML(str(e.secret)).replace(/\r?\n/g,"<br>"));
  const x={id:e.id,cat:e.cat,group:e.group||"",title:str(e.title,300)||"Sans titre",type:str(e.type,100),sub:str(e.sub,500),text:helpers.plainRich(textHTML),textHTML,secret:helpers.plainRich(secretHTML),secretHTML,art:helpers.safeArt(e.art)?e.art:null,hidden:true,detached:e.detached===true,facts:arr(e.facts).filter(f=>Array.isArray(f)&&typeof f[0]==="string"&&typeof f[1]==="string").map(f=>[str(f[0]),str(f[1])]),rel:arr(e.rel).filter(r=>Array.isArray(r)&&id(r[0])).map(r=>[r[0],str(r[1],160),r[2]===true]),pins:unique(arr(e.pins).filter(p=>obj(p)&&id(p.id)&&id(p.target)).map(p=>({id:p.id,target:p.target,label:str(p.label,120),icon:icon(p.icon),x:num(p.x,0,100),y:num(p.y,0,100),hidden:p.hidden===true})),p=>p.id),...(Number.isFinite(e.rank)?{rank:num(e.rank,0,99999)}:{}),...(source?{source,importSourceLabel:str(e.importSourceLabel,200),journalStyle:e.journalStyle==="native"?"native":"codex"}:{})};
  if(e.cat==="quests"){x.type=e.type==="Principale"?"Principale":"Annexe";x.played=e.played===true;x.objectives=arr(e.objectives).filter(s=>typeof s==="string").map(s=>str(s));x.done=x.objectives.map((_,i)=>e.done?.[i]===true);x.reward=str(e.reward);}
  const crop=storedArtCrop(e.artCrop);if(crop)x.artCrop=crop;
  x.nativeFields=helpers.selectedFields(e);x.discoveries=helpers.discoveryBlocks(e);x.nativeSkills=helpers.skillSelections({...e,source});
  // Contract identity is only retained with a confirmed local source later.
  if(source&&typeof e.contractBridgeId==="string")x.contractBridgeId=str(e.contractBridgeId,500);
  return x;
 });
 requireShape(new Set(data.map(e=>e.id)).size===data.length,"Identifiants de fiche dupliqués.");
 return {origin,cats,groups,data,timeline:helpers.timelineModel(a.timeline),network:helpers.networkModel(a.network),prefs:{...(obj(a.prefs?.home)?{home:helpers.homeSettings(a.prefs.home)}:{}),appearance:archiveAppearance(a.prefs?.appearance),personal:archiveAppearance(a.prefs?.personal)}};
}
export async function planImport(current,a,{verify=false,world="",system="",resolve=async()=>false,home=false,appearance=false,personal=false,canonical=[],makeId}={}){
 const next=cp(current);next.cats=arr(next.cats);next.groups=arr(next.groups);next.data=arr(next.data);next.prefs=next.prefs||{};next.timeline=next.timeline||{timelines:[],events:[]};next.network=next.network||{boards:[]};
 const stats={categories:0,groups:0,entries:0,duplicates:0,confirmed:0,unresolved:0,timelines:0,events:0,boards:0,omittedLinks:0,home:false,appearance:false,personal:false};
 const catMap=new Map(),groupMap=new Map(),entryMap=new Map();
 const canon=new Set(canonical);
 const fresh=(prefix,used)=>{let k;do{k=makeId(prefix);}while(used.has(k));used.add(k);return k;};
 const catUsed=new Set(next.cats.map(c=>c[0])),groupUsed=new Set(next.groups.map(g=>g.id));
 for(const c of a.cats){
  const existing=next.cats.find(v=>v[0]===c[0]);
  const sameNamed=existing&&!canon.has(c[0])&&existing[1]!==c[1]?next.cats.find(v=>v[1]===c[1]&&!canon.has(v[0])):null;
  if(sameNamed){catMap.set(c[0],sameNamed[0]);continue;}
  if(existing&&(canon.has(c[0])||existing[1]===c[1])){catMap.set(c[0],existing[0]);continue;}
  const k=existing?fresh("cat",catUsed):c[0];catUsed.add(k);catMap.set(c[0],k);next.cats.push([k,c[1],c[2],true]);stats.categories++;
 }
 const waiting=[...a.groups];
 while(waiting.length){
  const idx=waiting.findIndex(g=>!g.parent||groupMap.has(g.parent));requireShape(idx>=0,"Arborescence invalide.");
  const g=waiting.splice(idx,1)[0],cat=catMap.get(g.cat),parent=groupMap.get(g.parent)||"";
  const old=next.groups.find(x=>x.cat===cat&&(x.parent||"")===parent&&(x.id===g.id||x.name===g.name));
  if(old){groupMap.set(g.id,old.id);continue;}
  const k=groupUsed.has(g.id)?fresh("group",groupUsed):g.id;groupUsed.add(k);groupMap.set(g.id,k);next.groups.push({...g,id:k,cat,parent,hidden:true});stats.groups++;
 }
 const added=[];
 const known=new Map(next.data.filter(e=>!e.sharedNative&&e.source).map(e=>[sourceIdentity(e.source),e.id]));
 for(const source of a.data){
  const same=next.data.find(e=>e.id===source.id);
  if(same){stats.duplicates++;if(!same.sharedNative)entryMap.set(source.id,same.id);continue;}
  const e=cp(source);
  if(e.source){
   const ref=e.source,compatible=verify&&!ref.unresolved&&a.origin.system===system&&!!system&&(ref.pack&&!ref.pack.startsWith("world.")||a.origin.world===world&&!!world);
   let ok=false;if(compatible)try{ok=!!(await resolve(ref,e));}catch{}
   if(!ok){e.source={...ref,unresolved:true,originWorld:ref.originWorld||a.origin.world||"?"};delete e.contractBridgeId;}
   const existing=known.get(sourceIdentity(e.source));
   if(existing){stats.duplicates++;entryMap.set(source.id,existing);continue;}
   known.set(sourceIdentity(e.source),e.id);if(ok)stats.confirmed++;else stats.unresolved++;
  }
  e.cat=catMap.get(e.cat);e.group=groupMap.get(e.group)||"";e.hidden=true;
  entryMap.set(source.id,e.id);added.push(e);next.data.push(e);stats.entries++;
 }
 for(const e of added){
  e.rel=e.rel.flatMap(r=>{const target=entryMap.get(r[0]);if(!target||target===e.id){stats.omittedLinks++;return [];}return [[target,r[1],r[2]]];});
  e.pins=e.pins.flatMap(p=>{const target=entryMap.get(p.target);if(!target||target===e.id){stats.omittedLinks++;return [];}return [{...p,target}];});
 }
 const tm=next.timeline,tlMap=new Map();
 for(const t of a.timeline.timelines){
  if(tm.timelines.some(x=>x.id===t.id)){tlMap.set(t.id,t.id);continue;}
  tm.timelines.push({...t,public:false});tlMap.set(t.id,t.id);stats.timelines++;
 }
 for(const e of a.timeline.events){
  if(tm.events.some(x=>x.id===e.id))continue;
  const timelines=e.timelines.flatMap(t=>tlMap.has(t)?[tlMap.get(t)]:[]);if(!timelines.length)continue;
  // Imported events must be private even within an existing public timeline.
  tm.events.push({...e,public:false,timelines,links:e.links.flatMap(x=>entryMap.has(x)?[entryMap.get(x)]:[])});stats.events++;
 }
 for(const b of a.network.boards){
  if(next.network.boards.some(x=>x.id===b.id))continue;
  const nodes=unique(b.nodes.flatMap(n=>entryMap.has(n.entry)?[{...n,entry:entryMap.get(n.entry),public:false}]:[]),n=>n.entry);
  const present=new Set(nodes.map(n=>n.entry));
  const edges=b.edges.flatMap(e=>{const from=entryMap.get(e.from),to=entryMap.get(e.to);return from!==to&&present.has(from)&&present.has(to)?[{...e,from,to,public:false}]:[];});
  next.network.boards.push({...b,public:false,nodes,edges});stats.boards++;
 }
 if(home&&a.prefs.home){next.prefs.home={...a.prefs.home,showFeatured:false,featured:a.prefs.home.featured.flatMap(x=>entryMap.has(x)?[entryMap.get(x)]:[])};stats.home=true;}
 if(appearance&&Object.keys(a.prefs.appearance).length){next.prefs={...next.prefs,...a.prefs.appearance};stats.appearance=true;}
 const personalPrefs=personal?archiveAppearance(a.prefs.personal):{};stats.personal=Object.keys(personalPrefs).length>0;
 return {next,stats,personal:personalPrefs};
}
