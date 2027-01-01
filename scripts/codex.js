import {createTranslator,readLanguage,writeLanguage,normalizeLanguage} from "./i18n.js";
import {parseThemeProfiles,addThemeProfile,editThemeProfile,removeThemeProfile,exportThemeProfile,importThemeProfile,themeProfileFilename,MAX_THEME_BYTES} from "./theme-profiles.js";
import {normalizeLayout,layoutVisibility,toggleLayoutPanel} from "./layout.js";
import {THEME_PALETTES,normalizeImmersion,materialVeil,normalizeStyleOverrides,styleOverridesForThemeSelection,resolveStyleOverrides,safeAmbienceAlpha,AMBIENCE_STRENGTH} from "./appearance.js";
import {systemProfile,sensitiveNativePath,profileSkillItem,skillNumericValue,mappedSkillRows,mappedStatRows,statFieldPath,numericFieldLabel,descriptionPriority} from "./system-adapters.js";
import {normalizeCrop,normalizeArtCrop,storedArtCrop,cropStyle,dragCrop} from "./art-crop.js";
import {cleanRich,plainRich,rgbHex} from "./rich-text.js";
import {createSharedNotes,isSharedNoteDocument,SHARED_NOTE_FOLDER} from "./shared-notes.js";
import {createPlayerNotebook,notebookKey,playerSnapshot} from "./player-notebook.js";
import {ARCHIVE_LIMIT,archiveAppearance,makeArchive,readArchive,planImport} from "./portability.js";
/* Le Codex V1.0.0 — moteur issu de la macro V0.2.14 validée.
 * Les données restent dans les journaux natifs world.codexV1.
 * Module autonome, aucune dépendance système. */
export async function createCodex({bridgeEnabled=()=>true}={}) {

if(!game.ready)throw Error("Le monde Foundry n’est pas encore chargé.");
const response=await fetch(new URL("../templates/codex.html",import.meta.url));
if(!response.ok)throw Error("Interface du Codex indisponible : "+response.status);
const language=readLanguage(localStorage,game.world?.id,game.user.id);
const {t:tr,markup:uiMarkup,template:uiTemplate,category:localizedCategory}=createTranslator(language);
const MARKUP=uiMarkup(await response.text());
const KEY="codexV1", SCOPE="world", isGM=game.user.isGM;
const JE=CONFIG.JournalEntry.documentClass;
const clone=x=>JSON.parse(JSON.stringify(x));
const canonicalCats=[["home","Accueil","house"],["quests","Quêtes","scroll-text"],["characters","Personnages","users"],["places","Lieux","map-pin"],["factions","Factions","shield"],["lore","Connaissances","book-open"],["fauna","Faune","paw-print"],["flora","Flore","leaf"],["maps","Cartographie","map"],["history","Histoire","hourglass"],["items","Artefacts","gem"],["networks","Réseaux et relations","network"],["notes","Journaux","notebook-pen"]];
const escapeHTML=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeArt=x=>typeof x==="string"&&x.length<1000&&!/[:\\<>\u0000-\u001f]/.test(x)&&!x.startsWith("/")&&!x.split("/").includes("..")&&/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(x);
function ownership(published){const o={default:published?2:0};for(const u of game.users)if(!u.isGM)o[u.id]=published?2:0;return o}
// Do not accept player-writable journals as authoritative Codex records.
const validKinds=new Set(["privateConfig","publicConfig","privateEntry","publicEntry"]);
function trustedRecord(d,gmIds){
 const r=d.getFlag(SCOPE,KEY),o=d.ownership||{};
 if(r?.schema!==1||!validKinds.has(r.kind)||typeof r.id!=="string"||!r.id||!r.payload||typeof r.payload!=="object")return false;
 if(Object.entries(o).some(([k,v])=>v>=3&&!gmIds.has(k)))return false;
 return r.kind.endsWith("Config")?r.id==="config"&&Array.isArray(r.payload.cats):r.payload.id===r.id&&Array.isArray(r.payload.facts)&&Array.isArray(r.payload.rel);
}
const docs=()=>{const gmIds=new Set(Array.from(game.users).filter(u=>u.isGM).map(u=>u.id));return Array.from(game.journal).filter(d=>trustedRecord(d,gmIds));};
const record=d=>d.getFlag(SCOPE,KEY);
const byKind=(kind,id)=>docs().find(d=>record(d).kind===kind&&(id===undefined||record(d).id===id));
// A fresh index for each load/save, never retained across Foundry events.
const recordKey=(kind,id)=>JSON.stringify([kind,id]);
function documentIndex(){
 const all=docs(), map=new Map(), duplicates=new Set();
 for(const d of all){
  const r=record(d),key=recordKey(r.kind,r.id);
  if(map.has(key))duplicates.add(key);else map.set(key,d);
 }
 return {all,map,duplicates};
}
const indexed=(index,kind,id)=>index.map.get(recordKey(kind,id));
function sameOwnership(d,expected){
 const actual=d?.ownership||{};
 if(actual.default!==expected.default)return false;
 // Foundry may omit redundant per-user defaults or retain an explicit GM owner.
 // Unknown non-GM keys are intentionally considered a difference.
 return Object.entries(expected).every(([k,v])=>(actual[k]??actual.default)===v)
  &&Object.keys(actual).every(k=>Object.hasOwn(expected,k)||game.users.find(u=>u.id===k)?.isGM);
}

// Dedicated native folders. Only explicitly tagged Codex data is moved.
const FOLDER_KEY="codexFolderV1";
const folderRole=kind=>({
 privateConfig:"config",publicConfig:"config",privateEntry:"private",publicEntry:"public"
})[kind]||null;
const folderId=d=>typeof d?.folder==="string"?d.folder:(d?.folder?.id||null);
let folderWarning=false;
function reportFolderError(err){
 console.warn("Codex : rangement des journaux indisponible",err);
 if(!folderWarning){folderWarning=true;ui.notifications.warn("Codex : rangement incomplet. Les données restent disponibles ; réessaie en relançant la macro MJ.");}
}
async function ensureTechnicalFolders(){
 if(!isGM||!game.user.isGM)return null;
 try{
  const FC=CONFIG.Folder.documentClass;
  async function ensure(role,name,parent=null){
   const siblings=Array.from(game.folders).filter(f=>f.type==="JournalEntry"&&folderId(f)===parent);
   const existing=siblings.find(f=>f.getFlag(SCOPE,FOLDER_KEY)?.role===role);
   if(existing)return existing.id;
   // Do not appropriate a same-name campaign folder.
   let label=name,n=1;
   while(siblings.some(f=>f.name===label)){label=name+" (Codex"+(n===1?"":" "+n)+")";n++;}
   const created=await FC.create({name:label,type:"JournalEntry",folder:parent,sorting:"a",flags:{[SCOPE]:{[FOLDER_KEY]:{role}}}});
   if(!created?.id)throw Error("Création du dossier "+name+" impossible.");
   return created.id;
  }
  const root=await ensure("root","Le Codex");
  const config=await ensure("config","Configuration",root);
  const privateId=await ensure("private","Données privées du MJ",root);
  const publicId=await ensure("public","Données publiées aux joueurs",root);
  const shared=await ensure(SHARED_NOTE_FOLDER,"Notes partagées des joueurs",root);
  return {config,private:privateId,public:publicId,shared};
 }catch(err){reportFolderError(err);return null;}
}
async function arrangeTechnicalJournals(){
 if(!isGM||!game.user.isGM)return null;
 const folders=await ensureTechnicalFolders();
 if(!folders)return null;
 try{
  const moves=docs().flatMap(d=>{
   const target=folders[folderRole(record(d).kind)];
   return target&&folderId(d)!==target?[{_id:d.id,folder:target}]:[];
  });
  // Moving is independent of payload, page contents, ownership and publication.
  for(const d of game.journal)if(isSharedNoteDocument(d)&&folderId(d)!==folders.shared)moves.push({_id:d.id,folder:folders.shared});
  if(moves.length)await JE.updateDocuments(moves);
 }catch(err){reportFolderError(err);}
 return folders;
}
// Source references are identifiers only; never persist native journal content.
const SHARE_KEY="codexShareV2";
const journalSource=d=>d?.documentName==="JournalEntry"&&!d.getFlag?.(SCOPE,KEY)&&!isSharedNoteDocument(d);
const listOf=c=>Array.from(c?.contents??c??[]);
// Source references V0.2.1: missing type means JournalEntry (V0.2.0 compatibility).
const nativeTypes={
 JournalEntry:{label:"Journaux",one:"Journal",collection:"journal",open:"Ouvrir le journal"},
 Actor:{label:"Acteurs",one:"Acteur",collection:"actors",open:"Ouvrir la fiche acteur"},
 Item:{label:"Objets",one:"Objet",collection:"items",open:"Ouvrir la fiche objet"},
 Scene:{label:"Scènes",one:"Scène",collection:"scenes",open:"Ouvrir la scène"},
 RollTable:{label:"Tables aléatoires",one:"Table aléatoire",collection:"tables",open:"Ouvrir la table"},
 Cards:{label:"Cartes à jouer",one:"Jeu de cartes",collection:"cards",open:"Ouvrir le jeu de cartes"},
 Playlist:{label:"Playlists",one:"Playlist",collection:"playlists",open:"Ouvrir la playlist"}
};
// Create ordinary world documents, independently from Codex technical journals.
const nativeCreateKinds=["JournalEntry","Actor","Item","Scene"];
const nativeCreateSuggestion=c=>({characters:"Actor",fauna:"Actor",flora:"Item",items:"Item",maps:"Scene"})[c]||"JournalEntry";
const nativeCreateSubtyped=t=>t==="Actor"||t==="Item";
function nativeCreateTypes(t){
 if(!nativeCreateSubtyped(t))return [];
 const types=game.documentTypes?.[t];
 return Array.isArray(types)?[...new Set(types.filter(x=>typeof x==="string"&&x))]:[];
}
function nativeCreateAvailable(t){
 return nativeCreateKinds.includes(t)&&typeof CONFIG[t]?.documentClass?.create==="function"&&!!worldCollection(t)&&(!nativeCreateSubtyped(t)||nativeCreateTypes(t).length>0);
}
function nativeCreateFolders(t){
 const normal=f=>{
  const seen=new Set();let parent=f;
  while(parent){if(seen.has(parent.id)||parent.getFlag?.(SCOPE,FOLDER_KEY))return false;seen.add(parent.id);const id=folderId(parent);parent=id?game.folders.get(id):null;}
  return true;
 };
 return listOf(game.folders).filter(f=>f.type===t&&normal(f));
}
function nativeCreateFolderLabel(f){
 const path=[f.name],seen=new Set([f.id]);let parent=folderId(f);
 while(parent&&!seen.has(parent)){
  seen.add(parent);const p=game.folders.get(parent);if(!p)break;path.unshift(p.name);parent=folderId(p);
 }
 return path.join(" / ");
}
function nativeCreatePayload(entry,t,subtype,folder){
 if(!nativeCreateAvailable(t))throw Error("Type de document natif indisponible.");
 if(nativeCreateSubtyped(t)&&!nativeCreateTypes(t).includes(subtype))throw Error("Choisis un type reconnu par le système de jeu.");
 if(folder&&!nativeCreateFolders(t).some(f=>f.id===folder))throw Error("Dossier natif indisponible ou réservé au Codex.");
 const payload={name:entry.title,folder:folder||null,ownership:ownership(false)};
 if(t==="JournalEntry"){
  // Only the intended presentation becomes native content; no private fields, quest objectives or rewards.
  payload.pages=[{name:"Présentation",type:"text",text:{format:CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML,content:entry.textHTML||""},ownership:{default:CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT}}];
 }else if(nativeCreateSubtyped(t)){
  payload.type=subtype;
  if(safeArt(entry.art))payload.img=entry.art;
 }else if(t==="Scene"){
  payload.active=false;payload.navigation=false;
 }
 return payload;
}
function attachCreatedNative(entry,d){
 const ref=nativeRef(d);
 if(ref.type==="JournalEntry"){entry.text="";entry.textHTML="";entry.journalStyle="codex";}
 entry.source=ref;entry.title=nativePlaceholder(ref);
 return entry;
}
const sourceType=r=>r?.type||"JournalEntry";
const sourceKey=r=>JSON.stringify([sourceType(r),r?.pack||"",r?.docId||"",r?.pageId||"",r?.unresolved?r.originWorld||"?":""]);
const nativeRef=(d,p=null)=>({type:d.documentName,pack:d.pack||"",docId:d.id,pageId:p?.id||""});
const packType=p=>p?.documentName||p?.metadata?.type||"";
const nativePack=p=>!!nativeTypes[packType(p)];
const nativeDocument=(d,t)=>!!nativeTypes[t]&&d?.documentName===t&&(t!=="JournalEntry"||journalSource(d));
const worldCollection=t=>game.collections?.get?.(t)||game[nativeTypes[t]?.collection];
const nativePlaceholder=r=>(nativeTypes[sourceType(r)]?.one||"Document")+" associé";
const nativeAction=r=>nativeTypes[sourceType(r)]?.open||"Ouvrir la source";
const can=(d,u,level="OBSERVER")=>!!d&&(u.isGM||d.testUserPermission?.(u,level)===true);
const players=()=>listOf(game.users).filter(u=>!u.isGM);
const sourceMemo=new Map();
async function fetchSource(r,batchDocs=null){
 if(!r?.docId||r.unresolved)return null;
 const key=sourceKey(r);
 if(sourceMemo.has(key))return sourceMemo.get(key);
 const promise=(async()=>{
  try{
   const type=sourceType(r);if(!nativeTypes[type]||(r.pageId&&type!=="JournalEntry"))return null;
   let d,pack=null;
   if(r.pack){pack=game.packs.get(r.pack);if(!nativePack(pack)||packType(pack)!==type||!can(pack,game.user))return null;const docKey=JSON.stringify([r.pack,type,r.docId]);if(batchDocs){if(!batchDocs.has(docKey))batchDocs.set(docKey,Promise.resolve().then(()=>pack.getDocument(r.docId)));d=await batchDocs.get(docKey);}else d=await pack.getDocument(r.docId);
    if(game.packs.get(r.pack)!==pack||!can(pack,game.user))return null;}
   else d=worldCollection(type)?.get?.(r.docId);
   if(!nativeDocument(d,type)||!can(d,game.user))return null;
   const page=r.pageId?d.pages?.get(r.pageId):null;
   if(r.pageId&&(!page||!can(page,game.user)))return null;
   return {d,page,pack,type};
  }catch(err){console.warn("Codex : source indisponible",err);return null;}
 })();
 sourceMemo.set(key,promise);return promise;
}
// Optional bridge: read the Registre's native page flags, never copy or write contract data.
const CONTRACT_FLAG="lbdMercenaryContractV1", CONTRACT_REG="lbdMercenaryRegistry", CONTRACT_LINK="codexContractLinkV1";
function contractRecord(page){
 const c=page?.getFlag?.("world",CONTRACT_FLAG);
 return c?.version===1&&typeof c.title==="string"&&c.title.trim()&&Array.isArray(c.recipients)&&["open","success","failed","cancelled",undefined,null,""].includes(c.result)?c:null;
}
function contractReadable(page,user){
 const c=contractRecord(page);
 return !c||user.isGM||(!c.draft&&c.recipients.some(r=>r?.userId===user.id));
}
function contractStatus(c){
 if(!c)return "";
 return c.result==="cancelled"?"Annulé":c.draft?"Brouillon":c.result==="success"?"Accompli":c.result==="failed"?"Échoué":c.recipients.some(r=>r?.status==="signed")?"En cours":"Disponible";
}
function contractRaw(raw){return raw?.type==="JournalEntry"&&raw.page?contractRecord(raw.page):null;}
function sourceAllowed(raw,user){
 // Reject stale world document/page references, even before the next hydration.
 if(!raw?.d||!nativeDocument(raw.d,raw.type))return false;
 if(raw.pack){
  const key=raw.d.pack||raw.pack.collection;
  if(key&&game.packs.get(key)!==raw.pack)return false;
  if(!can(raw.pack,user))return false;
 }else if(worldCollection(raw.type)?.get?.(raw.d.id)!==raw.d)return false;
 if(!can(raw.d,user))return false;
 if(raw.page&&(raw.d.pages?.get?.(raw.page.id)!==raw.page||!can(raw.page,user)||!contractReadable(raw.page,user)))return false;
 return true;
}
// Copy a source to the ordinary world directory via Foundry's native importer.
const nativeImportKinds=new Set(["Actor","Item","Scene","JournalEntry"]);
const NATIVE_IMPORT_FLAG="codexNativeImportV1";
function nativeSubtypeLabel(t,d){
 if(!nativeCreateSubtyped(t)||!d?.type)return "";
 const key=CONFIG[t]?.typeLabels?.[d.type];
 try{return key?game.i18n?.localize?.(key)||key:String(d.type);}catch{return String(d.type);}
}
function nativeImportAllowed(e,raw){
 if(!isGM||!game.user.isGM||!e?.source?.pack||e.source.unresolved||e.detached||e.sharedNative||e.contractBridgeId)return false;
 const t=sourceType(e.source);
 if(!nativeImportKinds.has(t)||raw?.type!==t||!raw.pack||!sourceAllowed(raw,game.user))return false;
 if(raw.d.id!==e.source.docId||(raw.d.pack||raw.pack.collection)!==e.source.pack||(raw.page?.id||"")!==(e.source.pageId||""))return false;
 if(t==="JournalEntry"&&(raw.d.getFlag?.(SCOPE,CONTRACT_REG)||listOf(raw.d.pages).some(p=>contractRecord(p))))return false;
 return typeof worldCollection(t)?.importFromCompendium==="function";
}
function nativeImportCopies(raw){
 if(!raw?.d||!raw.pack||!nativeImportKinds.has(raw.type))return [];
 const source=raw.d.uuid,pack=raw.d.pack||raw.pack.collection,docId=raw.d.id;
 return listOf(worldCollection(raw.type)).filter(d=>{
  if(!nativeDocument(d,raw.type)||d.pack)return false;
  const marker=d.getFlag?.(SCOPE,NATIVE_IMPORT_FLAG);
  const stamp=d._stats?.compendiumSource??d._source?._stats?.compendiumSource;
  const legacy=d.getFlag?.("core","sourceId");
  return !!source&&(stamp===source||legacy===source)||marker?.pack===pack&&marker?.docId===docId&&marker?.type===raw.type;
 });
}
function nativeImportedPage(raw,d){
 if(!raw?.page)return null;
 const id=raw.page.id,uuid=raw.page.uuid;
 return d?.pages?.get?.(id)||listOf(d?.pages).find(p=>!!uuid&&(p._stats?.compendiumSource===uuid||p._source?._stats?.compendiumSource===uuid||p.getFlag?.("core","sourceId")===uuid))||null;
}
function importedNativeReference(raw,d){
 if(!nativeImportCopies(raw).some(x=>x.id===d?.id)||nativeCreateSubtyped(raw.type)&&d.type!==raw.d.type)return null;
 const page=nativeImportedPage(raw,d);
 if(raw.page&&!page)return null;
 return nativeRef(d,page);
}
async function importNativeCopy(e,raw,folder=""){
 if(!nativeImportAllowed(e,raw))throw Error("Importation native indisponible pour cette source.");
 const t=raw.type,collection=worldCollection(t);
 if(folder&&!nativeCreateFolders(t).some(f=>f.id===folder))throw Error("Dossier natif indisponible ou réservé au Codex.");
 const types=nativeCreateTypes(t);
 if(nativeCreateSubtyped(t)&&types.length&&!types.includes(raw.d.type))throw Error("Le type natif « "+raw.d.type+" » n’est plus reconnu par le système.");
 const copies=nativeImportCopies(raw);
 if(copies.length)return {created:false,copies};
 const update={folder:folder||null,ownership:ownership(false),flags:{[SCOPE]:{[NATIVE_IMPORT_FLAG]:{pack:e.source.pack,docId:e.source.docId,type:t}}}};
 if(t==="Scene"){update.active=false;update.navigation=false;}
 if(t==="JournalEntry"){
  update.flags[SCOPE][SHARE_KEY]=false;
  const source=raw.d.toObject?.();
  if(!Array.isArray(source?.pages))throw Error("Pages du journal indisponibles : importation annulée.");
  update.pages=source.pages.map(p=>({...clone(p),ownership:{default:-1}}));
 }
 const before=new Set(listOf(collection).map(d=>d.id));
 const d=await collection.importFromCompendium(raw.pack,raw.d.id,update,{keepId:false,clearOwnership:true,clearFolder:false,renderSheet:false,dialog:false});
 const actual=d?.id&&collection.get(d.id);
 if(!actual||before.has(actual.id)||!nativeDocument(actual,t)||actual.pack)throw Error("Importation non confirmée. Vérifie le répertoire natif avant de réessayer.");
 if((folderId(actual)||null)!==(folder||null))throw Error("Le document a été créé (ID "+actual.id+"), mais le dossier n’est pas confirmé. Vérifie le répertoire natif.");
 if(nativeCreateSubtyped(t)&&actual.type!==raw.d.type)throw Error("Le document a été créé, mais son type a changé (ID "+actual.id+"). Vérifie la copie native.");
 if(!sameOwnership(actual,ownership(false)))throw Error("Le document a été créé, mais ses droits privés ne sont pas confirmés (ID "+actual.id+"). Vérifie ses permissions.");
 if(t==="JournalEntry"&&listOf(actual.pages).some(p=>Object.entries(p.ownership||{}).some(([k,v])=>v>0&&!game.users.find(u=>u.id===k)?.isGM)))throw Error("Le journal a été créé (ID "+actual.id+"), mais une page a des droits non confirmés. Vérifie ses permissions.");
 if(t==="Scene"&&(actual.active||actual.navigation))throw Error("La scène a été créée (ID "+actual.id+"), mais son état n’est pas confirmé.");
 if(!nativeImportCopies(raw).some(x=>x.id===actual.id))throw Error("Le document a été créé (ID "+actual.id+"), mais son origine n’est pas confirmée. Vérifie le répertoire, ne le recrée pas.");
 return {created:true,doc:actual,copies:[actual]};
}
function contractIdentity(d,p){
 const c=contractRecord(p);if(!c)return "";
 return typeof c.sourceUuid==="string"&&c.sourceUuid?c.sourceUuid:(p.uuid||"JournalEntry."+d.id+".JournalEntryPage."+p.id);
}
function worldContractRaw(ref){
 if(!ref||ref.unresolved||sourceType(ref)!=="JournalEntry"||ref.pack||!ref.pageId)return null;
 const d=worldCollection("JournalEntry")?.get(ref.docId),page=d?.pages?.get(ref.pageId);
 return journalSource(d)&&contractRecord(page)?{d,page,pack:null,type:"JournalEntry"}:null;
}
function contractCandidates(){
 if(!bridgeEnabled())return [];
 const rows=[];
 for(const d of listOf(game.journal)){
  if(!journalSource(d)||!["wanted","work","missions"].includes(d.getFlag?.("world",CONTRACT_REG)))continue;
  for(const p of listOf(d.pages)){
   const c=contractRecord(p),choice=p.getFlag?.("world",CONTRACT_LINK);
   if(!c||!["Principale","Annexe"].includes(choice))continue;
   rows.push({ref:nativeRef(d,p),identity:contractIdentity(d,p),choice});
  }
 }
 return rows;
}
function contractImportPlan(s,rows=contractCandidates()){
 const added=[],blocked=new Set();
 if(!s.cats.some(c=>c[0]==="quests"))return {added,blocked:0};
 const known=new Set(),origins=new Set(),parents=new Set();
 for(const e of s.data){
  if(e.sharedNative)continue;
  if(e.contractBridgeId)origins.add(e.contractBridgeId);
  if(!e.source)continue;
  known.add(sourceKey(e.source));const raw=worldContractRaw(e.source);
  if(raw)origins.add(contractIdentity(raw.d,raw.page));
  if(!e.detached&&sourceType(e.source)==="JournalEntry"&&!e.source.pack&&!e.source.pageId)parents.add(e.source.docId);
 }
 for(const row of rows){
  const key=sourceKey(row.ref);
  if(known.has(key)||origins.has(row.identity))continue;
  if(parents.has(row.ref.docId)){blocked.add(row.ref.docId);continue;}
  added.push({id:"fiche-"+foundry.utils.randomID(),cat:"quests",group:"",title:nativePlaceholder(row.ref),type:row.choice,sub:"",text:"",textHTML:"",art:null,secret:"",facts:[],rel:[],pins:[],source:{...row.ref},journalStyle:"native",hidden:false,detached:false,contractBridgeId:row.identity});
  known.add(key);origins.add(row.identity);
 }
 return {added,blocked:blocked.size};
}
function contractAudienceChanged(s){
 const users=players(),projections=new Map();
 for(const d of docs()){const r=record(d);if(r.kind==="publicEntry"){if(!projections.has(r.id))projections.set(r.id,[]);projections.get(r.id).push(d);}}
 return s.data.some(e=>{
  if(e.sharedNative||!e.source)return false;
  const raw=worldContractRaw(e.source);
  if(!raw&&!e.contractBridgeId)return false;
  // A replaced reference is no longer managed by this bridge.
  if(!raw&&e.contractBridgeId!==("JournalEntry."+e.source.docId+".JournalEntryPage."+e.source.pageId))return false;
  const eligible=!e.hidden&&!e.detached&&s.cats.some(c=>c[0]===e.cat&&!c[3])&&groupAllowed(s.groups,e.cat,e.group);
  const copies=projections.get(e.id)||[];
  return users.some(u=>(eligible&&sourceAllowed(raw,u))!==copies.some(d=>checkedRead(d,u)));
 });
}
async function syncContractState(s){
 if(!isGM||!game.user.isGM)return s;
 const plan=contractImportPlan(s),changed=contractAudienceChanged(s);
 if(plan.blocked)ui.notifications.warn("Codex : "+plan.blocked+" journal(aux) de contrats sont déjà associés en entier. Dissocie le journal si tu préfères une fiche par contrat.");
 if(!plan.added.length&&!changed)return s;
 const next={...s,data:[...s.data,...plan.added]};
 await store.save(next,s.revision);
 if(plan.added.length)ui.notifications.info(plan.added.length+" contrat(s) associé(s) au Codex.");
 return store.load();
}
// Read-only publication diagnosis: never grants or edits permissions.
function checkedRead(d,u){try{return can(d,u);}catch{return false;}}
// Group references are separate from the main category and the existing type of a fiche.
function groupPath(groups,cat,id){
 if(!id)return [];
 const path=[],seen=new Set();
 while(id){
  if(seen.has(id))return null;
  seen.add(id);
  const g=(groups||[]).find(x=>x.id===id);
  if(!g||g.cat!==cat)return null;
  path.unshift(g);id=g.parent||"";
 }
 return path;
}
function groupAllowed(groups,cat,id){const path=groupPath(groups,cat,id);return !!path&&path.every(g=>!g.hidden);}
function groupContains(groups,cat,id,ancestor){const path=groupPath(groups,cat,id);return !!path&&(!ancestor||path.some(g=>g.id===ancestor));}
// A category browser displays direct contents only. Global search is independent.
function entryAtLevel(groups,e,cat,group,gm=false){
 if(e.cat!==cat)return false;
 const id=e.group||"";
 if(id&&!groupPath(groups,cat,id))return gm&&!group; // recover invalid references at the MJ root only
 return id===(group||"");
}
function publicGroups(groups,cats){return (groups||[]).filter(g=>cats.some(c=>c[0]===g.cat)&&groupAllowed(groups,g.cat,g.id)).map(g=>({id:g.id,cat:g.cat,parent:g.parent||"",name:g.name,icon:g.icon,order:g.order}));}
function publicationReport(e,categories,raw,users,config,copies,revision,groups=[]){
 const category=categories.find(c=>c[0]===e.cat),categoryOK=!!category&&!category[3]&&groupAllowed(groups,e.cat,e.group);
 const p=record(config||{getFlag:()=>null})?.payload,publicCategory=p?.cats?.find(c=>c[0]===e.cat);
 const publicCategoryOK=!!publicCategory&&!publicCategory[3]&&groupAllowed(p?.groups,e.cat,e.group),sameRevision=!!p&&p.revision===revision;
 const approval=snapshotPayload(e),snapshotOK=snapshotMode(e)&&snapshotSourceOK(e,raw);
 const matching=copies.filter(d=>{const x=record(d)?.payload;return !!x&&x.cat===e.cat&&(x.group||"")===(e.group||"")&&!x.hidden&&!x.detached&&(snapshotMode(e)?x.snapshotPublished===true&&!x.source&&!!approval&&x.title===approval.title&&x.art===approval.art&&JSON.stringify(x.publishedSections)===JSON.stringify(approval.sections)&&JSON.stringify(storedArtCrop(x.artCrop))===JSON.stringify(approval.art?storedArtCrop(e.artCrop):undefined):!x.snapshotPublished&&(!e.source&&!x.source||!!e.source&&!!x.source&&sourceKey(e.source)===sourceKey(x.source)));});
 const rows=users.map(u=>{
  const pack=!e.source?.pack||checkedRead(raw?.pack,u),doc=!e.source||checkedRead(raw?.d,u),page=!e.source?.pageId||checkedRead(raw?.page,u);
  const source=snapshotMode(e)?snapshotOK:!e.source||!!raw&&pack&&doc&&page&&sourceAllowed(raw,u);
  const expected=!e.hidden&&!e.detached&&categoryOK&&source;
  const configOK=checkedRead(config,u)&&publicCategoryOK;
  const projection=matching.some(d=>checkedRead(d,u));
  const readable=configOK&&projection&&source&&(!snapshotMode(e)||expected);
  const stale=copies.some(d=>checkedRead(d,u))&&(!expected||!projection);
  return {user:u.name,pack,doc,page,source,expected,configOK,projection,readable,stale};
 });
 const expected=rows.filter(r=>r.expected).length,readable=rows.filter(r=>r.readable).length;
 const mismatch=rows.some(r=>r.stale||r.expected!==r.readable);
 let status;
 if(mismatch||!sameRevision)status='À resynchroniser';
 else if(e.hidden)status='MJ uniquement';
 else if(!categoryOK||!expected&&users.length)status='Publication bloquée';
 else if(!users.length)status='Aucun joueur configuré';
 else if(readable===users.length)status='Publiée';
 else status='Publication partielle';
 return {categoryOK,publicCategoryOK,sameRevision,expected,readable,mismatch,status,rows,copyCount:copies.length};
}
function sourceAudience(raw){return players().filter(u=>sourceAllowed(raw,u)).map(u=>u.id)}
// A source whose permission is not universal cannot have its label in a shared link.
function allReaders(raw){return !!raw&&players().every(u=>sourceAllowed(raw,u))}
function journalPages(raw){
 if(!raw||raw.d.documentName!=="JournalEntry")return [];
 return raw.page?[raw.page]:listOf(raw.d.pages);
}
function nativePages(raw,gm){
 if(!raw||raw.d.documentName!=="JournalEntry")return [];
 if(gm)return journalPages(raw);
 const readers=isGM?players():[game.user];
 return journalPages(raw).filter(p=>readers.length>0&&readers.every(u=>sourceAllowed(raw,u)&&checkedRead(p,u)&&contractReadable(p,u)));
}
function nativeTitle(raw){const c=contractRaw(raw);return c?c.title:raw?.page?raw.page.name+" · "+raw.d.name:raw?.d?.name||"Source indisponible"}
function nativePicture(raw,gm){
 if(!raw)return null;
 // Non-journal sources: use only the native portrait/icon, or the scene thumbnail.
 // Never infer a description from system-specific data (may contain GM secrets).
 if(raw.d.documentName!=="JournalEntry"){
  const img=raw.d.documentName==="Scene"?raw.d.thumb:raw.d.img;
  return safeArt(img)?img:null;
 }
 const c=contractRaw(raw);if(c&&safeArt(c.image))return c.image;
 const pages=nativePages(raw,gm);
 return pages.find(p=>p.type==="image"&&safeArt(p.src))?.src||null;
}
// Original journal mode: preserve presentation, not scripts, arbitrary CSS, or private sections.
const journalStyleOf=e=>e?.source&&sourceType(e.source)==="JournalEntry"&&e.journalStyle==="native"?"native":"codex";
const isQuestType=x=>x==="Principale"||x==="Annexe";
const journalImagePath=x=>{
 if(!safeArt(x)||/[\x00-\x1f\x7f"'<>?#\\]/.test(x))return false;
 try{const p=decodeURIComponent(x);return safeArt(p)&&!/[\x00-\x1f\x7f"'<>?#\\%]/.test(p)&&!p.split("/").some(part=>part==="."||part==="..")&&!p.includes("//");}catch{return false;}
};
const journalCSSProperties=new Set(("color background background-color background-image background-position background-position-x background-position-y background-size background-repeat background-attachment background-origin background-clip font font-family font-size font-style font-weight font-variant font-stretch line-height text-align text-transform text-decoration text-decoration-line text-decoration-color text-decoration-style text-indent text-shadow letter-spacing word-spacing white-space overflow-wrap word-break display box-sizing width min-width max-width height min-height max-height aspect-ratio margin margin-top margin-right margin-bottom margin-left padding padding-top padding-right padding-bottom padding-left border border-width border-style border-color border-top border-right border-bottom border-left border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-radius border-top-left-radius border-top-right-radius border-bottom-left-radius border-bottom-right-radius box-shadow border-collapse border-spacing table-layout vertical-align object-fit object-position flex flex-flow flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-content align-self justify-content justify-items justify-self gap row-gap column-gap grid-template-columns grid-template-rows grid-auto-flow grid-column grid-row list-style-type list-style-position float clear transform").split(" "));
const journalCSSFunctions=new Set(["rgb","rgba","hsl","hsla","hwb","lab","lch","oklab","oklch","color","linear-gradient","radial-gradient","repeating-linear-gradient","repeating-radial-gradient","calc","min","max","clamp","repeat","minmax","fit-content","rotate"]);
function safeJournalCSSValue(prop,value){
 if(typeof value!=="string"||!value||value.length>2400||/[\x00-\x1f\x7f\\<>{};]/.test(value)||/\/\*/.test(value))return null;
 if(prop==="background-attachment"&&/fixed/i.test(value))return null;
 if(prop==="display"&&!/^(block|inline|inline-block|flex|inline-flex|grid|inline-grid|table|table-row|table-cell|table-header-group|table-row-group|table-footer-group|list-item|contents)$/i.test(value))return null;
 if(prop==="transform"&&!/^rotate\(\s*-?\d+(?:\.\d+)?deg\s*\)$/i.test(value))return null;
 const images=prop==="background"||prop==="background-image";
 let invalid=false;
 // Strip validated URL tokens from the function inspection; reconstruct only relative image paths.
 const result=value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,(m,a,b,c)=>{
  const path=String(a??b??c??"").trim();if(!images||!journalImagePath(path)){invalid=true;return "";}return 'url("'+path+'")';
 });
 if(invalid)return null;
 const check=result.replace(/url\("[^"]*"\)/gi,"");
 for(const m of check.matchAll(/([\w-]+)\s*\(/g))if(!journalCSSFunctions.has(m[1].toLowerCase()))return null;
 // Prevent alternate CSS resource mechanisms and global keywords which may import host values.
 if(/(?:@|!important|\b(?:expression|javascript|behavior|revert-layer|revert|inherit|unset)\b)/i.test(check))return null;
 return result;
}
function cleanJournalStyle(style){
 const out=[];
 if(!style)return "";
 for(const prop of Array.from(style)){
  if(!journalCSSProperties.has(prop))continue;
  const value=safeJournalCSSValue(prop,style.getPropertyValue(prop).trim());
  if(value!==null)out.push(prop+":"+value);
 }
 return out.join(";");
}
function cleanJournalHTML(html,gm,mode="codex"){
 // Template contents are inert; untrusted source markup is never attached to the live DOM.
 const template=document.createElement("template");template.innerHTML=String(html||"");
 const original=mode==="native";
 const allowed=new Set(["P","DIV","SECTION","ARTICLE","HEADER","FOOTER","MAIN","ASIDE","SPAN","H1","H2","H3","H4","H5","H6","STRONG","B","EM","I","U","S","DEL","INS","SMALL","MARK","BR","HR","BLOCKQUOTE","UL","OL","LI","TABLE","CAPTION","COLGROUP","COL","THEAD","TBODY","TFOOT","TR","TH","TD","FIGURE","FIGCAPTION","IMG","PRE","CODE","SUP","SUB","DL","DT","DD"]);
 const blocked=new Set(["SCRIPT","STYLE","IFRAME","OBJECT","EMBED","FORM","INPUT","BUTTON","VIDEO","AUDIO","SVG","MATH","LINK","META","TEMPLATE","NOSCRIPT","CANVAS","SLOT"]);
 const voidTags=new Set(["BR","HR","IMG","COL"]);
 function attr(name,value){return ' '+name+'="'+escapeHTML(value)+'"'}
 function walk(n){
  if(n.nodeType===3)return escapeHTML(n.textContent);
  if(n.nodeType!==1||blocked.has(n.tagName))return "";
  const style=n.style;
  // Do not turn hidden HTML into visible text when removing its original CSS.
  if(n.hasAttribute("hidden")||n.getAttribute("aria-hidden")==="true"||style?.display==="none"||["hidden","collapse"].includes(style?.visibility)||style?.opacity==="0"||style?.contentVisibility==="hidden")return "";
  if(!gm&&(n.classList.contains("secret")||n.hasAttribute("data-secret")))return "";
  const tag=n.tagName.toLowerCase();
  if(!allowed.has(n.tagName))return Array.from(n.childNodes).map(walk).join("");
  let attrs="";
  if(n.tagName==="IMG"){
   const src=n.getAttribute("src");if(!journalImagePath(src))return "";
   attrs+=attr("src",src)+attr("alt",n.getAttribute("alt")||"");
   for(const a of ["width","height"]){const v=n.getAttribute(a);if(v&&/^\d{1,4}%?$/.test(v))attrs+=attr(a,v);}
  }
  if(["TD","TH"].includes(n.tagName))for(const a of ["colspan","rowspan"]){const v=n.getAttribute(a);if(v&&/^[1-9]\d?$/.test(v))attrs+=attr(a,v);}
  if(n.tagName==="OL"){const start=n.getAttribute("start");if(start&&/^-?\d{1,5}$/.test(start))attrs+=attr("start",start);}
  if(original){const safe=cleanJournalStyle(style);if(safe)attrs+=attr("style",safe);}
  if(voidTags.has(n.tagName))return "<"+tag+attrs+">";
  return "<"+tag+attrs+">"+Array.from(n.childNodes).map(walk).join("")+"</"+tag+">";
 }
 return Array.from(template.content.childNodes).map(walk).join("");
}
const nativeJournalCSS=`
:host{display:block;min-width:0;max-width:100%;overflow:auto;contain:layout paint style;box-sizing:border-box;color:#30251e;background:#fffdf6!important;background-color:#fffdf6!important;border-radius:4px;padding:2px;font:16px/1.5 Georgia,serif;text-align:left;overflow-wrap:anywhere;isolation:isolate;color-scheme:light}
*,*::before,*::after{box-sizing:border-box;min-width:0}
article,section,header,footer,main,aside,figure{max-width:100%}
img{max-width:100%;height:auto;object-fit:contain}
table{max-width:100%;border-collapse:collapse}
pre{white-space:pre-wrap;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.2}
p{margin:.65em 0}
.cx-native-page-title{font:600 16px/1.35 system-ui,sans-serif;color:#30251e;margin:12px 0 8px;padding:0 6px}
`;
function mountOriginalJournal(host,html,fallback){
 if(!host)return;
 try{
  // Shadow DOM prevents Foundry/Codex theme rules from painting the source.
  const shadow=host.shadowRoot||host.attachShadow({mode:"open"});
  const css=document.createElement("style");css.textContent=nativeJournalCSS;
  const body=document.createElement("div");body.innerHTML=html;shadow.replaceChildren(css,body);
 }catch(err){
  console.warn("Codex : style d’origine indisponible",err);
  const target=host.shadowRoot||host;
  const note=document.createElement("p");note.textContent="Style d’origine indisponible : affichage en mode lecture.";
  const body=document.createElement("div");body.innerHTML=fallback;target.replaceChildren(note,body);
 }
}
function journalReadableBody(html){
 const t=document.createElement("template");t.innerHTML=String(html||"");
 return !!String(t.content.textContent||"").replace(/[\s\u200b\u00a0]/g,"")||!!t.content.querySelector("img[src]")||Array.from(t.content.querySelectorAll("[style]")).some(n=>/background(?:-image)?:[^;]*url\(/i.test(n.getAttribute("style")||""));
}
function journalPageBody(p,gm,mode="codex"){
 if(p.type==="text")return cleanJournalHTML(p.text?.content,gm,mode);
 if(p.type==="image"&&journalImagePath(p.src))return '<img src="'+escapeHTML(p.src)+'" alt="'+escapeHTML(p.name)+'">';
 return "";
}
function nativeContent(raw,gm,mode="codex"){
 if(!raw)return "<p>Source indisponible, supprimée ou non autorisée.</p>";
 if(raw.d.documentName!=="JournalEntry")return "";
 const pages=nativePages(raw,gm);
 return pages.map(p=>{
  const label=(mode==="native"?'<h3 class="cx-native-page-title">':"<h3>")+escapeHTML(p.name)+"</h3>";
  const body=journalPageBody(p,gm,mode);
  if(p.type==="text"||p.type==="image")return label+body+(journalReadableBody(body)?"":"<p>Aucun contenu affichable pour ce compte.</p>");
  return label+"<p>Ce format s’ouvre dans le journal natif.</p>";
 }).join("")||"<p>Aucune page consultable pour ce compte.</p>";
}
// MJ-only audit: distinguish entry access, per-page access and sanitized public content.
function journalPageAudit(raw,users,mode="codex"){
 const pages=journalPages(raw);
 return users.map(u=>({
  user:u.name,entry:sourceAllowed(raw,u),pages:pages.map(p=>{
   const access=sourceAllowed(raw,u)&&checkedRead(p,u)&&contractReadable(p,u);
   if(!access)return {name:p.name,access:false,body:false,reason:"Droits de lecture insuffisants"};
   if(!["text","image"].includes(p.type))return {name:p.name,access:true,body:false,reason:"Format non pris en charge"};
   const body=journalPageBody(p,false,mode),visible=journalReadableBody(body);
   const original=journalReadableBody(journalPageBody(p,true,mode));
   return {name:p.name,access:true,body:visible,reason:visible?"Contenu lisible":original?"Contenu masqué par le filtre joueur":"Pas de contenu exploitable"};
  })
 }));
}
// Only show Presentation when there is content to read, or a source error to report.
function presentationHTML(e,raw,gm,mode=journalStyleOf(e)){
 const text=richOf(e),written=e.snapshotPublished?!!plainRich(text):String(e.text??"").trim().length>0||!!plainRich(text);
 // An illustrated character does not need a duplicate native appearance section.
 const illustratedCharacter=e.cat==="characters"&&e.source&&sourceType(e.source)==="Actor"&&(safeArt(e.art)||!!nativePicture(raw,gm));
 const fields=nativeFieldDisplay(e,raw,gm).main.filter(f=>!illustratedCharacter||!["apparence","appearance"].includes(foldText(f.label)));
 if(e.source&&sourceType(e.source)!=="JournalEntry"&&raw&&!written&&!fields.length)return "";
 if(e.snapshotPublished&&!written&&!e.publishedSections?.length)return "";
 const heading=uiMarkup('<h2 class="cx-h2">Présentation</h2>');
 const prose=written?'<div class="cx-prose cx-rich">'+text+'</div>':!e.source&&!e.snapshotPublished?'<p class="cx-prose">–</p>':"";
 const source=!e.source?"":mode==="native"?'<div id="cx-native-isolated" class="cx-native-content"></div>':((html)=>html?'<section class="cx-native-content cx-prose">'+html+'</section>':"")(nativeContent(raw,gm));
 const toggle=e.source&&sourceType(e.source)==="JournalEntry"?'<button type="button" class="cx-action" data-action="journal-local-style">'+(mode==="native"?tr("Lire en style Codex"):tr("Voir le style d’origine"))+'</button>':"";
 return heading+prose+toggle+source+snapshotSectionHTML(e)+fields.map(f=>'<section class="cx-prose cx-native-content"><h3>'+escapeHTML(f.label)+(gm&&f.private?tr(' · MJ'):'')+'</h3>'+f.html+'</section>').join("");
}
// Rich-text storage is a restricted, inert HTML subset; old plain texts remain compatible.
function richOf(e,k="text"){const h=e?.[k+"HTML"];return typeof h==="string"?cleanRich(h):escapeHTML(e?.[k]??"").replace(/\r?\n/g,"<br>");}
const foldText=t=>String(t??"").normalize("NFKC").replace(/\s+/g," ").trim().toLocaleLowerCase("fr");
const sensitivePath=sensitiveNativePath;
const systemID=()=>game.system?.id||"";
const validFieldPath=p=>typeof p==="string"&&p.length<=240&&(p==="description"||/^system(?:\.[\p{L}\p{N}_-]+){1,9}$/u.test(p))&&!p.split(".").some(x=>["__proto__","prototype","constructor"].includes(x));
const fieldLabel=p=>{if(p==="description")return "Description";const parts=p.split(".").slice(1);const last=parts.at(-1);const name=/^(value|text|content|html)$/i.test(last)&&parts.length>1?parts.at(-2):last;return name.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/[_-]/g," ").replace(/^./,x=>x.toUpperCase());};
// "Label" is display metadata, not narrative content.
const isNativeTextFieldPath=p=>validFieldPath(p)&&foldText(fieldLabel(p))!=="label";
const cachedSourceSystem=new WeakMap(),cachedNativeStats=new WeakMap();
function nativeStats(raw){if(!raw||raw.type!=="Actor")return [];if(!cachedNativeStats.has(raw))cachedNativeStats.set(raw,mappedStatRows(sourceSystem(raw),systemID()));return cachedNativeStats.get(raw);}
function sourceSystem(raw){if(!raw)return null;if(cachedSourceSystem.has(raw))return cachedSourceSystem.get(raw);let sys=null;try{sys=raw.d?.toObject?.()?.system??raw.d?.system??null;}catch{}cachedSourceSystem.set(raw,sys);return sys;}
function nativeFieldValue(raw,path){
 if(!validFieldPath(path))return null;
 if(path==="description"){const v=raw?.d?.description??raw?.d?.toObject?.()?.description;return typeof v==="string"&&v.trim()?v:null;}
 let v=sourceSystem(raw);
 for(const key of path.split(".").slice(1)){if(!v||typeof v!=="object"||Array.isArray(v)||!Object.hasOwn(v,key))return null;v=v[key];}
 if(raw?.type==="Actor"&&statFieldPath(path,systemID())&&(typeof v==="number"&&Number.isFinite(v)||typeof v==="string"&&/^[+-]?\d+(?:[.,]\d+)?$/.test(v.trim()))){
  return nativeStats(raw).find(r=>r.path===path)?.value??null;
 }
 return typeof v==="string"&&v.trim()?v:null;
}
function discoverNativeFields(raw){
 if(!raw||raw.type==="JournalEntry"||raw.d.documentName==="JournalEntry")return [];
 const sys=sourceSystem(raw),list=[],stats=nativeStats(raw),statPaths=new Set(stats.map(r=>r.path));let visited=0;
 function walk(o,path,depth){
  if(depth>8||!o||typeof o!=="object"||Array.isArray(o)||list.length>=100||visited++>2500)return;
  for(const [k,v] of Object.entries(o)){
   const p=path+"."+k;if(!validFieldPath(p)||statPaths.has(p))continue;
   if(typeof v==="string"&&isNativeTextFieldPath(p)&&v.trim()&&v.length<=200000&&!/^(?:https?:|data:|[\w/.-]+\.(?:png|webp|jpg|svg|mp3|ogg|webm)$)/i.test(v.trim())&&!/(?:^|\.)(?:id|uuid|img|icon|formula|type|source|slug|key|path|_id)$/i.test(p)){
    if(v.trim().length>=25||/(?:desc|bio|hist|note|lore|habitat|comport|texte|text|content|detail|résum|resume|apparence|origine|background|personnal|flavor|aspect|environnement)/i.test(p))list.push({path:p,label:fieldLabel(p),sensitive:sensitivePath(p)});
   }else if(v&&typeof v==="object")walk(v,p,depth+1);
   if(list.length>=100)break;
  }
 }
 if(nativeFieldValue(raw,"description"))list.push({path:"description",label:"Description",sensitive:false});
 walk(sys,"system",0);
 list.sort((a,b)=>descriptionPriority(a.path,systemID())-descriptionPriority(b.path,systemID()));
 return [...list,...stats.filter(r=>validFieldPath(r.path)&&isNativeTextFieldPath(r.path)).map(r=>({...r,numeric:true,sensitive:false}))].slice(0,200);
}
function selectedFields(e,publicOnly=false){
 const seen=new Set(),out=[];
 for(const x of Array.isArray(e?.nativeFields)?e.nativeFields:[]){
  if(!isNativeTextFieldPath(x?.path)||seen.has(x.path)||!["main","rail"].includes(x.place)||!["mj","public"].includes(x.audience))continue;
  if(publicOnly&&(x.audience!=="public"||sensitivePath(x.path)))continue;
  if(x.audience==="public"&&sensitivePath(x.path))continue;
  seen.add(x.path);out.push({path:x.path,place:x.place,audience:x.audience});if(out.length>=200)break;
 }
 return out;
}
function nativeFieldDisplay(e,raw,gm){
 const main=[],rail=[],seen=new Set((e?.facts||[]).map(([k,v])=>foldText(v))),factNames=new Set((e?.facts||[]).map(([k])=>foldText(k)));
 if(!e?.source||!raw||!sourceAllowed(raw,game.user))return {main,rail};
 const original=foldText(e.text);if(original)seen.add(original);
 for(const f of selectedFields(e,!gm).sort((a,b)=>a.place===b.place?0:a.place==="rail"?-1:1)){
  const value=nativeFieldValue(raw,f.path),numeric=raw.type==="Actor"&&statFieldPath(f.path,systemID())&&/^[+-]?\d+(?:[.,]\d+)?$/.test(value||""),label=numeric?numericFieldLabel(f.path,systemID()):fieldLabel(f.path);
  if(!value||factNames.has(foldText(label)))continue;
  // A plain string must be escaped rather than interpreted as markup.
  const source=/<[a-z][^>]*>/i.test(value)?value:escapeHTML(value).replace(/\r?\n/g,"<br>");
  const html=cleanJournalHTML(source,gm,"native");
  const plain=plainRich(html);
  const key=numeric?foldText(label)+":"+foldText(plain):foldText(plain);if(!key||seen.has(key))continue;seen.add(key);
  (f.place==="rail"?rail:main).push({label,html,plain,private:f.audience==="mj"});
 }
 return {main,rail};
}
// Codex-authored discovery blocks. Public projections are allow-listed, not CSS-hidden.
function discoveryBlocks(e,publicOnly=false){
 const blocks=[],seen=new Set();
 for(const x of Array.isArray(e?.discoveries)?e.discoveries:[]){
  if(!x||typeof x.id!=="string"||!/^discovery-[a-zA-Z0-9_-]{1,80}$/.test(x.id)||seen.has(x.id))continue;
  if(publicOnly&&x.revealed!==true)continue;
  const title=String(x.title??"").trim().slice(0,160);
  if(!title)continue;
  seen.add(x.id);
  blocks.push({id:x.id,title,textHTML:cleanRich(x.textHTML),revealed:x.revealed===true,place:x.place==="rail"?"rail":"main"});
 }
 return blocks;
}
function discoverySearch(e,gm){
 return discoveryBlocks(e,!gm).map(x=>x.title+" "+plainRich(x.textHTML)).join(" ");
}
function discoveryJournalHTML(e,privateDoc){
 return discoveryBlocks(e,!privateDoc).map(x=>"<section><h2>"+escapeHTML(x.title)+(privateDoc&&!x.revealed?" · MJ uniquement":"")+"</h2><div>"+x.textHTML+"</div></section>").join("");
}
function skillSelections(e,publicOnly=false){
 if(!e?.source||sourceType(e.source)!=="Actor")return [];
 const seen=new Set(),out=[];
 for(const x of Array.isArray(e.nativeSkills)?e.nativeSkills:[]){
  if(!x||typeof x.id!=="string"||!/^[a-zA-Z0-9_-]{1,100}$/.test(x.id)||seen.has(x.id)||publicOnly&&x.revealed!==true)continue;
  seen.add(x.id);out.push({id:x.id,revealed:x.revealed===true,showValue:x.showValue===true});
 }
 return out;
}
function validSkillId(id){return typeof id==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(id);}
function skillSelectionFromChoices(old,rows,choices){
 const picked=rows.flatMap(r=>{
  const c=choices.get(r.id);if(!c||!validSkillId(r.id)||!(c.add||c.reveal||c.value))return [];
  return [{id:r.id,revealed:c.reveal===true,showValue:!!r.value&&c.value===true}];
 });
 return [...picked,...old.filter(x=>!rows.some(r=>r.id===x.id))];
}
function skillItemType(type){return profileSkillItem(type,systemID());}
function skillValue(item){return skillNumericValue(item?.system,{systemId:systemID(),embedded:true});}
function nativeSkillRows(raw,user){
 if(!raw||raw.type!=="Actor"||!sourceAllowed(raw,user))return [];
 const embedded=listOf(raw.d?.items).filter(item=>skillItemType(item.type)&&validSkillId(item.id)&&checkedRead(item,user)).map(item=>({id:item.id,name:String(item.name||"Compétence"),value:skillValue(item),item}));
 // Some systems expose a derived skill catalogue built from embedded Items.
 // Prefer actual owned Items to avoid duplicates and permission bypass.
 const profile=systemProfile(systemID());
 const hasSkillItems=listOf(raw.d?.items).some(item=>skillItemType(item.type));
 const mapped=profile.preferItems||hasSkillItems?[]:mappedSkillRows(sourceSystem(raw),systemID(),v=>game.i18n?.localize?.(v)||v);
 // Preserve embedded references even on systems whose actor contains a parallel derived list.
 return [...embedded,...mapped].sort((a,b)=>a.name.localeCompare(b.name,"fr"));
}
function readableSkills(e,raw,gm,user,allUsers=[]){
 const refs=skillSelections(e,!gm);if(!refs.length)return [];
 const rows=nativeSkillRows(raw,user);
 return refs.flatMap(ref=>{
  const r=rows.find(x=>x.id===ref.id);
  if(!r)return gm?[{ref,name:"Compétence indisponible",value:null,missing:true}]:[];
  if(!gm&&user.isGM&&!allUsers.every(u=>sourceAllowed(raw,u)&&(!r.item||checkedRead(r.item,u))))return [];
  return [{ref,name:r.name,value:gm||ref.showValue?r.value:null,missing:false}];
 });
}
// Frozen, explicitly approved compendium content. No native reference in the public payload.
const snapshotMode=e=>e?.codexPublication?.mode==="snapshot";
function snapshotHTML(html){
 const t=document.createElement("template");t.innerHTML=cleanJournalHTML(html,false,"codex");
 const walker=document.createTreeWalker(t.content,4);
 for(let n=walker.nextNode();n;n=walker.nextNode()){
  n.textContent=n.textContent.replace(/@[A-Za-z][A-Za-z0-9_]*\[[^\]\n]{1,1000}\](?:\{([^}\n]{0,300})\})?/g,(_,label)=>label||"Référence").replace(/\[\[[^\]\n]{1,1000}\]\]/g,"[Jet]");
 }
 return t.innerHTML;
}
function snapshotSections(rows){
 const out=[];let total=0;
 for(const r of Array.isArray(rows)?rows:[]){
  if(typeof r?.label!=="string"||typeof r?.html!=="string"||r.html.length>200000)continue;
  const html=snapshotHTML(r.html);
  if(!journalReadableBody(html)||total+html.length>600000)continue;
  total+=html.length;out.push({label:r.label.slice(0,300),html});
  if(out.length>=100)break;
 }
 return out;
}
function snapshotFacts(rows){
 return (Array.isArray(rows)?rows:[]).filter(r=>Array.isArray(r)&&typeof r[0]==="string"&&typeof r[1]==="string").slice(0,200).map(r=>[r[0].slice(0,300),r[1].slice(0,20000)]);
}
function snapshotPayload(e){
 const p=e?.codexPublication;
 if(!snapshotMode(e)||!e.source?.pack||e.source.unresolved||e.contractBridgeId||p.key!==sourceKey(e.source)||p.version!==1||typeof p.title!=="string"||!p.title.trim())return null;
 return {mode:"snapshot",version:1,key:p.key,title:p.title.slice(0,300),art:safeArt(p.art)?p.art:null,sections:snapshotSections(p.sections),facts:snapshotFacts(p.facts)};
}
function snapshotSourceOK(e,raw){
 return !!snapshotPayload(e)&&!!raw?.pack&&raw.type===sourceType(e.source)&&raw.d.id===e.source.docId&&(raw.d.pack||raw.pack.collection)===e.source.pack&&(raw.page?.id||"")===(e.source.pageId||"")&&sourceAllowed(raw,game.user)&&!journalPages(raw).some(p=>contractRecord(p));
}
function entryAudience(e,raw,users=players()){
 if(snapshotMode(e))return snapshotSourceOK(e,raw)?users.map(u=>u.id):[];
 return users.filter(u=>sourceAllowed(raw,u)).map(u=>u.id);
}
function approvedProjection(e,p){
 const {source,nativeFields,nativeSkills,journalStyle,artCrop,...base}=p;
 const approved=snapshotPayload(e);
 if(!approved)throw Error("Publication sélective invalide.");
 return {...base,title:approved.title,art:approved.art,...(approved.art&&artCrop?{artCrop}:{}),textHTML:richOf(e),snapshotPublished:true,publishedSections:approved.sections,
  facts:[...base.facts,...approved.facts.filter(([k,v])=>!base.facts.some(([a,b])=>foldText(a)===foldText(k)&&foldText(b)===foldText(v)))],
  text:[base.text,...approved.sections.map(r=>plainRich(r.html)),...approved.facts.map(r=>r.join(" "))].filter(Boolean).join("\n")};
}
function snapshotSectionHTML(e){
 return snapshotSections(e?.publishedSections).map(r=>'<section class="cx-prose cx-native-content"><h3>'+escapeHTML(r.label)+'</h3>'+r.html+'</section>').join("");
}
function storedEntry(e){
 const x=clone(e);
 const crop=storedArtCrop(x.artCrop);if(crop)x.artCrop=crop;else delete x.artCrop;
 if(typeof x.textHTML==="string")x.textHTML=cleanRich(x.textHTML);
 if(typeof x.secretHTML==="string")x.secretHTML=cleanRich(x.secretHTML);
 if(x.nativeFields)x.nativeFields=selectedFields(x);
 if(x.discoveries)x.discoveries=discoveryBlocks(x);
 if(x.nativeSkills)x.nativeSkills=skillSelections(x);
 if(snapshotMode(x))x.codexPublication=snapshotPayload(x)||{mode:"snapshot",version:1};else delete x.codexPublication;
 if(x.source){x.title=nativePlaceholder(x.source);delete x._native;delete x._runtime;delete x.sharedNative;}
 return x;
}
function sharedEntries(cats,entries){
 if(!cats.some(c=>c[0]==="notes"&&(isGM||!c[3])))return [];
 const associated=new Set(entries.filter(e=>!e.detached&&e.source&&sourceType(e.source)==="JournalEntry"&&!e.source.pageId&&!e.source.pack&&!e.hidden).map(e=>e.source.docId));
 return listOf(game.journal).filter(d=>journalSource(d)&&can(d,game.user)&&d.getFlag(SCOPE,SHARE_KEY)===true&&!associated.has(d.id))
 .map(d=>({id:"native-share-"+d.id,cat:"notes",title:"Journal associé",type:"Journal partagé",sub:"Journal natif",text:"",art:null,facts:[],rel:[],pins:[],hidden:false,source:nativeRef(d),sharedNative:true}));
}

// Home data belongs to the campaign, not individual appearance preferences.
function homeSettings(raw={}){
 raw=raw&&typeof raw==="object"?raw:{};
 const short=k=>String(raw[k]??"").trim().slice(0,160);
 const textHTML=typeof raw.textHTML==="string"?cleanRich(raw.textHTML):escapeHTML(raw.text??"").replace(/\r?\n/g,"<br>");
 const featured=Array.isArray(raw.featured)?[...new Set(raw.featured.filter(x=>typeof x==="string"&&x.length<=160))].slice(0,12):[];
 return {universe:short("universe"),campaign:short("campaign"),subtitle:short("subtitle"),primary:raw.primary==="world"?"world":"campaign",showUniverse:raw.showUniverse!==false,showCampaign:raw.showCampaign!==false,art:safeArt(raw.art)?raw.art:null,textHTML,text:plainRich(textHTML),explore:raw.explore!==false,showFeatured:raw.showFeatured===true,featured};
}
function homeTitles(h){
 const world=h.showUniverse?h.universe:"",campaign=h.showCampaign?h.campaign:"";
 const first=h.primary==="world"?world:campaign,second=h.primary==="world"?campaign:world;
 return {main:first||second||"Le Codex",secondary:first&&second&&first!==second?second:"",subtitle:h.subtitle};
}
function publicHome(raw,allowed){
 const h=homeSettings(raw);
 return {...h,featured:h.showFeatured?h.featured.filter(id=>allowed.has(id)):[]};
}
// Timeline storage is a single campaign catalogue; membership is a reference, never a copy.
const timelineIcons=[["sun","Soleil"],["moon","Lune"],["swords","Combat"],["crown","Couronne"],["landmark","Monument"],["flame","Flamme"],["skull","Mort"],["scroll-text","Document"],["heart","Vie"],["sparkles","Magie"],["hourglass","Temps"],["map-pin","Lieu"],["users","Personnages"],["star","Événement"]];
const timelineId=(id,prefix)=>typeof id==="string"&&new RegExp("^"+prefix+"-[a-zA-Z0-9_-]{1,80}$").test(id);
function timelineModel(raw){
 const model={timelines:[],events:[]},seen=new Set(),short=(x,n=160)=>String(x??"").trim().slice(0,n);
 for(const t of Array.isArray(raw?.timelines)?raw.timelines:[]){
  if(!timelineId(t?.id,"tl")||seen.has(t.id)||!short(t.title))continue;
  seen.add(t.id);model.timelines.push({id:t.id,title:short(t.title),public:t.public===true});
 }
 const tids=new Set(model.timelines.map(t=>t.id));seen.clear();
 for(const e of Array.isArray(raw?.events)?raw.events:[]){
  if(!timelineId(e?.id,"ev")||seen.has(e.id)||!short(e.title))continue;
  const timelines=[...new Set((Array.isArray(e.timelines)?e.timelines:[]).filter(id=>tids.has(id)))];
  if(!timelines.length)continue;
  const kind=["point","period","unknown"].includes(e.kind)?e.kind:"point";
  const textHTML=cleanRich(typeof e.textHTML==="string"?e.textHTML:escapeHTML(e.text??""));
  const links=[...new Set((Array.isArray(e.links)?e.links:[]).filter(id=>typeof id==="string"&&id.length>0&&id.length<=160))];
  seen.add(e.id);model.events.push({id:e.id,title:short(e.title),kind,date:kind==="unknown"?"":short(e.date),end:kind==="period"?short(e.end):"",rank:Number.isFinite(e.rank)?Math.max(-999999,Math.min(999999,Math.trunc(e.rank))):0,icon:timelineIcons.some(x=>x[0]===e.icon)?e.icon:"hourglass",art:safeArt(e.art)?e.art:null,textHTML,public:e.public===true,timelines,links});
 }
 return model;
}
function timelineOrder(events){return [...events].sort((a,b)=>a.rank-b.rank||a.id.localeCompare(b.id));}
function publicTimeline(raw,allowed,historyPublic){
 if(!historyPublic)return {timelines:[],events:[]};
 const m=timelineModel(raw),timelines=m.timelines.filter(t=>t.public),ids=new Set(timelines.map(t=>t.id));
 const events=timelineOrder(m.events.filter(e=>e.public&&e.timelines.some(id=>ids.has(id)))).map((e,i)=>({...e,rank:(i+1)*10,timelines:e.timelines.filter(id=>ids.has(id)),links:e.links.filter(id=>allowed.has(id))}));
 return {timelines,events};
}
function timelineDelete(m,id){
 return {timelines:m.timelines.filter(t=>t.id!==id),events:m.events.map(e=>({...e,timelines:e.timelines.filter(t=>t!==id)})).filter(e=>e.timelines.length)};
}
function timelineMove(m,id,tid,step){
 const all=timelineOrder(m.events),list=all.filter(e=>e.timelines.includes(tid)),i=list.findIndex(e=>e.id===id),j=i+step;
 if(i<0||j<0||j>=list.length)return null;
 const a=all.findIndex(e=>e.id===list[i].id),b=all.findIndex(e=>e.id===list[j].id);
 [all[a],all[b]]=[all[b],all[a]];
 return {...m,events:all.map((e,n)=>({...e,rank:(n+1)*10}))};
}
function timelineDate(e){return e.kind==="unknown"?tr("Date inconnue"):e.kind==="period"?[e.date,e.end].filter(Boolean).join(" — ")||tr("Période indéterminée"):e.date||tr("Date non précisée");}

// The network catalogue lives in the configurations, never in the appearance preferences.
function networkCategoryList(cats,gm){const list=clone(cats);if(gm&&!list.some(c=>c[0]==="networks"))list.push(clone(canonicalCats.find(c=>c[0]==="networks")));return list;}
const NET_W=2000,NET_H=1400,NET_NW=180,NET_NH=130;
const netId=(v,p)=>typeof v==="string"&&new RegExp("^"+p+"-[a-zA-Z0-9_-]{1,80}$").test(v);
const netEntryId=v=>typeof v==="string"&&v.length>0&&v.length<=160;
const netLimit=(n,max)=>Math.round(Math.max(0,Math.min(max,Number.isFinite(n)?n:0)));
const netColor=v=>typeof v==="string"&&/^#[a-f0-9]{6}$/i.test(v)?v:"#826e4d";
const NET_SIDES=["top","right","bottom","left"];
const netSide=v=>NET_SIDES.includes(v)?v:"auto";
function networkAnchor(n,side){
 const p={top:[n.x+NET_NW/2,n.y,0,-1],right:[n.x+NET_NW,n.y+NET_NH/2,1,0],bottom:[n.x+NET_NW/2,n.y+NET_NH,0,1],left:[n.x,n.y+NET_NH/2,-1,0]};
 return p[side]||null;
}
function networkNearestSide(n,x,y){
 return NET_SIDES.reduce((best,side)=>{const p=networkAnchor(n,side),q=networkAnchor(n,best);return Math.hypot(p[0]-x,p[1]-y)<Math.hypot(q[0]-x,q[1]-y)?side:best;},"top");
}
function networkCurve(a,b,fromSide,toSide,offset=0){
 const legacy=networkEndpoints(a,b);
 if(netSide(fromSide)==="auto"&&netSide(toSide)==="auto"){
  const [x1,y1,x2,y2]=legacy,dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy),mx=(x1+x2)/2+(len?-dy/len*offset:0),my=(y1+y2)/2+(len?dx/len*offset:0);
  return {path:"M"+x1+" "+y1+" Q"+mx+" "+my+" "+x2+" "+y2,x:(x1+2*mx+x2)/4,y:(y1+2*my+y2)/4};
 }
 const u=networkAnchor(a,netSide(fromSide)==="auto"?networkNearestSide(a,b.x+NET_NW/2,b.y+NET_NH/2):fromSide);
 const v=networkAnchor(b,netSide(toSide)==="auto"?networkNearestSide(b,a.x+NET_NW/2,a.y+NET_NH/2):toSide);
 const dx=v[0]-u[0],dy=v[1]-u[1],len=Math.hypot(dx,dy),d=Math.max(42,Math.min(180,len*.34)),ox=len?-dy/len*offset:0,oy=len?dx/len*offset:0;
 const x1=u[0]+u[2]*d+ox,y1=u[1]+u[3]*d+oy,x2=v[0]+v[2]*d+ox,y2=v[1]+v[3]*d+oy;
 return {path:"M"+u[0]+" "+u[1]+" C"+x1+" "+y1+" "+x2+" "+y2+" "+v[0]+" "+v[1],x:(u[0]+3*x1+3*x2+v[0])/8,y:(u[1]+3*y1+3*y2+v[1])/8};
}
const NET_SHAPES=["straight","curve","orthogonal"];
const netShape=(v,f="straight")=>NET_SHAPES.includes(v)?v:f;
function networkLegacyShape(e){return netSide(e.fromSide)!=="auto"||netSide(e.toSide)!=="auto"?"curve":"straight";}
function networkPolyline(points){
 const compact=points.filter((p,i)=>!i||p[0]!==points[i-1][0]||p[1]!==points[i-1][1]);
 const lengths=compact.slice(1).map((p,i)=>Math.hypot(p[0]-compact[i][0],p[1]-compact[i][1]));
 let half=lengths.reduce((a,b)=>a+b,0)/2,x=compact[0][0],y=compact[0][1];
 for(let i=0;i<lengths.length;i++){if(half<=lengths[i]){const k=lengths[i]?half/lengths[i]:0;x=compact[i][0]+k*(compact[i+1][0]-compact[i][0]);y=compact[i][1]+k*(compact[i+1][1]-compact[i][1]);break;}half-=lengths[i];}
 return {path:compact.map((p,i)=>(i?" L":"M")+p[0]+" "+p[1]).join(""),x,y};
}
function networkOrthogonal(a,b,fromSide,toSide,offset=0){
 const sa=netSide(fromSide)==="auto"?networkNearestSide(a,b.x+NET_NW/2,b.y+NET_NH/2):fromSide;
 const sb=netSide(toSide)==="auto"?networkNearestSide(b,a.x+NET_NW/2,a.y+NET_NH/2):toSide;
 const u=networkAnchor(a,sa),v=networkAnchor(b,sb),gap=28;
 const clearance=(p,n)=>{
  let d=Infinity;
  if(p[2]&&p[1]>n.y&&p[1]<n.y+NET_NH)d=p[2]>0?n.x-p[0]:p[0]-(n.x+NET_NW);
  if(p[3]&&p[0]>n.x&&p[0]<n.x+NET_NW)d=p[3]>0?n.y-p[1]:p[1]-(n.y+NET_NH);
  return d>=0?Math.min(gap,d/2):gap;
 };
 const da=clearance(u,b),db=clearance(v,a);
 const start=[u[0]+u[2]*da,u[1]+u[3]*da],end=[v[0]+v[2]*db,v[1]+v[3]*db];
 const [sx,sy]=start,[ex,ey]=end;
 const mx=(sx+ex)/2+offset,my=(sy+ey)/2+offset;
 const xs=[mx,Math.min(a.x,b.x)-gap-Math.abs(offset),Math.max(a.x,b.x)+NET_NW+gap+Math.abs(offset)];
 const ys=[my,Math.min(a.y,b.y)-gap-Math.abs(offset),Math.max(a.y,b.y)+NET_NH+gap+Math.abs(offset)];
 const routes=[[[ex,sy]],[[sx,ey]],...xs.map(x=>[[x,sy],[x,ey]]),...ys.map(y=>[[sx,y],[ex,y]])];
 for(const x of xs)for(const y of ys){routes.push([[x,sy],[x,y],[ex,y]],[[sx,y],[x,y],[x,ey]]);}
 // Score routes by crossings of the two endpoint cards, reversals, length, and bend count.
 // Other cards are deliberately not obstacles in this prototype.
 const intersects=(p,q,n)=>{
  const left=n.x,right=n.x+NET_NW,top=n.y,bottom=n.y+NET_NH;
  if(p[0]===q[0])return p[0]>left&&p[0]<right&&Math.max(Math.min(p[1],q[1]),top)<Math.min(Math.max(p[1],q[1]),bottom);
  if(p[1]===q[1])return p[1]>top&&p[1]<bottom&&Math.max(Math.min(p[0],q[0]),left)<Math.min(Math.max(p[0],q[0]),right);
  return true;
 };
 function score(middle){
  const pts=[u.slice(0,2),start,...middle,end,v.slice(0,2)].filter((p,i,all)=>!i||p[0]!==all[i-1][0]||p[1]!==all[i-1][1]);
  let total=0,previous=null;
  for(let i=1;i<pts.length;i++){
   const p=pts[i-1],q=pts[i],dx=q[0]-p[0],dy=q[1]-p[1];
   total+=Math.abs(dx)+Math.abs(dy);
   if(intersects(p,q,a)||intersects(p,q,b))total+=100000;
   if(previous){if(previous[0]*dx+previous[1]*dy<0)total+=5000;else if(previous[0]*dx+previous[1]*dy===0)total+=12;}
   if(q[0]<0||q[0]>NET_W||q[1]<0||q[1]>NET_H)total+=1500;
   previous=[dx,dy];
  }
  return total;
 }
 let best=routes[0],bestScore=score(best);
 for(const route of routes.slice(1)){const n=score(route);if(n<bestScore){best=route;bestScore=n;}}
 return networkPolyline([u.slice(0,2),start,...best,end,v.slice(0,2)]);
}
function networkEdgePath(a,b,e,offset=0){
 const shape=netShape(e.shape,networkLegacyShape(e));
 if(shape==="orthogonal")return networkOrthogonal(a,b,e.fromSide,e.toSide,offset);
 if(shape==="curve"){
  // Explicit curve with automatic anchors also bends, rather than appearing straight.
  const auto=netSide(e.fromSide)==="auto"&&netSide(e.toSide)==="auto";
  const sa=netSide(e.fromSide),sb=netSide(e.toSide);
  const u=networkAnchor(a,sa==="auto"?networkNearestSide(a,b.x+NET_NW/2,b.y+NET_NH/2):sa);
  const v=networkAnchor(b,sb==="auto"?networkNearestSide(b,a.x+NET_NW/2,a.y+NET_NH/2):sb);
  const dx=v[0]-u[0],dy=v[1]-u[1],aligned=(!dy&&u[2]&&v[2])||(!dx&&u[3]&&v[3]);
  return networkCurve(a,b,e.fromSide,e.toSide,(auto||aligned)?offset+(a.entry<=b.entry?28:-28):offset);
 }
 const [ax,ay,bx,by]=networkEndpoints(a,b);
 const start=networkAnchor(a,netSide(e.fromSide))?.slice(0,2)||[ax,ay],end=networkAnchor(b,netSide(e.toSide))?.slice(0,2)||[bx,by];
 const line=networkPolyline([start,end]);
 // Keep labels for parallel straight links apart without bending their segments.
 const dx=end[0]-start[0],dy=end[1]-start[1],len=Math.hypot(dx,dy);
 if(len){line.x-=dy/len*offset;line.y+=dx/len*offset;}
 return line;
}
function networkModel(raw){
 const boards=[],seen=new Set(),short=(v,n=160)=>String(v??"").trim().slice(0,n);
 for(const b of Array.isArray(raw?.boards)?raw.boards:[]){
  if(!netId(b?.id,"net")||seen.has(b.id)||!short(b.title))continue;
  const nodes=[],ids=new Set(),edges=[],edgeIds=new Set(),imported=new Set();
  for(const n of Array.isArray(b.nodes)?b.nodes:[]){
   if(!netEntryId(n?.entry)||ids.has(n.entry))continue;
   ids.add(n.entry);nodes.push({entry:n.entry,x:netLimit(n.x,NET_W-NET_NW),y:netLimit(n.y,NET_H-NET_NH),public:n.public===true});
  }
  for(const e of Array.isArray(b.edges)?b.edges:[]){
   if(!netId(e?.id,"edge")||edgeIds.has(e.id)||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to)continue;
   const kind=e.kind==="native"?"native":"manual",label=short(e.label),refLabel=kind==="native"?String(e.refLabel??"").slice(0,160):"";
   const key=JSON.stringify([e.from,e.to,refLabel]);if(kind==="native"&&imported.has(key))continue;
   if(kind==="native")imported.add(key);
   edgeIds.add(e.id);edges.push({id:e.id,from:e.from,to:e.to,kind,refLabel,label:kind==="native"?"":label,public:e.public===true,color:netColor(e.color),line:["solid","dash","dot"].includes(e.line)?e.line:"solid",direction:["none","forward","reverse","both"].includes(e.direction)?e.direction:"forward",fromSide:netSide(e.fromSide),toSide:netSide(e.toSide),shape:netShape(e.shape,networkLegacyShape(e))});
  }
  seen.add(b.id);boards.push({id:b.id,title:short(b.title),public:b.public===true,nodes,edges});
 }
 return {boards};
}
function networkNativeRelation(e,entries,publicOnly=false){
 if(e.kind!=="native")return null;
 const from=entries.find(x=>x.id===e.from);
 if(!from||from.detached)return null;
 return (Array.isArray(from.rel)?from.rel:[]).find(r=>Array.isArray(r)&&r[0]===e.to&&String(r[1]??"")===e.refLabel&&(!publicOnly||!r[2]))||null;
}
function networkEdgeLabel(e,entries){return e.kind==="native"?(networkNativeRelation(e,entries)?.[1]||e.refLabel):e.label;}
function publicNetwork(raw,allowed,categoryPublic,entries){
 if(!categoryPublic)return {boards:[]};
 return {boards:networkModel(raw).boards.filter(b=>b.public).map(b=>{
  const nodes=b.nodes.filter(n=>n.public&&allowed.has(n.entry)),ids=new Set(nodes.map(n=>n.entry));
  const edges=b.edges.filter(e=>e.public&&ids.has(e.from)&&ids.has(e.to)&&(e.kind!=="native"||!!networkNativeRelation(e,entries,true)));
  return {id:b.id,title:b.title,public:true,nodes,edges};
 })};
}
function networkRemoveNode(b,id){return {...b,nodes:b.nodes.filter(n=>n.entry!==id),edges:b.edges.filter(e=>e.from!==id&&e.to!==id)};}
function networkImport(b,entries,makeId){
 const ids=new Set(b.nodes.map(n=>n.entry)),edges=[...b.edges],seen=new Set(edges.filter(e=>e.kind==="native").map(e=>JSON.stringify([e.from,e.to,e.refLabel])));
 for(const from of entries.filter(e=>ids.has(e.id)&&!e.detached))for(const r of Array.isArray(from.rel)?from.rel:[]){
  if(!Array.isArray(r)||!ids.has(r[0])||r[0]===from.id)continue;
  const label=String(r[1]??"");if(label.length>160)continue;
  const key=JSON.stringify([from.id,r[0],label]);if(seen.has(key)||edges.length>=250)continue;
  seen.add(key);edges.push({id:makeId(),from:from.id,to:r[0],kind:"native",refLabel:label,label:"",public:false,color:"#826e4d",line:"solid",direction:"forward",shape:"straight"});
 }
 return {...b,edges};
}
function networkPlace(nodes){
 for(let y=32;y<=NET_H-NET_NH;y+=164)for(let x=32;x<=NET_W-NET_NW;x+=220)if(!nodes.some(n=>Math.abs(n.x-x)<NET_NW+12&&Math.abs(n.y-y)<NET_NH+12))return {x,y};
 const n=nodes.length;return {x:netLimit(32+(n%8)*220,NET_W-NET_NW),y:netLimit(32+Math.floor(n/8)*164,NET_H-NET_NH)};
}
function networkEndpoints(a,b){
 const ax=a.x+NET_NW/2,ay=a.y+NET_NH/2,bx=b.x+NET_NW/2,by=b.y+NET_NH/2;
 const dx=bx-ax,dy=by-ay;
 if(!dx&&!dy)return [ax,ay,bx,by];
 const scale=Math.min(.5,dx?NET_NW/2/Math.abs(dx):Infinity,dy?NET_NH/2/Math.abs(dy):Infinity);
 return [ax+dx*scale,ay+dy*scale,bx-dx*scale,by-dy*scale];
}

// Bulk edits preserve stable identifiers, source documents, private metadata and graphic references.
const bulkCategory=(categories,id)=>categories.some(c=>c[0]===id&&id!=="home"&&id!=="networks");
const bulkBranchOpen=(categories,groups,e)=>categories.some(c=>c[0]===e.cat&&!c[3])&&groupAllowed(groups,e.cat,e.group);
function bulkPlan(entries,categories,groups,selected,options,defaultType){
 const ids=new Set(selected),byId=new Map(entries.map(e=>[e.id,e])),action=options.action,patches=new Map(),skip={unavailable:0,ineligible:0,unchanged:0,duplicate:0};
 if(!["publish","hide","move","quest","detach","restore"].includes(action))return {error:"Choisis une action."};
 if(action==="move"&&(!bulkCategory(categories,options.cat)||(options.group&&!groupPath(groups,options.cat,options.group))))return {error:"Choisis une rubrique et une sous-catégorie valides."};
 if((action==="quest"||action==="move"&&options.cat==="quests")&&!isQuestType(options.questtype))return {error:"Choisis Quête principale ou Quête annexe."};
 const used=new Set(entries.filter(e=>e.source&&!e.detached&&!e.sharedNative).map(e=>sourceKey(e.source)));
 let protectedCount=0;
 for(const id of ids){
  const e=byId.get(id);
  if(!e||e.sharedNative){skip.unavailable++;continue;}
  if(action==="restore"){
   if(!e.detached){skip.ineligible++;continue;}
   if(e.source&&used.has(sourceKey(e.source))){skip.duplicate++;continue;}
   if(e.source)used.add(sourceKey(e.source));
   patches.set(id,{...e,detached:false,hidden:true});continue;
  }
  if(e.detached){skip.ineligible++;continue;}
  let next={...e};
  if(action==="detach"){next.detached=true;next.hidden=true;}
  else if(action==="publish")next.hidden=false;
  else if(action==="hide")next.hidden=true;
  else if(action==="quest"){
   if(e.cat!=="quests"){skip.ineligible++;continue;}
   next.type=options.questtype;
  }else if(action==="move"){
   next.cat=options.cat;next.group=options.group||"";
   if(next.cat==="quests")next.type=options.questtype;
   else if(next.cat!==e.cat)next.type=defaultType(next.cat);
   // A move out of a private branch must not silently reveal a fiche.
   if(!e.hidden&&!bulkBranchOpen(categories,groups,e)&&bulkBranchOpen(categories,groups,next)){next.hidden=true;protectedCount++;}
  }
  if(next.cat===e.cat&&(next.group||"")===(e.group||"")&&next.type===e.type&&!!next.hidden===!!e.hidden&&!!next.detached===!!e.detached){skip.unchanged++;continue;}
  patches.set(id,next);
 }
 return {patches,skip,protectedCount,selected:ids.size};
}

function publicState(s,audiences=new Map()){
 const cats=s.cats.filter(c=>!c[3]).map(c=>c.slice(0,3)), allowedCats=new Set(cats.map(c=>c[0]));
 const groups=publicGroups(s.groups,cats),groupIds=new Set(groups.map(g=>JSON.stringify([g.cat,g.id]))),playerCount=players().length;
 const list=s.data.filter(e=>!e.hidden&&!e.detached&&!e.sharedNative&&allowedCats.has(e.cat)&&(!e.group||groupIds.has(JSON.stringify([e.cat,e.group])))&&(!snapshotMode(e)||!!snapshotPayload(e))&&(!e.source||(audiences.get(e.id)||[]).length>0)), allowed=new Set(list.filter(e=>!e.source||(audiences.get(e.id)||[]).length===playerCount).map(e=>e.id));
 const data=list.map(e=>{const p={id:e.id,cat:e.cat,...(e.group?{group:e.group}:{}),...(Number.isFinite(e.rank)?{rank:e.rank}:{}),title:e.source?nativePlaceholder(e.source):e.title,type:e.type,sub:e.sub,text:e.text,...(typeof e.textHTML==="string"?{textHTML:cleanRich(e.textHTML)}:{}),...(e.source?{nativeFields:selectedFields(e,true)}:{}),discoveries:discoveryBlocks(e,true),...(e.source&&sourceType(e.source)==="Actor"?{nativeSkills:skillSelections(e,true)}:{}),art:safeArt(e.art)?e.art:null,...(storedArtCrop(e.artCrop)?{artCrop:storedArtCrop(e.artCrop)}:{}),...(e.source?{source:clone(e.source),...(sourceType(e.source)==="JournalEntry"?{journalStyle:journalStyleOf(e)}:{})}:{}),facts:e.facts.map(([k,v])=>[k,v]),rel:e.rel.filter(r=>!r[2]&&allowed.has(r[0])).map(r=>[r[0],r[1]]),pins:(e.pins||[]).filter(p=>!p.hidden&&allowed.has(p.target)).map(p=>({id:p.id,target:p.target,label:p.label,icon:p.icon,x:p.x,y:p.y}))};return snapshotMode(e)?approvedProjection(e,p):p;});
 const prefs=archiveAppearance(s.prefs);
 return {cats,groups,data,prefs:{...prefs,home:publicHome(s.prefs?.home,allowed)},timeline:publicTimeline(s.timeline,allowed,allowedCats.has("history")),network:publicNetwork(s.network,allowed,allowedCats.has("networks"),s.data),revision:s.revision};
}
function content(p,privateDoc){
 if(!p.title)return "<p>Configuration du Codex. Modifier depuis la macro.</p>";
 const para=x=>escapeHTML(x).replace(/\n/g,"<br>");
 return "<h1>"+para(p.title)+"</h1><p>"+para(p.sub)+"</p>"+(safeArt(p.art)?'<img src="'+escapeHTML(p.art)+'" alt="">':"")+"<div>"+richOf(p)+"</div>"+discoveryJournalHTML(p,privateDoc)+(!privateDoc?snapshotSectionHTML(p):"")+(p.facts||[]).map(([k,v])=>"<p><strong>"+para(k)+" :</strong> "+para(v)+"</p>").join("")+(privateDoc?"<h2>Préparation du MJ</h2><div>"+richOf(p,"secret")+"</div>"+(p.objectives||[]).map(x=>"<p>"+para(x)+"</p>").join("")+"<p>"+para(p.reward)+"</p>":"");
}
function preparedRecord(kind,id,payload){
 const name="[Codex"+(kind.startsWith("private")?" MJ":"")+"] "+(payload.title||"Configuration");
 const flag={schema:1,kind,id,payload:clone(payload)};
 const page={name:"Présentation",type:"text",text:{format:1,content:content(payload,kind.startsWith("private"))}};
 return {name,flag,page};
}
function technicalMatches(index,kind,id,payload,access){
 const key=recordKey(kind,id),d=index.map.get(key);
 if(!d||index.duplicates.has(key)||!sameOwnership(d,access))return false;
 const {name,page}=preparedRecord(kind,id,payload);
 const p=d.pages.contents[0];
 return d.name===name&&sameData(record(d).payload,clone(payload))&&p?.name===page.name&&p?.type===page.type&&p?.text?.format===page.text.format&&p?.text?.content===page.text.content;
}
function sameData(a,b){
 if(a===b)return true;
 if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
 const ak=Object.keys(a),bk=Object.keys(b);
 return ak.length===bk.length&&ak.every(k=>Object.hasOwn(b,k)&&sameData(a[k],b[k]));
}
function checkDuplicates(index){if(index.duplicates.size)throw Error("Codex : journaux techniques en double. Aucune écriture effectuée ; conserver les journaux et demander un diagnostic.");}
const configurationOf=s=>({cats:s.cats,groups:s.groups,prefs:s.prefs,timeline:s.timeline,network:s.network,revision:s.revision});
function publicAccess(entry,audiences){
 const access=ownership(!entry.source);
 if(entry.source)for(const id of audiences.get(entry.id)||[])access[id]=2;
 return access;
}
async function resolveAudiences(state){
 sourceMemo.clear();
 const audiences=new Map(),batchDocs=new Map(),users=players(),refs=state.data.filter(e=>e.source&&!e.hidden&&!e.detached);
 for(let i=0;i<refs.length;i+=8)await Promise.all(refs.slice(i,i+8).map(async e=>{const raw=await fetchSource(e.source,batchDocs);audiences.set(e.id,entryAudience(e,raw,users));}));
 return audiences;
}
async function upsert(kind,id,payload,folders=null,index=null){
 let doc=index?indexed(index,kind,id):byKind(kind,id);
 const {name,flag,page}=preparedRecord(kind,id,payload);
 if(!doc){
  const target=folders?.[folderRole(kind)];
  doc=await JE.create({name,ownership:ownership(false),flags:{[SCOPE]:{[KEY]:flag}},pages:[page],...(target?{folder:target}:{})});
 }
 else {
  if(!sameOwnership(doc,ownership(false))){
   await doc.update({ownership:ownership(false)});
   doc=game.journal.get(doc.id)||doc;
   if(!sameOwnership(doc,ownership(false)))throw Error("Codex : droits privés non confirmés.");
  }
  if(!sameData(record(doc).payload,flag.payload)||doc.name!==name){
   const update={name,["flags."+SCOPE+"."+KEY]:flag};
   function removeMissing(old,next,path){
    if(!old||typeof old!=="object"||Array.isArray(old)||!next||typeof next!=="object"||Array.isArray(next))return;
    for(const k of Object.keys(old)){
     if(!Object.hasOwn(next,k))update[path+".-="+k]=null;
     else removeMissing(old[k],next[k],path+"."+k);
    }
   }
   removeMissing(record(doc),flag,"flags."+SCOPE+"."+KEY);
   await doc.update(update);
   doc=game.journal.get(doc.id)||doc;
   if(JSON.stringify(record(doc).payload)!==JSON.stringify(flag.payload)){
    // Object key order can differ after a native merge; compare canonical values.
    if(!sameData(record(doc).payload,flag.payload))throw Error("Codex : écriture du journal non confirmée. Publication suspendue.");
   }
  }
  const p=doc.pages.contents[0];if(p){if(p.name!==page.name||p.type!==page.type||p.text?.format!==page.text.format||p.text?.content!==page.text.content)await p.update(page);}else await doc.createEmbeddedDocuments("JournalEntryPage",[page]);
 }
 if(!doc||!sameOwnership(doc,ownership(false))||!sameData(record(doc)?.payload,flag.payload))throw Error("Écriture du journal impossible ou non confirmée.");
 if(index)index.map.set(recordKey(kind,id),doc);
 return doc;
}
const store={
 load(){
  const prefix=isGM?"private":"public";
  const accessible=d=>isGM||d.testUserPermission(game.user,"OBSERVER");
  const index=documentIndex();
  if(isGM)checkDuplicates(index);
  const cfg=index.duplicates.has(recordKey(prefix+"Config","config"))?null:indexed(index,prefix+"Config","config");
  const p=cfg&&accessible(cfg)?record(cfg).payload:null;
  if(!p)return {cats:clone(isGM?canonicalCats:[canonicalCats[0]]),groups:[],data:[],prefs:{},revision:0};
  const data=index.all.filter(d=>record(d).kind===prefix+"Entry"&&!index.duplicates.has(recordKey(prefix+"Entry",record(d).id))&&accessible(d)).map(d=>clone(record(d).payload));data.push(...sharedEntries(p.cats,data));
  return {cats:networkCategoryList(p.cats,isGM),groups:clone(p.groups||[]),data,prefs:clone(p.prefs||{}),timeline:timelineModel(p.timeline),network:networkModel(p.network),revision:p.revision||0};
 },
 async save(s,expected){
  if(!isGM||!game.user.isGM)throw Error("Accès MJ requis.");
  const first=documentIndex();checkDuplicates(first);
  const revisionOf=i=>record(indexed(i,"privateConfig","config")||{getFlag:()=>null})?.payload?.revision||0;
  if(revisionOf(first)!==expected)throw Error("Le Codex a été modifié ailleurs. Actualise avant de recommencer.");
  const folders=await arrangeTechnicalJournals(),privateAccess=ownership(false);
  const state={cats:clone(s.cats),groups:clone(s.groups||[]),data:s.data.filter(e=>!e.sharedNative).map(storedEntry),prefs:clone(s.prefs||{}),timeline:timelineModel(s.timeline),network:networkModel(s.network),revision:expected};
  if(new Set(state.data.map(e=>e.id)).size!==state.data.length)throw Error("Codex : identifiants de fiches en double. Sauvegarde annulée.");
  const audiences=await resolveAudiences(state),pub=publicState(state,audiences);
  const latest=documentIndex();checkDuplicates(latest);
  if(revisionOf(latest)!==expected)throw Error("Le Codex a été modifié ailleurs. Actualise avant de recommencer.");
  const privateKeys=new Set(state.data.map(e=>recordKey("privateEntry",e.id)));
  const desired=new Map(pub.data.map(e=>[recordKey("publicEntry",e.id),{entry:e,access:publicAccess(e,audiences)}]));
  const stalePrivate=latest.all.filter(d=>record(d).kind==="privateEntry"&&!privateKeys.has(recordKey("privateEntry",record(d).id)));
  const changed=pub.data.filter(e=>!technicalMatches(latest,"publicEntry",e.id,e,desired.get(recordKey("publicEntry",e.id)).access));
  const withdraw=latest.all.filter(d=>{
   const r=record(d);if(!r.kind.startsWith("public")||sameOwnership(d,privateAccess))return false;
   const target=desired.get(recordKey(r.kind,r.id));
   return !target||!technicalMatches(latest,r.kind,r.id,target.entry,target.access);
  });
  const privateChanged=state.data.filter(e=>!technicalMatches(latest,"privateEntry",e.id,e,privateAccess));
  const privateOK=technicalMatches(latest,"privateConfig","config",configurationOf(state),privateAccess)&&!privateChanged.length&&!stalePrivate.length;
  const configOK=technicalMatches(latest,"publicConfig","config",configurationOf(pub),ownership(true));
  const oldPublic=indexed(latest,"publicConfig","config");
  if(privateOK&&configOK&&!changed.length&&withdraw.every(d=>d===oldPublic))return expected;
  state.revision=pub.revision=expected+1;
  // Only records with changed content/audience are withdrawn. The public configuration
  // is withdrawn during every real change, then restored last.
  try{
   if(withdraw.length){
    await JE.updateDocuments(withdraw.map(d=>({_id:d.id,ownership:privateAccess})));
    if(withdraw.some(d=>!sameOwnership(game.journal.get(d.id),privateAccess)))throw Error("Codex : retrait des anciens droits non confirmé.");
   }
   for(const entry of privateChanged)await upsert("privateEntry",entry.id,entry,folders,latest);
   await upsert("privateConfig","config",configurationOf(state),folders,latest);
   const publish=[];
   for(const entry of changed){
    const d=await upsert("publicEntry",entry.id,entry,folders,latest);
    publish.push({_id:d.id,ownership:desired.get(recordKey("publicEntry",entry.id)).access});
   }
   const config=await upsert("publicConfig","config",configurationOf(pub),folders,latest);
   // Revalidate the live audience after the asynchronous document writes.
   if(audiences.size){
    const checked=await resolveAudiences(state);
    if([...audiences].some(([id,users])=>!sameData(users,checked.get(id))))throw Error("Les droits d’une source ont changé pendant la publication. Actualise puis resynchronise.");
   }
   if(publish.length){
    await JE.updateDocuments(publish);
    if(publish.some(({_id,ownership})=>!sameOwnership(game.journal.get(_id),ownership)))throw Error("Codex : droits de publication non confirmés.");
   }
   await JE.updateDocuments([{_id:config.id,ownership:ownership(true)}]);
   if(!sameOwnership(game.journal.get(config.id),ownership(true)))throw Error("Codex : configuration publique non confirmée.");
  }catch(err){
   // Best effort: if a write fails, suspend public access rather than claiming success.
   try{const exposed=docs().filter(d=>record(d).kind.startsWith("public")&&!sameOwnership(d,privateAccess));
    if(exposed.length)await JE.updateDocuments(exposed.map(d=>({_id:d.id,ownership:privateAccess})));
   }catch(revokeError){console.error("Codex : retrait des publications non confirmé",revokeError);}
   throw err;
  }
  return state.revision;
 }
};



function availableCodexFonts(){
 const base=["Georgia","Arial","Verdana","Times New Roman","Palatino Linotype","Trebuchet MS","Tahoma","Courier New","Garamond","Cambria","Calibri","Segoe UI","Century Gothic"];
 let loaded=[];try{loaded=foundry.applications.settings.menus.FontConfig.getAvailableFonts()||[];}catch{}
 return [...new Set([...base,...loaded].filter(x=>typeof x==="string"&&/^[\p{L}\p{N} _-]{1,70}$/u.test(x)))];
}
function mountUI(root,state){const $=id=>root.querySelector('#'+id);const E=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const I=x=>`<i data-lucide="${x}" aria-hidden="true"></i>`;let cats=state.cats,data=state.data,groups=state.groups||[],group="",sortOrder="original";const themes=THEME_PALETTES;let gm=isGM,cat='home',sel=null,query='',filter='all',theme='paper',bg=themes.paper[0],fg=themes.paper[2],frame='brush',slide='brush',font='Georgia',titleFont='Georgia',navFont='Arial',size=17,navbg=themes.paper[5],topbg=themes.paper[6],footerbg=themes.paper[9],highlight=themes.paper[8];let immersion=normalizeImmersion(),styleOverrides=normalizeStyleOverrides(),layout=normalizeLayout(),lastViewKey=null,pageMotion=null;const find=id=>data.find(x=>x.id===id);const visible=e=>e&&!e.detached&&nativeVisible(e)&&(gm||(!e.hidden&&catVisible(e.cat)&&groupAllowed(groups,e.cat,e.group)));const fa={"clock":"clock","list-checks":"list-check","network":"diagram-project","house":"house","scroll-text":"scroll","users":"users","map-pin":"location-dot","shield":"shield","book-open":"book-open","paw-print":"paw","leaf":"leaf","map":"map","hourglass":"hourglass","gem":"gem","notebook-pen":"book","flask-conical":"flask","sparkles":"star","church":"church","coins":"coins","globe":"globe","landmark":"landmark","cpu":"microchip","languages":"language","swords":"swords","compass":"compass","music":"music","folder":"folder","chevron-right":"chevron-right","arrow-left":"arrow-left","lock-keyhole":"lock","trash-2":"trash","unlink":"link-slash","pencil":"pen","plus":"plus","image":"image","save":"floppy-disk","link":"link","eye":"eye","x":"xmark","trees":"tree","mountain":"mountain","flag":"flag","skull":"skull","palette":"palette","search":"magnifying-glass","chevron-down":"chevron-down","chevron-up":"chevron-up","check":"check","refresh-cw":"rotate","sun":"sun","moon":"moon","crown":"crown","flame":"fire","heart":"heart","star":"star","arrow-up":"arrow-up","arrow-down":"arrow-down"};const refresh=()=>{root.querySelectorAll("[data-lucide]").forEach(n=>{n.className="fa-solid fa-"+(fa[n.dataset.lucide]||"circle")})};const A=(n,style='cx-fiche',crop=null)=>{
const current=style==='cx-fiche'?frame:slide;
if(!safeArt(n))return `<span class="cx-art ${style} cx-noart" aria-hidden="true">${I('image')}</span>`;
const tile=safeArt(n)?`<img class="cx-upload" alt="" draggable="false" style="${cropStyle(crop)}" ${style==="cx-slide"?'loading="lazy" decoding="async" ':''}src="${E(n)}">`:'';
return `<span class="cx-art ${style}" data-style="${current}" aria-hidden="true"><span class="cx-photo">${tile}</span><span class="cx-gear cx-gear-a"></span><span class="cx-gear cx-gear-b"></span><span class="cx-gear cx-gear-c"></span><span class="cx-stream-trim"></span></span>`;
};const catLabel=c=>localizedCategory(c,canonicalCats);const catName=id=>catLabel(cats.find(c=>c[0]===id));function luminance(hex){let n=parseInt(hex.slice(1),16);return[n>>16&255,n>>8&255,n&255].map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)}function contrast(a,b){let x=luminance(a),y=luminance(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)}function enforce(back,text){if(contrast(back,text)>=7)return text;return contrast(back,'#000000')>=contrast(back,'#ffffff')?'#000000':'#ffffff'}function syncImmersionControls(){
 $('brush-material-kind').value=styleOverrides.materialKind;$('brush-ambience-kind').value=styleOverrides.ambienceKind;$('brush-material').value=immersion.materialStrength;$('brush-effects').checked=immersion.immersiveEffects;$('brush-effect-level').value=immersion.effectLevel;$('brush-transitions').checked=immersion.transitions;
}
function layoutContext(){return {home:root.dataset.home==="true",editing:!!(editor||markerDraft)};}
function applyLayout(){
 const v=layoutVisibility(layout,layoutContext());
 root.dataset.layout=v.mode;root.dataset.navOpen=String(v.navOpen);root.dataset.railOpen=String(v.railOpen);
 const nav=$('brush-layout-nav'),rail=$('brush-layout-rail'),tools=$('brush-layout-tools');
 tools.hidden=!v.immersive;nav.setAttribute('aria-expanded',String(v.navOpen));rail.setAttribute('aria-expanded',String(v.railOpen));
 nav.querySelector('span').textContent=v.navOpen?tr('Masquer la navigation'):tr('Afficher la navigation');
 rail.hidden=!v.railAvailable;rail.disabled=v.railLocked;
 rail.querySelector('span').textContent=v.railLocked?tr('Marge · édition'):v.railOpen?tr('Masquer la marge'):tr('Afficher la marge');
 rail.title=v.railLocked?tr('La marge reste visible pendant la modification.'):tr('Marge de référence et entrées liées');
 const side=$('brush-rail'),close=side.querySelector('.cx-layout-rail-close');
 if(v.immersive&&v.railOpen&&!v.railLocked){
  if(!close)side.insertAdjacentHTML('afterbegin',uiMarkup('<button type="button" class="cx-layout-rail-close cx-action" data-action="layout-close-rail">Masquer la marge</button>'));
 }else close?.remove();
}
function chooseLayout(mode){
 layout=normalizeLayout({...layout,layoutMode:mode});$('brush-layout-mode').value=layout.layoutMode;
 applyLayout();savePersonal();
 // Synchronise the accessible custom picker without rerendering the current fiche.
 root.dispatchEvent(new Event('change',{bubbles:true}));
}
function changeLayoutPanel(panel,{focus=false}={}){
 const before=layoutVisibility(layout,layoutContext());
 if(panel==="rail"&&(!before.railAvailable||before.railLocked))return;
 layout=toggleLayoutPanel(layout,panel,layoutContext());applyLayout();savePersonal();
 if(!before.railOpen&&panel==="rail"&&root.clientWidth<=680){
  const close=$('brush-rail').querySelector('.cx-layout-rail-close');close?.focus();
 }else if(focus)$('brush-layout-rail').focus();
}
function apply(){const t=themes[theme];root.dataset.theme=theme;applyLayout();
const visual=resolveStyleOverrides(theme,styleOverrides);root.dataset.ambience=visual.ambience;
$('brush-ambience-caption').textContent=tr('Ambiance active : ')+(!immersion.immersiveEffects?tr('Désactivée'):tr({none:'Aucune',dust:'Poussières',magic:'Lueurs magiques',blood:'Brume rouge',scan:'Balayage lumineux',neon:'Néons',petals:'Pétales',gears:'Rouages'}[visual.ambience]));
root.dataset.material=String(immersion.materialStrength>0);
root.dataset.effects=String(immersion.immersiveEffects);
root.dataset.effectLevel=immersion.effectLevel;
root.dataset.transitions=String(immersion.transitions);
if(!immersion.transitions)pageMotion?.cancel();
$('brush-material-caption').textContent=immersion.materialStrength===0?tr('Sans texture'):immersion.materialStrength+' % · '+tr({leather:'Cuir', 'aged-leather':'Cuir vieilli',metal:'Métal brossé',silk:'Soie tissée',bronze:'Bronze patiné',linen:'Fibres naturelles'}[visual.material]);


const put=(key,value)=>root.style.setProperty('--cx-'+key,value);
const mix=(a,b,p)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-p)+parseInt(b.slice(i,i+2),16)*p).toString(16).padStart(2,'0')).join('');
const zone=(name,back)=>{
 const text=enforce(back,t[7]);
 const hover=mix(back,text,.09);
 const hoverText=enforce(hover,text);
 put(name+'-bg',back);put(name+'-fg',text);put(name+'-hover',hover);put(name+'-hover-fg',hoverText);
 put(name+'-line',mix(back,text,.48));put(name+'-accent',contrast(back,highlight)>=4.5?highlight:text);
 return contrast(back,text);
};
const strength=immersion.materialStrength/100;
put('material-image', 'url("'+new URL('../assets/materials/'+visual.material+'.webp',import.meta.url).href+'")');
for(const [name,back] of [['nav',navbg],['top',topbg],['footer',footerbg]]){
 const ink=enforce(back,t[7]),inks=[ink,contrast(back,highlight)>=4.5?highlight:ink];put(name+'-veil',materialVeil(back,inks,strength));
 put(name+'-fx-limit',safeAmbienceAlpha(back,inks,strength,AMBIENCE_STRENGTH[immersion.effectLevel]));
}
const ratios=[zone('nav',navbg),zone('top',topbg),zone('footer',footerbg)];
const selectText=enforce(highlight,t[7]);put('selection-bg',highlight);put('selection-fg',selectText);ratios.push(contrast(highlight,selectText));
['bg','panel','text','accent','rule','nav','top','navtext','gold'].forEach((key,i)=>root.style.setProperty('--cx-'+key,t[i]));const text=enforce(bg,fg);let panel=bg===t[0]?t[1]:bg;if(contrast(panel,text)<7)panel=bg;let accent=t[3];if(contrast(bg,accent)<4.5||contrast(panel,accent)<4.5)accent=text;root.style.setProperty('--cx-bg',bg);root.style.setProperty('--cx-panel',panel);root.style.setProperty('--cx-text',text);// Native selects must not inherit the host application's dark input background.
put('bg-veil',materialVeil(bg,[text,accent],strength*.18));put('panel-veil',materialVeil(panel,[text,accent],strength*.34));
const selectFg=enforce(panel,text);put('select-bg',panel);put('select-fg',selectFg);put('select-scheme',luminance(panel)>.179?'light':'dark');
const menuHover=mix(bg,text,.09);put('menu-hover',menuHover);put('menu-hover-fg',enforce(menuHover,text));root.style.setProperty('--cx-accent',accent);root.style.setProperty('--cx-rule',bg===t[0]?t[4]:text);root.style.setProperty('--cx-size',size+'px');root.style.setProperty('--cx-font',`"${font}",serif`);put('title',`"${titleFont}",Georgia,serif`);put('nav-font',`"${navFont}",Arial,sans-serif`);root.querySelectorAll('[data-cx-ink]').forEach(n=>{const c=rgbHex(n.dataset.cxInk);if(c)n.style.setProperty('--cx-rich-ink',enforce(bg,c));});root.style.colorScheme=luminance(bg)>.3?'light':'dark';root.dataset.frame=frame;root.dataset.slide=slide;root.querySelectorAll('.cx-art:not(.cx-noart)').forEach(x=>x.dataset.style=x.classList.contains('cx-fiche')?frame:slide);$('brush-contrast').textContent=(text!==fg?tr('Couleur du texte automatiquement corrigée · '):'')+tr('Contraste sur fond uni : ')+contrast(bg,text).toFixed(1)+tr(' : 1 · Navigation et bandeaux : ')+Math.min(...ratios).toFixed(1)+tr(' : 1 min.');$('brush-size-caption').textContent=size+' px';if($('cx-net-svg')&&cat==='networks'&&!editor){const b=netBoard();if(b)$('cx-net-svg').innerHTML=netEdgeGraphics(netRenderable(b));}}function setTheme(k){theme=k;bg=themes[k][0];fg=themes[k][2];navbg=themes[k][5];topbg=themes[k][6];footerbg=themes[k][9];highlight=themes[k][8];$('brush-navbg').value=navbg;$('brush-topbg').value=topbg;$('brush-footerbg').value=footerbg;$('brush-highlight').value=highlight;$('brush-theme').value=k;$('brush-bg').value=bg;$('brush-fg').value=fg;apply()}const icons=[['network','Réseau'],['house','Maison'],['scroll-text','Parchemin'],['users','Personnages'],['map-pin','Lieu'],['shield','Bouclier'],['book-open','Livre'],['paw-print','Faune'],['leaf','Flore'],['map','Carte'],['hourglass','Temps'],['gem','Artefact'],['notebook-pen','Journal'],['flask-conical','Science'],['sparkles','Magie'],['church','Croyances'],['coins','Économie'],['globe','Monde'],['landmark','Institution'],['cpu','Technologie'],['languages','Langues'],['swords','Combat'],['compass','Exploration'],['music','Culture'],['folder','Dossier']];
let editor=null,uid=0,draftArt=null,pendingSkillCheck=null;
const typeDefault=c=>({characters:'Personnage',places:'Lieu',factions:'Faction',lore:'Connaissance',fauna:'Animal',flora:'Plante',maps:'Carte',history:'Événement',items:'Artefact',notes:'Journal'}[c]||'Fiche');
const catVisible=id=>{const c=cats.find(x=>x[0]===id);return !!c&&(gm||!c[3])};
const btn=(action,label,icon='plus',extra='')=>`<button type="button" class="cx-action cursor-interaction" data-action="${action}" ${extra}>${I(icon)} <span>${label}</span></button>`;
const radio=(name,value,label,checked,icon='')=>`<label class="cx-choice"><input type="radio" name="${name}" value="${E(value)}" ${checked?'checked':''}>${icon?I(icon):''}<span>${E(label)}</span></label>`;
const field=(name,label,value='',required=false)=>`<label class="cx-editfield">${label}<input name="${name}" value="${E(value)}" ${required?'required':''} maxlength="160"></label>`;
const textfield=(name,label,value='',rows=4)=>`<label class="cx-editfield">${label}<textarea name="${name}" rows="${rows}">${E(value)}</textarea></label>`;
const check=(name,label,checked=false)=>`<label class="cx-check"><input type="checkbox" name="${name}" ${checked?'checked':''}> ${label}</label>`;
const normalize=x=>String(x??'').trim();
const getForm=()=>root.querySelector('#cx-editor-form');
const richControls=[["bold","G","Gras"],["italic","I","Italique"],["underline","S","Souligner"],["justifyLeft","Gauche","Aligner à gauche"],["justifyCenter","Centre","Centrer"],["justifyRight","Droite","Aligner à droite"],["justifyFull","Justifier","Justifier"],["insertUnorderedList","• Liste","Liste à puces"],["insertOrderedList","1. Liste","Liste numérotée"],["undo","↶","Annuler"],["redo","↷","Rétablir"],["removeFormat","×","Effacer la mise en forme"]];
function richEditor(name,label,e,key){
 return uiTemplate`<fieldset class="cx-rich-field"><legend>${E(label)}</legend><div class="cx-rich-tools" role="toolbar" aria-label="Mise en forme">${richControls.map(([cmd,txt,tip])=>`<button type="button" class="cx-rich-button" data-rich-cmd="${cmd}" title="${E(tr(tip))}" aria-label="${E(tr(tip))}">${E(tr(txt))}</button>`).join("")}<label class="cx-rich-select">Style<select data-rich-choice="formatBlock"><option value="">Paragraphe</option><option value="p">Paragraphe</option><option value="h2">Titre</option><option value="h3">Sous-titre</option><option value="blockquote">Citation</option></select></label><label class="cx-rich-select">Taille<select data-rich-choice="fontSize"><option value="">Défaut</option>${[["1","12"],["2","14"],["3","16"],["4","18"],["5","22"],["6","26"],["7","32"]].map(([v,n])=>`<option value="${v}">${n} px</option>`).join("")}</select></label><label class="cx-rich-select">Couleur<input type="color" data-rich-choice="foreColor" value="#654922" aria-label="Couleur du texte"></label></div><div class="cx-rich cx-rich-edit" role="textbox" aria-multiline="true" aria-label="${E(label)}" contenteditable="true" data-rich-name="${name}">${richOf(e,key)}</div></fieldset>`;
}
const ranges=new WeakMap();
function rememberRange(edit){const sel=document.getSelection();if(sel?.rangeCount&&edit.contains(sel.getRangeAt(0).commonAncestorContainer))ranges.set(edit,sel.getRangeAt(0).cloneRange());}
function richCommand(control,cmd,value){
 if(!gm||!editor)return;
 const edit=control.closest(".cx-rich-field")?.querySelector(".cx-rich-edit");if(!edit)return;
 const range=ranges.get(edit),sel=document.getSelection();edit.focus();
 if(range&&edit.contains(range.commonAncestorContainer)){sel.removeAllRanges();sel.addRange(range);}
 try{document.execCommand(cmd,false,value??null);rememberRange(edit);if(cmd==="foreColor"){edit.querySelectorAll("font[color],span[style]").forEach(n=>{const c=rgbHex(n.getAttribute("color")||n.style.color);if(c){n.dataset.cxInk=c;n.style.setProperty("--cx-rich-ink",enforce(bg,c));}});}}
 catch(err){ui.notifications.warn("Mise en forme indisponible : "+err.message);}
}
function nativeFieldForm(e){
 if(!e?.source||sourceType(e.source)==="JournalEntry")return "";
 const raw=rawOf(e);if(!raw){editor.nativeCandidates=null;return uiMarkup('<p class="cx-small">Source indisponible : sélection conservée.</p>');}
 const found=discoverNativeFields(raw),saved=selectedFields(e);
 for(const f of saved)if(!found.some(x=>x.path===f.path))found.push({path:f.path,label:fieldLabel(f.path),sensitive:sensitivePath(f.path)});
 editor.nativeCandidates=found;
 const choices=[["","Ne pas afficher"],["main:mj","Centre · MJ"],["main:public","Centre · joueurs"],["rail:mj","Marge · MJ"],["rail:public","Marge · joueurs"]];
 return uiTemplate`<fieldset><legend>Informations du document natif</legend><p class="cx-small">Sélectionne les champs à afficher. Ils sont relus à la source, sans copie. Vérifie le contenu complet avant de le publier (aperçu défilant) ; toute modification ultérieure du champ sera visible après actualisation. Les champs au nom explicitement privé restent réservés au MJ.</p><div class="cx-native-fields">${found.map((f,i)=>{const prev=saved.find(x=>x.path===f.path);const val=prev?`${prev.place}:${prev.audience}`:"";const v=nativeFieldValue(raw,f.path);const preview=v?plainRich(/<[a-z][^>]*>/i.test(v)?v:escapeHTML(v)):"Indisponible";return `<div class="cx-native-field"><strong>${E(f.label)}</strong><small>${E(f.path)}</small><div class="cx-fieldpreview">${E(preview)}</div><select name="nativefield-${i}" aria-label="${E(f.label)}">${choices.filter(([x])=>!f.sensitive||!x.endsWith(":public")).map(([x,l])=>`<option value="${x}" ${val===x?"selected":""}>${l}</option>`).join("")}</select></div>`;}).join("")||uiMarkup('<p class="cx-small">Aucun champ descriptif ou numérique reconnu sur cette source.</p>')}</div></fieldset>`;
}
function readNativeSelection(formData,old){
 if(!Array.isArray(editor.nativeCandidates))return selectedFields(old);
 return selectedFields({nativeFields:editor.nativeCandidates.flatMap((f,i)=>{const val=String(formData.get("nativefield-"+i)||"");const [place,audience]=val.split(":");return val?[{path:f.path,place,audience}]:[];})});
}

// Native source and sharing forms (within the Codex window).
let nativeRows=[],sourceEpoch=0;
const nativeData=new Map();
let nativeEpoch=0;
const journalLocalModes=new Map();
const displayJournalStyle=e=>journalLocalModes.get(e.id)||journalStyleOf(e);

let publicationConfig=null,publicationCopies=new Map();
function indexPublications(){
 if(!gm||!isGM)return;
 publicationConfig=null;publicationCopies=new Map();
 for(const d of docs()){
  const r=record(d);
  if(r.kind==="publicConfig"&&r.id==="config"&&!publicationConfig)publicationConfig=d;
  if(r.kind==="publicEntry"){if(!publicationCopies.has(r.id))publicationCopies.set(r.id,[]);publicationCopies.get(r.id).push(d);}
 }
}
function reportFor(e){return publicationReport(e,cats,rawOf(e),players(),publicationConfig,publicationCopies.get(e.id)||[],state.revision,groups);}
function originOf(e){if(e.source?.unresolved)return tr("Archive · source à réassocier");if(!e.source)return tr("Fiche Codex autonome");if(!e.source.pack)return tr("Document du monde · ")+tr(nativeTypes[sourceType(e.source)]?.one||"Document");const p=game.packs.get(e.source.pack);return tr("Compendium · ")+(p?.title||p?.metadata?.label||e.source.pack);}
function journalPublicationAudit(e){
 const raw=rawOf(e);
 if(snapshotMode(e)||!e.source||sourceType(e.source)!=="JournalEntry"||!raw)return "";
 const rows=journalPageAudit(raw,players(),journalStyleOf(e));
 const issue=rows.some(r=>r.entry&&!r.pages.some(p=>p.access&&p.body));
 return (issue?uiMarkup('<p class="cx-pub-alert">Fiche éventuellement publiée, mais contenu du journal non lisible pour certains joueurs.</p>'):"")+
 '<details '+(issue?'open':'')+uiMarkup('><summary>Vérifier le texte des pages</summary>')+
 uiMarkup('<small>Mode publié : ')+(journalStyleOf(e)==="native"?"Style d’origine":"Style du Codex")+'</small>'+
 rows.map(r=>'<div class="cx-pub-user"><strong>'+E(r.user)+uiMarkup('</strong><small>Pages lisibles avec contenu : ')+r.pages.filter(p=>p.access&&p.body).length+'/'+r.pages.length+'</small>'+r.pages.map(p=>'<small>'+E(p.name)+' : '+E(p.reason)+'</small>').join("")+'</div>').join("")+
 uiMarkup('<small>Les droits natifs ne sont pas modifiés. Les informations secrètes restent filtrées.</small></details>');
}
function publicationPanel(e){
 if(!gm||!isGM||e.sharedNative)return "";
 const p=reportFor(e),nativeDenied=!!e.source&&!snapshotMode(e)&&(!rawOf(e)||p.rows.some(r=>!r.source)),warn=nativeDenied||!p.categoryOK||p.status==="Publication bloquée"||p.status==="À resynchroniser"||p.status==="Publication partielle";
 const yes=v=>v?tr("Oui"):tr("Non");
 const snapshotControls=e.source?.pack?uiMarkup("<small>Mode : ")+(snapshotMode(e)?tr("Codex uniquement (copie validée)"):tr("Droits natifs Foundry"))+"</small>"+btn("snapshot-edit",snapshotMode(e)?tr("Revoir / actualiser la publication"):tr("Publication Codex uniquement"),"eye")+(snapshotMode(e)?btn("snapshot-native",tr("Revenir aux droits natifs"),"link"):""):"";
 return uiTemplate`<section class="cx-publication"><div class="cx-proplabel">Publication</div><strong class="cx-pub-status">${E(tr(p.status))}</strong><small>${E(originOf(e))}</small>${snapshotControls}${nativeImportPanel(e)}<small>Demande de publication : ${yes(!e.hidden)} · Catégorie et branche publiques : ${yes(p.categoryOK)}</small><small>Accès vérifié par le Codex : ${p.readable}/${p.rows.length} joueur(s)</small>${warn?'<p class="cx-pub-alert">'+E(!p.categoryOK?"La catégorie ou une sous-catégorie parente est privée ou absente.":e.source&&!rawOf(e)?"La source est indisponible.":nativeDenied?"Certains droits natifs bloquent la lecture, même si tu publies la fiche. Utilise la publication Codex uniquement pour un compendium privé.": "Contrôle des projections : resynchronisation nécessaire.")+'</p>':''}<details ${warn?'open':''}><summary>Vérifier les droits</summary><small>Configuration publique : ${yes(p.publicCategoryOK)} · Révision synchronisée : ${yes(p.sameRevision)}</small><small>Projections enregistrées : ${p.copyCount}</small>${p.rows.map(r=>uiTemplate`<div class="cx-pub-user"><strong>${E(r.user)}</strong>${e.source?.pack?uiTemplate`<small>Compendium : ${yes(r.pack)}</small>`:''}${e.source?uiTemplate`<small>Document : ${yes(r.doc)}</small>`:''}${e.source?.pageId?uiTemplate`<small>Page : ${yes(r.page)}</small>`:''}<small>Configuration : ${yes(r.configOK)} · Projection : ${yes(r.projection)}</small><small>Accès : ${yes(r.readable)}${r.stale?' · incohérence':''}</small></div>`).join('')||uiMarkup('<small>Aucun joueur configuré.</small>')}<small>Vérification depuis le compte MJ ; le joueur doit actualiser.</small></details>${journalPublicationAudit(e)}${btn('publish',e.hidden?tr('Publier'):tr('Rendre privée'),e.hidden?'eye':'lock-keyhole')}${e.source?btn('replace-source',tr('Remplacer la source'),'link'):''}</section>`;
}

const rawOf=e=>e?.source?nativeData.get(sourceKey(e.source)):null;
const titleOf=e=>e?.source?(gm&&e.source.unresolved&&!rawOf(e)&&e.importSourceLabel?e.importSourceLabel+" · source à réassocier":nativeTitle(rawOf(e))):e?.title||"";
const artOf=e=>safeArt(e?.art)?e.art:e?.source?nativePicture(rawOf(e),gm):null;
const entryArt=(e,style="cx-fiche")=>A(artOf(e),style,normalizeArtCrop(e?.artCrop)[style==="cx-fiche"?"portrait":"thumbnail"]);
const nativeVisible=e=>!e?.source||(gm?true:!isGM?sourceAllowed(rawOf(e),game.user):allReaders(rawOf(e)));
async function hydrate(){
 const epoch=++nativeEpoch;sourceMemo.clear();nativeData.clear();const batchDocs=new Map();
 const entries=[...new Map(data.filter(e=>!e.detached&&e.source).map(e=>[sourceKey(e.source),e])).values()];
 // Limit concurrent requests to avoid flooding Foundry when referencing a compendium.
 for(let i=0;i<entries.length&&epoch===nativeEpoch;i+=8)await Promise.all(entries.slice(i,i+8).map(async e=>{const r=await fetchSource(e.source,batchDocs);if(epoch===nativeEpoch)nativeData.set(sourceKey(e.source),r)}));
 if(epoch===nativeEpoch){syncSnapshotPreview();playerSync();}
}
function cropImage(e){
 if(!e||e.sharedNative||e.detached)return null;
 return snapshotMode(e)&&safeArt(e.codexPublication?.art)?e.codexPublication.art:artOf(e);
}
let cropDrag=null;
function setupCrop(e){
 if(!gm||!isGM||busy||!e||!cropImage(e))return;
 if(editor&&!confirmLeaveDraft())return;
 editor={kind:"crop",id:e.id,art:cropImage(e),crop:normalizeArtCrop(e.artCrop),slot:mapEntry(e)?"thumbnail":"portrait"};
 markerDraft=null;cropDrag=null;$("brush-panel").hidden=true;render();
}
function renderCropEditor(ed){
 const e=find(ed.id),c=ed.crop[ed.slot],thumb=ed.slot==="thumbnail",other=thumb?"portrait":"thumbnail";
 if(!e){cancelEditor();return;}
 $("brush-main").innerHTML=uiMarkup('<div class="cx-editorhead"><h1 class="cx-h2">Recadrer l’illustration</h1>')+btn("cancel",tr("Annuler"),"x")+'</div><form id="cx-editor-form" class="cx-editorform"><div class="cx-crop-tabs"><button type="button" class="cx-action" data-action="crop-portrait" aria-pressed="'+(!thumb)+uiMarkup('">Grande illustration</button><button type="button" class="cx-action" data-action="crop-thumbnail" aria-pressed="')+thumb+uiMarkup('">Diapositive</button></div><p class="cx-small">Fais glisser l’image pour la déplacer. Utilise la molette ou le curseur pour zoomer.</p><div class="cx-crop-preview" data-crop-preview="')+ed.slot+'">'+A(ed.art,thumb?"cx-slide":"cx-fiche",c)+'</div><div class="cx-crop-tabs"><button type="button" class="cx-action" data-action="crop-cover" aria-pressed="'+(c.fit==="cover")+uiMarkup('">Remplir le cadre</button><button type="button" class="cx-action" data-action="crop-contain" aria-pressed="')+(c.fit==="contain")+uiMarkup('">Image entière</button>')+btn("crop-reset",tr("Réinitialiser"),"refresh-cw")+uiMarkup('</div><label class="cx-editfield">Zoom <output id="cx-crop-zoom-label">')+Math.round(c.zoom*100)+' %</output><input type="range" min="100" max="300" step="1" data-crop-value="zoom" value="'+Math.round(c.zoom*100)+uiMarkup('"></label><label class="cx-editfield">Position horizontale<input type="range" min="0" max="100" step="1" data-crop-value="x" value="')+c.x+uiMarkup('"></label><label class="cx-editfield">Position verticale<input type="range" min="0" max="100" step="1" data-crop-value="y" value="')+c.y+'"></label><p class="cx-formerror" role="alert"></p><button type="submit" class="cx-action cx-primary">'+I("save")+' Enregistrer le cadrage</button></form>';
 $("brush-rail").innerHTML='<div class="cx-railtitle">Autre format</div><div class="cx-crop-other">'+A(ed.art,other==="thumbnail"?"cx-slide":"cx-fiche",ed.crop[other])+uiMarkup('</div><p class="cx-small">Les deux formats sont indépendants. Le cadrage enregistré est utilisé aussi côté joueur, sans modifier le fichier d’origine ni les droits de publication. Les cartes interactives restent intactes.</p>')+(snapshotMode(e)&&safeArt(e.codexPublication?.art)?uiMarkup('<p class="cx-small">Aperçu de l’illustration déjà approuvée pour les joueurs.</p>'):'');
}
function cropRefresh(){
 if(editor?.kind!=="crop")return;
 const c=editor.crop[editor.slot],preview=root.querySelector("[data-crop-preview] .cx-upload");
 if(preview)preview.setAttribute("style",cropStyle(c));
 root.querySelectorAll("[data-crop-value]").forEach(el=>{el.value=el.dataset.cropValue==="zoom"?Math.round(c.zoom*100):Math.round(c[el.dataset.cropValue]);});
 const label=$("cx-crop-zoom-label");if(label)label.textContent=Math.round(c.zoom*100)+" %";
 for(const fit of ["cover","contain"])root.querySelector('[data-action="crop-'+fit+'"]')?.setAttribute("aria-pressed",String(c.fit===fit));
}
function cropSet(patch){
 if(!gm||busy||editor?.kind!=="crop")return;
 const slot=editor.slot;editor.crop[slot]=normalizeCrop({...editor.crop[slot],...patch});cropRefresh();
}
function cropAction(b){
 if(!gm||busy||editor?.kind!=="crop")return;
 const action=b.dataset.action,slot=editor.slot;
 if(action==="crop-portrait"||action==="crop-thumbnail"){cropDrag=null;editor.slot=action.slice(5);render();return;}
 if(action==="crop-reset"){editor.crop[slot]=normalizeCrop();cropRefresh();return;}
 if(action==="crop-cover")cropSet({fit:"cover"});
 if(action==="crop-contain")cropSet({fit:"contain",zoom:1,x:50,y:50});
}
function cropInput(el){
 const k=el.dataset.cropValue;if(!["x","y","zoom"].includes(k))return;
 cropSet({[k]:Number(el.value)/(k==="zoom"?100:1)});
}
function cropPointerDown(ev){
 if(!gm||busy||editor?.kind!=="crop"||ev.button!==0)return;
 const host=ev.target.closest("[data-crop-preview]");
 if(!host)return;
 const image=host.querySelector(".cx-upload"),photo=host.querySelector(".cx-photo");
 if(!image?.naturalWidth||!photo)return;
 const r=photo.getBoundingClientRect();if(!r.width||!r.height)return;
 cropDrag={id:ev.pointerId,host,ed:editor,slot:editor.slot,x:ev.clientX,y:ev.clientY,width:r.width,height:r.height,nw:image.naturalWidth,nh:image.naturalHeight,start:{...editor.crop[editor.slot]}};
 try{host.setPointerCapture(ev.pointerId);}catch{}
 host.classList.add("cx-crop-dragging");ev.preventDefault();
}
function cropPointerMove(ev){
 const d=cropDrag;if(!d||d.id!==ev.pointerId||d.ed!==editor||d.slot!==editor.slot)return;
 editor.crop[d.slot]=dragCrop(d.start,d.width,d.height,d.nw,d.nh,ev.clientX-d.x,ev.clientY-d.y);
 cropRefresh();ev.preventDefault();
}
function cropPointerEnd(ev){
 if(!cropDrag||cropDrag.id!==ev.pointerId)return;
 const d=cropDrag;cropDrag=null;d.host.classList.remove("cx-crop-dragging");
 if(d.host.hasPointerCapture?.(ev.pointerId))d.host.releasePointerCapture(ev.pointerId);
}
function cropWheel(ev){
 if(!gm||busy||editor?.kind!=="crop"||!ev.target.closest("[data-crop-preview]"))return;
 ev.preventDefault();cropSet({zoom:editor.crop[editor.slot].zoom+(ev.deltaY<0?.08:-.08)});
}
function saveCrop(form){
 const e=find(editor.id);
 if(!isGM||!gm||!e||e.sharedNative||e.detached||cropImage(e)!==editor.art){form.querySelector(".cx-formerror").textContent="L’illustration a changé. Annule et rouvre le réglage.";return false;}
 const v=storedArtCrop(editor.crop);if(v)e.artCrop=v;else delete e.artCrop;
 cropDrag=null;editor=null;return true;
}
function snapshotOptions(e,raw){
 if(!e?.source?.pack||e.source.unresolved||!raw?.pack||!sourceAllowed(raw,game.user)||e.contractBridgeId||journalPages(raw).some(p=>contractRecord(p)))return null;
 const rows=[],art=safeArt(e.art)?e.art:nativePicture(raw,true);
 for(const p of journalPages(raw)){
  if(!["text","image"].includes(p.type))continue;
  const html=snapshotHTML(journalPageBody(p,false,"codex"));
  if(html.length<=200000&&journalReadableBody(html))rows.push({kind:"section",label:String(p.name||"Page"),html});
 }
 for(const f of discoverNativeFields(raw)){
  if(f.sensitive||f.numeric||["apparence","appearance"].includes(foldText(f.label))&&raw.type==="Actor"&&art)continue;
  const value=nativeFieldValue(raw,f.path);if(!value)continue;
  const html=snapshotHTML(/<[a-z][^>]*>/i.test(value)?value:escapeHTML(value).replace(/\r?\n/g,"<br>"));
  if(html.length<=200000&&journalReadableBody(html))rows.push({kind:"section",label:f.label,html});
 }
 if(raw.type==="Actor")for(const stat of nativeStats(raw))if(validFieldPath(stat.path)&&!sensitivePath(stat.path))rows.push({kind:"stat",label:stat.label,value:stat.value});
 for(const r of nativeSkillRows(raw,game.user))rows.push({kind:"skill",label:r.name,value:r.value?.value||""});
 return {key:sourceKey(e.source),title:nativeTitle(raw).slice(0,300),art:safeArt(art)?art:null,rows:rows.slice(0,200)};
}
async function setupSnapshot(e){
 if(!gm||!isGM||busy||!e?.source?.pack||e.detached||e.sharedNative||e.contractBridgeId)return;
 if(editor&&!confirmLeaveDraft())return;
 busy=true;root.setAttribute("aria-busy","true");
 try{
  sourceMemo.delete(sourceKey(e.source));
  const raw=await fetchSource(e.source),options=snapshotOptions(e,raw);
  if(!options){ui.notifications.warn("Source privée indisponible ou type de publication non autorisé.");return;}
  nativeData.set(sourceKey(e.source),raw);
  editor={kind:"snapshot",id:e.id,options};markerDraft=null;
 }finally{busy=false;root.removeAttribute("aria-busy");}
 render();
}
function renderSnapshotEditor(ed){
 const e=find(ed.id),o=ed.options,old=snapshotPayload(e);
 const isSelected=r=>r.kind==="section"?!!old?.sections.some(x=>x.label===r.label&&x.html===r.html):r.kind==="stat"?!!old?.facts.some(x=>x[0]===r.label&&x[1]===r.value):!!old?.facts.some(x=>x[0]==="Compétence · "+r.label&&(x[1]==="Connue"||x[1]===r.value));
 const valueSelected=r=>!!old?.facts.some(x=>x[0]==="Compétence · "+r.label&&x[1]===r.value);
 $("brush-main").innerHTML=uiMarkup('<div class="cx-editorhead"><h1 class="cx-h2">Publication Codex uniquement</h1>')+btn("cancel",tr("Annuler"),"x")+uiMarkup('</div><form id="cx-editor-form" class="cx-editorform"><p>Choisis les informations à dévoiler à tous les joueurs. Les droits du compendium et du document natif ne seront pas modifiés.</p><p class="cx-small">Les textes, informations et découvertes déjà publics du Codex restent inclus. Les objectifs, récompenses et notes MJ restent privés. Vérifie également les textes et relations publics existants avant de publier.</p>')+
 (old?uiMarkup('<p class="cx-pub-alert">Une publication sélective existe déjà. Cette sélection la remplacera entièrement ; seules les informations inchangées sont présélectionnées. Aucune nouvelle donnée source ne sera publiée automatiquement.</p><details><summary>Voir la copie actuellement validée</summary><strong>')+E(old.title)+'</strong>'+A(old.art,"cx-slide")+old.sections.map(r=>'<h3>'+E(r.label)+'</h3>'+r.html).join("")+old.facts.map(r=>'<p>'+E(r.join(" : "))+'</p>').join("")+'</details>':"")+
 '<section class="cx-snapshot-choice">'+check("snapshot-title","Nom : "+E(o.title),!old||old.title===o.title)+(o.art?check("snapshot-art",tr("Illustration"),!!old&&old.art===o.art)+A(o.art,"cx-slide"):"")+'</section>'+
 o.rows.map((r,i)=>'<section class="cx-snapshot-choice">'+check("snapshot-row-"+i,r.kind==="skill"?tr("Compétence : ")+E(r.label):E(r.label),isSelected(r))+(r.kind==="section"?'<div class="cx-prose cx-native-content">'+r.html+'</div>':r.kind==="stat"?'<p>'+E(r.value)+'</p>':r.value?check("snapshot-value-"+i,tr("Inclure la valeur : ")+E(r.value),valueSelected(r)):"")+'</section>').join("")+
 uiMarkup('<p class="cx-small">Les blocs secrets reconnus par Foundry et les champs explicitement privés sont exclus ; relis chaque bloc, car une information sensible peut être écrite dans un texte ordinaire.</p><p class="cx-formerror" role="alert"></p><button type="submit" class="cx-action cx-primary">')+I("save")+' Valider et publier</button></form>';
 $("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Source conservée côté MJ</div>')+A(o.art)+'<h2 class="cx-h2">'+E(o.title)+uiMarkup('</h2><p class="cx-small">Aucune importation. La copie publique est figée jusqu’à une nouvelle validation. Tu peux la retirer depuis la fiche.</p>');
}
function saveSnapshot(form,f){
 const e=find(editor.id),o=editor.options,err=form.querySelector(".cx-formerror");
 if(!e||!e.source?.pack||o.key!==sourceKey(e.source)||!gm||!isGM)return false;
 const sections=[],facts=[];
 o.rows.forEach((r,i)=>{
  if(!f.has("snapshot-row-"+i))return;
  if(r.kind==="section")sections.push({label:r.label,html:r.html});
  else if(r.kind==="stat")facts.push([r.label,r.value]);
  else facts.push(["Compétence · "+r.label,f.has("snapshot-value-"+i)&&r.value?r.value:"Connue"]);
 });
 if(!f.has("snapshot-title")&&!f.has("snapshot-art")&&!sections.length&&!facts.length){err.textContent=tr("Sélectionne au moins une information.");return false;}
 if(sections.length>100||sections.reduce((n,r)=>n+r.html.length,0)>600000||facts.length>200){err.textContent="Sélection trop volumineuse ; réduis-la avant de publier.";return false;}
 const approved={mode:"snapshot",version:1,key:o.key,title:f.has("snapshot-title")?o.title:"Fiche "+(e.type||"du Codex"),art:f.has("snapshot-art")?o.art:null,sections,facts};
 if(!snapshotSourceOK({...e,codexPublication:approved},rawOf(e))){err.textContent="La source a changé ou n’est plus disponible. Annule et recommence.";return false;}
 if(!confirm("Publier cette sélection pour tous les joueurs ? Les informations actuellement publiques du Codex seront également visibles. La source native restera privée selon ses droits."))return false;
 if(snapshotPayload(e)?.art&&approved.art&&snapshotPayload(e).art!==approved.art)delete e.artCrop;
 e.codexPublication=approved;e.hidden=false;editor=null;return true;
}
async function restoreNativePublication(e){
 if(!gm||!isGM||!snapshotMode(e)||!confirm("Revenir à la publication selon les droits natifs ? La copie sélectionnée sera retirée et la fiche repassera en privé."))return;
 delete e.codexPublication;e.hidden=true;await persist();
}
function setupSources(options=null){
 if(!gm||!isGM||busy)return;
 const category=bulkCategory(cats,options?.category||cat)?options?.category||cat:"notes";
 const suggested=({characters:"Actor",fauna:"Actor",flora:"Item",items:"Item",maps:"Scene"})[category]||"JournalEntry";
 markerDraft=null;editor={kind:"source",category,group:chosenGroup(category,options?.group??group),origin:"world:"+suggested,fromBulk:options?.fromBulk===true};nativeRows=[];
 $("brush-panel").hidden=true;render();void loadSourceRows(editor.origin);
}
function setupReplacement(e){
 if(!gm||!isGM||!e?.source||e.sharedNative||e.detached)return;
 markerDraft=null;editor={kind:"source",replaceId:e.id,category:e.cat,origin:"world:"+sourceType(e.source)};nativeRows=[];
 $("brush-panel").hidden=true;render();void loadSourceRows(editor.origin);
}
function sourceForm(){
 const target=editor.replaceId?find(editor.replaceId):null,replace=!!target;
 const allowedType=t=>!replace||sourceType(target.source)===t;
 const packs=listOf(game.packs).filter(nativePack).filter(p=>allowedType(packType(p))&&can(p,game.user)).sort((a,b)=>String(a.title||a.collection).localeCompare(String(b.title||b.collection),"fr"));
 const worldOptions=Object.entries(nativeTypes).filter(([t])=>allowedType(t)&&!!worldCollection(t)).map(([t,c])=>`<option value="world:${E(t)}" ${editor.origin==="world:"+t?"selected":""}>${E(c.label)}</option>`).join("");
 const packOptions=packs.map(p=>`<option value="pack:${E(p.collection)}" ${editor.origin==="pack:"+p.collection?"selected":""}>${E(tr(nativeTypes[packType(p)].label)+" · "+(p.title||p.metadata?.label||p.collection))}</option>`).join("");
 return uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${replace?tr("Remplacer la source"):tr("Associer des documents")}</h1>${btn("cancel",tr("Annuler"),"x")}</div>
 <form id="cx-source-form" class="cx-editorform">
 ${replace?uiTemplate`<p class="cx-prose">Fiche : <strong>${E(titleOf(target))}</strong></p><p class="cx-small">Source actuelle : ${E(originOf(target))}. Choisis un document du même type. La fiche, ses notes, ses relations et ses repères sont conservés. Par sécurité, elle redeviendra privée jusqu’à une nouvelle publication.</p>`:uiTemplate`<label class="cx-editfield">Rubrique<select name="category">${cats.filter(c=>bulkCategory(cats,c[0])).map(c=>`<option value="${E(c[0])}" ${c[0]===editor.category?"selected":""}>${E(catLabel(c))}</option>`).join("")}</select></label>
 <fieldset id="cx-source-quest" ${editor.category==="quests"?"":"hidden disabled"}><legend>Type de quête</legend><label class="cx-editfield">Classement choisi par le MJ<select name="questtype" required><option value="" selected disabled>Choisir le type de quête…</option><option value="Principale">Quête principale</option><option value="Annexe">Quête annexe</option></select></label><p class="cx-small">Ce classement s’applique à toute la sélection et pourra être modifié fiche par fiche.</p></fieldset>${groupField(editor.category,editor.group)}`}
 <label class="cx-editfield">Origine<select id="cx-source-pack"><optgroup label="Documents du monde">${worldOptions}</optgroup><optgroup label="Compendiums">${packOptions}</optgroup></select></label>
 ${replace?"":uiTemplate`<fieldset id="cx-source-style"><legend>Présentation des journaux</legend><label class="cx-editfield">Mode d’affichage<select name="journalstyle"><option value="codex">Style du Codex</option><option value="native">Style d’origine</option></select></label><p class="cx-small">Les styles d’origine sont conservés sans commandes interactives.</p></fieldset>`}
 <label class="cx-editfield">Filtrer les documents<input id="cx-source-filter" placeholder="Rechercher un titre…"></label>
 ${replace?"":uiTemplate`<div class="cx-listactions">${btn("source-all",tr("Sélectionner les documents filtrés"),"check")}${btn("source-none",tr("Tout désélectionner"),"x")}<span id="cx-source-count" class="cx-small" aria-live="polite"></span><small class="cx-small">Les pages ouvertes se sélectionnent individuellement.</small></div>`}
 <fieldset><legend>Documents à associer</legend><div id="cx-source-rows" class="cx-source-rows"><p>Chargement…</p></div></fieldset>
 ${replace?"":check("public",tr("Publier aux joueurs déjà autorisés dans Foundry"),false)}
 <p class="cx-formerror" role="alert"></p><button class="cx-action cx-primary" type="submit">${I("link")} ${replace?"Remplacer sans recréer la fiche":"Associer la sélection"}</button></form>`;
}
function sourceRowMatch(r,q){const parent=r.parent===undefined?r:nativeRows[r.parent];return (r.name+" "+(parent?.name||"")).toLowerCase().includes(q);}
function sourceCount(){const c=$("cx-source-count");if(c)c.textContent=nativeRows.filter(r=>r.checked).length+" sélectionné(s)";}
function renderSourceRows(){
 const list=$("cx-source-rows");if(!list)return;
 const q=String($("cx-source-filter")?.value||"").toLowerCase();
 const ordered=nativeRows.flatMap((r,i)=>r.parent===undefined?[i,...nativeRows.map((p,j)=>p.parent===i?j:-1).filter(j=>j>=0)]:[]);
 list.innerHTML=ordered.map(i=>{const r=nativeRows[i];
  const match=sourceRowMatch(r,q);
  const linked=data.find(e=>e.source&&!e.sharedNative&&(editor?.replaceId||!e.detached)&&sourceKey(e.source)===sourceKey(r.ref));
  if(linked)r.checked=false;
  return `<div class="cx-source-row" ${match?"":"hidden"} ${r.parent===undefined?"":'data-page-row="true"'}><label class="cx-check"><input type="${editor?.replaceId?"radio":"checkbox"}" name="source-choice" value="${i}" ${r.checked?"checked":""} ${linked?"disabled":""}>${E(r.name)}${linked?' · '+(linked.id===editor?.replaceId?'Source actuelle':linked.detached?'Association désactivée':'Déjà associée')+' ('+E(catName(linked.cat))+')':''}</label>${linked&&!editor?.replaceId?uiTemplate`<button type="button" class="cx-action" data-open="${E(linked.id)}">Voir la fiche</button>`:""}${r.parent===undefined&&sourceType(r.ref)==="JournalEntry"?btn("source-pages",r.expanded?tr("Masquer les pages"):"Pages","book-open",'data-row="'+i+'"'):""}</div>`;
 }).join("")||uiMarkup("<p>Aucun document de cette origine.</p>");
 sourceCount();refresh();
}
function rememberChoices(){const form=$("cx-source-form");if(form)form.querySelectorAll('[name="source-choice"]').forEach(el=>{if(nativeRows[Number(el.value)])nativeRows[Number(el.value)].checked=el.checked&&!el.disabled});sourceCount();}
async function loadSourceRows(origin){
 const ed=editor,epoch=++sourceEpoch;nativeRows=[];if(ed)ed.origin=origin;
 const styleField=$("cx-source-style");
 if(styleField){const type=origin.startsWith("pack:")?packType(game.packs.get(origin.slice(5))):origin.slice(6)||"JournalEntry";styleField.hidden=type!=="JournalEntry";styleField.disabled=styleField.hidden;}
 const list=$("cx-source-rows");if(list)list.innerHTML=uiMarkup("<p>Chargement des documents…</p>");
 try{
  let docsList;
  if(origin.startsWith("pack:")){
   const packId=origin.slice(5),pack=game.packs.get(packId),type=packType(pack);
   if(!nativePack(pack)||!can(pack,game.user))throw Error("Compendium inaccessible.");
   const idx=await pack.getIndex();docsList=listOf(idx).map(d=>({name:d.name||nativeTypes[type].one,ref:{type,pack:packId,docId:d._id||d.id,pageId:""}}));
  }else{
   const type=origin.startsWith("world:")?origin.slice(6):"JournalEntry";
   if(!nativeTypes[type])throw Error("Type de document non pris en charge.");
   docsList=listOf(worldCollection(type)).filter(d=>nativeDocument(d,type)&&can(d,game.user)).map(d=>({name:d.name||nativeTypes[type].one,ref:nativeRef(d)}));
  }
  if(editor!==ed||epoch!==sourceEpoch)return;
  nativeRows=docsList.sort((a,b)=>a.name.localeCompare(b.name,"fr"));renderSourceRows();
 }catch(err){if(editor===ed&&epoch===sourceEpoch&&list)list.textContent=err.message;}
}
async function expandSourcePages(i){
 rememberChoices();const row=nativeRows[i],ed=editor;if(!row||row.parent!==undefined||sourceType(row.ref)!=="JournalEntry")return;
 if(row.expanded){row.expanded=false;nativeRows=nativeRows.filter(r=>r.parent!==i); // rebuild parent indices after removal
  for(const r of nativeRows)if(r.parent!==undefined)r.parent=nativeRows.indexOf(r.parentRow);
  renderSourceRows();return;}
 const raw=await fetchSource(row.ref);if(editor!==ed||!nativeRows.includes(row))return;if(!raw){ui.notifications.warn(tr("Journal indisponible."));return;}
 if(row.expanded)return;row.expanded=true;
 const pages=listOf(raw.d.pages).filter(p=>can(p,game.user)).map(p=>({name:"↳ "+p.name,ref:{...row.ref,pageId:p.id},parent:i,parentRow:row}));
 // Append page rows, keeping stable parent indices.
 nativeRows.push(...pages);renderSourceRows();
}
function replacementEntry(e,ref){
 // Preserve metadata and stable identifiers. The new source is not published implicitly.
 const oldContract=worldContractRaw(e.source),identity=e.contractBridgeId||(oldContract&&contractIdentity(oldContract.d,oldContract.page));
 return {...e,codexPublication:undefined,artCrop:undefined,...(identity?{contractBridgeId:identity}:{}),source:{...ref},hidden:true,nativeSkills:[],nativeFields:selectedFields(e).map(f=>({...f,audience:"mj"}))};
}
async function saveReplacement(form){
 const target=find(editor?.replaceId),err=form.querySelector(".cx-formerror"),rows=nativeRows.filter(r=>r.checked);
 if(!target?.source||target.detached||target.sharedNative||!isGM||!gm||busy)return;
 if(rows.length!==1){err.textContent="Choisis exactement une nouvelle source.";return;}
 const ref=rows[0].ref;
 if(sourceType(ref)!==sourceType(target.source)){err.textContent="Le type doit rester identique.";return;}
 if(data.some(e=>e.source&&!e.sharedNative&&sourceKey(e.source)===sourceKey(ref))){err.textContent=tr("Cette référence est déjà associée au Codex. Aucun doublon ne sera créé.");return;}
 busy=true;root.setAttribute("aria-busy","true");
 let next;
 try{
  sourceMemo.delete(sourceKey(ref));
  const raw=await fetchSource(ref);
  if(!raw){err.textContent=tr("Source indisponible.");return;}
  if(!confirm("Remplacer la source par « "+nativeTitle(raw)+" » ? La fiche sera privée ; les champs natifs publics devront être validés à nouveau. Les compétences sélectionnées seront à choisir sur la nouvelle source."))return;
  next=replacementEntry(target,ref);
  data[data.indexOf(target)]=next;nativeData.set(sourceKey(ref),raw);
 }finally{busy=false;root.removeAttribute("aria-busy");}
 if(next){editor=null;sel=next.id;cat=next.cat;await persist();}
}
async function saveSources(form){
 if(!gm||!isGM||busy||editor?.kind!=="source")return;
 const fromBulk=editor.fromBulk===true;rememberChoices();if(editor.replaceId){await saveReplacement(form);return;}const f=new FormData(form),category=String(f.get("category")||"");
 if(!bulkCategory(cats,category))return;
 const questtype=String(f.get("questtype")||"");if(category==="quests"&&!isQuestType(questtype)){form.querySelector(".cx-formerror").textContent=tr("Choisis Quête principale ou Quête annexe.");return;}
 const journalstyle=f.get("journalstyle")==="native"?"native":"codex";
 const rows=nativeRows.filter(r=>r.checked);if(!rows.length){form.querySelector(".cx-formerror").textContent=tr("Sélectionne au moins un document.");return;}
 if(!confirm(tr("Associer ")+rows.length+" référence(s) dans « "+catName(category)+" » ? "+(f.has("public")?"La publication ne sera possible que selon les droits Foundry.":"Les fiches resteront privées.")+" Les références déjà actives sont ignorées."))return;
 busy=true;root.setAttribute("aria-busy","true");let added=0,skipped=0;const affected=[];
 try{
  for(let offset=0;offset<rows.length;offset+=8){
   const batch=rows.slice(offset,offset+8),resolved=await Promise.all(batch.map(r=>fetchSource(r.ref)));
   for(let j=0;j<batch.length;j++){const r=batch[j],raw=resolved[j];if(!raw){skipped++;continue;}
   const matches=data.filter(e=>e.source&&!e.sharedNative&&sourceKey(e.source)===sourceKey(r.ref));
   const existing=matches.find(e=>!e.detached)||matches[0];
   if(existing&&!existing.detached){skipped++;continue;}
   const e=existing||{id:"fiche-"+foundry.utils.randomID(),cat:category,title:nativePlaceholder(r.ref),type:category==="quests"?questtype:typeDefault(category),sub:"",text:"",art:null,secret:"",facts:[],rel:[],pins:[]};
   if(existing?.detached)delete e.codexPublication;
   Object.assign(e,{cat:category,group:chosenGroup(category,String(f.get("group")||"")),source:{...r.ref},hidden:!f.has("public"),detached:false,...(category==="quests"?{type:questtype}:e.cat!==category?{type:typeDefault(category)}:{}),...(sourceType(r.ref)==="JournalEntry"?{journalStyle:journalstyle}:{})});if(contractRaw(raw))e.contractBridgeId=e.contractBridgeId||contractIdentity(raw.d,raw.page);if(!existing)data.push(e);nativeData.set(sourceKey(r.ref),raw);affected.push(e.id);added++;
   }
  }
 }finally{busy=false;root.removeAttribute("aria-busy");}
 if(!added){form.querySelector(".cx-formerror").textContent="Aucune nouvelle association (doublons ou sources indisponibles).";return;}
 editor=null;cat=category;group=chosenGroup(category,String(f.get("group")||""));sel=null;query="";$("brush-search").value="";filter="all";const saved=await persist();if(saved&&f.has("public")&&affected.some(id=>{const e=find(id);return e&&!e.hidden&&!["Publiée","Aucun joueur configuré"].includes(reportFor(e).status);}))ui.notifications.warn("Certaines associations ne sont pas publiées pour tous les joueurs. Consulte leur état de publication.");if(skipped)ui.notifications.info(skipped+" source(s) déjà associée(s) ou indisponible(s).");
 if(fromBulk&&gm&&isGM){bulkFilters={query:"",cat:category,source:"",status:"active"};bulkPage=0;bulkReport=saved?added+" association(s) enregistrée(s), "+skipped+" ignorée(s).":"Enregistrement non confirmé.";bulkOpen(true);}
}
function setupShare(){
 if(isGM&&!gm)return;
 playerSpace=false;markerDraft=null;editor={kind:"share"};$("brush-panel").hidden=true;render();
}
function renderShare(){
 const owned=listOf(game.journal).filter(d=>journalSource(d)&&can(d,game.user,"OWNER"));
 $("brush-main").innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">Partager mes journaux</h1>${btn("cancel",tr("Fermer"),"x")}</div><p class="cx-prose">Active l’association au Codex. Les droits de lecture du journal et de ses pages ne sont pas modifiés.</p><div class="cx-source-rows">${owned.map(d=>`<div class="cx-source-row"><span>${E(d.name)}</span>${btn("share-toggle",d.getFlag(SCOPE,SHARE_KEY)===true?tr("Retirer du Codex"):tr("Partager"),"book-open",'data-docid="'+E(d.id)+'"')}</div>`).join("")||uiMarkup("<p>Aucun journal natif dont tu es propriétaire. Crée-le d’abord dans le répertoire Journaux de Foundry.</p>")}</div>`;
 $("brush-rail").innerHTML=uiMarkup("<p class='cx-prose'>Un journal privé reste privé. Pour le partager avec d’autres joueurs, définis ses permissions dans Foundry.</p>");refresh();
}
async function toggleShare(id){
 if(busy||isGM&&!gm)return;
 const d=game.journal.get(id);if(!journalSource(d)||!can(d,game.user,"OWNER"))return;
 busy=true;root.setAttribute("aria-busy","true");
 try{await d.setFlag(SCOPE,SHARE_KEY,d.getFlag(SCOPE,SHARE_KEY)!==true);state=store.load();cats=state.cats;data=state.data;groups=state.groups||[];await hydrate();renderShare();ui.notifications.info("Association au Codex mise à jour.");}
 catch(err){ui.notifications.error("Partage impossible : "+err.message);}
 finally{busy=false;root.removeAttribute("aria-busy");}
}
function nativeImportPanel(e){
 const raw=rawOf(e);
 if(!gm||!nativeImportAllowed(e,raw))return "";
 const subtype=nativeSubtypeLabel(raw.type,raw.d),copies=nativeImportCopies(raw);
 return (subtype?uiMarkup('<small>Type natif : ')+E(subtype)+'</small>':"")+
  (copies.length?uiMarkup('<small>Copie(s) dans le monde : ')+copies.length+'</small>':"")+
  btn("native-import",copies.length?tr("Voir la copie importée"):tr("Importer dans le monde"),"download");
}
async function setupNativeImport(e){
 if(!gm||!isGM||busy||!e?.source?.pack||editor&&!confirmLeaveDraft())return;
 busy=true;root.setAttribute("aria-busy","true");
 try{
  sourceMemo.delete(sourceKey(e.source));const raw=await fetchSource(e.source);
  if(!nativeImportAllowed(e,raw))throw Error("Source non importable ou indisponible.");
  nativeData.set(sourceKey(e.source),raw);
  editor={kind:"native-import",id:e.id,key:sourceKey(e.source),raw};markerDraft=null;
 }catch(err){ui.notifications.warn(err.message);}
 finally{busy=false;root.removeAttribute("aria-busy");}
 render();
}
function renderNativeImportEditor(ed){
 const host=find(ed.id),raw=ed.raw;
 if(!host||sourceKey(host.source)!==ed.key||!nativeImportAllowed(host,raw)){editor=null;render();return;}
 const t=raw.type,subtype=nativeSubtypeLabel(t,raw.d),copies=nativeImportCopies(raw);
 const folders=nativeCreateFolders(t).sort((a,b)=>nativeCreateFolderLabel(a).localeCompare(nativeCreateFolderLabel(b),"fr"));
 $("brush-main").innerHTML=uiMarkup('<div class="cx-editorhead"><h1 class="cx-h2">Importer dans le monde</h1>')+btn("cancel",tr("Fermer"),"x")+'</div><form id="cx-native-import-form" class="cx-editorform"><h2 class="cx-h2">'+E(raw.d.name)+uiMarkup('</h2><p>Destination : <strong>')+E(tr(nativeTypes[t].label))+'</strong>'+(subtype?' · '+E(subtype):"")+'</p>'+
 (raw.page?uiMarkup('<p class="cx-small">Le journal entier sera importé, pas uniquement cette page.</p>'):"")+
 (copies.length?uiMarkup('<p>Ce document a déjà une copie native. Choisis-la sans créer de doublon.</p><label class="cx-editfield">Copie dans le monde<select name="copy">')+copies.map(d=>'<option value="'+E(d.id)+'">'+E(d.name)+(nativeSubtypeLabel(t,d)?' · '+E(nativeSubtypeLabel(t,d)):"")+' · '+E(folderId(d)?nativeCreateFolderLabel(game.folders.get(folderId(d))||{name:"Dossier"}):"Racine")+' · '+E(d.id)+'</option>').join("")+'</select></label>'+btn("native-import-open",tr("Ouvrir la copie native"),"external-link")+
 uiMarkup('<details><summary>Utiliser la copie comme nouvelle source</summary><p class="cx-small">Cette action conserve la fiche Codex, son illustration, ses textes, liens et repères, mais remplace sa source. La fiche redevient privée ; les champs et compétences natifs doivent être sélectionnés et publiés à nouveau. La copie de publication sélective sera retirée.</p>')+btn("native-import-link",tr("Réassocier la fiche"),"link")+'</details>':
 uiMarkup('<label class="cx-editfield">Dossier de destination<select name="folder"><option value="">Racine du répertoire Foundry</option>')+folders.map(f=>'<option value="'+E(f.id)+'">'+E(nativeCreateFolderLabel(f))+'</option>').join("")+uiMarkup('</select></label><p class="cx-small">Le document sera importé avec son type et ses données natives. Il restera privé dans Foundry. La source et la publication du Codex ne seront pas modifiées.</p>')+btn("native-import-commit",tr("Importer le document"),"download"))+
 '<p class="cx-formerror" role="alert"></p></form>';
 $("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Source du compendium</div>')+entryArt(host)+'<h2 class="cx-h2">'+E(titleOf(host))+uiMarkup('</h2><p class="cx-small">La copie ne remplace jamais automatiquement la source du Codex. Les droits des documents existants restent inchangés.</p>');
}
async function nativeImportAction(action){
 if(!gm||!isGM||busy||editor?.kind!=="native-import")return;
 const ed=editor,host=find(ed.id),form=$("cx-native-import-form");
 if(!host||!form||sourceKey(host.source)!==ed.key)return;
 const f=new FormData(form),error=m=>{const el=form.querySelector(".cx-formerror");if(el)el.textContent=m;};
 busy=true;root.setAttribute("aria-busy","true");
 let replace=null,rerender=false;
 try{
  sourceMemo.delete(ed.key);const raw=await fetchSource(host.source);
  if(!nativeImportAllowed(host,raw))throw Error("Source non importable ou indisponible.");
  ed.raw=raw;nativeData.set(ed.key,raw);
  if(action==="native-import-commit"){
   const result=await importNativeCopy(host,raw,String(f.get("folder")||""));
   ui.notifications.info(result.created?"Document importé dans le monde : "+result.doc.name+". Publication Codex inchangée.":tr("Une copie native existe déjà. Aucun doublon créé."));
   rerender=true;
  }else{
   const d=nativeImportCopies(raw).find(x=>x.id===String(f.get("copy")||""));
   if(!d)throw Error("Copie indisponible. Ferme et rouvre cet écran.");
   if(action==="native-import-open")await openNativeDocument({d,type:raw.type,pack:null,page:nativeImportedPage(raw,d)});
   if(action==="native-import-link"){
    const ref=importedNativeReference(raw,d);
    if(!ref)throw Error("Page ou type natif correspondant non confirmé. Utilise Remplacer la source pour vérifier le document souhaité.");
    if(data.some(e=>e.id!==host.id&&!e.sharedNative&&!e.detached&&e.source&&sourceKey(e.source)===sourceKey(ref)))throw Error("Cette copie est déjà associée à une autre fiche du Codex.");
    if(!confirm("Réassocier la fiche à la copie native ? Elle repassera en privé et les extraits/compétences publiés seront à valider de nouveau. La copie et la source du compendium resteront intactes."))return;
    replace=replacementEntry(host,ref);
    if(host.artCrop)replace.artCrop=clone(host.artCrop);
    data[data.indexOf(host)]=replace;
   }
  }
 }catch(err){console.error("Codex : importation native",err);error(err.message+" Vérifie le répertoire natif avant de recommencer.");}
 finally{busy=false;root.removeAttribute("aria-busy");}
 if(replace){editor=null;sel=replace.id;cat=replace.cat;await persist();}
 else if(rerender&&editor===ed)render();
}
async function openNative(e){
 if(!isGM||!gm||!e?.source||!visible(e))return;
 sourceMemo.delete(sourceKey(e.source));const raw=await fetchSource(e.source);
 if(!sourceAllowed(raw,game.user)){ui.notifications.warn(tr("Source non autorisée."));return;}
 await openNativeDocument(raw);
}
async function openNativeDocument(raw){
 if(!gm||!isGM||!sourceAllowed(raw,game.user))return;
 try{
  // Scene viewing is local and never activates the scene for the group.
  if(raw.type==="Scene"&&!raw.pack){
   if(typeof raw.d.view==="function"){await raw.d.view();return;}
  }
  // No macro is executed, no table rolled and no playlist started by a reference.
  const sheet=raw.d.sheet;
  if(!sheet||typeof sheet.render!=="function"){ui.notifications.info("Ce document est consultable depuis son répertoire natif Foundry.");return;}
  if(sheet instanceof foundry.applications.api.ApplicationV2)await sheet.render({force:true,...(raw.page?{pageId:raw.page.id}:{})});
  else await sheet.render(true,raw.page?{pageId:raw.page.id}:{});
 }catch(err){ui.notifications.warn("Impossible d’ouvrir le document natif : "+err.message);}
}
async function detachSource(e){
 if(!gm||!e?.source||e.sharedNative||!confirm("Retirer cette association du Codex sans supprimer le document source ?"))return;
 e.detached=true;e.hidden=true;browse(e.cat);await persist();
}

function open(id){netRememberView();const e=find(id);if(!visible(e))return;playerSpace=false;if(playerAccount())playerNotebook?.visit(id);if(e.cat==='history')historyTab='fiches';markerDraft=null;editor=null;cat=e.cat;group=chosenGroup(cat,e.group);sel=id;query='';$('brush-search').value='';filter='all';render();if(e.source){const key=sourceKey(e.source),epoch=nativeEpoch;sourceMemo.delete(key);void fetchSource(e.source).then(raw=>{if(epoch!==nativeEpoch||!root.isConnected)return;nativeData.set(key,raw);if(sel===id&&!editor&&!busy&&!playerNoteOpen()){if(!visible(e))sel=null;render()}})}}
function groupLabel(g){return (groupPath(groups,g.cat,g.id)||[]).map(x=>x.name).join(" / ");}
function groupOptions(c,selected="",exclude=""){
 return uiMarkup('<option value="">Général (racine)</option>')+groups.filter(g=>g.cat===c&&groupPath(groups,c,g.id)&&(!exclude||!groupContains(groups,c,g.id,exclude))).sort((a,b)=>groupLabel(a).localeCompare(groupLabel(b),"fr")).map(g=>`<option value="${E(g.id)}" ${selected===g.id?"selected":""}>${E(groupLabel(g))}${groupAllowed(groups,c,g.id)?"":" · MJ"}</option>`).join("");
}
function groupField(c,selected=""){return uiTemplate`<label class="cx-editfield">Sous-catégorie<select name="group" id="cx-group-select">${groupOptions(c,selected)}</select></label>`;}
function chosenGroup(c,id){return id&&groupPath(groups,c,id)?id:"";}
function browseGroup(id){netRememberView();
 const g=groups.find(x=>x.id===id);
 if(!g||!catVisible(g.cat)||(!gm&&!groupAllowed(groups,g.cat,id)))return;
 playerSpace=false;historyTab="fiches";cat=g.cat;group=id;sel=null;editor=null;markerDraft=null;query="";$("brush-search").value="";filter="all";render();
}
function groupNavigation(){
 if(cat==="home"||query)return "";
 const branch=groupPath(groups,cat,group)||[];
 const children=groups.filter(g=>g.cat===cat&&(g.parent||"")===group&&(gm||groupAllowed(groups,cat,g.id))).sort((a,b)=>(a.order||0)-(b.order||0)||a.name.localeCompare(b.name,"fr"));
 if(!children.length&&!branch.length&&!gm)return "";
 return uiTemplate`<section class="cx-tree"><div class="cx-tree-path"><button type="button" class="cx-action" data-cat="${E(cat)}">Général</button>${branch.map(g=>`<span aria-hidden="true">/</span><button type="button" class="cx-action" data-group="${E(g.id)}">${E(g.name)}${gm&&!groupAllowed(groups,cat,g.id)?" · MJ":""}</button>`).join("")}</div><div class="cx-tree-children">${children.map(g=>`<button type="button" class="cx-action cx-tree-folder" data-group="${E(g.id)}">${I(g.icon||"folder")} <span>${E(g.name)}${gm&&!groupAllowed(groups,cat,g.id)?" · MJ":""}</span>${I("chevron-right")}</button>`).join("")}</div>${gm?`<div class="cx-tree-tools">${btn("group-new",tr("Sous-catégorie"),"plus")}${group?btn("group-edit",tr("Modifier"),"pencil")+btn("group-delete",tr("Supprimer"),"trash-2"):""}</div>`:""}</section>`;
}
async function editGroup(existing=null){
 if(!gm||!isGM||busy||cat==="home")return;
 const category=cat,id=existing?.id||"",parent=existing?.parent??group;
 const D=foundry.applications.api.DialogV2;
 const result=await D.prompt({window:{title:existing?"Modifier la sous-catégorie":"Nouvelle sous-catégorie"},content:uiTemplate`<div class="form-group"><label>Nom</label><input name="name" maxlength="100" required value="${E(existing?.name||"")}"></div><div class="form-group"><label>Parent</label><select name="parent">${groupOptions(category,parent,id)}</select></div><div class="form-group"><label>Icône</label><select name="icon">${icons.map(([k,n])=>`<option value="${E(k)}" ${k===(existing?.icon||"folder")?"selected":""}>${E(n)}</option>`).join("")}</select></div><div class="form-group"><label>Ordre (plus petit en premier)</label><input type="number" name="order" min="0" max="99999" value="${E(existing?.order??0)}"></div><div class="form-group"><label>Visible aux joueurs</label><input type="checkbox" name="public" ${existing?.hidden?"":"checked"}></div>`,ok:{label:"Enregistrer",callback:(_e,b)=>{const f=new FormData(b.form);return {name:String(f.get("name")||"").trim(),parent:String(f.get("parent")||""),icon:String(f.get("icon")||"folder"),order:Math.max(0,Math.min(99999,Number(f.get("order"))||0)),hidden:!f.has("public")};}},rejectClose:false});
 if(!result||!gm||busy)return;
 if(!result.name||result.name.length>100||!icons.some(x=>x[0]===result.icon))return ui.notifications.warn(tr("Nom ou icône invalide."));
 if(result.parent&&(!groupPath(groups,category,result.parent)||(id&&groupContains(groups,category,result.parent,id))))return ui.notifications.warn("Parent invalide : cycle interdit.");
 if(groups.some(g=>g.id!==id&&g.cat===category&&(g.parent||"")===result.parent&&g.name.toLocaleLowerCase("fr")===result.name.toLocaleLowerCase("fr")))return ui.notifications.warn("Une sous-catégorie porte déjà ce nom à cet emplacement.");
 const next={id:id||"group-"+foundry.utils.randomID(),cat:category,...result};
 if(existing){if(!groups.includes(existing))return;Object.assign(existing,next);}else groups.push(next);
 group=next.id;sel=null;editor=null;await persist();
}
async function deleteGroup(){
 if(!gm||!isGM||busy||!group)return;
 const g=groups.find(x=>x.id===group);if(!g)return;
 if(groups.some(x=>x.parent===g.id)||data.some(e=>e.group===g.id&&!e.detached))return ui.notifications.warn("Déplace d’abord les fiches et sous-catégories de cette branche. Rien n’a été supprimé.");
 const detached=data.filter(e=>e.group===g.id&&e.detached);
 if(!confirm("Supprimer cette sous-catégorie vide ?"+(detached.length?" Les associations désactivées seront conservées dans le parent.":"")))return;
 for(const e of detached)e.group=g.parent||"";
 groups=groups.filter(x=>x.id!==g.id);group=g.parent||"";await persist();
}
function browse(c){netRememberView();if(!catVisible(c))return;playerSpace=false;historyTab='fiches';group="";markerDraft=null;editor=null;cat=c;sel=null;query='';$('brush-search').value='';filter='all';render()}
function band(e){return `<button class="cx-band cursor-interaction" data-open="${E(e.id)}">${entryArt(e,'cx-slide')}<span><strong>${E(titleOf(e))} ${playerBadge(e)}</strong><small>${E(e.sub)}</small><small class="cx-kind">${e.cat==='quests'?tr('Quête '):''}${E(e.cat==='quests'?tr(e.type):e.type)}${e.source?' · '+E(tr(nativeTypes[sourceType(e.source)]?.one||'Document')):''}${e.group?' · '+E(groupLabel(groups.find(g=>g.id===e.group)||{cat:e.cat,id:e.group})):''}${gm&&!e.sharedNative?' · '+E(tr(reportFor(e).status)):''}</small></span><span class="cx-state">${contractRaw(rawOf(e))?E(tr(contractStatus(contractRaw(rawOf(e))))):gm&&e.cat==='quests'?(e.played?tr('Jouée'):tr('Non jouée')):I('chevron-right')}</span></button>`}
function discoveryPanel(e,place="main"){
 const blocks=discoveryBlocks(e,!gm).filter(x=>x.place===place);
 if(!gm)return blocks.map(x=>place==="rail"?`<section class="cx-prop cx-discovery-rail"><strong>${E(x.title)}</strong><div class="cx-rich">${x.textHTML}</div></section>`:`<section class="cx-discovery-public"><h2 class="cx-h2">${E(x.title)}</h2><div class="cx-prose cx-rich">${x.textHTML}</div></section>`).join("");
 if(e.sharedNative)return "";
 const canPublish=!e.hidden&&reportFor(e).readable>0;
 return `<section class="cx-discovery-panel"><div class="cx-discovery-heading"><h2 class="cx-h2">${place==="rail"?"Informations":"Découvertes"}</h2>${btn("discovery-new",tr("Ajouter"),"plus",'data-place="'+place+'"')}</div>${blocks.length&&!canPublish?uiMarkup('<p class="cx-small">La fiche n’est pas actuellement accessible à un joueur : les révélations ne pourront être lues qu’après sa publication effective.</p>'):''}${blocks.map((x,i)=>`<article class="cx-discovery-block ${x.revealed?"":"cx-discovery-private"}"><div class="cx-discovery-heading"><h3>${E(x.title)}</h3><span class="cx-proplabel">${I(x.revealed?"eye":"lock-keyhole")} ${x.revealed?"Révélée":"MJ uniquement"}</span></div><div class="cx-prose cx-rich">${x.textHTML}</div><div class="cx-discovery-tools">${btn("discovery-toggle",x.revealed?"Masquer":tr("Révéler"),x.revealed?"lock-keyhole":"eye",'data-discovery="'+E(x.id)+'"')}${btn("discovery-edit",tr("Modifier"),"pencil",'data-discovery="'+E(x.id)+'"')}${i>0?btn("discovery-up",tr("Monter"),"chevron-up",'data-discovery="'+E(x.id)+'"'):""}${i<blocks.length-1?btn("discovery-down",tr("Descendre"),"chevron-down",'data-discovery="'+E(x.id)+'"'):""}${btn("discovery-delete",tr("Supprimer"),"trash-2",'data-discovery="'+E(x.id)+'"')}</div></article>`).join("")}</section>`;
}
function setupDiscovery(e,id="",place="main"){
 if(!isGM||!gm||busy||!e||e.sharedNative||e.detached)return;
 if(id&&!discoveryBlocks(e).some(x=>x.id===id))return;
 markerDraft=null;editor={kind:"discovery",id:e.id,blockId:id,place:place==="rail"?"rail":"main"};
 $("brush-panel").hidden=true;render();
 root.querySelector('#cx-editor-form input[name=discoverytitle]')?.focus();
}
function renderDiscoveryEditor(ed){
 const host=find(ed.id),block=discoveryBlocks(host).find(x=>x.id===ed.blockId);
 if(!host||host.sharedNative||host.detached){editor=null;render();return;}
 $("brush-main").innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${block?tr("Modifier la découverte"):tr("Nouvelle découverte")}</h1>${btn("cancel",tr("Annuler"),"x")}</div><form id="cx-editor-form" class="cx-editorform">${field("discoverytitle",tr("Titre"),block?.title||"",true)}${richEditor("discoverytext",tr("Information à découvrir"),block,"text")}<label class="cx-editfield">Emplacement<select name="discoveryplace"><option value="main" ${(block?.place||ed.place)==="main"?"selected":""}>Présentation centrale</option><option value="rail" ${(block?.place||ed.place)==="rail"?"selected":""}>Marge de droite</option></select></label>${check("discoverypublic",tr("Révéler aux joueurs autorisés à lire la fiche"),block?.revealed===true)}<p class="cx-small">Une nouvelle découverte est privée par défaut. Les informations natives accessibles dans Foundry ne sont pas masquées par cette fonction.</p><p class="cx-formerror" role="alert"></p><button class="cx-action cx-primary" type="submit">${I("save")} Enregistrer la découverte</button></form>`;
 $("brush-rail").innerHTML=uiTemplate`<div class="cx-railtitle">Fiche d’origine</div>${entryArt(host)}<h2 class="cx-h2">${E(titleOf(host))}</h2><p class="cx-small">Ce bloc appartient à cette fiche. Aucune nouvelle fiche n’est créée.</p>`;
}
function saveDiscovery(form,f){
 if(!isGM||!gm||editor?.kind!=="discovery")return false;
 const e=find(editor.id),err=form.querySelector(".cx-formerror");
 if(!e||e.sharedNative||e.detached)return false;
 const title=String(f.get("discoverytitle")||"").trim(),html=cleanRich(form.querySelector('[data-rich-name=discoverytext]')?.innerHTML||"");
 if(!title||title.length>160||!plainRich(html)){err.textContent="Renseigne un titre (160 caractères maximum) et une information.";return false;}
 const blocks=discoveryBlocks(e),i=blocks.findIndex(x=>x.id===editor.blockId);
 if(editor.blockId&&i<0){err.textContent="Découverte introuvable.";return false;}
 const next={id:i>=0?blocks[i].id:"discovery-"+foundry.utils.randomID(),title,textHTML:html,revealed:f.has("discoverypublic"),place:f.get("discoveryplace")==="rail"?"rail":"main"};
 if(next.revealed&&(i<0||!blocks[i].revealed)&&!confirm("Révéler « "+title+" » aux joueurs autorisés à lire la fiche ?"))return false;
 if(i>=0)blocks[i]=next;else blocks.push(next);
 e.discoveries=blocks;editor=null;open(e.id);return true;
}
async function discoveryAction(action,e,id,place){
 if(!isGM||!gm||busy||!e||e.sharedNative||e.detached)return;
 if(action==="discovery-new"){setupDiscovery(e,"",place);return;}
 const blocks=discoveryBlocks(e),i=blocks.findIndex(x=>x.id===id);
 if(i<0)return;
 const block=blocks[i];
 if(action==="discovery-edit"){setupDiscovery(e,id);return;}
 if(action==="discovery-toggle"){
  if(!block.revealed&&!confirm("Révéler « "+block.title+" » aux joueurs autorisés à lire la fiche ?"))return;
  block.revealed=!block.revealed;
 }else if(action==="discovery-delete"){
  if(!confirm("Supprimer cette découverte ? La fiche elle-même sera conservée."))return;
  blocks.splice(i,1);
 }else if(action==="discovery-up"||action==="discovery-down"){
  const step=action==="discovery-up"?-1:1;let j=i+step;while(j>=0&&j<blocks.length&&blocks[j].place!==block.place)j+=step;if(j<0||j>=blocks.length)return;
  [blocks[i],blocks[j]]=[blocks[j],blocks[i]];
 }else return;
 e.discoveries=blocks;await persist();
}
function skillPanel(e){
 if(!e.source||sourceType(e.source)!=="Actor"||e.sharedNative)return "";
 const rows=readableSkills(e,rawOf(e),gm,game.user,players());
 if(!gm&&!rows.length)return "";
 return uiTemplate`<section class="cx-skill-panel"><div class="cx-relatedtitle">Compétences ${gm?"":"connues"}</div>${gm?btn("skills-edit",tr("Choisir les compétences"),"plus")+`<p class="cx-small">${rows.length?rows.length+" compétence(s) enregistrée(s)":"Aucune compétence sélectionnée."}</p>`:""}${rows.map(({ref,name,value,missing})=>`<div class="cx-skill-row"><div class="cx-skill-name"><strong>${E(name)}</strong>${(gm||ref.showValue)&&value?`<span>${E(value.value)}</span>`:""}</div>${gm?`<small>${ref.revealed?"Révélée":"MJ uniquement"}${!ref.showValue&&value?" · valeur masquée":""}${missing?" · source absente":""}</small>${missing?"":btn("skill-toggle",ref.revealed?"Masquer":tr("Révéler"),ref.revealed?"lock-keyhole":"eye",'data-skill="'+E(ref.id)+'"')}`:""}</div>`).join("")}</section>`;
}
function setupSkillEditor(e){
 if(!gm||!isGM||busy||!e?.source||sourceType(e.source)!=="Actor"||e.sharedNative||e.detached)return;
 editor={kind:"skills",id:e.id,skillRows:nativeSkillRows(rawOf(e),game.user)};markerDraft=null;
 $("brush-panel").hidden=true;render();
}
function renderSkillEditor(ed){
 const host=find(ed.id);if(!host?.source||sourceType(host.source)!=="Actor"){editor=null;render();return;}
 const rows=ed.skillRows||[],stored=skillSelections(host),missing=stored.filter(x=>!rows.some(r=>r.id===x.id));
 $("brush-main").innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">Compétences natives</h1>${btn("cancel",tr("Annuler"),"x")}</div><form id="cx-editor-form" class="cx-editorform"><p>Ajoute les compétences à la marge du Codex. Elles restent privées tant que tu ne coches pas « Révéler aux joueurs ». La valeur est facultative.</p>${rows.length?uiTemplate`<label class="cx-editfield">Rechercher<input id="cx-skill-filter" placeholder="Nom d’une compétence"></label><p id="cx-skill-count" aria-live="polite"></p><div class="cx-skill-list">${rows.map(r=>{
  const prior=stored.find(x=>x.id===r.id);
  return `<div class="cx-skill-choice" data-skill-id="${E(r.id)}" data-skill-name="${E(r.name.toLocaleLowerCase("fr"))}"><strong>${E(r.name)}</strong>${r.value?`<small>${E(r.value.label)} : ${E(r.value.value)}</small>`:""}${check("skill-add-"+r.id,tr("Ajouter au Codex (MJ)"),!!prior)}${check("skill-reveal-"+r.id,tr("Révéler aux joueurs"),prior?.revealed===true)}${r.value?check("skill-value-"+r.id,tr("Afficher la valeur aux joueurs"),prior?.showValue===true):""}</div>`;
 }).join("")}</div>`:uiMarkup("<p>Aucune compétence native identifiable ou source inaccessible. Une découverte textuelle peut être placée dans la marge.</p>")}${missing.length?uiMarkup('<p class="cx-small">Des références anciennes sont indisponibles. Elles seront conservées.</p>'):""}<p class="cx-formerror" role="alert"></p><button class="cx-action cx-primary" type="button" data-action="skills-save">${I("save")} Enregistrer la sélection</button></form>`;
 $("brush-rail").innerHTML=uiTemplate`<div class="cx-railtitle">Acteur associé</div>${entryArt(host)}<h2 class="cx-h2">${E(titleOf(host))}</h2><p class="cx-small">Les droits Foundry ne sont pas modifiés. Les informations natives déjà accessibles au joueur restent consultables en dehors du Codex.</p>`;
 updateSkillCount();
}
function readSkillChoices(form){
 const out=new Map();
 for(const node of form.querySelectorAll(".cx-skill-choice")){
  const id=node.dataset.skillId;if(!validSkillId(id))continue;
  const checked=key=>node.querySelector('input[name="skill-'+key+'-'+id+'"]')?.checked===true;
  out.set(id,{add:checked("add"),reveal:checked("reveal"),value:checked("value")});
 }
 return out;
}
function updateSkillCount(){
 const count=$("cx-skill-count"),form=$("cx-editor-form");if(!count||!form)return;
 const choices=[...readSkillChoices(form).values()];
 count.textContent=choices.filter(c=>c.add||c.reveal||c.value).length+" sélectionnée(s) · "+choices.filter(c=>c.reveal).length+" révélée(s)";
}
function saveSkillSelection(form){
 if(!gm||!isGM||editor?.kind!=="skills")return false;
 const e=find(editor.id);if(!e?.source||sourceType(e.source)!=="Actor"||e.detached||e.sharedNative)return false;
 const old=skillSelections(e),loaded=nativeSkillRows(rawOf(e),game.user),rows=editor.skillRows||[],choices=readSkillChoices(form);
 const error=m=>{form.querySelector(".cx-formerror").textContent=m;return false;};
 if(!rawOf(e)||!rows.length)return error("Aucune compétence disponible : la sélection existante est conservée.");
 if(choices.size!==rows.length||rows.some(r=>!choices.has(r.id)||!loaded.some(x=>x.id===r.id)))return error("La liste des compétences a changé. Annule puis ouvre à nouveau le sélecteur.");
 const next=skillSelectionFromChoices(old,rows,choices);
 if(!next.length&&old.length&&!confirm("Retirer toutes les compétences de la marge ?"))return false;
 if(next.some(n=>n.revealed&&!old.some(o=>o.id===n.id&&o.revealed&&(!n.showValue||o.showValue)))&&!confirm("Révéler les compétences ou valeurs sélectionnées aux joueurs autorisés ?"))return false;
 e.nativeSkills=next;pendingSkillCheck={id:e.id,expected:clone(next)};editor=null;open(e.id);return true;
}
async function toggleSkill(e,id){
 if(!gm||!isGM||busy||!e?.source||sourceType(e.source)!=="Actor"||e.sharedNative||e.detached)return;
 const rows=nativeSkillRows(rawOf(e),game.user),row=rows.find(r=>r.id===id),refs=skillSelections(e),ref=refs.find(x=>x.id===id);
 if(!row||!ref)return;
 if(!ref.revealed&&!confirm("Révéler « "+row.name+" »"+(ref.showValue?" et sa valeur":"")+" aux joueurs autorisés ?"))return;
 ref.revealed=!ref.revealed;e.nativeSkills=refs;await persist();
}
function setupEditor(kind,id){
 if(!gm)return;
 markerDraft=null;
 const e=kind==='edit'?find(id):null;
 if(kind==='edit'&&(!e||e.sharedNative))return;
 editor={kind,id,category:e?.cat||(cat==='home'?'':cat),group:e?e.group||'':group};
 draftArt=kind==='home'?homeSettings(state.prefs?.home).art:e?.art??null;
 $('brush-panel').hidden=true;$('brush-settings').setAttribute('aria-expanded','false');
 render();
 root.querySelector('#cx-editor-form input:not([type=radio]):not([type=checkbox])')?.focus();
}
function nativeCreationFields(category){
 const choices=nativeCreateKinds.filter(nativeCreateAvailable);
 const suggested=nativeCreateSuggestion(category);
 const type=choices.includes(suggested)?suggested:choices[0]||"";
 return uiTemplate`<fieldset><legend>Origine de la nouvelle fiche</legend><label class="cx-editfield">Mode de création<select name="creationmode" id="cx-create-mode"><option value="codex">Fiche Codex seule</option>${choices.length?uiMarkup('<option value="native">Créer un document natif et l’associer</option>'):""}</select></label>
 <div id="cx-create-native" hidden><label class="cx-editfield">Document Foundry<select name="createtype" id="cx-create-type" disabled>${choices.map(t=>`<option value="${E(t)}" ${t===type?"selected":""}>${E(tr(nativeTypes[t].one))}</option>`).join("")}</select></label><div id="cx-create-options"></div></div>
 ${btn("create-existing",tr("Associer plutôt un document existant"),"link")}</fieldset>`;
}
function refreshNativeCreation(resetType=false){
 if(editor?.kind!=="new")return;
 const mode=$("cx-create-mode"),panel=$("cx-create-native"),type=$("cx-create-type"),options=$("cx-create-options");
 if(!mode||!panel||!type||!options)return;
 const active=mode.value==="native";panel.hidden=!active;type.disabled=!active;
 if(resetType){const suggested=nativeCreateSuggestion(editor.category);if(Array.from(type.options).some(o=>o.value===suggested))type.value=suggested;}
 if(!active){options.innerHTML="";return;}
 const t=type.value,types=nativeCreateTypes(t),folders=nativeCreateFolders(t).sort((a,b)=>nativeCreateFolderLabel(a).localeCompare(nativeCreateFolderLabel(b),"fr"));
 const sub=nativeCreateSubtyped(t);
 const label=k=>{const key=CONFIG[t]?.typeLabels?.[k];return key?game.i18n.localize(key):k;};
 options.innerHTML=uiTemplate`${sub?uiTemplate`<label class="cx-editfield">Type du système de jeu<select name="createsubtype" required><option value="" disabled selected>Choisir…</option>${types.map(k=>`<option value="${E(k)}">${E(label(k))}</option>`).join("")}</select></label>`:""}
 <label class="cx-editfield">Dossier natif<select name="createfolder"><option value="">Racine du répertoire Foundry</option>${folders.map(f=>`<option value="${E(f.id)}">${E(nativeCreateFolderLabel(f))}</option>`).join("")}</select></label>
 <p class="cx-small">${t==="JournalEntry"?"Le texte de présentation sera enregistré une seule fois dans une page du journal natif.":t==="Scene"?"Une scène vide sera créée, sans activation ni accès de navigation. Configure le décor dans Foundry ; l’illustration reste dans le Codex.":"Le document sera créé avec les valeurs initiales du système de jeu et l’illustration choisie. Le texte de présentation reste dans le Codex."} Les notes MJ restent dans le Codex. Le document natif est privé : règle ses droits dans Foundry avant de publier, puis resynchronise.</p>`;
}
async function saveNewNative(form){
 if(!isGM||!game.user.isGM||!gm||busy||editor?.kind!=="new")return;
 const error=m=>{form.querySelector(".cx-formerror").textContent=m;};
 const f=new FormData(form),t=normalize(f.get("createtype")),subtype=normalize(f.get("createsubtype")),folder=normalize(f.get("createfolder"));
 const entry=saveEditor(form,true);if(!entry)return;
 let payload;
 try{payload=nativeCreatePayload(entry,t,subtype,folder);}catch(err){error(err.message);return;}
 const duplicates=listOf(worldCollection(t)).some(d=>nativeDocument(d,t)&&foldText(d.name)===foldText(entry.title));
 if(!confirm((duplicates?"Un document natif de même nom existe déjà. Tu peux annuler et utiliser Associer.\n\n":"")+"Créer « "+entry.title+" » dans Foundry et l’associer au Codex ? Le document natif restera privé."))return;
 if(store.load().revision!==state.revision){error("Le Codex a été modifié dans une autre session. Actualise avant de créer le document natif.");return;}
 busy=true;root.setAttribute("aria-busy","true");let doc=null,added=false;
 // Block edits and a second submit while awaiting the native document.
 const fields=Array.from(form.querySelectorAll("input,select,textarea,button")).filter(n=>!n.disabled);for(const n of fields)n.disabled=true;
 const rich=Array.from(form.querySelectorAll('[contenteditable="true"]'));for(const n of rich)n.contentEditable="false";
 try{
  doc=await CONFIG[t].documentClass.create(payload,{renderSheet:false});
  if(!doc?.id||!nativeDocument(doc,t))throw Error("Création non confirmée par Foundry.");
  attachCreatedNative(entry,doc);const ref=entry.source;
  nativeData.set(sourceKey(ref),{d:doc,page:null,pack:null,type:t});
  data.push(entry);added=true;editor=null;open(entry.id);
 }catch(err){
  console.error("Codex : création native",err);
  if(added){data=data.filter(x=>x.id!==entry.id);}
  if(doc?.id){ui.notifications.error("Le document natif a été créé (ID "+doc.id+"), mais l’association n’a pas abouti. Utilise Associer, ne le recrée pas.");editor=null;sel=null;render();}
  else error("Création non confirmée : "+err.message+" Vérifie le répertoire natif avant de réessayer.");
  return;
 }finally{for(const n of fields)n.disabled=false;for(const n of rich)n.contentEditable="true";busy=false;root.removeAttribute("aria-busy");}
 const saved=await persist();
 if(saved)ui.notifications.info("Document natif créé et associé : "+doc.name+".");
 else ui.notifications.warn("Document natif conservé : "+doc.name+" (ID "+doc.id+"). Actualise le Codex et vérifie l’association ; si elle manque, utilise Associer.");
}
function cancelEditor(){const fromBulk=editor?.kind==="source"&&editor.fromBulk;editor=null;render();if(fromBulk)bulkOpen(true);}
function homeHeroHTML(h){
 const t=homeTitles(h),art=h.art?'<img class="cx-home-cover" src="'+E(h.art)+'" alt="">':"";
 return `<section class="cx-home-hero ${h.art?'has-art':''}">${art}${h.art?'<div class="cx-ambience cx-fx-cover" aria-hidden="true">'+ '<span></span>'.repeat(12)+'</div>':''}<div class="cx-home-heading">${t.secondary?'<p class="cx-home-secondary">'+E(t.secondary)+'</p>':''}<h1 class="cx-home-title">${E(t.main)}</h1>${t.subtitle?'<p class="cx-home-subtitle">'+E(t.subtitle)+'</p>':''}</div></section>`;
}
function homeFeaturedEligible(e){
 return !!e&&!e.hidden&&!e.detached&&!e.sharedNative&&!cats.find(c=>c[0]===e.cat)?.[3]&&cats.some(c=>c[0]===e.cat)&&groupAllowed(groups,e.cat,e.group)&&(!e.source||(snapshotMode(e)?snapshotSourceOK(e,rawOf(e)):allReaders(rawOf(e))));
}
function renderHome(){
 const h=homeSettings(state.prefs?.home),selected=h.showFeatured?h.featured.map(find).filter(e=>visible(e)&&!e.hidden&&!e.sharedNative&&!cats.find(c=>c[0]===e.cat)?.[3]&&(!isGM||homeFeaturedEligible(e))):[];
 const shortcuts=cats.filter(c=>c[0]!=="home"&&catVisible(c[0]));
 $('brush-main').innerHTML=`${gm?'<div class="cx-home-actions">'+btn('home-edit',tr('Personnaliser l’accueil'),'pencil')+'</div>':''}${homeHeroHTML(h)}${h.text?'<div class="cx-home-intro cx-prose cx-rich">'+h.textHTML+'</div>':''}${h.explore?uiMarkup('<section class="cx-home-section"><h2 class="cx-h2">Explorer l’univers</h2><div class="cx-home-grid">')+shortcuts.map(c=>`<button type="button" class="cx-home-category cursor-interaction" data-cat="${E(c[0])}"><span class="cx-icon">${I(c[2])}</span><strong>${E(catLabel(c))}</strong>${gm&&c[3]?uiMarkup('<small>MJ uniquement</small>'):''}</button>`).join("")+'</div></section>':''}${selected.length?uiMarkup('<section class="cx-home-section"><h2 class="cx-h2">À la une</h2><div class="cx-home-featured">')+selected.map(e=>`<button type="button" class="cx-home-feature cursor-interaction" data-open="${E(e.id)}">${entryArt(e,'cx-slide')}<span><strong>${E(titleOf(e))}</strong><small>${E(catName(e.cat))}</small></span></button>`).join("")+'</div></section>':''}`;
 $('brush-rail').innerHTML="";
}
function readHomeForm(form){
 const f=new FormData(form),value=k=>String(f.get(k)||"").trim();
 const html=cleanRich(form.querySelector('[data-rich-name=homeintro]')?.innerHTML||"");
 return homeSettings({universe:value("homeuniverse"),campaign:value("homecampaign"),subtitle:value("homesubtitle"),primary:value("homeprimary"),showUniverse:f.has("homeworldvisible"),showCampaign:f.has("homecampaignvisible"),art:value("artpath"),textHTML:html,explore:f.has("homeexplore"),showFeatured:f.has("homefeatured"),featured:f.getAll("homeentry").filter(id=>homeFeaturedEligible(find(id)))});
}
function updateHomePreview(){
 if(editor?.kind!=="home")return;
 const form=getForm(),preview=$("cx-home-preview");if(!form||!preview)return;
 preview.innerHTML=homeHeroHTML(readHomeForm(form));
 const list=$("cx-home-selection");if(list)list.hidden=!form.querySelector('[name=homefeatured]')?.checked;
}
function renderHomeEditor(){
 const h=homeSettings(state.prefs?.home);
 const candidates=data.filter(homeFeaturedEligible).sort((a,b)=>catName(a.cat).localeCompare(catName(b.cat),"fr")||titleOf(a).localeCompare(titleOf(b),"fr"));
 $('brush-main').innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">Personnaliser l’accueil</h1>${btn('cancel',tr('Annuler'),'x')}</div><form id="cx-editor-form" class="cx-editorform"><fieldset><legend>Titres de la page</legend>${field('homeuniverse',tr('Nom du jeu ou de l’univers'),h.universe)}${check('homeworldvisible',tr('Afficher le nom de l’univers'),h.showUniverse)}${field('homecampaign',tr('Nom de la campagne'),h.campaign)}${check('homecampaignvisible',tr('Afficher le nom de la campagne'),h.showCampaign)}${field('homesubtitle',tr('Sous-titre (facultatif)'),h.subtitle)}<span>Titre principal</span><div class="cx-choicegrid">${radio('homeprimary','world',tr('Univers'),h.primary==='world')}${radio('homeprimary','campaign',tr('Campagne'),h.primary==='campaign')}</div></fieldset><fieldset><legend>Illustration principale</legend><label class="cx-editfield">Chemin de l’image dans Foundry<input id="cx-art-path" name="artpath" value="${E(draftArt||'')}" placeholder="worlds/mon-monde/images/accueil.webp"></label>${btn('pickart',tr('Choisir une image'),'image')}${btn('home-clear-art',tr('Retirer l’illustration'),'x')}</fieldset>${richEditor('homeintro',tr('Texte d’introduction (visible des joueurs)'),h,'text')}<fieldset><legend>Rubriques de l’accueil</legend>${check('homeexplore',tr('Explorer l’univers : raccourcis des catégories'),h.explore)}${check('homefeatured',tr('Afficher « À la une » (facultatif)'),h.showFeatured)}<div id="cx-home-selection" ${h.showFeatured?'':'hidden'}><p class="cx-small">Choisis au maximum 12 fiches déjà publiées et accessibles à tous les joueurs. Aucune sélection automatique.</p><label class="cx-editfield">Rechercher une fiche<input id="cx-home-filter" type="search" placeholder="Titre ou catégorie…"></label><div class="cx-home-entrylist">${candidates.map(e=>`<label class="cx-check cx-home-entry"><input name="homeentry" type="checkbox" value="${E(e.id)}" ${h.featured.includes(e.id)?'checked':''}><span>${E(titleOf(e))} · ${E(catName(e.cat))}</span></label>`).join("")||uiMarkup('<p class="cx-small">Aucune fiche publique accessible à tous.</p>')}</div></div></fieldset><p class="cx-small">L’accueil est commun à toute la campagne. Les textes et l’illustration choisis ici sont publics.</p><p class="cx-formerror" role="alert"></p><button type="submit" class="cx-action cx-primary">${I('save')} Enregistrer l’accueil</button></form>`;
 $('brush-rail').innerHTML=uiMarkup('<div class="cx-railtitle">Aperçu du titre</div><div id="cx-home-preview"></div>');
 updateHomePreview();
}
function renderEditor(){
 const ed=editor, e=ed.kind==='edit'?find(ed.id):null;
 if(ed.kind?.startsWith('net-')){netEditor();return;}
 if(ed.kind?.startsWith('tl-')){renderTimelineEditor();return;}
 if(ed.kind==='home'){renderHomeEditor();return;}
 if(ed.kind==='discovery'){renderDiscoveryEditor(ed);return;}
 if(ed.kind==='skills'){renderSkillEditor(ed);return;}
 if(ed.kind==='snapshot'){renderSnapshotEditor(ed);return;}
 if(ed.kind==='crop'){renderCropEditor(ed);return;}
 if(ed.kind==='native-import'){renderNativeImportEditor(ed);return;}
 if(ed.kind==='source'){ $('brush-main').innerHTML=sourceForm();$('brush-rail').innerHTML=uiMarkup('<p class="cx-prose">Les documents d’origine ne sont ni copiés ni modifiés. Les sources privées restent privées.</p>'); }else if(ed.kind==='share'){renderShare();}else if(ed.kind==='category'){
 const c=cats.find(x=>x[0]===ed.id);
 $('brush-main').innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${c?tr('Modifier la catégorie'):tr('Nouvelle catégorie')}</h1>${btn('cancel',tr('Annuler'),'x')}</div><form id="cx-editor-form" class="cx-editorform">${field('catname',tr('Nom de la catégorie'),c?.[1]||'',true)}<fieldset><legend>Icône de navigation</legend><div class="cx-iconchoices">${icons.map(([id,n])=>radio('caticon',id,n,id===(c?.[2]||'folder'),id)).join('')}</div></fieldset>${check('catpublic',tr('Catégorie accessible aux joueurs'),c?!c[3]:true)}<p class="cx-formerror" role="alert"></p><button class="cx-action cx-primary" type="submit">${I('save')} Enregistrer la catégorie</button></form>`;
 $('brush-rail').innerHTML=uiMarkup('<div class="cx-railtitle">Catégorie personnalisée</div><p class="cx-prose">Choisis un nom et un symbole. Les fiches seront créées depuis cette rubrique.</p>');
 }else if(ed.kind==='link'){
 const host=find(ed.id);const candidates=data.filter(x=>!x.detached&&!x.sharedNative&&x.id!==host.id&&!host.rel.some(r=>r[0]===x.id));
 $('brush-main').innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">Ajouter une relation</h1>${btn('cancel',tr('Annuler'),'x')}</div><form id="cx-editor-form" class="cx-editorform"><fieldset><legend>Fiche à relier</legend><div class="cx-choicegrid">${candidates.map(x=>radio('target',x.id,titleOf(x)+' · '+catName(x.cat),false)).join('')||tr('Aucune autre fiche disponible.')}</div></fieldset>${field('relation',tr('Nature du lien'),'',true)}${check('linkpublic',tr('Relation visible par les joueurs'),false)}<p class="cx-formerror" role="alert"></p><button type="submit" class="cx-action cx-primary" ${candidates.length?'':'disabled'}>${I('link')} Ajouter la relation</button></form>`;
 $('brush-rail').innerHTML=uiTemplate`<div class="cx-railtitle">Fiche d’origine</div>${entryArt(host)}<h2 class="cx-h2">${E(titleOf(host))}</h2>`;
 }else{
 const c=ed.category;
 $('brush-main').innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${e?tr('Modifier la fiche'):tr('Nouvelle fiche')}</h1>${btn('cancel',tr('Annuler'),'x')}</div><form id="cx-editor-form" class="cx-editorform"><fieldset><legend>Catégorie</legend><div class="cx-choicegrid">${cats.filter(x=>bulkCategory(cats,x[0])).map(x=>radio('category',x[0],catLabel(x),x[0]===c,x[2])).join('')}</div></fieldset>${groupField(c,ed.group)}${ed.kind==='new'?nativeCreationFields(c):''}<label class="cx-editfield">Ordre manuel (facultatif)<input type="number" min="0" max="99999" step="1" name="rank" value="${E(e?.rank??"")}"></label>${e?.source?uiMarkup('<p class="cx-prose">Titre du document natif : ')+E(titleOf(e))+'</p>'+ '<input type="hidden" name="title" value="Document associé">':field('title',tr('Titre'),e?.title,true)}${field('subtitle',tr('Sous-titre'),e?.sub)}${e?.source&&sourceType(e.source)==='JournalEntry'? uiTemplate`<fieldset><legend>Présentation du journal</legend><label class="cx-editfield">Mode d’affichage<select name="journalstyle"><option value="codex" ${journalStyleOf(e)==="codex"?"selected":""}>Style du Codex</option><option value="native" ${journalStyleOf(e)==="native"?"selected":""}>Style d’origine</option></select></label><p class="cx-small">Le style d’origine conserve la mise en page statique ; les commandes restent dans le journal natif.</p></fieldset>` :''}<div id="cx-type-fields">${typeFields(c,e)}</div>${richEditor('description',e?.source?'Complément de présentation (facultatif)':'Présentation visible des joueurs',e,'text')}${nativeFieldForm(e)}${textfield('facts',tr('Propriétés (une par ligne : nom = valeur)'),e?.facts?.map(x=>x.join(' = ')).join('\n')||'',3)}<fieldset><legend>Illustration</legend><label class="cx-editfield">Chemin de l’image dans Foundry<input id="cx-art-path" name="artpath" value="${E(draftArt||'')}" placeholder="worlds/mon-monde/images/carte.webp"></label>${btn('pickart',tr('Choisir une image'),'image')}<p class="cx-small" id="cx-image-info">Utilise un fichier accessible depuis Foundry.</p>${e?.pins?.length?uiMarkup('<p class="cx-small">Vérifie les repères si tu remplaces la carte.</p>'):''}</fieldset>${richEditor('secret',tr('Notes privées du MJ'),e,'secret')}${check('public',tr('Publier la fiche aux joueurs'),e?!e.hidden:false)}<p class="cx-formerror" role="alert"></p><button type="submit" class="cx-action cx-primary">${I('save')} Enregistrer la fiche</button></form>`;
 $('brush-rail').innerHTML=uiTemplate`<div class="cx-railtitle">Aperçu de l’illustration</div><div id="cx-draft-art">${A(draftArt,"cx-fiche",e?normalizeArtCrop(e.artCrop).portrait:null)}</div><p class="cx-small">La fiche reste privée tant qu’elle n’est pas publiée. Les notes du MJ restent privées dans tous les cas.</p>`;
 }
}
function typeFields(c,e){
 if(c==='quests')return uiTemplate`<fieldset><legend>Type de quête</legend><div class="cx-choicegrid">${radio('questtype','Principale',tr('Principale'),e?.cat==='quests'&&e?.type==='Principale')}${radio('questtype','Annexe',tr('Annexe'),e?.cat==='quests'&&e?.type==='Annexe')}</div></fieldset>${check('played',tr('Quête jouée (MJ uniquement)'),e?.played)}${textfield('objectives',tr('Objectifs du MJ (un par ligne)'),e?.objectives?.join('\n')||'',3)}${textfield('reward',tr('Récompenses prévues (MJ uniquement)'),e?.reward||'',2)}`;
 return field('type',tr('Type de fiche'),e?.cat===c?e.type:typeDefault(c))+(c==='places'?uiMarkup('<p class="cx-small">Ex. monde, région, royaume, ville, village, hameau, forêt.</p>'):'');
}
function saveEditor(form,prepareOnly=false){
 if(!isGM||!game.user.isGM||!gm||!editor)return;
 if(prepareOnly&&editor.kind!=='new')return;
 const f=new FormData(form),value=k=>normalize(f.get(k)),error=m=>{form.querySelector('.cx-formerror').textContent=tr(m)};
 if(editor.kind?.startsWith('net-'))return netSaveEditor(form);
 if(editor.kind?.startsWith('tl-'))return saveTimelineEditor(form);
 if(editor.kind==='discovery')return saveDiscovery(form,f);
 if(editor.kind==='skills')return saveSkillSelection(form);
 if(editor.kind==='snapshot')return saveSnapshot(form,f);
 if(editor.kind==='crop')return saveCrop(form);
 if(editor.kind==='home'){
   const path=value("artpath");
   if(path&&!safeArt(path)){error("Chemin d’image Foundry invalide.");return;}
   if(f.getAll("homeentry").length>12){error("Sélectionne 12 fiches maximum.");return;}
   state.prefs={...state.prefs,home:readHomeForm(form)};
   editor=null;draftArt=null;browse("home");return true;
 }
 if(editor.kind==='category'){
   const name=value('catname'),icon=value('caticon');
   if(!name||!icons.some(i=>i[0]===icon)){error('Renseigne un nom et une icône.');return}
   if(cats.some(x=>x[0]!==editor.id&&x[1].toLowerCase()===name.toLowerCase())){error('Ce nom est déjà utilisé.');return}
   const old=cats.find(x=>x[0]===editor.id);
   const id=old?.[0]||'custom-'+foundry.utils.randomID();
   if(old){old[1]=name;old[2]=icon;old[3]=!f.has('catpublic')}else cats.push([id,name,icon,!f.has('catpublic')]);
   editor=null;browse(id);return true;
 }
 if(editor.kind==='link'){
  const host=find(editor.id),target=find(value('target')),label=value('relation');
  if(!host||!target||!label||host.id===target.id||host.rel.some(r=>r[0]===target.id)){error('Sélectionne une autre fiche et renseigne le lien.');return}
  host.rel.push([target.id,label,!f.has('linkpublic')]);editor=null;open(host.id);return true;
 }
 const c=value('category'),title=value('title');
 if(!bulkCategory(cats,c)||!title){error('Choisis une catégorie et renseigne le titre.');return}
 const old=editor.kind==='edit'?find(editor.id):null;
 if(!old&&data.some(x=>!x.detached&&foldText(titleOf(x))===foldText(title))&&!confirm('Une fiche du même nom existe déjà dans le Codex. Créer malgré tout une fiche distincte ?')){error('Création annulée : utilise la fiche existante pour établir une relation.');return}
 if(c==='quests'&&!isQuestType(value('questtype'))){error('Choisis Quête principale ou Quête annexe.');return}
 const path=value('artpath');if(path&&!safeArt(path)){error('Chemin d’image Foundry invalide.');return}draftArt=path||null;
 const facts=value('facts').split('\n').map(l=>l.trim()).filter(Boolean).map(l=>{const i=l.indexOf('=');return i<0?['Information',l]:[l.slice(0,i).trim(),l.slice(i+1).trim()]});
 const id=old?.id||'fiche-'+foundry.utils.randomID();
 const descriptionHTML=cleanRich(form.querySelector('[data-rich-name=description]')?.innerHTML||''),secretHTML=cleanRich(form.querySelector('[data-rich-name=secret]')?.innerHTML||'');
 const nativeFields=readNativeSelection(f,old);
 const rankText=value("rank"),rank=rankText!==""&&Number.isInteger(Number(rankText))&&Number(rankText)>=0&&Number(rankText)<=99999?Number(rankText):null;
 const entry={id,cat:c,...(old?.contractBridgeId?{contractBridgeId:old.contractBridgeId}:{}),...(old?.importSourceLabel?{importSourceLabel:old.importSourceLabel}:{}),...(old?.codexPublication?{codexPublication:old.codexPublication}:{}),group:chosenGroup(c,value("group")),...(rank!==null?{rank}:{}),title,...(old?.source?{source:old.source,...(sourceType(old.source)==='JournalEntry'?{journalStyle:value('journalstyle')==='native'?'native':'codex'}:{})}:{}),type:c==='quests'?value('questtype'):value('type')||typeDefault(c),sub:value('subtitle'),text:plainRich(descriptionHTML),textHTML:descriptionHTML,facts,art:draftArt,...(old?.artCrop&&(old.art||null)===draftArt?{artCrop:storedArtCrop(old.artCrop)}:{}),secret:plainRich(secretHTML),secretHTML,nativeFields,discoveries:discoveryBlocks(old),nativeSkills:skillSelections(old),hidden:!f.has('public'),rel:old?.rel||[],pins:old?.pins||[]};
 if(c==='quests'){entry.played=f.has('played');entry.objectives=value('objectives').split('\n').map(normalize).filter(Boolean);entry.reward=value('reward');entry.done=entry.objectives.map(x=>!!old?.done?.[old?.objectives?.indexOf(x)])}
 if(prepareOnly)return entry;
 if(old){data[data.indexOf(old)]=entry}else data.push(entry);
 editor=null;open(id);return true;
}
function refreshDraft(){const p=$('cx-draft-art'),old=editor?.kind==="edit"?find(editor.id):null;if(p)p.innerHTML=A(draftArt,"cx-fiche",old&&(old.art||null)===draftArt?normalizeArtCrop(old.artCrop).portrait:null);if(editor?.kind==='home')updateHomePreview();refresh()}
let markerDraft=null;
const mapEntry=e=>e&&e.cat==='maps';
const pinVisible=(p,e)=>visible(e)&&visible(find(p.target))&&(gm||!p.hidden);
const mapPins=e=>(e.pins||[]).filter(p=>pinVisible(p,e));
const pinLabel=p=>p.label||titleOf(find(p.target))||'Repère';
const pinIcon=p=>p.hidden&&gm?'lock-keyhole':p.icon==='auto'?(cats.find(c=>c[0]===find(p.target)?.cat)?.[2]||'map-pin'):p.icon||'map-pin';
const mapIcons=[['auto','Selon la fiche'],['map-pin','Repère'],['house','Habitation'],['landmark','Monument'],['trees','Forêt'],['mountain','Montagne'],['flag','Point important'],['map','Autre carte'],['scroll-text','Quête'],['skull','Danger']];
const clamp=(v)=>Math.max(0,Math.min(100,Number(v)||0));
function mapArtwork(e){
 if(safeArt(e.art))return `<img class="cx-map-img" alt="${E(titleOf(e))}" src="${E(e.art)}">`;
 return uiMarkup('<div class="cx-map-empty">Ajoute une image de carte en modifiant la fiche.</div>');
}
function mapView(e){
 const hasArt=e.art!==null&&e.art!==undefined&&e.art!=='';
 return `<div class="cx-mapview"><div class="cx-maptoolbar"><span>${gm?btn('map-add',tr('Repère'),'map-pin',''+(!hasArt?'disabled':'')):''}</span>${gm?uiMarkup('<span class="cx-small">Clique sur un repère pour ouvrir sa fiche.</span>'):''}</div><div id="cx-mapcanvas" class="cx-mapcanvas ${markerDraft?'cx-map-placing':''}">${mapArtwork(e)}${hasArt?mapPins(e).map(p=>`<button type="button" class="cx-map-pin cursor-interaction ${p.hidden&&gm?'cx-map-private':''}" data-map-target="${E(p.target)}" style="left:${clamp(p.x)}%;top:${clamp(p.y)}%" aria-label="${E(pinLabel(p))}" data-tooltip="${E(pinLabel(p))}">${I(pinIcon(p))}<span class="cx-pin-label">${E(pinLabel(p))}</span></button>`).join(''):''}${markerDraft?`<span id="cx-draft-pin" class="cx-map-draftpin" style="left:${clamp(markerDraft.x)}%;top:${clamp(markerDraft.y)}%" aria-hidden="true">${I('map-pin')}</span>`:''}</div></div>`;
}
function markerEditor(e,p=null){
 if(!gm||!mapEntry(e)||e.art==null)return;
 markerDraft={mapId:e.id,id:p?.id||null,x:p?.x??50,y:p?.y??50,target:p?.target||'',label:p?.label||'',icon:p?.icon||'auto',hidden:p?.hidden??true};
 render();
}
function renderMarkerEditor(e){
 const m=markerDraft;
 return uiTemplate`<div class="cx-railtitle">${m.id?tr('Modifier le repère'):tr('Nouveau repère')}</div><p class="cx-small">Clique sur la carte pour déplacer le repère provisoire.</p><form id="cx-marker-form" class="cx-editorform"><fieldset><legend>Fiche liée</legend><div class="cx-map-targets">${data.filter(x=>!x.detached&&!x.sharedNative&&x.id!==e.id).map(x=>radio('maptarget',x.id,titleOf(x)+' · '+catName(x.cat),x.id===m.target,cats.find(c=>c[0]===x.cat)?.[2])).join('')}</div></fieldset>${field('maplabel',tr('Libellé (facultatif)'),m.label)}<fieldset><legend>Icône</legend><div class="cx-choicegrid">${mapIcons.map(([id,n])=>radio('mapicon',id,n,id===m.icon,id==='auto'?'map-pin':id)).join('')}</div></fieldset><div class="cx-mapcoords"><label class="cx-editfield">X (%)<input type="number" id="cx-map-x" name="mapx" min="0" max="100" step="0.1" value="${m.x.toFixed(1)}" required></label><label class="cx-editfield">Y (%)<input type="number" id="cx-map-y" name="mapy" min="0" max="100" step="0.1" value="${m.y.toFixed(1)}" required></label></div>${check('mappublic',tr('Repère visible aux joueurs'),!m.hidden)}<p class="cx-formerror" role="alert"></p><button class="cx-action cx-primary" type="submit">${I('save')} Enregistrer</button>${btn('map-cancel',tr('Annuler'),'x')}</form>`;
}
function saveMarker(form){
 if(!gm||!markerDraft)return;
 const e=find(markerDraft.mapId),f=new FormData(form),target=find(String(f.get('maptarget')||''));
 if(!mapEntry(e)||!target||target.id===e.id){form.querySelector('.cx-formerror').textContent='Sélectionne la fiche que le repère doit ouvrir.';return}
 const pin={id:markerDraft.id||'repere-'+foundry.utils.randomID(),target:target.id,label:String(f.get('maplabel')||'').trim().slice(0,120),icon:mapIcons.some(x=>x[0]===f.get('mapicon'))?f.get('mapicon'):'auto',x:clamp(f.get('mapx')),y:clamp(f.get('mapy')),hidden:!f.has('mappublic')};
 e.pins=e.pins||[];const index=e.pins.findIndex(p=>p.id===pin.id);if(index>=0)e.pins[index]=pin;else e.pins.push(pin);
 markerDraft=null;render();return true;
}
function moveDraft(x,y){
 if(!gm||!markerDraft)return;
 markerDraft.x=clamp(x);markerDraft.y=clamp(y);
 const pin=$('cx-draft-pin');if(pin){pin.style.left=markerDraft.x+'%';pin.style.top=markerDraft.y+'%'}
 const xx=$('cx-map-x'),yy=$('cx-map-y');if(xx)xx.value=markerDraft.x.toFixed(1);if(yy)yy.value=markerDraft.y.toFixed(1);
}
function markerRail(e){
 if(markerDraft&&gm)return renderMarkerEditor(e);
 const pins=mapPins(e);
 return uiTemplate`<div class="cx-relatedtitle">Repères de la carte</div>${pins.map(p=>`<div class="cx-linkitem"><button class="cx-related" data-map-target="${E(p.target)}"><span class="cx-map-listicon">${I(pinIcon(p))}</span><span class="cx-relcopy"><strong>${E(pinLabel(p))}</strong><small>${E(catName(find(p.target)?.cat))}${gm&&p.hidden?' · MJ':''}</small></span></button>${gm?`<div class="cx-linkactions">${btn('map-edit',tr('Modifier'),'pencil','data-pinid="'+E(p.id)+'"')}${btn('map-remove',tr('Retirer'),'trash-2','data-pinid="'+E(p.id)+'"')}</div>`:''}</div>`).join('')||uiMarkup('<p class="cx-muted">Aucun repère visible.</p>')}`;
}
function mapBacklinks(e){
 const maps=data.filter(x=>mapEntry(x)&&visible(x)&&mapPins(x).some(p=>p.target===e.id));
 return maps.length?uiTemplate`<div class="cx-relatedtitle">Localisation sur les cartes</div>${maps.map(m=>`<button class="cx-related" data-open="${E(m.id)}">${I('map')} <span>${E(titleOf(m))}</span></button>`).join('')}`:'';
}

let historyTab="fiches",timelineSelected="",timelineFocus="";
function timelineForRole(){
 const raw=state.timeline;
 if(gm&&isGM)return timelineModel(raw);
 const allowed=new Set(data.filter(e=>visible(e)&&!e.sharedNative&&!e.hidden&&!e.detached).map(e=>e.id));
 return publicTimeline(raw,allowed,catVisible("history"));
}
function putTimeline(m){state.timeline=timelineModel(m);}
function historyTabs(){return '<div class="cx-tabs cx-history-tabs"><button type="button" class="cx-tab" data-action="tl-fiches" aria-pressed="'+(historyTab==="fiches")+uiMarkup('">Fiches historiques</button><button type="button" class="cx-tab" data-action="tl-tab" aria-pressed="')+(historyTab==="timeline")+uiMarkup('">Chronologies</button></div>');}
const tlAttr=(id,tid="")=>'data-tl-id="'+E(id)+'" data-tl-parent="'+E(tid)+'"';
function showTimeline(id="",focus=""){
 if(!catVisible("history"))return;
 const m=timelineForRole();
 if(id&&!m.timelines.some(t=>t.id===id))return;
 if(focus&&!m.events.some(e=>e.id===focus&&e.timelines.includes(id)))return;
 playerSpace=false;cat="history";group="";sel=null;editor=null;markerDraft=null;query="";$("brush-search").value="";filter="all";historyTab="timeline";timelineSelected=id;timelineFocus=focus;render();
}
function renderTimeline(){
 const m=timelineForRole(),t=m.timelines.find(t=>t.id===timelineSelected)||m.timelines[0];
 timelineSelected=t?.id||"";
 const list=t?timelineOrder(m.events.filter(e=>e.timelines.includes(t.id))):[];
 $("brush-main").innerHTML=historyTabs()+uiTemplate`<div class="cx-listhead"><h1 class="cx-h1">Chronologies</h1>${gm?btn("tl-new",tr("Chronologie"),"plus"):""}</div>${t?uiTemplate`<div class="cx-tl-controls"><label class="cx-editfield">Choisir une chronologie<select id="cx-tl-select">${m.timelines.map(x=>`<option value="${E(x.id)}" ${x.id===t.id?"selected":""}>${E(x.title)}${gm&&!x.public?" · MJ":""}</option>`).join("")}</select></label>${gm?'<div class="cx-listactions">'+btn("tl-edit",tr("Modifier"),"pencil",tlAttr(t.id))+btn("tl-delete",tr("Supprimer"),"trash-2",tlAttr(t.id))+'</div>':""}</div><div class="cx-listhead"><h2 class="cx-h2">${E(t.title)}</h2>${gm?btn("tl-event-new",tr("Événement"),"plus",tlAttr("",t.id)):""}</div>${gm&&!t.public?uiMarkup('<p class="cx-small">Chronologie privée : aucun de ses événements n’est visible ici pour les joueurs.</p>'):""}<div class="cx-tl-frise">${list.map((e,i)=>timelineCard(e,t,i,list.length)).join("")||uiMarkup('<p class="cx-prose">Aucun événement à afficher.</p>')}</div>`:uiMarkup('<p class="cx-prose">Aucune chronologie disponible.</p>')}`;
 $("brush-rail").innerHTML=t?uiTemplate`<div class="cx-railtitle">Chronologie</div><h2 class="cx-h2">${E(t.title)}</h2>${gm?`<p class="cx-small">${t.public?"Publiée":"MJ uniquement"}</p><p class="cx-small">${list.length} événement(s). L’ordre est partagé entre les chronologies d’un même événement.</p>`:""}`:uiMarkup('<div class="cx-railtitle">Histoire</div>');
 if(timelineFocus){const target=Array.from(root.querySelectorAll("[data-tl-card]")).find(n=>n.dataset.tlCard===timelineFocus);timelineFocus="";target?.scrollIntoView?.({block:"nearest"});}
}
function timelineCard(e,t,i,total){
 const links=e.links.map(find).filter(x=>visible(x));
 const attrs=tlAttr(e.id,t.id);
 return `<article class="cx-tl-card" data-tl-card="${E(e.id)}"><span class="cx-tl-dot"><span class="cx-icon">${I(e.icon)}</span></span><div class="cx-tl-content"><div class="cx-kicker">${E(timelineDate(e))}${gm&&!e.public?" · MJ uniquement":""}</div><div class="cx-tl-body">${e.art?A(e.art,"cx-slide"):""}<div class="cx-tl-copy"><h3 class="cx-h2">${E(e.title)}</h3><div class="cx-prose cx-rich">${e.textHTML}</div></div></div>${links.length?'<div class="cx-tl-links">'+links.map(x=>`<button type="button" class="cx-action" data-open="${E(x.id)}">${I("link")} ${E(titleOf(x))}</button>`).join("")+'</div>':""}${gm?'<div class="cx-tl-actions">'+btn("tl-event-edit",tr("Modifier"),"pencil",attrs)+btn("tl-event-toggle",e.public?"Masquer":tr("Révéler"),e.public?"lock-keyhole":"eye",attrs)+(i>0?btn("tl-event-up",tr("Monter"),"arrow-up",attrs):"")+(i<total-1?btn("tl-event-down",tr("Descendre"),"arrow-down",attrs):"")+btn("tl-event-delete",tr("Supprimer"),"trash-2",attrs)+'</div>':""}</div></article>`;
}
function timelineBacklinks(e){
 if(!catVisible("history"))return "";
 const m=timelineForRole();
 const list=timelineOrder(m.events.filter(x=>x.links.includes(e.id)));
 return list.length?uiMarkup('<div class="cx-relatedtitle">Événements associés</div>')+list.map(x=>{const t=m.timelines.find(t=>x.timelines.includes(t.id));return t?`<button type="button" class="cx-related" data-action="tl-jump" ${tlAttr(x.id,t.id)}><span class="cx-icon">${I(x.icon)}</span><span class="cx-relcopy"><strong>${E(x.title)}</strong><small>${E(timelineDate(x))}${gm&&!x.public?" · MJ":""}</small></span></button>`:"";}).join(""):"";
}
function setupTimelineEditor(kind,id="",tid=""){
 if(!gm||!isGM||busy||!catVisible("history"))return;
 const m=timelineModel(state.timeline),e=kind==="tl-event"?m.events.find(x=>x.id===id):null;
 if(id&&!(kind==="tl-event"?e:m.timelines.some(t=>t.id===id)))return;
 if(kind==="tl-event"&&!m.timelines.length)return;
 if(kind==="tl-event"&&!id&&m.events.length>=1000)return ui.notifications.warn("Limite de 1 000 événements atteinte.");
 if(kind==="tl-list"&&!id&&m.timelines.length>=100)return ui.notifications.warn("Limite de 100 chronologies atteinte.");
 editor={kind,id,tid};draftArt=e?.art||null;cat="history";sel=null;historyTab="timeline";markerDraft=null;$("brush-panel").hidden=true;render();
}
function renderTimelineEditor(){
 const ed=editor,m=timelineModel(state.timeline);
 if(ed.kind==="tl-list"){
  const t=m.timelines.find(x=>x.id===ed.id);
  $("brush-main").innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${t?tr("Modifier la chronologie"):tr("Nouvelle chronologie")}</h1>${btn("cancel",tr("Annuler"),"x")}</div><form id="cx-editor-form" class="cx-editorform">${field("tltitle",tr("Nom"),t?.title||"",true)}${check("tlpublic",tr("Publier cette chronologie aux joueurs"),t?.public===true)}<p class="cx-small">Seuls les événements révélés apparaîtront dans une chronologie publique.</p><p class="cx-formerror" role="alert"></p>${btn("tl-save",tr("Enregistrer"),"save")}</form>`;
  $("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Chronologie</div>');return;
 }
 const e=m.events.find(x=>x.id===ed.id),kind=e?.kind||"point",rank=e?.rank??Math.min(999999,(Math.max(0,...m.events.map(x=>x.rank))+10));
 const candidates=data.filter(x=>!x.detached&&!x.sharedNative).sort((a,b)=>catName(a.cat).localeCompare(catName(b.cat),"fr")||titleOf(a).localeCompare(titleOf(b),"fr"));
 $("brush-main").innerHTML=uiTemplate`<div class="cx-editorhead"><h1 class="cx-h2">${e?tr("Modifier l’événement"):tr("Nouvel événement")}</h1>${btn("cancel",tr("Annuler"),"x")}</div><form id="cx-editor-form" class="cx-editorform">${field("tltitle",tr("Titre"),e?.title||"",true)}<fieldset><legend>Temporalité</legend><div class="cx-choicegrid">${radio("tlkind","point",tr("Événement ponctuel"),kind==="point")}${radio("tlkind","period",tr("Période"),kind==="period")}${radio("tlkind","unknown",tr("Date inconnue"),kind==="unknown")}</div><div id="cx-tl-date" ${kind==="unknown"?"hidden":""}>${field("tldate",tr("Date ou début (texte libre)"),e?.date||"")}</div><div id="cx-tl-end" ${kind!=="period"?"hidden":""}>${field("tlend",tr("Fin (texte libre)"),e?.end||"")}</div><label class="cx-editfield">Position manuelle<input type="number" step="1" min="-999999" max="999999" name="tlrank" value="${E(rank)}"></label></fieldset><fieldset><legend>Icône</legend><div class="cx-iconchoices">${timelineIcons.map(([id,n])=>radio("tlicon",id,n,id===(e?.icon||"hourglass"),id)).join("")}</div></fieldset><fieldset><legend>Illustration facultative</legend><label class="cx-editfield">Chemin de l’image Foundry<input id="cx-art-path" name="artpath" value="${E(draftArt||"")}"></label>${btn("pickart",tr("Choisir une image"),"image")}${btn("tl-clear-art",tr("Retirer l’illustration"),"x")}</fieldset>${richEditor("tltext","Description",e,"text")}<fieldset><legend>Chronologies associées</legend>${m.timelines.map(t=>`<label class="cx-check"><input type="checkbox" name="tlmember" value="${E(t.id)}" ${(e?e.timelines.includes(t.id):t.id===ed.tid)?"checked":""}> ${E(t.title)}${t.public?"":" · MJ"}</label>`).join("")}</fieldset><fieldset><legend>Fiches associées</legend><label class="cx-editfield">Rechercher<input id="cx-tl-link-filter" placeholder="Nom ou rubrique"></label><div class="cx-tl-candidates">${candidates.map(x=>`<label class="cx-check cx-tl-candidate"><input type="checkbox" name="tllink" value="${E(x.id)}" ${e?.links.includes(x.id)?"checked":""}> ${E(titleOf(x))} · ${E(catName(x.cat))}</label>`).join("")||uiMarkup('<p class="cx-small">Aucune fiche disponible.</p>')}</div></fieldset>${check("tlpublic",tr("Révéler aux joueurs (dans les chronologies publiques)"),e?.public===true)}<p class="cx-formerror" role="alert"></p>${btn("tl-save",tr("Enregistrer"),"save")}</form>`;
 $("brush-rail").innerHTML=uiTemplate`<div class="cx-railtitle">Illustration</div><div id="cx-draft-art">${draftArt?A(draftArt):""}</div><p class="cx-small">Un événement peut appartenir à plusieurs chronologies. Le classement est commun ; les dates sont libres. Les liens privés ne sont pas publiés.</p>`;
}
function saveTimelineEditor(form){
 if(!gm||!isGM||!editor||!["tl-list","tl-event"].includes(editor.kind))return false;
 const ed=editor,m=timelineModel(state.timeline),f=new FormData(form),value=k=>normalize(f.get(k)),error=s=>{form.querySelector(".cx-formerror").textContent=s;return false;};
 const title=value("tltitle");if(!title||title.length>160)return error("Renseigne un titre de 160 caractères maximum.");
 if(ed.kind==="tl-list"){
  const old=m.timelines.find(t=>t.id===ed.id);if(ed.id&&!old)return error("Chronologie indisponible.");
  const pub=f.has("tlpublic");if(pub&&!old?.public&&!confirm("Publier la chronologie et les événements déjà révélés ?"))return false;
  const t={id:old?.id||"tl-"+foundry.utils.randomID(),title,public:pub};
  if(old)m.timelines=m.timelines.map(x=>x.id===t.id?t:x);else m.timelines.push(t);
  putTimeline(m);timelineSelected=t.id;editor=null;historyTab="timeline";render();return true;
 }
 const old=m.events.find(x=>x.id===ed.id);if(ed.id&&!old)return error("Événement indisponible.");
 const kind=value("tlkind"),date=value("tldate"),end=value("tlend"),rank=Number(value("tlrank")),art=value("artpath");
 const timelines=[...new Set(f.getAll("tlmember"))].filter(id=>m.timelines.some(t=>t.id===id));
 if(!timelines.length)return error("Sélectionne au moins une chronologie.");
 if(!["point","period","unknown"].includes(kind)||kind!=="unknown"&&!date||!value("tlrank")||!Number.isInteger(rank)||Math.abs(rank)>999999)return error("Renseigne une date ou choisis Date inconnue, et une position entière valide.");
 if(art&&!safeArt(art))return error("Chemin d’image Foundry invalide.");
 const textHTML=cleanRich(form.querySelector('[data-rich-name=tltext]')?.innerHTML||"");
 const links=[...new Set(f.getAll("tllink"))].filter(id=>data.some(x=>x.id===id&&!x.sharedNative&&!x.detached));
 const pub=f.has("tlpublic");
 if(pub&&!confirm("Confirmer cette révélation ou modification publique dans les chronologies autorisées ?"))return false;
 const e={id:old?.id||"ev-"+foundry.utils.randomID(),title,kind,date,end,rank,art:art||null,icon:value("tlicon"),textHTML,timelines,links,public:pub};
 if(old)m.events=m.events.map(x=>x.id===e.id?e:x);else m.events.push(e);
 putTimeline(m);timelineSelected=timelines.includes(ed.tid)?ed.tid:timelines[0];timelineFocus=e.id;editor=null;draftArt=null;render();return true;
}
async function timelineAction(action,id,tid){
 if(action==="tl-fiches"){historyTab="fiches";browse("history");return;}
 if(action==="tl-tab"){showTimeline(timelineSelected&&timelineForRole().timelines.some(t=>t.id===timelineSelected)?timelineSelected:"");return;}
 if(action==="tl-jump"){showTimeline(tid,id);return;}
 if(!gm||!isGM||busy||!catVisible("history"))return;
 const m=timelineModel(state.timeline),t=m.timelines.find(x=>x.id===id),e=m.events.find(x=>x.id===id);
 if(action==="tl-new")return setupTimelineEditor("tl-list");
 if(action==="tl-edit"&&t)return setupTimelineEditor("tl-list",id);
 if(action==="tl-event-new")return setupTimelineEditor("tl-event","",tid);
 if(action==="tl-event-edit"&&e)return setupTimelineEditor("tl-event",id,tid);
 if(action==="tl-clear-art"&&editor?.kind==="tl-event"){draftArt=null;$("cx-art-path").value="";refreshDraft();return;}
 if(action==="tl-save"&&editor?.kind?.startsWith("tl-")){const form=getForm();if(form&&saveTimelineEditor(form))await persist();return;}
 if(action==="tl-delete"&&t){
  const count=m.events.filter(x=>x.timelines.length===1&&x.timelines.includes(id)).length;
  if(!confirm("Supprimer cette chronologie ? "+count+" événement(s) exclusif(s) seront supprimés. Les événements partagés et les fiches liées sont conservés."))return;
  putTimeline(timelineDelete(m,id));timelineSelected="";await persist();return;
 }
 if(!e)return;
 if(action==="tl-event-delete"){if(!confirm("Supprimer cet événement de toutes ses chronologies ? Les fiches associées sont conservées."))return;m.events=m.events.filter(x=>x.id!==id);}
 else if(action==="tl-event-toggle"){if(!e.public&&!confirm("Révéler cet événement dans toutes ses chronologies publiques ?"))return;e.public=!e.public;}
 else if(action==="tl-event-up"||action==="tl-event-down"){const out=timelineMove(m,id,tid,action==="tl-event-up"?-1:1);if(!out)return;putTimeline(out);await persist();return;}
 else return;
 putTimeline(m);await persist();
}

let netSelected="",netZoom=1,netFocus="",netDrag=null,netPan=null,netWire=null;
const netViews=new Map();
function networkForRole(){
 if(gm&&isGM)return networkModel(state.network);
 const allowed=new Set(data.filter(e=>visible(e)&&!e.sharedNative&&!e.hidden&&!e.detached).map(e=>e.id));
 return publicNetwork(state.network,allowed,catVisible("networks"),data);
}
function netBoard(){return networkForRole().boards.find(b=>b.id===netSelected);}
function netSaveBoard(b){const m=networkModel(state.network);state.network=networkModel({boards:m.boards.map(x=>x.id===b.id?b:x)});}
function netRememberView(){const v=$("cx-net-viewport");if(v&&netSelected)netViews.set(netSelected,{zoom:netZoom,x:v.scrollLeft,y:v.scrollTop});}
function netShow(id="",focus=""){
 if(!catVisible("networks"))return;const m=networkForRole();
 if(id&&!m.boards.some(b=>b.id===id))return;
 netRememberView();netSelected=id;netFocus=focus;const prior=netViews.get(id);netZoom=prior?.zoom||1;
 playerSpace=false;cat="networks";group="";sel=null;editor=null;markerDraft=null;query="";$("brush-search").value="";filter="all";render();
}
const netAttr=(id="",extra="")=>'data-net-id="'+E(id)+'" data-net-extra="'+E(extra)+'"';
function netEdgeGraphics(b){
 const index=new Map(b.nodes.map(n=>[n.entry,n]));
 return '<defs>'+b.edges.map(e=>{const c=contrast(bg,e.color)>=3?e.color:enforce(bg,e.color);return '<marker id="cx-net-marker-'+E(e.id)+'" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="'+E(c)+'"/></marker>';}).join("")+'</defs>'+b.edges.map(e=>{
  const a=index.get(e.from),z=index.get(e.to);if(!a||!z)return "";
  const label=String(networkEdgeLabel(e,data)||"").slice(0,160);
  const c=contrast(bg,e.color)>=3?e.color:enforce(bg,e.color);
  // Separate parallel links slightly; label is accessible in the side list in full.
  const parallel=b.edges.filter(k=>(k.from===e.from&&k.to===e.to)||(k.from===e.to&&k.to===e.from));
  const n=parallel.findIndex(k=>k.id===e.id)-(parallel.length-1)/2;
  const reverse=e.from.localeCompare(e.to)>0?-1:1,off=n*22*reverse;
  const curve=networkEdgePath(a,z,e,off),mx=curve.x,my=curve.y;
  const txt=label.length>36?label.slice(0,35)+"…":label,w=Math.max(32,txt.length*7+12);
  return '<g><title>'+E(label)+'</title><path d="'+curve.path+'" fill="none" stroke="'+E(c)+'" stroke-width="2.5" '+(e.line==="dash"?'stroke-dasharray="9 6"':e.line==="dot"?'stroke-dasharray="2 6" stroke-linecap="round"':"")+(["forward","both"].includes(e.direction)?' marker-end="url(#cx-net-marker-'+E(e.id)+')"':"")+(["reverse","both"].includes(e.direction)?' marker-start="url(#cx-net-marker-'+E(e.id)+')"':"")+'/>'+(txt?'<rect x="'+(mx-w/2)+'" y="'+(my-13)+'" width="'+w+'" height="21" rx="4" fill="var(--cx-panel)" stroke="var(--cx-rule)"/><text x="'+mx+'" y="'+(my+1)+'" font-size="12" text-anchor="middle" fill="var(--cx-text)">'+E(txt)+'</text>':"")+'</g>';
 }).join("");
}
function netRenderable(b){
 const nodes=b.nodes.filter(n=>{const e=find(n.entry);return !!e&&visible(e);}),ids=new Set(nodes.map(n=>n.entry));
 return {...b,nodes,edges:b.edges.filter(e=>ids.has(e.from)&&ids.has(e.to)&&(e.kind!=="native"||!!networkNativeRelation(e,data,!gm)))};
}
const netSideName=side=>({top:"Haut",right:"Droite",bottom:"Bas",left:"Gauche",auto:"Automatique"}[side]||"Automatique");
function netNode(n){
 const e=find(n.entry);if(!visible(e))return "";
 return `<article class="cx-net-node" data-net-node="${E(n.entry)}" style="left:${n.x}px;top:${n.y}px;width:${NET_NW}px;height:${NET_NH}px">${gm?uiTemplate`<div class="cx-net-node-bar"><button type="button" class="cx-net-handle" data-net-drag="${E(n.entry)}" title="Déplacer la vignette" aria-label="Déplacer la vignette">⠿</button><button type="button" class="cx-net-mini" data-action="net-node-edit" ${netAttr(n.entry)} title="Modifier la vignette">${I("pencil")}</button><span class="cx-net-private">${n.public?"":I("lock-keyhole")}</span></div>`:""}<button type="button" class="cx-net-open" data-open="${E(e.id)}">${entryArt(e,"cx-slide")}<strong>${E(titleOf(e))}</strong><small>${E(catName(e.cat))}</small></button>${gm&&isGM?NET_SIDES.map(side=>`<button type="button" class="cx-net-anchor cx-net-anchor-${side}" data-net-anchor="${side}" data-net-entry="${E(n.entry)}" tabindex="-1" aria-label="Connecter ${E(titleOf(e))} — ${netSideName(side)}" title="Tirer un lien — ${netSideName(side)}"></button>`).join(""):""}</article>`;
}
function netRender(){
 const m=networkForRole(),b=m.boards.find(x=>x.id===netSelected)||m.boards[0];if(netSelected!==b?.id)netZoom=netViews.get(b?.id)?.zoom||1;netSelected=b?.id||"";
 if(!b){$("brush-main").innerHTML=uiTemplate`<div class="cx-listhead"><h1 class="cx-h1">Réseaux et relations</h1>${gm?btn("net-new",tr("Réseau"),"plus"):""}</div><p class="cx-prose">Aucun réseau disponible.</p>`;$("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Réseaux</div>');return;}
 const view=netRenderable(b);
 $("brush-main").innerHTML=uiTemplate`<div class="cx-listhead"><h1 class="cx-h1">Réseaux et relations</h1>${gm?btn("net-new",tr("Réseau"),"plus"):""}</div><label class="cx-editfield">Choisir un réseau<select id="cx-net-select">${m.boards.map(x=>`<option value="${E(x.id)}" ${x.id===b.id?"selected":""}>${E(x.title)}${gm&&!x.public?" · MJ":""}</option>`).join("")}</select></label><div class="cx-net-toolbar">${btn("net-zoom-out","−","search")}${btn("net-fit",tr("Ajuster"),"map")}${btn("net-zoom-in","+","search")}${gm?btn("net-add-nodes",tr("Fiches"),"plus")+btn("net-edge-new",tr("Lien"),"link")+btn("net-import",tr("Importer les liens existants"),"refresh-cw"):""}</div>${gm?uiMarkup('<p class="cx-net-hint">Tire un point de connexion vers une autre vignette pour créer un lien.</p>'):""}<div class="cx-net-viewport" id="cx-net-viewport" aria-label="Tableau des relations"><div class="cx-net-space" id="cx-net-space" style="width:${NET_W*netZoom}px;height:${NET_H*netZoom}px"><div class="cx-net-surface" id="cx-net-surface" style="width:${NET_W}px;height:${NET_H}px;transform:scale(${netZoom})"><svg class="cx-net-svg" id="cx-net-svg" xmlns="http://www.w3.org/2000/svg" width="${NET_W}" height="${NET_H}" viewBox="0 0 ${NET_W} ${NET_H}" aria-hidden="true">${netEdgeGraphics(view)}</svg><svg class="cx-net-svg cx-net-preview" id="cx-net-preview" xmlns="http://www.w3.org/2000/svg" width="${NET_W}" height="${NET_H}" viewBox="0 0 ${NET_W} ${NET_H}" aria-hidden="true"><path id="cx-net-preview-path" fill="none" stroke="var(--cx-text)" stroke-width="3" stroke-dasharray="7 5" visibility="hidden"/></svg>${view.nodes.map(netNode).join("")}</div></div></div>${!view.nodes.length?uiMarkup('<p class="cx-small">Aucune vignette à afficher.</p>'):""}`;
 $("brush-rail").innerHTML=uiTemplate`<div class="cx-railtitle">Réseau</div><h2 class="cx-h2">${E(b.title)}</h2>${gm?'<p class="cx-small">'+(b.public?tr("Publié"):tr("MJ uniquement"))+'</p>'+btn("net-edit",tr("Modifier le réseau"),"pencil",netAttr(b.id))+btn("net-delete",tr("Supprimer le réseau"),"trash-2",netAttr(b.id)):""}<div class="cx-relatedtitle">Relations</div>${view.edges.map(e=>{const a=find(e.from),z=find(e.to);return `<div class="cx-net-edge-row"><strong>${E(networkEdgeLabel(e,data)||"Relation")}</strong><small>${E(titleOf(a))} ${e.direction==="both"?"↔":e.direction==="reverse"?"←":e.direction==="none"?"—":"→"} ${E(titleOf(z))}${gm&&!e.public?" · MJ":""}</small>${gm?btn("net-edge-edit",tr("Modifier"),"pencil",netAttr(e.id))+btn("net-edge-delete",tr("Retirer"),"trash-2",netAttr(e.id)):""}</div>`;}).join("")||uiMarkup('<p class="cx-small">Aucune relation visible.</p>')}${gm&&b.edges.length>view.edges.length?uiMarkup('<p class="cx-small">Des relations ou fiches indisponibles sont conservées. Tu peux retirer les vignettes dans la gestion des fiches.</p>'):""}`;
 const vp=$("cx-net-viewport"),prior=netViews.get(b.id);if(prior){vp.scrollLeft=prior.x;vp.scrollTop=prior.y;}
 if(netFocus){const n=view.nodes.find(n=>n.entry===netFocus);netFocus="";if(n){vp.scrollLeft=Math.max(0,n.x*netZoom-vp.clientWidth/2+NET_NW*netZoom/2);vp.scrollTop=Math.max(0,n.y*netZoom-vp.clientHeight/2+NET_NH*netZoom/2);}}
}
function netBacklinks(e){
 if(!catVisible("networks"))return "";
 const list=networkForRole().boards.filter(b=>b.nodes.some(n=>n.entry===e.id));
 return list.length?uiMarkup('<div class="cx-relatedtitle">Réseaux associés</div>')+list.map(b=>`<button type="button" class="cx-related" data-action="net-jump" ${netAttr(b.id,e.id)}>${I("network")} <span>${E(b.title)}${gm&&!b.public?" · MJ":""}</span></button>`).join(""):"";
}
function netSetup(kind,id="",preset={}){
 if(!gm||!isGM||busy||!catVisible("networks"))return;
 const b=netBoard();if(kind!=="net-board"&&!b)return;
 netRememberView();editor={kind,id,...preset};cat="networks";sel=null;markerDraft=null;$("brush-panel").hidden=true;render();
}
const netOption=(n,selected)=>{const e=find(n.entry);return '<option value="'+E(n.entry)+'" '+(selected===n.entry?"selected":"")+'>'+E(e?titleOf(e):"Fiche indisponible")+'</option>';};
const netSideOptions=chosen=>["auto",...NET_SIDES].map(v=>`<option value="${v}" ${v===netSide(chosen)?"selected":""}>${netSideName(v)}</option>`).join("");
function netEditor(){
 const ed=editor,b=netBoard(),m=networkModel(state.network);
 let title="",body="";
 if(ed.kind==="net-board"){
  const old=m.boards.find(b=>b.id===ed.id);title=old?"Modifier le réseau":"Nouveau réseau";
  body=field("nettitle",tr("Nom"),old?.title||"",true)+check("netpublic",tr("Publier ce réseau"),old?.public===true);
 }else if(!b){editor=null;render();return;}
 else if(ed.kind==="net-nodes"){
  title="Fiches du réseau";
  const candidates=data.filter(e=>!e.detached&&!e.sharedNative).sort((a,b)=>catName(a.cat).localeCompare(catName(b.cat),"fr")||titleOf(a).localeCompare(titleOf(b),"fr"));
  const absent=b.nodes.filter(n=>!candidates.some(e=>e.id===n.entry));
  body=uiMarkup('<p class="cx-small">Coche les fiches à placer. Les nouvelles vignettes restent privées ; le crayon sur une vignette permet de la révéler. Décocher retire la vignette et ses liens de ce réseau, sans supprimer la fiche native.</p><label class="cx-editfield">Rechercher<input id="cx-net-filter"></label><div class="cx-tl-candidates">')+candidates.map(e=>`<label class="cx-check cx-net-candidate"><input type="checkbox" name="netnode" value="${E(e.id)}" ${b.nodes.some(n=>n.entry===e.id)?"checked":""}> ${E(titleOf(e))} · ${E(catName(e.cat))}</label>`).join("")+absent.map(n=>uiTemplate`<label class="cx-check cx-net-candidate"><input type="checkbox" name="netnode" value="${E(n.entry)}" checked> Fiche indisponible · ${E(n.entry)}</label>`).join("")+'</div>';
 }else if(ed.kind==="net-node"){
  const n=b.nodes.find(n=>n.entry===ed.id);if(!n){editor=null;render();return;}title="Modifier la vignette";
  body='<p>'+E(titleOf(find(n.entry))||"Fiche indisponible")+uiMarkup('</p><label class="cx-editfield">Position X<input type="number" step="1" name="netx" value="')+n.x+'" min="0" max="'+(NET_W-NET_NW)+uiMarkup('"></label><label class="cx-editfield">Position Y<input type="number" step="1" name="nety" value="')+n.y+'" min="0" max="'+(NET_H-NET_NH)+'"></label>'+check("netpublic",tr("Révéler la vignette aux joueurs"),n.public)+btn("net-node-delete",tr("Retirer du réseau"),"trash-2",netAttr(n.entry));
 }else if(ed.kind==="net-edge"){
  const e=b.edges.find(e=>e.id===ed.id);title=e?"Modifier le lien":"Nouveau lien";
  const native=e?.kind==="native",nodes=b.nodes.filter(n=>!!find(n.entry)&&!find(n.entry).detached);
  if(!native&&nodes.length<2){body=uiMarkup('<p>Ajoute au moins deux fiches au réseau.</p>');}
  else body=(native?uiMarkup('<p class="cx-small">Lien existant réutilisé : ')+E(networkEdgeLabel(e,data))+' (son libellé et ses droits d’origine sont conservés).</p><p>'+E(titleOf(find(e.from)))+' → '+E(titleOf(find(e.to)))+'</p>':uiTemplate`<label class="cx-editfield">Départ<select name="netfrom">${nodes.map(n=>netOption(n,e?.from||ed.from||nodes[0]?.entry)).join("")}</select></label><label class="cx-editfield">Arrivée<select name="netto">${nodes.map(n=>netOption(n,e?.to||ed.to||nodes.find(n=>n.entry!==(ed.from||nodes[0]?.entry))?.entry)).join("")}</select></label>${field("netlabel",tr("Libellé"),e?.label||"")}`)+uiTemplate`<div class="cx-net-form-anchors"><label class="cx-editfield">Ancrage départ<select name="netfromside">${netSideOptions(e?.fromSide||ed.fromSide)}</select></label><label class="cx-editfield">Ancrage arrivée<select name="nettoside">${netSideOptions(e?.toSide||ed.toSide)}</select></label></div><label class="cx-editfield">Forme de la connexion<select name="netshape">${[["straight","Rectiligne"],["curve","Courbe"],["orthogonal","Orthogonale (angles droits)"]].map(([v,l])=>`<option value="${v}" ${v===netShape(e?.shape,"straight")?"selected":""}>${l}</option>`).join("")}</select></label><label class="cx-editfield">Couleur<input type="color" name="netcolor" value="${E(e?.color||"#826e4d")}"></label><label class="cx-editfield">Trait<select name="netline">${[["solid","Plein"],["dash","Tirets"],["dot","Pointillé"]].map(([v,l])=>`<option value="${v}" ${v===(e?.line||"solid")?"selected":""}>${l}</option>`).join("")}</select></label><label class="cx-editfield">Orientation<select name="netdirection">${[["none","Sans flèche"],["forward","Départ → Arrivée"],["reverse","Départ ← Arrivée"],["both","Deux flèches ↔"]].map(([v,l])=>`<option value="${v}" ${v===(e?.direction||"none")?"selected":""}>${l}</option>`).join("")}</select></label>${check("netpublic",tr("Révéler le lien"),e?.public===true)}`;
 }
 $("brush-main").innerHTML=`<div class="cx-editorhead"><h1 class="cx-h2">${E(title)}</h1>${btn("cancel",tr("Annuler"),"x")}</div><form id="cx-editor-form" class="cx-editorform">${body}<p class="cx-formerror" role="alert"></p>${btn("net-save",tr("Enregistrer"),"save")}</form>`;
 $("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Réseaux et relations</div><p class="cx-small">La publication exige un réseau public, des vignettes révélées et des fiches accessibles. Les liens importés respectent la publication et les droits des fiches.</p>');
}
function netSaveEditor(form){
 if(!gm||!isGM||!editor?.kind?.startsWith("net-"))return false;
 const ed=editor,b=netBoard(),m=networkModel(state.network),f=new FormData(form),value=k=>normalize(f.get(k)),error=s=>{form.querySelector(".cx-formerror").textContent=s;return false;},pub=f.has("netpublic");
 if(ed.kind==="net-board"){
  const title=value("nettitle"),old=m.boards.find(b=>b.id===ed.id);if(!title||title.length>160)return error("Renseigne un nom.");
  if(!old&&m.boards.length>=50)return error("Limite de 50 réseaux atteinte.");
  if(pub&&!old?.public&&!confirm("Publier le réseau et les vignettes et liens déjà révélés ?"))return false;
  const next={...(old||{id:"net-"+foundry.utils.randomID(),nodes:[],edges:[]}),title,public:pub};
  state.network=networkModel({boards:old?m.boards.map(x=>x.id===next.id?next:x):[...m.boards,next]});if(!old)netZoom=1;netSelected=next.id;
 }else if(!b)return error("Réseau indisponible.");
 else if(ed.kind==="net-nodes"){
  const ids=[...new Set(f.getAll("netnode"))].filter(id=>b.nodes.some(n=>n.entry===id)||data.some(e=>e.id===id&&!e.detached&&!e.sharedNative));
  if(ids.length>100)return error("Maximum 100 vignettes par réseau.");
  const removed=b.nodes.filter(n=>!ids.includes(n.entry));if(removed.length&&!confirm(tr("Retirer ")+removed.length+" vignette(s) et leurs liens de ce réseau ?"))return false;
  const nodes=b.nodes.filter(n=>ids.includes(n.entry));for(const id of ids)if(!nodes.some(n=>n.entry===id))nodes.push({entry:id,...networkPlace(nodes),public:false});
  netSaveBoard({...b,nodes,edges:b.edges.filter(e=>ids.includes(e.from)&&ids.includes(e.to))});
 }else if(ed.kind==="net-node"){
  const n=b.nodes.find(n=>n.entry===ed.id);if(!n)return error("Vignette introuvable.");
  if(pub&&!n.public&&!confirm("Révéler cette vignette et les liens déjà révélés qui lui sont associés ?"))return false;
  const x=Number(value("netx")),y=Number(value("nety"));if(!value("netx")||!value("nety")||!Number.isFinite(x)||!Number.isFinite(y))return error("Positions invalides.");
  netSaveBoard({...b,nodes:b.nodes.map(xn=>xn.entry===n.entry?{...xn,public:pub,x:netLimit(x,NET_W-NET_NW),y:netLimit(y,NET_H-NET_NH)}:xn)});
 }else if(ed.kind==="net-edge"){
  const old=b.edges.find(e=>e.id===ed.id),native=old?.kind==="native";
  const from=native?old.from:value("netfrom"),to=native?old.to:value("netto");
  if(!from||!to||from===to||!b.nodes.some(n=>n.entry===from)||!b.nodes.some(n=>n.entry===to))return error("Sélectionne deux vignettes différentes.");
  if(!old&&b.edges.length>=250)return error("Limite de 250 liens atteinte.");
  if(pub&&native&&!networkNativeRelation(old,data,true))return error("Le lien d’origine est privé ou indisponible. Révèle-le d’abord dans la fiche d’origine.");
  if(pub&&!confirm("Confirmer cette relation publique entre les vignettes autorisées ?"))return false;
  const e={id:old?.id||"edge-"+foundry.utils.randomID(),from,to,kind:native?"native":"manual",refLabel:native?old.refLabel:"",label:native?"":value("netlabel"),public:pub,color:netColor(value("netcolor")),line:value("netline"),direction:value("netdirection"),fromSide:netSide(value("netfromside")),toSide:netSide(value("nettoside")),shape:netShape(value("netshape"))};
  netSaveBoard({...b,edges:old?b.edges.map(x=>x.id===e.id?e:x):[...b.edges,e]});
 }else return false;
 editor=null;render();return true;
}
function netSetZoom(z,fit=false){
 const v=$("cx-net-viewport"),space=$("cx-net-space"),s=$("cx-net-surface");if(!v||!s||!space)return;
 const old=netZoom,cx=(v.scrollLeft+v.clientWidth/2)/old,cy=(v.scrollTop+v.clientHeight/2)/old;
 netZoom=Math.max(.25,Math.min(1.75,z));s.style.transform="scale("+netZoom+")";space.style.width=NET_W*netZoom+"px";space.style.height=NET_H*netZoom+"px";
 v.scrollLeft=fit?0:cx*netZoom-v.clientWidth/2;v.scrollTop=fit?0:cy*netZoom-v.clientHeight/2;netRememberView();
}
async function netAction(action,id,extra){
 if(action==="net-jump"){netShow(id,extra);return;}
 if(action==="net-zoom-in"){netSetZoom(netZoom*1.25);return;}
 if(action==="net-zoom-out"){netSetZoom(netZoom/1.25);return;}
 if(action==="net-fit"){const vp=$("cx-net-viewport");if(vp)netSetZoom(Math.min(vp.clientWidth/NET_W,vp.clientHeight/NET_H),true);return;}
 if(!gm||!isGM||busy||!catVisible("networks"))return;
 const b=netBoard();
 if(action==="net-new")return netSetup("net-board");
 if(action==="net-edit"&&b)return netSetup("net-board",b.id);
 if(action==="net-add-nodes")return netSetup("net-nodes");
 if(action==="net-node-edit")return netSetup("net-node",id);
 if(action==="net-edge-new")return netSetup("net-edge");
 if(action==="net-edge-edit")return netSetup("net-edge",id);
 if(action==="net-save"&&editor?.kind?.startsWith("net-")){const form=getForm();if(form&&netSaveEditor(form))await persist();return;}
 if(!b)return;
 netRememberView();
 if(action==="net-delete"){if(!confirm("Supprimer ce réseau et ses relations graphiques ? Les fiches et les liens d’origine restent intacts."))return;state.network={boards:networkModel(state.network).boards.filter(x=>x.id!==b.id)};netSelected="";}
 else if(action==="net-import"){const next=networkImport(b,data,()=>"edge-"+foundry.utils.randomID());if(next.edges.length===b.edges.length)return ui.notifications.info("Aucun nouveau lien entre les fiches présentes.");netSaveBoard(next);ui.notifications.info((next.edges.length-b.edges.length)+" lien(s) importé(s), privés par défaut.");}
 else if(action==="net-node-delete"){if(!confirm("Retirer la vignette et ses liens de ce réseau ? La fiche sera conservée."))return;netSaveBoard(networkRemoveNode(b,id));editor=null;}
 else if(action==="net-edge-delete"){if(!confirm("Retirer ce lien du réseau ? Le lien d’origine éventuel sera conservé."))return;netSaveBoard({...b,edges:b.edges.filter(e=>e.id!==id)});}
 else return;
 await persist();
}
function netWirePoint(ev){
 const surface=$("cx-net-surface"),rect=surface?.getBoundingClientRect();
 return rect?[(ev.clientX-rect.left)/netZoom,(ev.clientY-rect.top)/netZoom]:null;
}
function netWireTarget(ev,d){
 const v=$("cx-net-viewport"),hit=root.ownerDocument.elementFromPoint(ev.clientX,ev.clientY);
 if(!v||!hit||!v.contains(hit))return null;
 const card=hit.closest("[data-net-node]"),handle=hit.closest("[data-net-anchor]");
 const node=d.b.nodes.find(n=>n.entry===card?.dataset.netNode);
 if(!node||node.entry===d.entry||!visible(find(node.entry)))return null;
 const p=netWirePoint(ev);if(!p)return null;
 const side=handle?netSide(handle.dataset.netAnchor):networkNearestSide(node,...p);
 return {entry:node.entry,side,node,handle:card.querySelector('.cx-net-anchor-'+side)};
}
function netWireClear(){
 const d=netWire;netWire=null;
 root.querySelectorAll(".cx-net-anchor-active,.cx-net-anchor-target").forEach(n=>n.classList.remove("cx-net-anchor-active","cx-net-anchor-target"));
 const path=$("cx-net-preview-path");if(path)path.setAttribute("visibility","hidden");
 const v=$("cx-net-viewport");if(d&&v?.hasPointerCapture?.(d.pointer))v.releasePointerCapture(d.pointer);
 return d;
}
function netWireMove(ev){
 const d=netWire,point=netWirePoint(ev);if(!d||!point)return;
 const target=netWireTarget(ev,d),p=networkAnchor(d.node,d.side);
 root.querySelectorAll(".cx-net-anchor-target").forEach(n=>n.classList.remove("cx-net-anchor-target"));
 target?.handle?.classList.add("cx-net-anchor-target");
 const z=target?networkAnchor(target.node,target.side):point;
 const path=networkPolyline([p.slice(0,2),z.slice(0,2)]).path;
 const preview=$("cx-net-preview-path");if(preview){preview.setAttribute("d",path);preview.setAttribute("visibility","visible");}
}
function netPointerDown(ev){
 const v=$("cx-net-viewport"),s=$("cx-net-surface"),handle=ev.target.closest("[data-net-drag]");
 if(!v||!s||!v.contains(ev.target)||busy||ev.button!==0||netWire||netDrag||netPan)return;
 const anchor=ev.target.closest("[data-net-anchor]");
 if(anchor&&gm&&isGM){
  const b=netBoard(),node=b?.nodes.find(n=>n.entry===anchor.dataset.netEntry),side=netSide(anchor.dataset.netAnchor);
  if(!node||side==="auto"||!visible(find(node.entry)))return;
  ev.preventDefault();ev.stopPropagation();anchor.focus({preventScroll:true});
  netWire={pointer:ev.pointerId,b,entry:node.entry,node,side};
  anchor.classList.add("cx-net-anchor-active");v.setPointerCapture?.(ev.pointerId);netWireMove(ev);return;
 }
 if(handle&&gm&&isGM){
  const b=netBoard(),n=b?.nodes.find(n=>n.entry===handle.dataset.netDrag);if(!n)return;
  ev.preventDefault();ev.stopPropagation();netDrag={pointer:ev.pointerId,b,entry:n.entry,x:n.x,y:n.y,startX:ev.clientX,startY:ev.clientY};
  v.setPointerCapture?.(ev.pointerId);return;
 }
 if(!ev.target.closest(".cx-net-node")){
  ev.preventDefault();netPan={pointer:ev.pointerId,x:v.scrollLeft,y:v.scrollTop,startX:ev.clientX,startY:ev.clientY};v.setPointerCapture?.(ev.pointerId);
 }
}
function netPointerMove(ev){
 const v=$("cx-net-viewport");if(!v)return;
 if(netWire?.pointer===ev.pointerId){ev.preventDefault();netWireMove(ev);return;}
 if(netPan?.pointer===ev.pointerId){v.scrollLeft=netPan.x-(ev.clientX-netPan.startX);v.scrollTop=netPan.y-(ev.clientY-netPan.startY);return;}
 if(netDrag?.pointer!==ev.pointerId)return;
 const d=netDrag,n=d.b.nodes.find(n=>n.entry===d.entry);n.x=netLimit(d.x+(ev.clientX-d.startX)/netZoom,NET_W-NET_NW);n.y=netLimit(d.y+(ev.clientY-d.startY)/netZoom,NET_H-NET_NH);
 const node=Array.from(root.querySelectorAll("[data-net-node]")).find(x=>x.dataset.netNode===n.entry);if(node){node.style.left=n.x+"px";node.style.top=n.y+"px";}
 const svg=$("cx-net-svg");if(svg)svg.innerHTML=netEdgeGraphics(netRenderable(d.b));
}
function netPointerEnd(ev,cancel=false){
 const v=$("cx-net-viewport");
 if(netWire?.pointer===ev.pointerId){
  const d=netWire,target=cancel?null:netWireTarget(ev,d);netWireClear();ev.preventDefault();
  if(target&&gm&&isGM&&!busy&&netSelected===d.b.id&&cat==="networks"&&!editor){
   netSetup("net-edge","",{from:d.entry,to:target.entry,fromSide:d.side,toSide:target.side});
   getForm()?.querySelector('input[name="netlabel"]')?.focus();
  }
  return;
 }
 if(netPan?.pointer===ev.pointerId){netPan=null;netRememberView();if(v?.hasPointerCapture?.(ev.pointerId))v.releasePointerCapture(ev.pointerId);}
 if(netDrag?.pointer!==ev.pointerId)return;
 const d=netDrag;netDrag=null;if(v?.hasPointerCapture?.(ev.pointerId))v.releasePointerCapture(ev.pointerId);
 netRememberView();const n=d.b.nodes.find(n=>n.entry===d.entry);
 if(cancel||!gm||!isGM||busy||netSelected!==d.b.id){render();return;}
 if(n.x!==d.x||n.y!==d.y){netSaveBoard(d.b);void persist();}
}

const BULK_PAGE=50;
let bulkSelection=new Set(),bulkFilters={query:"",cat:"",source:"",status:"active"},bulkPage=0,bulkRows=[],bulkOptions={action:"",cat:"",group:"",questtype:""},bulkReport="",bulkEpoch=0;
const bulkDialog=()=>$("cx-bulk-dialog");
const bulkIsOpen=()=>!!bulkDialog()?.open;
function bulkTitle(e){return e.source&&!rawOf(e)?nativePlaceholder(e.source)+" · "+(e.source.docId||e.id):titleOf(e)||e.title||e.id;}
function bulkSourceKind(e){return !e.source?"autonomous":e.source.pack?"pack":"world";}
function bulkStatus(e){return e.detached?"Retirée":reportFor(e).status;}
function bulkBuildRows(){
 indexPublications();
 bulkRows=data.filter(e=>!e.sharedNative).map(e=>({e,title:bulkTitle(e),status:bulkStatus(e),source:bulkSourceKind(e),origin:originOf(e),category:catName(e.cat)||e.cat,branch:(groupPath(groups,e.cat,e.group)||[]).map(g=>g.name).join(" / ")})).sort((a,b)=>a.title.localeCompare(b.title,"fr")||a.e.id.localeCompare(b.e.id));
 const valid=new Set(bulkRows.map(r=>r.e.id));bulkSelection=new Set([...bulkSelection].filter(id=>valid.has(id)));
}
function bulkFiltered(){
 const q=foldText(bulkFilters.query);
 return bulkRows.filter(r=>{
  if(bulkFilters.cat&&r.e.cat!==bulkFilters.cat)return false;
  if(bulkFilters.source&&r.source!==bulkFilters.source&&(!r.e.source||sourceType(r.e.source)!==bulkFilters.source))return false;
  const st=bulkFilters.status;
  if(st==="active"&&r.e.detached||st==="detached"&&!r.e.detached||st==="requested"&&(r.e.hidden||r.e.detached)||st==="private"&&(!r.e.hidden||r.e.detached)||st.startsWith("status:")&&r.status!==st.slice(7))return false;
  return !q||foldText([r.title,r.e.sub,r.e.type,r.category,r.branch,r.origin,r.e.source?.docId,r.e.id].filter(Boolean).join(" ")).includes(q);
 });
}
const bulkOpt=(v,l,selected)=>'<option value="'+E(v)+'" '+(v===selected?"selected":"")+'>'+E(l)+'</option>';
function bulkOpen(resume=false){
 if(!isGM||!gm||busy)return;
 if(editor||markerDraft){ui.notifications.warn("Termine ou annule la modification en cours avant d’ouvrir la gestion.");return;}
 const d=bulkDialog();if(!d||d.open)return;
 $("brush-panel").hidden=true;$("brush-settings").setAttribute("aria-expanded","false");
 if(!resume){bulkSelection.clear();bulkPage=0;bulkFilters={query:"",cat:"",source:"",status:"active"};bulkOptions={action:"",cat:"",group:"",questtype:""};bulkReport="";}
 bulkBuildRows();
 d.innerHTML=uiTemplate`<section class="cx-bulk-inner" aria-labelledby="cx-bulk-title"><header class="cx-bulk-header"><h1 id="cx-bulk-title">Gestion des fiches</h1><button type="button" class="cx-bulk-button cx-bulk-close" data-bulk="close" aria-label="Fermer" title="Fermer">${I("x")}</button></header><div class="cx-bulk-filters"><label>Rechercher<input id="cx-bulk-search" placeholder="Titre, source, sous-catégorie…" value="${E(bulkFilters.query)}"></label><label>Rubrique<select id="cx-bulk-cat">${bulkOpt("",tr("Toutes"),bulkFilters.cat)}${cats.filter(c=>c[0]!=="home").map(c=>bulkOpt(c[0],catLabel(c),bulkFilters.cat)).join("")}</select></label><label>Source<select id="cx-bulk-source">${[["","Toutes"],["autonomous","Fiche autonome"],["world","Document du monde"],["pack","Compendium"],...Object.entries(nativeTypes).map(([v,t])=>[v,t.label])].map(([v,l])=>bulkOpt(v,tr(l),bulkFilters.source)).join("")}</select></label><label>État<select id="cx-bulk-status">${[["active","Fiches actives"],["all","Toutes, même retirées"],["requested","Publication demandée"],["private","MJ uniquement"],["status:Publiée","Publiées"],["status:Publication partielle","Publication partielle"],["status:Publication bloquée","Publication bloquée"],["status:À resynchroniser","À resynchroniser"],["detached","Fiches retirées"]].map(([v,l])=>bulkOpt(v,tr(l),bulkFilters.status)).join("")}</select></label></div><div class="cx-bulk-toolbar"><button type="button" class="cx-bulk-button" data-bulk="import">${I("link")} Associer des documents</button><button type="button" class="cx-bulk-button" data-bulk="all">Tous les résultats</button><button type="button" class="cx-bulk-button" data-bulk="clear">Désélectionner</button><span id="cx-bulk-summary" aria-live="polite"></span></div><div class="cx-bulk-scroll"><table class="cx-bulk-table"><thead><tr><th><input type="checkbox" id="cx-bulk-pagecheck" aria-label="Sélectionner la page"></th><th>Fiche</th><th>Classement</th><th>Publication</th><th></th></tr></thead><tbody id="cx-bulk-body"></tbody></table></div><div class="cx-bulk-pagination"><button type="button" class="cx-bulk-button" data-bulk="prev">Précédent</button><span id="cx-bulk-page"></span><button type="button" class="cx-bulk-button" data-bulk="next">Suivant</button></div><div id="cx-bulk-actions" hidden></div><p id="cx-bulk-report" role="status">${E(bulkReport)}</p></section>`;
 try{d.showModal();}catch(err){ui.notifications.error("Fenêtre de gestion indisponible : "+err.message);return;}
 bulkRenderRows();bulkRenderActions();$("cx-bulk-search")?.focus();
 void bulkResolveDetached();
}
function bulkClose(){
 const d=bulkDialog();bulkEpoch++;if(d?.open)d.close();
 bulkSelection.clear();bulkOptions={action:"",cat:"",group:"",questtype:""};
}
async function bulkResolveDetached(){
 const epoch=++bulkEpoch;
 const pending=bulkRows.filter(r=>r.e.detached&&r.e.source&&!rawOf(r.e));
 for(let i=0;i<pending.length;i+=8){
  if(epoch!==bulkEpoch||!bulkIsOpen()||!gm)return;
  await Promise.all(pending.slice(i,i+8).map(async r=>{
   const raw=await fetchSource(r.e.source);
   if(epoch===bulkEpoch&&raw){r.title=nativeTitle(raw);nativeData.set(sourceKey(r.e.source),raw);}
  }));
 }
 if(epoch===bulkEpoch&&bulkIsOpen()){bulkRows.sort((a,b)=>a.title.localeCompare(b.title,"fr"));bulkRenderRows();}
}
function bulkRenderRows(){
 if(!bulkIsOpen()||!gm)return;
 const list=bulkFiltered(),pages=Math.max(1,Math.ceil(list.length/BULK_PAGE));bulkPage=Math.max(0,Math.min(pages-1,bulkPage));
 const page=list.slice(bulkPage*BULK_PAGE,(bulkPage+1)*BULK_PAGE);
 const tbody=$("cx-bulk-body");
 tbody.innerHTML=page.map(r=>{
  const e=r.e,selected=bulkSelection.has(e.id),status=r.status,cls=status==="Publiée"?"ok":e.detached||e.hidden?"muted":"warn";
  return `<tr><td><input type="checkbox" data-bulk-id="${E(e.id)}" ${selected?"checked":""} aria-label="Sélectionner ${E(r.title)}"></td><td><strong>${E(r.title)}</strong><small>${E(r.origin)}${e.source?.pageId?" · Page":""}</small></td><td>${E(r.category)}<small>${E([r.branch,e.type].filter(Boolean).join(" · "))}</small></td><td><span class="cx-bulk-state ${cls}">${E(tr(status))}</span>${!e.hidden&&!e.detached&&status!=="Publiée"?uiMarkup('<small>Publication demandée</small>'):""}</td><td>${e.detached?"":uiTemplate`<button type="button" class="cx-bulk-button" data-bulk="open" data-bulk-entry="${E(e.id)}" title="Ouvrir la fiche" aria-label="Ouvrir la fiche">${I("eye")}</button>`}</td></tr>`;
 }).join("")||uiMarkup('<tr><td colspan="5">Aucune fiche correspondante.</td></tr>');
 const hc=$("cx-bulk-pagecheck"),checked=page.filter(r=>bulkSelection.has(r.e.id)).length;hc.checked=page.length>0&&checked===page.length;hc.indeterminate=checked>0&&checked<page.length;hc.disabled=!page.length;
 $("cx-bulk-page").textContent="Page "+(bulkPage+1)+" / "+pages+" · "+list.length+" résultat(s)";
 bulkDialog().querySelector('[data-bulk="prev"]').disabled=bulkPage===0;bulkDialog().querySelector('[data-bulk="next"]').disabled=bulkPage===pages-1;
 const visibleIds=new Set(list.map(r=>r.e.id)),outside=[...bulkSelection].filter(id=>!visibleIds.has(id)).length;
 $("cx-bulk-summary").textContent=bulkSelection.size+" sélectionnée(s)"+(outside?" · "+outside+" hors filtre":"");
 $("cx-bulk-report").textContent=bulkReport;
 refresh();
}
function bulkRenderActions(){
 const host=$("cx-bulk-actions");if(!host)return;
 host.hidden=!bulkSelection.size;if(host.hidden){host.innerHTML="";return;}
 const o=bulkOptions;
 host.innerHTML=uiTemplate`<div class="cx-bulk-action-fields"><label>Action groupée<select id="cx-bulk-action">${[["","Choisir une action"],["publish","Demander la publication"],["hide","Masquer aux joueurs"],["move","Déplacer et classer"],["quest","Modifier le type des quêtes"],["detach","Retirer du Codex"],["restore","Restaurer (privé)"]].map(([v,l])=>bulkOpt(v,tr(l),o.action)).join("")}</select></label>${o.action==="move"?uiTemplate`<label>Destination<select id="cx-bulk-destination">${bulkOpt("",tr("Choisir une rubrique"),o.cat)}${cats.filter(c=>bulkCategory(cats,c[0])).map(c=>bulkOpt(c[0],catLabel(c)+(c[3]?tr(" · MJ"):""),o.cat)).join("")}</select></label><label>Sous-catégorie<select id="cx-bulk-group" ${o.cat?"":"disabled"}>${groupOptions(o.cat,o.group)}</select></label>`:""}${o.action==="quest"||o.action==="move"&&o.cat==="quests"?uiTemplate`<label>Type de quête<select id="cx-bulk-quest">${[["","Choisir"],["Principale","Quête principale"],["Annexe","Quête annexe"]].map(([v,l])=>bulkOpt(v,l,o.questtype)).join("")}</select></label>`:""}<button type="button" data-bulk="apply" class="cx-bulk-button cx-bulk-primary" ${o.action?"":"disabled"}>${I("check")} Appliquer…</button></div>`;
 refresh();
}
function bulkTogglePage(checked){
 const page=bulkFiltered().slice(bulkPage*BULK_PAGE,(bulkPage+1)*BULK_PAGE);
 for(const r of page)checked?bulkSelection.add(r.e.id):bulkSelection.delete(r.e.id);
 bulkRenderRows();bulkRenderActions();
}
async function bulkApply(){
 if(!gm||!isGM||busy||!bulkIsOpen()||!bulkSelection.size)return;
 const plan=bulkPlan(data,cats,groups,bulkSelection,bulkOptions,typeDefault);
 if(plan.error){bulkReport=plan.error;bulkRenderRows();return;}
 const changed=[...plan.patches.values()],n=changed.length,ignored=Object.values(plan.skip).reduce((a,b)=>a+b,0),action=bulkOptions.action;
 if(!n){bulkReport="Aucune modification possible : "+ignored+" fiche(s) déjà conformes ou incompatibles.";bulkRenderRows();return;}
 const verbs={publish:"Demander la publication de",hide:"Masquer",move:"Déplacer",quest:"Modifier le type de",detach:"Retirer du Codex",restore:"Restaurer en privé"};
 let detail=action==="move"?" Destination : "+catName(bulkOptions.cat)+(bulkOptions.group?" / "+groupLabel(groups.find(g=>g.id===bulkOptions.group)):" / Général")+".":"";
 if(action==="quest"||action==="move"&&bulkOptions.cat==="quests")detail+=" Type : "+bulkOptions.questtype+".";
 if(plan.protectedCount)detail+=" "+plan.protectedCount+" fiche(s) anciennement dans une branche privée resteront privées.";
 if(action==="detach")detail+=" Les fiches, leurs liens et leurs documents natifs seront conservés. Les journaux partagés directement restent gérés séparément.";
 if(action==="hide")detail+=" Les journaux partagés directement restent gérés séparément.";
 if(action==="publish"){
  const users=players(),candidate=changed.filter(e=>bulkBranchOpen(cats,groups,e)&&(!e.source||entryAudience(e,rawOf(e),users).length>0||!users.length));
  detail+=" "+(users.length?(n-candidate.length)+" fiche(s) actuellement bloquées pour tous les joueurs. Les droits natifs ne seront pas modifiés.":"Aucun joueur configuré.");
 }
 if(!confirm(verbs[action]+" "+n+" fiche(s) ?"+detail+(ignored?" "+ignored+" ignorée(s).":"")+" La modification concerne aussi les fiches sélectionnées hors filtre."))return;
 data=data.map(e=>plan.patches.get(e.id)||e);
 if(sel&&!visible(find(sel)))sel=null;
 const current=find(sel);if(current){cat=current.cat;group=chosenGroup(cat,current.group);}
 const d=bulkDialog();d.setAttribute("aria-busy","true");d.querySelectorAll("button,input,select").forEach(el=>el.disabled=true);
 bulkReport="Enregistrement des modifications…";$("cx-bulk-report").textContent=bulkReport;
 let success=false;
 try{success=await persist();}catch(err){console.error("Codex gestion",err);ui.notifications.error("Gestion : "+err.message);}finally{d.removeAttribute("aria-busy");d.querySelectorAll("button,input,select").forEach(el=>el.disabled=false);}
 if(!bulkIsOpen()||!gm)return;
 bulkSelection.clear();bulkOptions={action:"",cat:"",group:"",questtype:""};bulkBuildRows();
 const incomplete=action==="publish"?changed.filter(x=>{const e=find(x.id);return e&&!["Publiée","Aucun joueur configuré"].includes(reportFor(e).status)}).length:0;
 bulkReport=success?n+" fiche(s) modifiée(s)."+(ignored?" "+ignored+" ignorée(s).":"")+(incomplete?" "+incomplete+" publication(s) non complète(s) : consulter leur état.":""):"Enregistrement non confirmé. Vérifie l’état des fiches et resynchronise si nécessaire.";
 bulkRenderRows();bulkRenderActions();void bulkResolveDetached();
}
function bulkCommand(action,id){
 if(!gm||!isGM||busy)return;
 if(action==="close"){bulkClose();return;}
 if(action==="import"){
  const target=bulkCategory(cats,bulkFilters.cat)?bulkFilters.cat:bulkCategory(cats,cat)?cat:"notes";
  bulkClose();setupSources({category:target,group:"",fromBulk:true});return;
 }
 if(action==="open"){bulkClose();open(id);return;}
 if(action==="all"){for(const r of bulkFiltered())bulkSelection.add(r.e.id);}
 else if(action==="clear"){bulkSelection.clear();}
 else if(action==="prev"){bulkPage--;}
 else if(action==="next"){bulkPage++;}
 else if(action==="apply"){void bulkApply();return;}
 else return;
 bulkRenderRows();bulkRenderActions();
}
function bulkEvents(){
 const d=bulkDialog();if(!d)return;
 d.addEventListener("cancel",ev=>{ev.preventDefault();if(!busy)bulkClose();});
 d.addEventListener("click",ev=>{ev.stopPropagation();const b=ev.target.closest("[data-bulk]");if(b)bulkCommand(b.dataset.bulk,b.dataset.bulkEntry);});
 d.addEventListener("input",ev=>{ev.stopPropagation();if(busy||!gm)return;if(ev.target.id==="cx-bulk-search"){bulkFilters.query=ev.target.value;bulkPage=0;bulkRenderRows();}});
 d.addEventListener("change",ev=>{
  ev.stopPropagation();if(busy||!gm)return;const t=ev.target;
  const filters={"cx-bulk-cat":"cat","cx-bulk-source":"source","cx-bulk-status":"status"};
  if(filters[t.id]){bulkFilters[filters[t.id]]=t.value;bulkPage=0;bulkRenderRows();return;}
  if(t.id==="cx-bulk-pagecheck"){bulkTogglePage(t.checked);return;}
  if(t.dataset.bulkId){t.checked?bulkSelection.add(t.dataset.bulkId):bulkSelection.delete(t.dataset.bulkId);bulkRenderRows();bulkRenderActions();return;}
  if(t.id==="cx-bulk-action"){bulkOptions.action=t.value;bulkOptions.cat="";bulkOptions.group="";bulkOptions.questtype="";bulkRenderActions();}
  if(t.id==="cx-bulk-destination"){bulkOptions.cat=t.value;bulkOptions.group="";bulkOptions.questtype="";bulkRenderActions();}
  if(t.id==="cx-bulk-group")bulkOptions.group=t.value;
  if(t.id==="cx-bulk-quest")bulkOptions.questtype=t.value;
 });
 d.addEventListener("keydown",ev=>{if(ev.key==="Escape")ev.stopPropagation();});
}

function archiveDialog(){return $("cx-archive-dialog");}
function archiveIsOpen(){return !!archiveDialog()?.open;}
let archivePlan=null,archiveInput=null;
const archiveOrigin=()=>({world:game.world?.id||"",system:game.system?.id||""});
const archiveSnapshot=()=>({cats,groups,data,prefs:state.prefs,timeline:state.timeline,network:state.network,revision:state.revision});
const archiveHelpers={cleanRich,escapeHTML,plainRich,safeArt,selectedFields,discoveryBlocks,skillSelections,timelineModel,networkModel,homeSettings};
function archiveClose(){
 const d=archiveDialog();if(d?.open)d.close();archivePlan=null;archiveInput=null;if(d)d.replaceChildren();
}
function archiveStatus(message){const n=$("cx-archive-status");if(n)n.textContent=message;}
function archiveOpen(){
 if(!gm||!isGM||!game.user.isGM||busy||bulkIsOpen())return;
 if(editor||markerDraft||netDrag||netPan||netWire){ui.notifications.warn("Termine la modification en cours avant d’ouvrir les archives.");return;}
 const d=archiveDialog();if(!d||d.open)return;
 $("brush-panel").hidden=true;$("brush-settings").setAttribute("aria-expanded","false");
 archivePlan=null;archiveInput=null;
 d.innerHTML=uiTemplate`<div class="cx-bulk-head"><div><h2 class="cx-h2">Sauvegarde et portabilité</h2><p class="cx-small">Archives privées du MJ (.json). Aucun document natif ni fichier image n’est copié. Les publications sélectives de compendiums doivent être revalidées après import.</p></div><button type="button" class="cx-action" data-archive="close">Fermer</button></div>
 <div class="cx-archive-grid"><section class="cx-archive-section"><h3 class="cx-h2">Exporter</h3>
 <label>Contenu<select id="cx-archive-mode"><option value="all">Codex complet</option><option value="category">Une rubrique</option><option value="entries">Fiches sélectionnées</option></select></label>
 <label id="cx-archive-catwrap" hidden>Rubrique<select id="cx-archive-cat">${cats.filter(c=>c[0]!=="home").map(c=>`<option value="${E(c[0])}">${E(catLabel(c))}</option>`).join("")}</select></label>
 <div id="cx-archive-entrywrap" hidden><label>Rechercher une fiche<input type="search" id="cx-archive-search" placeholder="Nom de la fiche"></label><div class="cx-archive-list" id="cx-archive-entries">${data.filter(e=>!e.sharedNative).map(e=>`<label class="cx-archive-check" data-archive-entry-row><input type="checkbox" data-archive-entry value="${E(e.id)}"><span>${E(titleOf(e))} · ${E(catName(e.cat))}${e.detached?" (retirée)":""}</span></label>`).join("")||uiMarkup("<p>Aucune fiche.</p>")}</div></div>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-home" checked> Page d’accueil (export complet)</label><p class="cx-small">Les rubriques Histoire et Réseaux incluent leurs fiches référencées. Les autres sélections conservent uniquement les liens internes.</p>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-theme" checked> Apparence du monde et mon thème</label>
 <p class="cx-small">L’archive contient les secrets et notes du MJ. Conserve-la hors d’un dossier partagé aux joueurs.</p><button class="cx-action cx-primary" type="button" data-archive="export">Télécharger le JSON</button>
 <button class="cx-action" type="button" data-archive="export-text">Afficher le JSON à copier</button>
 <div id="cx-archive-manual" hidden>
 <p class="cx-small">Copie le texte entier dans le Bloc-notes (Ctrl+A, Ctrl+C), puis enregistre-le dans un dossier privé au format UTF-8. Choisis « Tous les fichiers » et le nom indiqué ci-dessous.</p>
 <label>Nom du fichier<input id="cx-archive-filename" type="text" readonly></label>
 <label>Contenu JSON<textarea id="cx-archive-text" rows="8" readonly spellcheck="false" wrap="off"></textarea></label>
 <button class="cx-action" type="button" data-archive="select-text">Tout sélectionner</button>
 </div>
 </section><section class="cx-archive-section"><h3 class="cx-h2">Importer</h3>
 <label>Fichier d’archive<input type="file" id="cx-archive-file" accept=".json,application/json"></label>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-verify"> Vérifier et réassocier les références natives compatibles</label>
 <p class="cx-small">Les documents du monde ne sont vérifiés que si le monde et le système correspondent ; les compendiums partagés demandent le même système. Sans vérification ou en cas d’échec, la source reste à réassocier.</p>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-inhome"> Remplacer la page d’accueil (texte visible aux joueurs)</label>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-inappearance"> Importer l’apparence par défaut du monde</label>
 <label class="cx-archive-check"><input type="checkbox" id="cx-archive-inpersonal"> Importer mon apparence locale</label>
 <p class="cx-small">Fusion sans écrasement des fiches existantes. Les nouvelles fiches, rubriques, sous-catégories, chronologies et réseaux restent privés jusqu’à publication explicite.</p>
 <button class="cx-action" type="button" data-archive="preview">Analyser le fichier</button><div id="cx-archive-preview"></div><button class="cx-action cx-primary" type="button" data-archive="import" id="cx-archive-commit" disabled>Confirmer l’importation</button>
 </section></div><p id="cx-archive-status" role="status" class="cx-pub-alert"></p>`;
 d.showModal();
}
function archiveInvalidate(){archivePlan=null;const b=$("cx-archive-commit"),p=$("cx-archive-preview");if(b)b.disabled=true;if(p)p.replaceChildren();}
function selectArchiveText(){
 const field=$("cx-archive-text");
 if(field&&!$("cx-archive-manual").hidden){field.focus();field.select();}
}
function showArchiveText(json,filename){
 $("cx-archive-manual").hidden=false;
 $("cx-archive-filename").value=filename;
 // Assign text, never interpolate the archive as HTML (private notes may contain markup).
 $("cx-archive-text").value=json;
 selectArchiveText();
 archiveStatus("JSON prêt à copier. Enregistre le contenu dans un fichier .json privé, encodé en UTF-8.");
}
function exportArchive(copyOnly=false){
 if(!gm||!isGM||!game.user.isGM||busy)return;
 $("cx-archive-manual").hidden=true;$("cx-archive-text").value="";$("cx-archive-filename").value="";
 const mode=$("cx-archive-mode").value,category=$("cx-archive-cat").value,entries=[...archiveDialog().querySelectorAll("[data-archive-entry]:checked")].map(x=>x.value);
 if(mode==="entries"&&!entries.length){archiveStatus("Sélectionne au moins une fiche.");return;}
 if(mode==="category"&&!category){archiveStatus("Sélectionne une rubrique.");return;}
 if(store.load().revision!==state.revision){archiveStatus("Le Codex a changé ailleurs. Ferme cette fenêtre, actualise puis recommence.");return;}
 const a=makeArchive(archiveSnapshot(),{mode,category,entries,home:$("cx-archive-home").checked,appearance:$("cx-archive-theme").checked,personal:appearance(),origin:archiveOrigin(),label:e=>rawOf(e)?nativeTitle(rawOf(e)):e.importSourceLabel||""});
 const json=JSON.stringify(a,null,2);
 if(new TextEncoder().encode(json).byteLength>ARCHIVE_LIMIT){archiveStatus("Archive supérieure à 15 Mo. Exporte par rubrique.");return;}
 const filename="Codex-"+(game.world?.id||"monde").replace(/[^a-zA-Z0-9_-]/g,"_")+"-"+new Date().toISOString().slice(0,10)+".json";
 if(copyOnly){showArchiveText(json,filename);return;}
 // Use the documented Foundry V14 download utility instead of a direct blob URL.
 // Some desktop hosts still reject downloads; the separate text mode never navigates.
 try{
  if(typeof foundry.utils?.saveDataToFile!=="function")throw Error("Enregistrement natif indisponible.");
  foundry.utils.saveDataToFile(json,"application/json",filename);
  archiveStatus("Téléchargement demandé : "+filename+" ("+a.data.length+" fiche(s)). Si Windows bloque le téléchargement, utilise « Afficher le JSON à copier ».");
 }catch(err){
  console.warn("Codex : enregistrement natif indisponible",err);
  showArchiveText(json,filename);
 }
}
async function previewArchive(){
 archiveInvalidate();const file=$("cx-archive-file").files?.[0];
 if(!file){archiveStatus("Choisis un fichier JSON.");return;}
 if(file.size>ARCHIVE_LIMIT){archiveStatus("Archive trop volumineuse (15 Mo maximum).");return;}
 if(store.load().revision!==state.revision){archiveStatus("Le Codex a changé ailleurs. Actualise avant d’importer.");return;}
 busy=true;root.setAttribute("aria-busy","true");archiveStatus("Analyse des données et des références…");
 const locked=[...archiveDialog().querySelectorAll("input,select")].filter(n=>!n.disabled);for(const n of locked)n.disabled=true;
 try{
  archiveInput=readArchive(await file.text(),archiveHelpers);
  const local=archiveOrigin();sourceMemo.clear();
  const plan=await planImport(archiveSnapshot(),archiveInput,{verify:$("cx-archive-verify").checked,world:local.world,system:local.system,resolve:async(ref,e)=>{
   const raw=await fetchSource(ref);
   return !!raw&&(!e.importSourceLabel||nativeTitle(raw)===e.importSourceLabel);
  },home:$("cx-archive-inhome").checked,appearance:$("cx-archive-inappearance").checked,personal:$("cx-archive-inpersonal").checked,canonical:canonicalCats.map(c=>c[0]),makeId:p=>p+"-"+foundry.utils.randomID()});
  archivePlan={...plan,revision:state.revision};
  const s=plan.stats;
  $("cx-archive-preview").innerHTML=uiTemplate`<div class="cx-archive-summary"><strong>Aperçu de la fusion</strong><small>Origine : ${E(archiveInput.origin.world||"inconnue")} · ${E(archiveInput.origin.system||"système inconnu")}</small>${[["Nouvelles fiches",s.entries],["Doublons ignorés",s.duplicates],["Rubriques / sous-catégories",s.categories+" / "+s.groups],["Sources vérifiées / à réassocier",s.confirmed+" / "+s.unresolved],["Chronologies / événements",s.timelines+" / "+s.events],["Réseaux",s.boards],["Liens incomplets ignorés",s.omittedLinks],["Accueil / thème monde / thème local",[s.home,s.appearance,s.personal].map(v=>v?"oui":"non").join(" / ")]].map(([label,v])=>`<div><span>${E(label)}</span><strong>${E(v)}</strong></div>`).join("")}</div>`;
  const existingIds=new Set(data.map(e=>e.id)),refs=plan.next.data.filter(e=>!existingIds.has(e.id)&&e.source);
  if(refs.length)$("cx-archive-preview").insertAdjacentHTML("beforeend",uiTemplate`<details class="cx-archive-summary"><summary>Contrôle des sources (${refs.length})</summary><div class="cx-archive-ref-list">${refs.slice(0,100).map(e=>`<p><strong>${E(e.importSourceLabel||e.title)}</strong><small>${E(e.source.type)} · ${E(e.source.pack||"Monde")} · ${E(e.source.docId)} · ${e.source.unresolved?"À réassocier":"Vérifiée"}</small></p>`).join("")}${refs.length>100?uiMarkup("<p>100 premières références affichées.</p>"):""}</div></details>`);
  $("cx-archive-commit").disabled=!(s.entries||s.categories||s.groups||s.timelines||s.events||s.boards||s.home||s.appearance||s.personal);
  archiveStatus("Aucune donnée modifiée. Vérifie le résumé avant de confirmer.");
 }catch(err){archivePlan=null;archiveStatus("Import impossible : "+err.message);}
 finally{for(const n of locked)n.disabled=false;busy=false;root.removeAttribute("aria-busy");}
}
async function commitArchive(){
 if(!archivePlan||busy||!gm||!isGM||!game.user.isGM)return;
 const p=archivePlan;
 if(store.load().revision!==p.revision){archiveInvalidate();archiveStatus("Le Codex a changé ailleurs. Actualise puis analyse à nouveau.");return;}
 if(!confirm("Importer les éléments annoncés ? Les nouvelles fiches seront privées. Les options de page d’accueil et d’apparence sélectionnées remplaceront les réglages correspondants."))return;
 busy=true;root.setAttribute("aria-busy","true");
 try{
  await store.save(p.next,p.revision);
  state=store.load();cats=state.cats;data=state.data;groups=state.groups||[];
  if(p.stats.personal){try{localStorage.setItem(appearanceKey,JSON.stringify({...loadPersonal(),...p.personal}));}catch{ui.notifications.warn("L’apparence locale n’a pas pu être enregistrée.");}}
  if(p.stats.appearance||p.stats.personal)restorePrefs();
  editor=null;markerDraft=null;cat="home";sel=null;group="";query="";$("brush-search").value="";filter="all";await hydrate();archiveClose();render();
  ui.notifications.info("Import terminé : "+p.stats.entries+" fiche(s) ajoutée(s). Vérifie et publie les éléments souhaités.");
 }catch(err){
  console.error("Codex : import",err);archiveInvalidate();archiveStatus("Import non confirmé : "+err.message+" Certaines écritures peuvent avoir été effectuées. Ferme, actualise et contrôle avant de réessayer.");
  state=store.load();cats=state.cats;data=state.data;groups=state.groups||[];await hydrate();render();
 }finally{busy=false;root.removeAttribute("aria-busy");}
}
function archiveEvents(){
 const d=archiveDialog();if(!d)return;
 d.addEventListener("cancel",ev=>{ev.preventDefault();if(!busy)archiveClose();});
 d.addEventListener("click",ev=>{ev.stopPropagation();if(busy||!gm||!isGM||!game.user.isGM)return;const b=ev.target.closest("[data-archive]");if(!b)return;const a=b.dataset.archive;if(a==="close")archiveClose();else if(a==="export")exportArchive();else if(a==="export-text")exportArchive(true);else if(a==="select-text")selectArchiveText();else if(a==="preview")void previewArchive();else if(a==="import")void commitArchive();});
 d.addEventListener("change",ev=>{ev.stopPropagation();if(busy)return;const t=ev.target;if(t.id==="cx-archive-mode"){$("cx-archive-catwrap").hidden=t.value!=="category";$("cx-archive-entrywrap").hidden=t.value!=="entries";$("cx-archive-home").disabled=t.value!=="all";}if(t.id==="cx-archive-file"||t.id==="cx-archive-verify"||t.id?.startsWith("cx-archive-in"))archiveInvalidate();if(["cx-archive-mode","cx-archive-cat","cx-archive-home","cx-archive-theme"].includes(t.id)||t.hasAttribute("data-archive-entry")){$("cx-archive-manual").hidden=true;$("cx-archive-text").value="";$("cx-archive-filename").value="";}});
 d.addEventListener("input",ev=>{ev.stopPropagation();if(ev.target.id==="cx-archive-search"){const q=ev.target.value.toLocaleLowerCase("fr");for(const row of d.querySelectorAll("[data-archive-entry-row]"))row.hidden=!row.textContent.toLocaleLowerCase("fr").includes(q);}});
 d.addEventListener("keydown",ev=>{if(ev.key==="Escape")ev.stopPropagation();});
}

// The personal notebook is available only to actual non-GM accounts, not the GM preview.
const playerAccount=()=>!isGM&&!game.user.isGM;
let playerSpace=false,playerTab="favorites",noteTarget=null;
const sharedNotes=createSharedNotes({
 documents:()=>listOf(game.journal),users:()=>listOf(game.users),current:()=>game.user,
 create:data=>JE.create(data),canCreate:()=>JE.canUserCreate?.(game.user)===true,
 folder:()=>listOf(game.folders).find(f=>f.type==="JournalEntry"&&f.getFlag?.(SCOPE,FOLDER_KEY)?.role===SHARED_NOTE_FOLDER)?.id,
 cleanHTML:cleanRich,plainHTML:plainRich
});
let shareDraft=null,shareWorking=false;
const shareDialog=()=>$("cx-shared-note-dialog");
const shareOpen=()=>!!shareDialog()?.open;
function shareAuthor(id){return game.users.get(id)?.name||"Compte supprimé";}
function sharedNoteCard(n){
 const name=n.mine?"Moi":shareAuthor(n.author);
 const status=n.status==="pending"?"Demande en attente du MJ":n.status==="error"?"Demande non confirmée — réessayer":"";
 return `<article class="cx-player-note-card"><div class="cx-player-note-head"><div><h3 class="cx-h2">${E(n.title)}</h3><small class="cx-muted">De ${E(name)} · ${n.updated!==null?E(new Date(n.updated).toLocaleString(language==="en"?"en-GB":"fr-FR")):"Date inconnue"}</small></div>${n.mine?btn("player-share-manage",tr("Gérer"),"pencil",'data-note-id="'+E(n.noteId)+'"'):""}</div><div class="cx-rich cx-player-note-content">${cleanRich(n.html)}</div>${status?`<p class="cx-pub-alert">${E(tr(status))}</p>`:""}${n.mine?uiTemplate`<small class="cx-muted">Destinataires : ${E(n.recipients.map(shareAuthor).join(", "))}</small>`:""}</article>`;
}
function renderGMReceived(){
 const rows=sharedNotes.list().filter(n=>!n.mine);
 $("brush-main").innerHTML=uiTemplate`<div class="cx-listhead"><h1 class="cx-h1">Notes reçues</h1></div><div class="cx-player-list">${rows.map(sharedNoteCard).join("")||uiMarkup('<p class="cx-prose">Aucune note ne t’a été adressée.</p>')}</div>`;
 $("brush-rail").innerHTML=uiMarkup('<div class="cx-railtitle">Notes des joueurs</div><p class="cx-muted">Seules les notes qui t’ont été explicitement adressées sont présentées ici. Les autres restent hors de cette vue.</p>');
}
function showGMReceived(){
 if(!isGM||!gm||busy)return;
 netRememberView();playerSpace=true;query="";sel=null;editor=null;markerDraft=null;group="";$("brush-search").value="";filter="all";$("brush-panel").hidden=true;render();
}
function openShareEditor(id){
 if(!playerAccount()||!playerNotebook||playerNoteOpen()||busy)return;
 const existing=sharedNotes.ownActive(id),local=playerNotebook.getNote(id),reusable=sharedNotes.list({includeInactive:true}).some(n=>n.mine&&n.noteId===id);
 const onlyWithdraw=!!(existing?.withdrawing&&!existing.active&&!local);
 const note=local|| (existing?{id:existing.noteId,title:existing.title,html:existing.html,created:existing.created}:null);
 if(!note)return;
 const d=shareDialog(),people=sharedNotes.availableRecipients().sort((a,b)=>a.name.localeCompare(b.name,"fr"));
 shareDraft={id,note,existing,onlyWithdraw};
 d.innerHTML=uiTemplate`<div class="cx-editorhead"><h2 class="cx-h2">${existing?tr("Gérer le partage"):tr("Partager une note")}</h2><button class="cx-action" data-share-note="close" type="button">Fermer</button></div>
 <h3 class="cx-h2">${E(note.title)}</h3><div class="cx-rich cx-share-preview">${cleanRich(note.html)||uiMarkup('<p class="cx-muted">Note vide</p>')}</div>
 <p class="cx-small">Seuls le titre et ce texte seront envoyés. Les associations aux fiches et les autres notes restent locales. Le MJ peut administrer les journaux du monde. Le module transmet automatiquement la demande au MJ connecté ; s’il est absent, elle reste en attente.</p>
 ${!local?uiMarkup('<p class="cx-small">Version déjà partagée : la note privée d’origine n’est pas présente sur cet appareil.</p>'):""}
 <div class="cx-player-actions"><button type="button" class="cx-action" data-share-note="gm">MJ uniquement</button><button type="button" class="cx-action" data-share-note="all">Tous les joueurs</button><button type="button" class="cx-action" data-share-note="none">Tout décocher</button></div>
 <fieldset class="cx-share-people"><legend>Choisir les destinataires</legend>${people.map(u=>`<label class="cx-player-check"><input type="checkbox" data-share-recipient value="${E(u.id)}" data-share-gm="${!!u.isGM}" ${existing?.recipients.includes(u.id)?"checked":""}><span>${E(u.name)}${u.isGM?" · MJ":""}</span></label>`).join("")||uiMarkup("<p>Aucun autre compte disponible.</p>")}</fieldset>
 ${!existing&&!reusable&&!sharedNotes.canCreate()?uiMarkup('<p class="cx-pub-alert">Ton rôle ne permet pas de créer des journaux. Le MJ doit autoriser cette action pour activer le partage. Tu peux conserver ta note privée.</p>'):""}
 <div class="cx-player-actions"><button type="button" class="cx-action cx-primary" data-share-note="publish" ${onlyWithdraw||!existing&&!reusable&&!sharedNotes.canCreate()?"disabled":""}>${existing?tr("Publier cette version"):tr("Partager cette version")}</button>${existing?uiMarkup('<button type="button" class="cx-action" data-share-note="revoke">Retirer le partage</button>'):""}</div><p class="cx-formerror" id="cx-share-status" role="status"></p>`;
 d.showModal();apply();refresh();
}
function closeShareEditor(){
 if(shareWorking)return;
 const d=shareDialog();if(d?.open){d.close();d.replaceChildren();}shareDraft=null;
}
function shareEvents(){
 const d=shareDialog();if(!d)return;
 d.addEventListener("cancel",ev=>{ev.preventDefault();closeShareEditor();});
 d.addEventListener("keydown",ev=>{if(ev.key==="Escape")ev.stopPropagation();});
 d.addEventListener("change",ev=>ev.stopPropagation());
 d.addEventListener("input",ev=>ev.stopPropagation());
 d.addEventListener("click",async ev=>{
  ev.stopPropagation();const b=ev.target.closest("[data-share-note]");if(!b||shareWorking||!shareDraft||!playerAccount())return;
  const action=b.dataset.shareNote;
  if(action==="close"){closeShareEditor();return;}
  if(["gm","all","none"].includes(action)){
   for(const box of d.querySelectorAll("[data-share-recipient]"))box.checked=action==="gm"?box.dataset.shareGm==="true":action==="all"?box.dataset.shareGm==="false":false;
   return;
  }
  if(!["publish","revoke"].includes(action)||action==="publish"&&shareDraft.onlyWithdraw)return;
  const selected=[...d.querySelectorAll("[data-share-recipient]:checked")].map(x=>x.value);
  const status=$("cx-share-status");
  if(action==="publish"&&!selected.length){status.textContent="Sélectionne au moins un destinataire. Pour garder la note privée, ferme ou retire le partage.";return;}
  if(action==="publish"&&!confirm("Envoyer le titre et le texte affichés aux destinataires cochés ?"))return;
  if(action==="revoke"&&!confirm("Retirer l’accès à tous les destinataires ? Ta note personnelle sera conservée."))return;
  shareWorking=true;d.setAttribute("aria-busy","true");for(const button of d.querySelectorAll("button,input"))button.disabled=true;
  let success=false;
  try{
   const outcome=action==="publish"?await sharedNotes.publish(shareDraft.note,selected):await sharedNotes.revoke(shareDraft.id);
   ui.notifications.info(outcome?.status==="pending"?tr("Demande enregistrée. En attente du MJ automatique."):action==="publish"?tr("Note partagée."):tr("Partage retiré."));success=true;
  }catch(err){status.textContent=err.message;console.warn("Codex : partage non confirmé",err);}
  finally{shareWorking=false;d.removeAttribute("aria-busy");for(const button of d.querySelectorAll("button,input"))button.disabled=!!(shareDraft?.onlyWithdraw&&button.dataset.shareNote==="publish");}
  if(success){closeShareEditor();render();}
 });
}
const playerNotebook=playerAccount()?createPlayerNotebook({
 key:notebookKey(game.world?.id,game.system?.id,game.user.id),
 storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},
 sanitizeHTML:cleanRich,toPlain:plainRich,makeId:()=>foundry.utils.randomID(),
 onStorageError:()=>ui.notifications.warn("Codex : le stockage personnel local est indisponible. Les notes et favoris ne seront pas conservés après fermeture.")
}):null;
function playerSync(){
 if(!playerAccount()||!playerNotebook)return;
 const rows=data.filter(visible).map(e=>playerSnapshot(e,titleOf(e),contractRaw(rawOf(e))?contractStatus(contractRaw(rawOf(e))):""));
 const result=playerNotebook.sync(rows);
 if(result.notify)ui.notifications.info("Codex : "+[result.added.length?result.added.length+" nouvelle(s) fiche(s)":"",result.updated.length?result.updated.length+" fiche(s) mise(s) à jour":""].filter(Boolean).join(" et ")+". Consulte ton carnet.");
}
function playerRows(tab){return playerNotebook&&playerAccount()?playerNotebook.list(tab).flatMap(r=>{const e=find(r.id);return visible(e)?[{...r,e}]:[];}):[];}
function playerBadge(e){
 if(!playerAccount()||!playerNotebook)return "";
 const kind=playerNotebook.unread(e.id);
 return (playerNotebook.isFavorite(e.id)?uiMarkup('<span class="cx-player-favmark" title="Dans mes favoris" aria-label="Dans mes favoris">')+I("star")+'</span>':"")+(kind?'<span class="cx-player-badge">'+(kind==="new"?tr("Nouveau"):tr("Mis à jour"))+'</span>':"");
}
function playerNav(){
 if(isGM&&gm)return uiTemplate`<div class="cx-player-nav"><button type="button" class="cx-navrow cursor-interaction" data-action="player-gm-received" aria-current="${playerSpace}"><span class="cx-icon">${I("notebook-pen")}</span><span>Notes reçues</span></button></div>`;
 if(!playerAccount()||!playerNotebook)return "";
 const n=playerRows("new").length;
 return uiTemplate`<div class="cx-player-nav"><button type="button" class="cx-navrow cursor-interaction" data-action="player-space" aria-current="${playerSpace}"><span class="cx-icon">${I("notebook-pen")}</span><span>Mon carnet${n?` <span class="cx-player-count" aria-label="${n} nouveautés">${n}</span>`:""}</span></button></div>`;
}
function showPlayerSpace(){
 if(!playerAccount()||!playerNotebook||playerNoteOpen())return;
 netRememberView();playerSpace=true;query="";sel=null;editor=null;markerDraft=null;group="";$("brush-search").value="";filter="all";$("brush-panel").hidden=true;$("brush-settings").setAttribute("aria-expanded","false");render();
}
function playerNoteLinks(note){
 const linked=note.links.map(find).filter(visible),missing=note.links.length-linked.length;
 return linked.map(e=>`<button type="button" class="cx-action cx-player-link" data-open="${E(e.id)}">${I("link")} ${E(titleOf(e))}</button>`).join("")+(missing?`<small class="cx-muted">${missing} lien(s) indisponible(s)</small>`:"");
}
function playerNoteCard(note,shared=false){
 const text=plainRich(note.html),date=note.created!==null?new Date(note.created).toLocaleDateString(language==="en"?"en-GB":"fr-FR"):tr("Date de création inconnue");
 return `<article class="cx-player-note-card"><div class="cx-player-note-head"><div><h3 class="cx-h2">${E(note.title)}</h3><small class="cx-muted">${E(date)}</small></div><div class="cx-player-actions">${btn("player-note-edit",tr("Modifier"),"pencil",'data-note-id="'+E(note.id)+'"')}${btn("player-share-manage",shared?tr("Gérer le partage"):tr("Partager"),"link",'data-note-id="'+E(note.id)+'"')}</div></div>${shared?uiMarkup('<small class="cx-muted">Une version de cette note est partagée ou une demande est en attente.</small>'):""}${text?`<div class="cx-rich cx-player-note-content">${cleanRich(note.html)}</div>`:""}<div class="cx-player-actions">${playerNoteLinks(note)}</div></article>`;
}
function renderPlayerSpace(){
 const tabs=[["favorites","Favoris","star"],["new","Nouveautés","sparkles"],["notes","Mes notes","notebook-pen"],["shared","Notes partagées","users"],["history","Récents","clock"]];
 const rows=playerRows(playerTab),empty={favorites:"Ajoute une fiche à tes favoris pour la retrouver ici.",new:"Aucune nouveauté non consultée.",notes:"Crée ta première note libre ou associe-la à une fiche.",shared:"Aucune note partagée ou reçue.",history:"Les fiches que tu consultes apparaîtront ici."};
 const shared=playerTab==="notes"||playerTab==="shared"?sharedNotes.list():[],mine=new Set(shared.filter(n=>n.mine).map(n=>n.noteId));
 const list=playerTab==="shared"?shared.map(sharedNoteCard).join(""):playerTab==="notes"?playerNotebook.listNotes().map(n=>playerNoteCard(n,mine.has(n.id))).join(""):rows.map(({e,id,at,kind})=>`<div class="cx-player-listitem">${band(e)}${playerTab==="history"?uiTemplate`<small class="cx-muted">Consultée le ${E(new Date(at).toLocaleString(language==="en"?"en-GB":"fr-FR"))}</small>`:""}<div class="cx-player-actions">${playerTab==="favorites"?btn("player-favorite",tr("Retirer des favoris"),"star",'data-player-id="'+E(id)+'"'):""}${playerTab==="new"?btn("player-read",tr("Marquer comme lu"),"check",'data-player-id="'+E(id)+'"'):""}</div></div>`).join("");
 $("brush-main").innerHTML=uiTemplate`<div class="cx-listhead"><h1 class="cx-h1">Mon carnet</h1>${playerTab==="notes"?btn("player-note-new",tr("Nouvelle note"),"plus"):""}</div><div class="cx-tabs cx-player-tabs">${tabs.map(([id,label,ico])=>`<button type="button" class="cx-tab" data-action="player-tab" data-player-tab="${id}" aria-pressed="${playerTab===id}">${I(ico)} ${E(tr(label))}${id==="new"&&playerRows("new").length?" ("+playerRows("new").length+")":""}</button>`).join("")}</div><div class="cx-player-list">${list||`<p class="cx-prose">${E(tr(empty[playerTab]))}</p>`}</div>`;
 $("brush-rail").innerHTML=uiTemplate`<div class="cx-railtitle">Mon espace personnel</div><p class="cx-muted">Tes favoris, notes personnelles et consultations restent sur cet appareil. Seules les versions explicitement partagées sont enregistrées dans le monde Foundry.</p><div class="cx-player-options"><label class="cx-player-check"><input type="checkbox" id="cx-player-notifications" ${playerNotebook.notifications()?"checked":""}> Notifications de nouveautés</label>${playerTab==="new"&&rows.length?btn("player-read-all",tr("Tout marquer comme lu"),"check"):""}${playerTab==="history"&&rows.length?btn("player-clear-history",tr("Effacer l’historique"),"trash-2"):""}</div>${playerNotebook.hasStorageError()?uiMarkup('<p class="cx-pub-alert">Stockage local indisponible. Les changements peuvent être perdus à la fermeture.</p>'):""}`;
}
function playerRail(e){
 if(!playerAccount()||!playerNotebook)return "";
 const notes=playerNotebook.listNotes(e.id),favorite=playerNotebook.isFavorite(e.id),kind=playerNotebook.unread(e.id);
 return uiTemplate`<section class="cx-player-personal"><div class="cx-relatedtitle">Mon carnet</div><div class="cx-player-actions">${btn("player-favorite",favorite?tr("Retirer des favoris"):tr("Ajouter aux favoris"),"star",'data-player-id="'+E(e.id)+'" aria-pressed="'+favorite+'"')}${btn("player-note-new",tr("Ajouter une note"),"pencil",'data-player-id="'+E(e.id)+'"')}${kind?btn("player-read",tr("Marquer comme lu"),"check",'data-player-id="'+E(e.id)+'"'):""}</div>${notes.map(n=>`<div class="cx-player-note-preview"><strong>${E(n.title)}</strong><p>${E(plainRich(n.html).slice(0,200))}${plainRich(n.html).length>200?"…":""}</p>${btn("player-note-edit",tr("Modifier"),"pencil",'data-note-id="'+E(n.id)+'"')}</div>`).join("")}<small class="cx-muted">Notes privées, enregistrées sur cet appareil.</small></section>`;
}
function playerNoteDialog(){return $("cx-player-note-dialog");}
function playerNoteOpen(){return !!playerNoteDialog()?.open||shareOpen();}
let noteInitial=null;
function noteDraft(){
 const d=playerNoteDialog(),edit=$("cx-player-note-value");
 if(!d||!edit)return null;
 return {id:noteTarget,title:$("cx-player-note-title").value,html:cleanRich(edit.innerHTML),links:[...d.querySelectorAll("[data-player-note-link]:checked")].map(x=>x.value),keepUnavailable:$("cx-player-note-keep")?.checked!==false};
}
function closePlayerNote(force=false){
 const d=playerNoteDialog();if(!d?.open)return;
 if(!force&&JSON.stringify(noteDraft())!==noteInitial&&!confirm(tr("Abandonner la modification de ta note ?")))return;
 d.close();d.replaceChildren();noteTarget=null;noteInitial=null;
}
function playerNoteCandidates(){
 if(!playerAccount()||!playerNotebook)return [];
 return data.filter(visible).sort((a,b)=>titleOf(a).localeCompare(titleOf(b),"fr"));
}
function newPlayerNote(entryId=null){
 if(entryId&&!visible(find(entryId)))return;
 openPlayerNoteEditor(null,entryId);
}
function showPlayerNote(id){
 if(!playerAccount()||!playerNotebook)return;
 const note=playerNotebook.getNote(id);if(note)openPlayerNoteEditor(note);
}
function openPlayerNoteEditor(note=null,entryId=null){
 if(!playerAccount()||!playerNotebook||playerNoteOpen())return;
 const d=playerNoteDialog();if(!d)return;
 const list=playerNoteCandidates(),links=note?.links|| (entryId?[entryId]:[]),visibleIds=new Set(list.map(e=>e.id)),missing=links.filter(id=>!visibleIds.has(id)).length;
 noteTarget=note?.id||null;
 const controls=richControls.filter(([cmd])=>["bold","italic","underline","justifyLeft","justifyCenter","justifyRight","justifyFull","insertUnorderedList","insertOrderedList","undo","redo","removeFormat"].includes(cmd));
 d.innerHTML=uiTemplate`<div class="cx-editorhead"><h2 class="cx-h2">${note?tr("Modifier ma note"):tr("Nouvelle note personnelle")}</h2><button class="cx-action" data-player-note="cancel" type="button">Fermer</button></div><p class="cx-small">Note personnelle. Les fiches associées sont facultatives. Si une version a été partagée, elle ne change pas automatiquement : utilise Gérer le partage.</p>
 <label for="cx-player-note-title">Titre</label><input id="cx-player-note-title" type="text" maxlength="160" placeholder="Titre de la note" value="${E(note?.title||"")}">
 <fieldset class="cx-rich-field"><legend>Texte</legend><div class="cx-rich-tools" role="toolbar" aria-label="Mise en forme">${controls.map(([cmd,txt,tip])=>`<button type="button" class="cx-rich-button" data-player-rich-cmd="${cmd}" title="${E(tr(tip))}" aria-label="${E(tr(tip))}">${E(tr(txt))}</button>`).join("")}</div><div id="cx-player-note-value" class="cx-rich cx-rich-edit" role="textbox" aria-multiline="true" aria-label="Texte de la note" contenteditable="true" spellcheck="true">${cleanRich(note?.html||"")}</div></fieldset>
 <details class="cx-player-note-links" ${links.length?"open":""}><summary>Associer des fiches (facultatif)</summary>${list.length?uiTemplate`<label for="cx-player-note-search">Rechercher</label><input id="cx-player-note-search" type="search" placeholder="Nom de la fiche"><div class="cx-player-note-choices">${list.map(e=>`<label class="cx-player-check" data-player-note-row><input type="checkbox" data-player-note-link value="${E(e.id)}" ${links.includes(e.id)?"checked":""}><span>${E(titleOf(e))} · ${E(catName(e.cat))}</span></label>`).join("")}</div>`:uiMarkup('<p class="cx-small">Aucune fiche accessible. Tu peux enregistrer une note libre.</p>')}${missing?`<label class="cx-player-check"><input type="checkbox" id="cx-player-note-keep" checked> Conserver ${missing} lien(s) indisponible(s)</label>`:""}</details>
 <div class="cx-player-actions"><button type="button" class="cx-action cx-primary" data-player-note="save">${I("save")} Enregistrer</button>${note?uiMarkup('<button type="button" class="cx-action" data-player-note="delete">Supprimer ma note</button>'):""}</div><p class="cx-formerror" role="status" id="cx-player-note-status"></p>`;
 d.showModal();apply();refresh();noteInitial=JSON.stringify(noteDraft());$("cx-player-note-title").focus();
}
function playerNoteFormat(control){
 const edit=$("cx-player-note-value");if(!edit)return;
 const cmd=control.dataset.playerRichCmd;
 if(!richControls.some(([key])=>key===cmd))return;
 const selection=document.getSelection(),range=ranges.get(edit);edit.focus();
 if(range&&edit.contains(range.commonAncestorContainer)){selection.removeAllRanges();selection.addRange(range);}
 try{document.execCommand(cmd,false,null);rememberRange(edit);}
 catch(err){$("cx-player-note-status").textContent="Mise en forme indisponible : "+err.message;}
}
function playerNoteEvents(){
 const d=playerNoteDialog();if(!d)return;
 d.addEventListener("cancel",ev=>{ev.preventDefault();closePlayerNote();});
 d.addEventListener("keydown",ev=>{if(ev.key==="Escape")ev.stopPropagation();});
 d.addEventListener("mousedown",ev=>{if(ev.target.closest("[data-player-rich-cmd]")){const edit=$("cx-player-note-value");if(edit)rememberRange(edit);ev.preventDefault();}});
 for(const name of ["keyup","mouseup"])d.addEventListener(name,ev=>{const edit=$("cx-player-note-value");if(edit&&edit.contains(ev.target))rememberRange(edit);});
 d.addEventListener("input",ev=>{
  ev.stopPropagation();const edit=$("cx-player-note-value");if(edit&&edit.contains(ev.target))rememberRange(edit);
  if(ev.target.id==="cx-player-note-search"){const q=ev.target.value.toLocaleLowerCase("fr");for(const row of d.querySelectorAll("[data-player-note-row]"))row.hidden=!row.textContent.toLocaleLowerCase("fr").includes(q);}
 });
 d.addEventListener("change",ev=>ev.stopPropagation());
 // Do not insert raw clipboard HTML or dragged external content in the live editor.
 d.addEventListener("paste",ev=>{
  const edit=$("cx-player-note-value");if(!edit?.contains(ev.target))return;ev.preventDefault();
  const text=ev.clipboardData?.getData("text/plain")||"";
  try{if(document.execCommand("insertText",false,text)){rememberRange(edit);return;}}catch{}
  const selection=document.getSelection();
  if(selection?.rangeCount&&edit.contains(selection.getRangeAt(0).commonAncestorContainer)){const range=selection.getRangeAt(0);range.deleteContents();const node=document.createTextNode(text);range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);rememberRange(edit);}
 });
 d.addEventListener("drop",ev=>{if($("cx-player-note-value")?.contains(ev.target))ev.preventDefault();});
 d.addEventListener("click",ev=>{
  ev.stopPropagation();if(!playerAccount()||!playerNotebook)return;
  const format=ev.target.closest("[data-player-rich-cmd]");if(format){playerNoteFormat(format);return;}
  const b=ev.target.closest("[data-player-note]");if(!b)return;
  const action=b.dataset.playerNote;if(action==="cancel"){closePlayerNote();return;}
  if(action==="delete"&&sharedNotes.ownActive(noteTarget)){$("cx-player-note-status").textContent="Retire d’abord le partage depuis Mes notes ou Notes partagées.";return;}
  if(action==="delete"&&!confirm("Supprimer définitivement ta note personnelle ?"))return;
  if(!["save","delete"].includes(action))return;
  const draft=noteDraft();
  if(action==="save"&&!draft)return;
  if(action==="save"&&!draft.links.every(id=>visible(find(id)))){$("cx-player-note-status").textContent="Une fiche sélectionnée n’est plus accessible.";return;}
  const result=action==="delete"?playerNotebook.deleteNote(noteTarget):playerNotebook.writeNote(draft);
  if(!result.ok){$("cx-player-note-status").textContent=result.error||tr("Note non enregistrée.");return;}
  if(!result.saved)ui.notifications.warn("Note modifiée pour cette session seulement : le stockage local est indisponible.");
  closePlayerNote(true);render();
 });
}
function playerAction(action,b){
 if(action==="player-gm-received"){showGMReceived();return;}
 if(!playerAccount()||!playerNotebook)return;
 if(action==="player-space"){showPlayerSpace();return;}
 if(action==="player-note-new"){newPlayerNote(b.dataset.playerId||null);return;}
 if(action==="player-note-edit"){showPlayerNote(b.dataset.noteId);return;}
 if(action==="player-share-manage"){openShareEditor(b.dataset.noteId);return;}
 if(action==="player-tab"){
  if(["favorites","new","notes","shared","history"].includes(b.dataset.playerTab)){playerTab=b.dataset.playerTab;render();}return;
 }
 if(action==="player-read-all"){playerNotebook.markAll();render();return;}
 if(action==="player-clear-history"){if(confirm("Effacer ton historique local ? Tes notes et favoris seront conservés.")){playerNotebook.clearHistory();render();}return;}
 const id=b.dataset.playerId||sel,e=find(id);if(!visible(e))return;
 if(action==="player-favorite"){if(!playerNotebook.favorite(id))ui.notifications.warn("Favoris : limite atteinte ou fiche indisponible.");render();}
 if(action==="player-read"){playerNotebook.markRead(id);render();}
}

function syncSnapshotPreview(){
 if(!isGM||gm)return;
 const published=new Map(docs().filter(d=>record(d).kind==="publicEntry"&&players().length>0&&players().every(u=>checkedRead(d,u))).map(d=>[record(d).id,record(d).payload]));
 data=state.data.flatMap(e=>snapshotMode(e)?(e.hidden||e.detached||!published.get(e.id)?.snapshotPublished?[]:[clone(published.get(e.id))]):[e]);
}
function render(){
 syncSnapshotPreview();
 if(!playerAccount()&&!(isGM&&gm))playerSpace=false;
 if(!gm&&bulkIsOpen())bulkClose();if(!gm&&archiveIsOpen())archiveClose();if($("cx-bulk-open"))$("cx-bulk-open").hidden=!gm;if($("cx-archive-open"))$("cx-archive-open").hidden=!gm;
 if(netWire)netWireClear();
 indexPublications();
 if(group&&(!groupPath(groups,cat,group)||(!gm&&!groupAllowed(groups,cat,group))))group="";
 const e=find(sel);
 const viewKey=JSON.stringify([gm,cat,group,sel,playerSpace,editor?.kind||'']);
 if(lastViewKey!==null&&lastViewKey!==viewKey&&immersion.transitions&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&$('brush-main').animate){
  pageMotion?.cancel();pageMotion=$('brush-main').animate([{opacity:.94},{opacity:1}],{duration:160,easing:'ease-out'});
 }
 lastViewKey=viewKey;
 const homePage=!playerSpace&&!editor&&cat==='home'&&!query&&!e;root.dataset.home=String(homePage);$('brush-rail').hidden=homePage;applyLayout();
 if($('cx-save-theme'))$('cx-save-theme').hidden=!gm;if($('cx-resync'))$('cx-resync').hidden=!gm;$('brush-mj').setAttribute('aria-pressed',String(gm));$('brush-pj').setAttribute('aria-pressed',String(!gm));$('brush-role').textContent=gm?tr('Maître de jeu'):isGM?tr('Aperçu joueur'):tr('Joueur');
 $('brush-nav').innerHTML=cats.filter(c=>catVisible(c[0])).map(c=>`<button class="cx-navrow cursor-interaction" data-cat="${E(c[0])}" aria-current="${!playerSpace&&c[0]===cat&&!query}"><span class="cx-icon">${I(c[2])}</span><span>${E(catLabel(c))}${gm&&c[3]?tr(' · MJ'):''}</span></button>`).join('')+(gm?`<div class="cx-nav-add">${btn('category',tr('Catégorie'),'plus')}</div>`:'')+playerNav();
 if(playerSpace&&(playerAccount()||isGM&&gm)){if(playerAccount())renderPlayerSpace();else renderGMReceived();apply();refresh();return;}
 if(editor&&(gm||editor.kind==='share')){renderEditor();apply();refresh();return}
 if(homePage){renderHome();apply();refresh();return}
 if(cat==='networks'&&!query&&!e&&!group){netRender();apply();refresh();return;}
 if(cat==='history'&&historyTab==='timeline'&&!query&&!e&&!group){renderTimeline();apply();refresh();return}
 if(e&&visible(e)&&!query){
 $('brush-main').innerHTML=`<div class="cx-detailbar"><button class="cx-back" ${chosenGroup(e.cat,e.group)?'data-group="'+E(e.group)+'"':'data-cat="'+E(e.cat)+'"'}>${I('arrow-left')} ${E(e.group?groupLabel(groups.find(g=>g.id===e.group)||{cat:e.cat,id:e.group}):catName(e.cat))}</button>${gm&&!e.sharedNative?btn('edit',tr('Modifier'),'pencil')+btn('new',tr('Fiche'),'plus')+(cropImage(e)?btn('crop-edit',tr('Recadrer l’image'),'image'):''):''}${gm&&e.source?btn('open-native',tr(nativeAction(e.source)),'book-open'):''}${gm&&e.source&&!e.sharedNative?btn('detach-source',tr('Dissocier'),'unlink'):''}</div><div class="cx-hero ${mapEntry(e)?'cx-maphero':''}"><div><div class="cx-kicker">${e.cat==='quests'?tr('Quête '):''}${E(e.cat==='quests'?tr(e.type):e.type)}${e.source?' · '+E(tr(nativeTypes[sourceType(e.source)]?.one||'Document')):''}${gm&&e.hidden?tr(' · MJ uniquement'):''}</div><h1 class="cx-h1">${E(titleOf(e))}</h1><p class="cx-muted">${E(e.sub)}</p></div>${mapEntry(e)||contractRaw(rawOf(e))&&!safeArt(e.art)?'':entryArt(e)}</div>${mapEntry(e)?mapView(e):''}${presentationHTML(e,rawOf(e),gm,displayJournalStyle(e))}${discoveryPanel(e)}${gm&&(e.objectives||e.secret)?`<section class="cx-private"><h3 class="cx-kicker">${I('lock-keyhole')} Préparation du MJ</h3>${e.objectives?.map((x,i)=>`<label><input type="checkbox" data-objective="${i}" ${e.done?.[i]?'checked':''}>${E(x)}</label>`).join('')||''}${e.cat==='quests'?uiMarkup('<p><strong>Récompense prévue :</strong> ')+E(e.reward||'Non définie')+'</p>':''}${e.secret?uiMarkup('<div class="cx-rich"><strong>Notes privées :</strong>')+richOf(e,'secret')+'</div>':''}</section>`:''}`;
 if(displayJournalStyle(e)==='native')mountOriginalJournal($('cx-native-isolated'),nativeContent(rawOf(e),gm,'native'),nativeContent(rawOf(e),gm,'codex'));
 const relations=e.rel.map(([id,label,hidden],i)=>({e:find(id),label,hidden,i})).filter(x=>visible(x.e)&&(gm||!x.hidden));
 $('brush-rail').innerHTML=uiTemplate`<div class="cx-railtitle">Fiche de référence</div>${contractRaw(rawOf(e))?uiTemplate`<div class="cx-prop"><span class="cx-proplabel">Statut du contrat</span><strong>${E(tr(contractStatus(contractRaw(rawOf(e)))))}</strong>${gm?uiMarkup('<small>Géré dans le Registre des Contrats</small>'):''}</div>`:''}${e.facts.map(([k,v])=>`<div class="cx-prop"><span class="cx-proplabel">${E(k)}</span><strong>${E(v)}</strong></div>`).join('')}${nativeFieldDisplay(e,rawOf(e),gm).rail.map(f=>`<div class="cx-prop"><span class="cx-proplabel">${E(f.label)}${gm&&f.private?tr(' · MJ'):''}</span><strong>${E(f.plain)}</strong></div>`).join('')}${skillPanel(e)}${discoveryPanel(e,"rail")}${publicationPanel(e)}${playerRail(e)}<div class="cx-relatedtitle">Entrées liées</div>${relations.map(({e:r,label,hidden,i})=>`<div class="cx-linkitem"><button class="cx-related" data-open="${E(r.id)}">${entryArt(r,'cx-relationart')}<span class="cx-relcopy"><strong>${E(titleOf(r))}</strong><small>${E(label)}${gm&&hidden?tr(' · MJ'):''}</small></span></button>${gm?`<div class="cx-linkactions">${btn('togglelink',hidden?tr('Publier'):tr('Privé'),hidden?'eye':'lock-keyhole','data-index="'+i+'"')}${btn('removelink',tr('Retirer'),'unlink','data-index="'+i+'"')}</div>`:''}</div>`).join('')||uiMarkup('<p class="cx-muted">Aucune relation visible.</p>')}${gm&&!e.sharedNative?btn('link',tr('Ajouter un lien'),'link'):''}${mapEntry(e)?markerRail(e):''}${mapBacklinks(e)}${timelineBacklinks(e)}${netBacklinks(e)}`;
 if(mapEntry(e)&&markerDraft&&gm)$('brush-rail').innerHTML=renderMarkerEditor(e);
 }else{
 const allowedEntries=data.filter(visible),levelEntries=query?[]:allowedEntries.filter(x=>entryAtLevel(groups,x,cat,group,gm)),searchTerm=query.toLocaleLowerCase("fr"),searchAccounts=query?players():[];
 const list=query?allowedEntries.filter(x=>`${titleOf(x)} ${x.sub} ${x.text} ${discoverySearch(x,gm)} ${readableSkills(x,rawOf(x),gm,game.user,searchAccounts).filter(r=>!r.missing).map(r=>r.name).join(" ")}`.toLocaleLowerCase("fr").includes(searchTerm)):levelEntries.filter(x=>filter==='all'||x.type===filter);
 if(sortOrder==='alpha')list.sort((a,b)=>titleOf(a).localeCompare(titleOf(b),'fr'));
 if(sortOrder==='manual')list.sort((a,b)=>(Number.isFinite(a.rank)?a.rank:Infinity)-(Number.isFinite(b.rank)?b.rank:Infinity)||titleOf(a).localeCompare(titleOf(b),'fr'));
 $('brush-main').innerHTML=uiTemplate`<div class="cx-kicker">Bibliothèque</div><div class="cx-listhead"><h1 class="cx-h1">${query?tr('Recherche'):E(group?groups.find(g=>g.id===group)?.name||catName(cat):catName(cat))}</h1>${gm?'<div class="cx-listactions">'+btn('new',tr('Fiche'),'plus')+btn('sources',tr('Associer'),'link')+(cat!=='home'&&!query?btn('editcat',tr('Catégorie'),'pencil'):'')+'</div>':''}${(!isGM||gm)&&cat==='notes'&&!query?btn('share',tr('Partager mes journaux'),'book-open'):''}</div>${cat==='history'&&!query&&!group?historyTabs():''}${groupNavigation()}<div class="cx-tree-sort"><label>Trier <select id="cx-group-sort"><option value="original" ${sortOrder==="original"?"selected":""}>Ordre actuel</option><option value="alpha" ${sortOrder==="alpha"?"selected":""}>Alphabétique</option><option value="manual" ${sortOrder==="manual"?"selected":""}>Ordre manuel</option></select></label></div>${cat==='quests'&&!query?`<div class="cx-tabs">${[['all','Général'],['Principale','Principales'],['Annexe','Annexes']].map(([id,label])=>`<button class="cx-tab" data-filter="${id}" aria-pressed="${filter===id}">${tr(label)}</button>`).join('')}</div>`:''}${cat==='places'&&!query?`<div class="cx-tabs">${[['all','Tous'],...Array.from(new Set(levelEntries.map(x=>x.type))).map(x=>[x,x])].map(([id,label])=>`<button class="cx-tab" data-filter="${E(id)}" aria-pressed="${filter===id}">${E(label)}</button>`).join('')}</div>`:''}<div style="margin-top:14px">${list.map(band).join('')||'<p class="cx-prose">'+(query?tr('Aucune fiche trouvée.'):tr('Aucune fiche à ce niveau.'))+'</p>'}</div>`;
 const first=list[0];$('brush-rail').innerHTML=first?uiTemplate`<div class="cx-railtitle">Aperçu</div>${entryArt(first)}<h2 class="cx-h2">${E(titleOf(first))}</h2><p class="cx-muted">${E(first.sub)}</p><button class="cx-related" data-open="${E(first.id)}">Ouvrir la fiche ${I('chevron-right')}</button>`:uiMarkup('<div class="cx-railtitle">Bibliothèque</div><p class="cx-muted">Aucune fiche à afficher.</p>');
 }
 apply();refresh();
}
$('brush-swatch').innerHTML=uiTemplate`${A(data.find(e=>safeArt(e.art))?.art,'cx-fiche')}<span>Fiche</span>${A(data.find(e=>safeArt(e.art))?.art,'cx-slide')}<span>Diapo.</span>`;
function confirmLeaveDraft(){return (!editor||editor.kind==="share")&&!markerDraft||confirm(tr("Abandonner la modification en cours ?"));}
let searchTimer=null;
function scheduleSearch(value){
 clearTimeout(searchTimer);
 searchTimer=setTimeout(()=>{searchTimer=null;if(root.isConnected&&!busy&&query===value&&!editor&&!markerDraft)render();},140);
}
root.addEventListener('click',ev=>{
 if(busy)return;
 const b=ev.target.closest('button');
 if(!b){const canvas=ev.target.closest('#cx-mapcanvas');if(canvas&&gm&&markerDraft){const box=canvas.getBoundingClientRect();moveDraft((ev.clientX-box.left)/box.width*100,(ev.clientY-box.top)/box.height*100)}return}
 if(b.id==='brush-profiles'){openThemeProfiles();return;}
 if(b.id==='brush-layout-nav'){changeLayoutPanel('nav');return;}
 if(b.id==='brush-layout-rail'){changeLayoutPanel('rail');return;}
 if(b.dataset.action==='layout-close-rail'){changeLayoutPanel('rail',{focus:true});return;}
 if(b.id==='brush-layout-exit'){chooseLayout('classic');$('brush-settings').focus();return;}
 if((b.dataset.cat||b.dataset.group||b.dataset.open||b.dataset.filter||["brush-mj","brush-pj"].includes(b.id)||["player-space","player-gm-received"].includes(b.dataset.action))&&!confirmLeaveDraft())return;
 if(b.dataset.action?.startsWith('player-')){playerAction(b.dataset.action,b);return;}
 if(b.dataset.richCmd){richCommand(b,b.dataset.richCmd);return}
 if(b.dataset.action?.startsWith('net-')){void netAction(b.dataset.action,b.dataset.netId,b.dataset.netExtra);return;}
 if(b.dataset.action?.startsWith('tl-')){void timelineAction(b.dataset.action,b.dataset.tlId,b.dataset.tlParent);return;}
 if(b.dataset.action==='crop-edit'&&gm){setupCrop(find(sel));return}
 if(editor?.kind==='crop'&&b.dataset.action?.startsWith('crop-')){cropAction(b);return;}
 if(b.dataset.action==='share'){setupShare();return}
 if(b.dataset.action==='share-toggle'){void toggleShare(b.dataset.docid);return}
 if(b.dataset.action==='open-native'){void openNative(find(sel));return}
 if(gm&&b.dataset.action==='native-import'){void setupNativeImport(find(sel));return;}
 if(gm&&['native-import-commit','native-import-open','native-import-link'].includes(b.dataset.action)){void nativeImportAction(b.dataset.action);return;}
 if(b.dataset.action==='journal-local-style'){
  const e=find(sel);if(e&&visible(e)&&e.source&&sourceType(e.source)==="JournalEntry"){
   journalLocalModes.set(e.id,displayJournalStyle(e)==="native"?"codex":"native");render();
  }return;
 }
 if(b.dataset.action==='cancel'&&editor?.kind==='share'){editor=null;render();return}
 if(gm&&b.dataset.action==='skills-edit'){setupSkillEditor(find(sel));return}
 if(gm&&b.dataset.action==='skills-save'&&editor?.kind==='skills'){
  const form=$("cx-editor-form");if(form&&saveSkillSelection(form))void persist();return;
 }
 if(gm&&b.dataset.action==='skill-toggle'){void toggleSkill(find(sel),b.dataset.skill);return}
 if(gm&&b.dataset.action?.startsWith('discovery-')){void discoveryAction(b.dataset.action,find(sel),b.dataset.discovery,b.dataset.place);return}
 if(gm&&b.dataset.action==='sources'){setupSources();return}
 if(gm&&isGM&&b.dataset.action==='create-existing'&&editor?.kind==='new'){
  if(confirm("Ouvrir l’association d’un document existant ? Le brouillon éventuel de cette fiche ne sera pas conservé."))setupSources({category:editor.category,group:$("cx-group-select")?.value||""});
  return;
 }
 if(gm&&b.dataset.action==='group-new'){void editGroup();return}
 if(gm&&b.dataset.action==='group-edit'){void editGroup(groups.find(x=>x.id===group));return}
 if(gm&&b.dataset.action==='group-delete'){void deleteGroup();return}
 if(gm&&b.dataset.action==="snapshot-edit"){void setupSnapshot(find(sel));return;}
 if(gm&&b.dataset.action==="snapshot-native"){void restoreNativePublication(find(sel));return;}
 if(gm&&b.dataset.action==='replace-source'){setupReplacement(find(sel));return}
 if(gm&&b.dataset.action==='detach-source'){void detachSource(find(sel));return}
 if(gm&&editor?.kind==='source'&&['source-all','source-none','source-pages'].includes(b.dataset.action)){
  if(b.dataset.action==='source-pages')void expandSourcePages(Number(b.dataset.row));
  else {rememberChoices();const q=String($("cx-source-filter")?.value||"").toLowerCase();for(const r of nativeRows){if(b.dataset.action==='source-none')r.checked=false;else if(r.parent===undefined&&sourceRowMatch(r,q))r.checked=true;}renderSourceRows();}
  return;
 }
 if(b.dataset.mapTarget){if(gm&&markerDraft){const canvas=b.closest('#cx-mapcanvas');if(canvas){const box=canvas.getBoundingClientRect();moveDraft((ev.clientX-box.left)/box.width*100,(ev.clientY-box.top)/box.height*100)}}else{const e=find(sel);if(mapEntry(e)&&mapPins(e).some(p=>p.target===b.dataset.mapTarget))open(b.dataset.mapTarget)}return}
 if(b.dataset.group)browseGroup(b.dataset.group);else if(b.dataset.open)open(b.dataset.open);else if(b.dataset.cat)browse(b.dataset.cat);else if(b.dataset.filter){filter=b.dataset.filter;sel=null;editor=null;render()}
 else if(b.id==='brush-settings'||b.id==='brush-close'){$('brush-panel').hidden=b.id==='brush-close'||!$('brush-panel').hidden;$('brush-settings').setAttribute('aria-expanded',String(!$('brush-panel').hidden))}
 else if(b.id==='brush-mj'||b.id==='brush-pj'){gm=isGM&&b.id==='brush-mj';data=state.data;syncSnapshotPreview();markerDraft=null;editor=null;if(!catVisible(cat))cat='home';if(sel&&!visible(find(sel)))sel=null;render()}
 else if(b.id==='cx-archive-open'){archiveOpen();return;}else if(b.id==='cx-bulk-open'){bulkOpen();return;}else if(b.id==='cx-refresh'){void reload()}else if(b.id==='cx-save-theme'&&gm){state.prefs={...state.prefs,...appearance()};void persist()}else if(b.id==='cx-resync'&&gm){void persist()}else if(b.id==='brush-reset'){immersion=normalizeImmersion();styleOverrides=normalizeStyleOverrides();syncImmersionControls();font=titleFont='Georgia';navFont='Arial';size=17;frame=slide='brush';$('brush-font').value=font;$('brush-title-font').value=titleFont;$('brush-nav-font').value=navFont;$('brush-size').value=size;$('brush-frame').value=frame;$('brush-slide').value=slide;setTheme(theme);savePersonal()}
 else if(gm&&b.dataset.action){
  const a=b.dataset.action,e=find(sel);if(a==='pickart'){pickArt();return}if(a==='home-edit'){setupEditor('home');return}if(a==='home-clear-art'&&editor?.kind==='home'){draftArt=null;$('cx-art-path').value='';refreshDraft();return}if(a==='map-add'&&mapEntry(e))markerEditor(e);else if(a==='map-edit'&&mapEntry(e)){const p=e.pins?.find(p=>p.id===b.dataset.pinid);if(p)markerEditor(e,p)}else if(a==='map-remove'&&mapEntry(e)){e.pins=(e.pins||[]).filter(p=>p.id!==b.dataset.pinid);markerDraft=null;render();void persist()}else if(a==='map-cancel'){markerDraft=null;render()}else if(a==='category')setupEditor('category');else if(a==='editcat')setupEditor('category',cat);else if(a==='new')setupEditor('new');else if(a==='edit'&&e)setupEditor('edit',e.id);else if(a==='link'&&e)setupEditor('link',e.id);else if(a==='cancel')cancelEditor();else if(a==='publish'&&e){e.hidden=!e.hidden;render();void persist()}else if(a==='togglelink'&&e&&e.rel[Number(b.dataset.index)]){const r=e.rel[Number(b.dataset.index)];r[2]=!r[2];render();void persist()}else if(a==='removelink'&&e&&e.rel[Number(b.dataset.index)]){e.rel.splice(Number(b.dataset.index),1);render();void persist()}
 }
});
root.addEventListener('pointerdown',cropPointerDown);
root.addEventListener('pointermove',cropPointerMove);
root.addEventListener('pointerup',cropPointerEnd);
root.addEventListener('pointercancel',cropPointerEnd);
root.addEventListener('lostpointercapture',cropPointerEnd);
root.addEventListener('wheel',cropWheel,{passive:false});
root.addEventListener('pointerdown',netPointerDown);
root.addEventListener('pointermove',netPointerMove);
root.addEventListener('pointerup',ev=>netPointerEnd(ev));
root.addEventListener('pointercancel',ev=>netPointerEnd(ev,true));
root.addEventListener('lostpointercapture',ev=>{if(netWire?.pointer===ev.pointerId)netWireClear();});
root.addEventListener('scroll',ev=>{if(ev.target.id==='cx-net-viewport')netRememberView();},true);
root.addEventListener("pointerdown",ev=>{
 const edit=ev.target.closest(".cx-rich-field")?.querySelector(".cx-rich-edit");
 if(edit)rememberRange(edit);
 if(ev.target.closest("[data-rich-cmd]"))ev.preventDefault();
});
root.addEventListener("keyup",ev=>{const edit=ev.target.closest(".cx-rich-edit");if(edit)rememberRange(edit);});
root.addEventListener("mouseup",ev=>{const edit=ev.target.closest(".cx-rich-edit");if(edit)rememberRange(edit);});
root.addEventListener("paste",ev=>{
 const edit=ev.target.closest(".cx-rich-edit");if(!edit)return;ev.preventDefault();
 document.execCommand("insertText",false,ev.clipboardData?.getData("text/plain")||"");rememberRange(edit);
});
root.addEventListener("drop",ev=>{if(ev.target.closest(".cx-rich-edit"))ev.preventDefault();});
root.addEventListener('submit',ev=>{if(ev.target.id==='cx-native-import-form'){ev.preventDefault();return;}if(ev.target.id==='cx-source-form'){ev.preventDefault();void saveSources(ev.target);return}if(ev.target.id==='cx-editor-form'){ev.preventDefault();if(!busy){if(editor?.kind==='new'&&$('cx-create-mode')?.value==='native')void saveNewNative(ev.target);else if(saveEditor(ev.target))void persist()}}else if(ev.target.id==='cx-marker-form'){ev.preventDefault();if(!busy&&saveMarker(ev.target))void persist()}});
root.addEventListener('input',ev=>{const t=ev.target;if(editor?.kind==='crop'&&t.dataset.cropValue){cropInput(t);return;}if(busy){if(t.id==='brush-search')t.value=query;return;}if(t.id==='cx-net-filter'){const q=t.value.trim().toLocaleLowerCase('fr');root.querySelectorAll('.cx-net-candidate').forEach(n=>n.hidden=!n.textContent.toLocaleLowerCase('fr').includes(q));return}if(t.id==='cx-tl-link-filter'){const q=t.value.trim().toLocaleLowerCase('fr');root.querySelectorAll('.cx-tl-candidate').forEach(n=>n.hidden=!n.textContent.toLocaleLowerCase('fr').includes(q));return}if(t.id==='cx-skill-filter'){const q=t.value.trim().toLocaleLowerCase('fr');root.querySelectorAll('.cx-skill-choice').forEach(n=>n.hidden=!n.dataset.skillName.includes(q));return}if(editor?.kind==='home'){if(t.id==='cx-home-filter'){const q=t.value.trim().toLocaleLowerCase('fr');root.querySelectorAll('.cx-home-entry').forEach(n=>n.hidden=!n.textContent.toLocaleLowerCase('fr').includes(q));return}if(['homeuniverse','homecampaign','homesubtitle','artpath'].includes(t.name))updateHomePreview()}if(t.id==='cx-source-filter'){rememberChoices();renderSourceRows();return}if(markerDraft&&(t.id==='cx-map-x'||t.id==='cx-map-y')){const x=$('cx-map-x'),y=$('cx-map-y');markerDraft.x=clamp(x.value);markerDraft.y=clamp(y.value);const pin=$('cx-draft-pin');if(pin){pin.style.left=markerDraft.x+'%';pin.style.top=markerDraft.y+'%'}}else if(t.id==='brush-material'){immersion=normalizeImmersion({...immersion,materialStrength:Number(t.value)});apply()}else if(t.id==='brush-bg'){bg=t.value;apply()}else if(t.id==='brush-fg'){fg=t.value;apply()}else if(t.id==='brush-navbg'){navbg=t.value;apply()}else if(t.id==='brush-topbg'){topbg=t.value;apply()}else if(t.id==='brush-footerbg'){footerbg=t.value;apply()}else if(t.id==='brush-highlight'){highlight=t.value;apply()}else if(t.id==='brush-size'){size=Number(t.value);apply()}else if(t.id==='brush-search'){if(!confirmLeaveDraft()){t.value=query;return}netRememberView();playerSpace=false;query=t.value.trim();sel=null;editor=null;markerDraft=null;scheduleSearch(query)}});
root.addEventListener('change',ev=>{
 const t=ev.target;if(busy)return;
 if(t.id==="cx-player-notifications"&&playerAccount()&&playerNotebook){playerNotebook.setNotifications(t.checked);return;}
 if(editor?.kind==="new"&&["cx-create-mode","cx-create-type"].includes(t.id)){refreshNativeCreation();return;}
 if(t.name==="source-choice"&&editor?.kind==="source"){rememberChoices();return;}if(t.id==="cx-net-select"){netShow(t.value);return}if(t.id==="cx-tl-select"){showTimeline(t.value);return}
 if(editor?.kind==="tl-event"&&t.name==="tlkind"){$("cx-tl-date").hidden=t.value==="unknown";$("cx-tl-end").hidden=t.value!=="period";return}
 if(editor?.kind==="skills"&&t.matches('.cx-skill-choice input[type="checkbox"]')){
 const row=t.closest(".cx-skill-choice"),id=row.dataset.skillId;
 const input=key=>row.querySelector('input[name="skill-'+key+'-'+id+'"]');
 const add=input("add"),reveal=input("reveal"),value=input("value");
 if(t===add&&!add.checked){if(reveal)reveal.checked=false;if(value)value.checked=false;}
 else if(t.checked&&add)add.checked=true;
 updateSkillCount();return;
 }if(t.id==='cx-group-sort'){sortOrder=t.value;render();return}if(editor?.kind==='home'&&['homeprimary','homeworldvisible','homecampaignvisible','homefeatured','homeexplore'].includes(t.name))updateHomePreview();if(t.dataset.richChoice){if(t.value)richCommand(t,t.dataset.richChoice,t.value);if(t.tagName==='SELECT')t.value='';return}if(t.id==='cx-source-pack'&&gm&&editor?.kind==='source'){editor.pack=t.value;void loadSourceRows(t.value);return}if(t.id==='brush-layout-mode'){chooseLayout(t.value);return;}else if(t.id==='brush-material-kind'){styleOverrides=normalizeStyleOverrides({...styleOverrides,materialKind:t.value});apply()}else if(t.id==='brush-ambience-kind'){styleOverrides=normalizeStyleOverrides({...styleOverrides,ambienceKind:t.value});apply()}else if(t.id==='brush-effects'){immersion.immersiveEffects=t.checked;apply()}else if(t.id==='brush-transitions'){immersion.transitions=t.checked;apply()}else if(t.id==='brush-effect-level'){immersion=normalizeImmersion({...immersion,effectLevel:t.value});apply()}else if(t.id==='brush-theme'&&Object.hasOwn(themes,t.value)){styleOverrides=styleOverridesForThemeSelection(styleOverrides);syncImmersionControls();setTheme(t.value);}else if(t.id==='brush-frame'){frame=t.value;apply()}else if(t.id==='brush-slide'){slide=t.value;apply()}else if(t.id==='brush-font'){font=t.value;apply();savePersonal()}else if(t.id==='brush-title-font'){titleFont=t.value;apply();savePersonal()}else if(t.id==='brush-nav-font'){navFont=t.value;apply();savePersonal()}else if(t.dataset.objective!==undefined&&gm&&sel){const e=find(sel);e.done=e.done||[];e.done[Number(t.dataset.objective)]=t.checked;void persist()}
 else if(gm&&editor&&t.name==='category'){
 editor.category=t.value;editor.group="";const gs=$("cx-group-select");if(gs)gs.innerHTML=groupOptions(t.value);
 if(editor.kind==='source'){const f=$('cx-source-quest');if(f){f.hidden=t.value!=='quests';f.disabled=f.hidden;}return}
 const fields=$('cx-type-fields');if(fields)fields.innerHTML=typeFields(t.value,editor.kind==='edit'?find(editor.id):null);if(editor.kind==='new')refreshNativeCreation(true)
 }
 else if(gm&&editor&&t.id==='cx-art-path'){draftArt=t.value.trim();refreshDraft()}
});
root.addEventListener('keydown',e=>{if(e.key==='Escape'){if(netWire){netWireClear();e.preventDefault();e.stopPropagation();return;}$('brush-panel').hidden=true;$('brush-settings').setAttribute('aria-expanded','false')}});
let busy=false;
const appearance=()=>({theme,bg,fg,navbg,topbg,footerbg,highlight,font,titleFont,navFont,size,frame,slide,...immersion,...layout,...styleOverrides});
const appearanceKey='codex-v025-appearance-'+(game.world?.id||'world')+'-'+game.user.id;
function savePersonal(){try{localStorage.setItem(appearanceKey,JSON.stringify(appearance()));}catch{}}
function loadPersonal(){try{return JSON.parse(localStorage.getItem(appearanceKey)||'{}')||{};}catch{return {}}}
function restorePrefs(){const p={...state.prefs,...loadPersonal()};layout=normalizeLayout(p);$('brush-layout-mode').value=layout.layoutMode;restoreVisualPrefs(p);}
function restoreVisualPrefs(p,{fallbackFonts=false}={}){immersion=normalizeImmersion(p);styleOverrides=normalizeStyleOverrides(p);syncImmersionControls();setTheme(Object.hasOwn(themes,p.theme)?p.theme:'paper');for(const [k,id] of [['bg','brush-bg'],['fg','brush-fg'],['navbg','brush-navbg'],['topbg','brush-topbg'],['footerbg','brush-footerbg'],['highlight','brush-highlight']]){if(/^#[0-9a-f]{6}$/i.test(p[k])){if(k==='bg')bg=p[k];if(k==='fg')fg=p[k];if(k==='navbg')navbg=p[k];if(k==='topbg')topbg=p[k];if(k==='footerbg')footerbg=p[k];if(k==='highlight')highlight=p[k];$(id).value=p[k]}}for(const [k,id] of [['font','brush-font'],['titleFont','brush-title-font'],['navFont','brush-nav-font'],['frame','brush-frame'],['slide','brush-slide']]){let value=p[k];if(fallbackFonts&&['font','titleFont','navFont'].includes(k)&&!Array.from($(id).options).some(o=>o.value===value))value=k==='navFont'?'Arial':'Georgia';if(Array.from($(id).options).some(o=>o.value===value)){if(k==='font')font=value;if(k==='titleFont')titleFont=value;if(k==='navFont')navFont=value;if(k==='frame')frame=value;if(k==='slide')slide=value;$(id).value=value}}if(Number.isFinite(p.size)){size=Math.min(Number($('brush-size').max),Math.max(Number($('brush-size').min),p.size));$('brush-size').value=size}apply();root.dispatchEvent(new Event('change',{bubbles:true}));}
// Profiles are personal, versioned separately from the active appearance.
const profileKey=appearanceKey+'-profiles-v1';
let profileItems=[],profileSelected="",profileRaw=null,profileReady=false,profileWorking=false;
const profileDialog=()=>$('cx-profile-dialog');
function profileStatus(message){$('cx-profile-status').textContent=tr(message);}
function selectedThemeProfile(){return profileItems.find(p=>p.name===profileSelected);}
function paintThemeProfiles(){
 const list=$('cx-profile-list');list.replaceChildren();
 if(!profileItems.length){const empty=document.createElement('p');empty.className='cx-small';empty.textContent=tr('Aucun thème personnel enregistré.');list.append(empty);}
 for(const p of profileItems){
  const button=document.createElement('button');button.type='button';button.className='cx-profile-row';
  button.dataset.profileSelect=p.name;button.disabled=profileWorking;button.setAttribute('aria-pressed',String(p.name===profileSelected));
  const palette=document.createElement('span');palette.className='cx-profile-palette';palette.setAttribute('aria-hidden','true');
  for(const key of ['topbg','navbg','bg','highlight']){const chip=document.createElement('span');chip.style.backgroundColor=p.appearance[key];palette.append(chip);}
  const name=document.createElement('span');name.textContent=p.name;button.append(palette,name);list.append(button);
 }
 const requiresSelection=new Set(['apply','update','rename','delete','export','export-text']);
 for(const b of profileDialog().querySelectorAll('[data-profile-action]')){
  const a=b.dataset.profileAction;b.disabled=profileWorking||(a!=='close'&&a!=='copy'&&(!profileReady||(requiresSelection.has(a)&&!selectedThemeProfile())));
 }
}
function openThemeProfiles(){
 const d=profileDialog();if(d.open)return;
 profileReady=false;profileSelected="";profileItems=[];profileRaw=null;
 $('cx-profile-name').value="";$('cx-profile-file').value="";$('cx-profile-export').hidden=true;$('cx-profile-json').value="";
 try{profileRaw=localStorage.getItem(profileKey);profileItems=parseThemeProfiles(profileRaw);profileReady=true;profileStatus('Thèmes privés sur cet appareil et dans ce monde. Exporte un thème pour le réutiliser ailleurs.');}
 catch(err){profileStatus('Impossible de lire les thèmes personnels : '+err.message+' Les données existantes ne seront pas écrasées.');}
 paintThemeProfiles();d.showModal();
}
function persistThemeProfiles(next,selected){
 if(!profileReady)throw Error('Bibliothèque indisponible.');
 if(localStorage.getItem(profileKey)!==profileRaw)throw Error('La bibliothèque a changé ailleurs. Ferme et rouvre Mes thèmes.');
 const raw=JSON.stringify(next);parseThemeProfiles(raw);
 localStorage.setItem(profileKey,raw);
 profileRaw=raw;profileItems=next;profileSelected=selected||"";paintThemeProfiles();
 $('cx-profile-name').value=profileSelected;$('cx-profile-export').hidden=true;$('cx-profile-json').value="";
}
function applyThemeProfile(p){
 const missing=['font','titleFont','navFont'].filter((key,i)=>!Array.from($(['brush-font','brush-title-font','brush-nav-font'][i]).options).some(o=>o.value===p.appearance[key]));
 restoreVisualPrefs(p.appearance,{fallbackFonts:true});savePersonal();
 profileDialog().close();if(missing.length)ui.notifications.warn(tr('Thème appliqué. Certaines polices ne sont pas disponibles ici : polices de secours utilisées.'));else ui.notifications.info(tr('Thème appliqué : ')+p.name);
}
function profileExport(p,copyOnly=false){
 const json=exportThemeProfile(p),filename=themeProfileFilename(p.name);
 $('cx-profile-export').hidden=false;$('cx-profile-filename').value=filename;$('cx-profile-json').value=json;
 if(copyOnly){$('cx-profile-json').focus();$('cx-profile-json').select();profileStatus('JSON prêt à copier dans un fichier .json UTF-8.');return;}
 try{if(typeof foundry.utils?.saveDataToFile!=='function')throw Error('Téléchargement indisponible.');
  foundry.utils.saveDataToFile(json,'application/json',filename);profileStatus('Téléchargement demandé. Si Windows le bloque, copie le JSON dans un fichier .json UTF-8.');
 }catch{profileStatus('Téléchargement indisponible. Copie le JSON dans un fichier .json UTF-8.');}
}
async function themeProfileAction(action){
 if(profileWorking)return;
 const p=selectedThemeProfile(),name=$('cx-profile-name').value;
 try{
  if(action==='close'){profileDialog().close();return;}
  if(action==='copy'){$('cx-profile-json').focus();$('cx-profile-json').select();return;}
  if(!profileReady)return;
  if(action==='create'){const result=addThemeProfile(profileItems,name,appearance());persistThemeProfiles(result.profiles,result.profile.name);profileStatus('Thème enregistré : '+result.profile.name);return;}
  if(action==='import'){
   const f=$('cx-profile-file').files?.[0];if(!f)throw Error('Choisis un fichier de thème JSON.');
   if(f.size>MAX_THEME_BYTES)throw Error('Le fichier dépasse 32 Ko.');
   profileWorking=true;paintThemeProfiles();profileStatus('Lecture du fichier de thème…');
   const imported=importThemeProfile(await f.text()),result=addThemeProfile(profileItems,imported.name,imported.appearance,{renameConflict:true});
   persistThemeProfiles(result.profiles,result.profile.name);$('cx-profile-file').value="";
   profileStatus('Thème importé : '+result.profile.name+'. Clique sur Appliquer pour le charger.');return;
  }
  if(!p)throw Error('Sélectionne un thème.');
  if(action==='apply'){applyThemeProfile(p);return;}
  if(action==='update'){if(!confirm('Remplacer les réglages enregistrés de « '+p.name+' » par l’apparence actuelle ?'))return;const r=editThemeProfile(profileItems,p.name,{appearance:appearance()});persistThemeProfiles(r.profiles,r.profile.name);profileStatus('Thème mis à jour.');return;}
  if(action==='rename'){const r=editThemeProfile(profileItems,p.name,{name});persistThemeProfiles(r.profiles,r.profile.name);profileStatus('Thème renommé : '+r.profile.name);return;}
  if(action==='delete'){if(!confirm('Supprimer le thème « '+p.name+' » ? L’apparence actuellement affichée ne changera pas.'))return;persistThemeProfiles(removeThemeProfile(profileItems,p.name),"");profileStatus('Thème supprimé.');return;}
  if(action==='export'||action==='export-text'){profileExport(p,action==='export-text');return;}
 }catch(err){profileStatus('Opération non effectuée : '+err.message);}
 finally{if(profileWorking){profileWorking=false;paintThemeProfiles();}}
}
function installProfileEvents(){
 const d=profileDialog();
 d.addEventListener('click',ev=>{
  const b=ev.target.closest('button');if(!b||profileWorking)return;
  if(b.dataset.profileSelect!==undefined){profileSelected=b.dataset.profileSelect;$('cx-profile-name').value=profileSelected;$('cx-profile-export').hidden=true;paintThemeProfiles();d.querySelectorAll('[data-profile-select]').forEach(x=>{if(x.dataset.profileSelect===profileSelected)x.focus();});profileStatus('Thème sélectionné : '+profileSelected);return;}
  if(b.dataset.profileAction)void themeProfileAction(b.dataset.profileAction);
 });
 d.addEventListener('keydown',ev=>{if(ev.key==='Escape')ev.stopPropagation();});
 d.addEventListener('cancel',ev=>{if(profileWorking)ev.preventDefault();});
}
function readViewport(){return [root.closest(".window-content"),$("brush-main"),$("brush-rail"),$("brush-nav")].filter(Boolean).map(el=>[el,el.scrollTop,el.scrollLeft]);}
function restoreViewport(saved){for(const [el,top,left] of saved)if(el.isConnected){el.scrollTop=top;el.scrollLeft=left;}}
function refreshShared(){
 if(!root.isConnected)return true;
 const relevant=playerSpace&&(isGM&&gm||playerAccount()&&["notes","shared"].includes(playerTab));
 if(!relevant)return true;
 if(busy||editor||markerDraft||netDrag||netPan||netWire||bulkIsOpen()||archiveIsOpen()||playerNoteOpen())return false;
 const saved=readViewport();
 if(playerAccount())renderPlayerSpace();else renderGMReceived();
 apply();refresh();restoreViewport(saved);return true;
}
async function autoRefresh(reconcile=false){
 if(!root.isConnected)return true;
 if(busy||editor||markerDraft||netDrag||netPan||netWire||bulkIsOpen()||archiveIsOpen()||playerNoteOpen())return false;
 const saved=readViewport();netRememberView();busy=true;root.setAttribute("aria-busy","true");
 try{
  let next=store.load();
  if(reconcile&&gm&&isGM&&game.user.isGM&&game.users.activeGM?.id===game.user.id)next=await syncContractState(next);
  state=next;cats=state.cats;data=state.data;groups=state.groups||[];
  await hydrate();
  if(root.isConnected){if(!catVisible(cat))cat="home";if(!visible(find(sel)))sel=null;render();restoreViewport(saved);}
  return true;
 }catch(err){console.warn("Le Codex : actualisation automatique",err);return true;}
 finally{busy=false;root.removeAttribute("aria-busy");}
}
function isRelevantDocument(doc){
 if(!doc)return false;
 const d=doc.documentName==="JournalEntryPage"||doc.documentName==="Item"&&doc.parent?.documentName==="Actor"?doc.parent:doc;
 if(!d)return false;
 if(isSharedNoteDocument(d))return true;
 if(d.documentName==="JournalEntry"&&(d.getFlag?.(SCOPE,KEY)||d.getFlag?.(SCOPE,SHARE_KEY)||d.getFlag?.(SCOPE,CONTRACT_REG)))return true;
 return data.some(e=>e.source&&(e.source.docId===d.id)&&sourceType(e.source)===d.documentName&&(e.source.pack||"")===(d.pack||""));
}
async function reload(){netRememberView();if(busy)return;if(editor||markerDraft){if(!confirm(tr("Abandonner la modification en cours ?")))return}busy=true;root.setAttribute("aria-busy","true");try{state=store.load();if(gm&&isGM)state=await syncContractState(state);cats=state.cats;data=state.data;groups=state.groups||[];journalLocalModes.clear();editor=null;markerDraft=null;await hydrate();if(!catVisible(cat))cat="home";if(!visible(find(sel)))sel=null;render();ui.notifications.info(tr("Codex actualisé."))}catch(err){ui.notifications.error("Actualisation impossible : "+err.message)}finally{busy=false;root.removeAttribute("aria-busy")}}
async function persist(){netRememberView();if(!isGM||!gm||busy)return;busy=true;root.setAttribute("aria-busy","true");try{const plan=contractImportPlan({cats,data});if(plan.added.length){data.push(...plan.added);}state.revision=await store.save({cats,groups,data,prefs:state.prefs,timeline:state.timeline,network:state.network},state.revision);if(plan.added.length)ui.notifications.info(plan.added.length+" contrat(s) associé(s) au Codex.");state=store.load();cats=state.cats;data=state.data;groups=state.groups||[];journalLocalModes.clear();await hydrate();render();if(pendingSkillCheck){
 const {id,expected}=pendingSkillCheck,entry=find(id),actual=skillSelections(entry);
 const same=!!entry&&actual.length===expected.length&&expected.every(x=>actual.some(y=>x.id===y.id&&x.revealed===y.revealed&&x.showValue===y.showValue));
 pendingSkillCheck=null;
 if(same)ui.notifications.info(actual.length+" compétence(s) enregistrée(s), "+actual.filter(x=>x.revealed).length+" révélée(s).");
 else ui.notifications.warn("Sélection non confirmée après relecture : "+actual.length+"/"+expected.length+" compétence(s).");
 }const e=find(sel),blocked=e&&!e.hidden&&!e.sharedNative&&reportFor(e).status!=="Publiée"&&reportFor(e).status!=="Aucun joueur configuré";if(blocked)ui.notifications.warn("Codex enregistré, mais publication non complète. Consulte les droits dans la fiche.");else ui.notifications.info(tr("Codex enregistré."));return true;}catch(err){pendingSkillCheck=null;console.error("Codex",err);ui.notifications.error("Codex : "+err.message+" Les publications peuvent nécessiter une resynchronisation.");state=store.load();cats=state.cats;data=state.data;groups=state.groups||[];editor=null;markerDraft=null;cat="home";sel=null;await hydrate();render();return false;}finally{busy=false;root.removeAttribute("aria-busy")}}
function pickArt(){const FP=foundry.applications?.apps?.FilePicker?.implementation||foundry.applications?.apps?.FilePicker||globalThis.FilePicker;if(typeof FP!=='function'){ui.notifications.warn('Colle le chemin de ton image dans le champ.');return}const current=editor;try{Promise.resolve(new FP({type:'image',current:draftArt||'',callback:path=>{if(editor!==current)return;draftArt=path; $('cx-art-path').value=path;refreshDraft()}}).browse()).catch(err=>{console.warn(err);ui.notifications.warn('Colle le chemin de ton image.')})}catch(err){console.warn(err);ui.notifications.warn('Sélecteur indisponible : colle le chemin de ton image.')}} 
$('brush-mj').hidden=!isGM;$('brush-pj').hidden=!isGM;
const controls=$('brush-settings').parentElement;
if(playerAccount()){root.insertAdjacentHTML("beforeend",uiMarkup('<dialog id="cx-player-note-dialog" aria-label="Ma note personnelle" class="cx-bulk-dialog cx-player-note-dialog"></dialog>'));playerNoteEvents();root.insertAdjacentHTML("beforeend",uiMarkup('<dialog id="cx-shared-note-dialog" aria-label="Partager une note" class="cx-bulk-dialog cx-player-note-dialog"></dialog>'));shareEvents();}
if(isGM){
 $('brush-settings').insertAdjacentHTML("beforebegin",uiMarkup('<button type="button" class="cx-topbtn" id="cx-bulk-open" title="Gestion des fiches" aria-label="Gestion des fiches">')+I("list-checks")+'</button>');
 root.insertAdjacentHTML("beforeend",uiMarkup('<dialog id="cx-bulk-dialog" aria-label="Gestion des fiches" class="cx-bulk-dialog"></dialog>'));bulkEvents();
 $('brush-settings').insertAdjacentHTML("beforebegin",uiMarkup('<button type="button" class="cx-topbtn" id="cx-archive-open" title="Sauvegarde et portabilité" aria-label="Sauvegarde et portabilité"><i class="fa-solid fa-box-archive" aria-hidden="true"></i></button>'));
 root.insertAdjacentHTML("beforeend",uiMarkup('<dialog id="cx-archive-dialog" aria-label="Sauvegarde et portabilité" class="cx-bulk-dialog cx-archive-dialog"></dialog>'));archiveEvents();
}
controls.insertAdjacentHTML('beforeend',uiMarkup('<button type="button" class="cx-topbtn" id="cx-refresh" title="Recharger les journaux">Actualiser</button>'));
if(isGM){$('brush-reset').insertAdjacentHTML('afterend',uiMarkup('<button type="button" class="cx-action" id="cx-save-theme">Enregistrer l’apparence</button><button type="button" class="cx-action" id="cx-resync">Resynchroniser les publications</button>'))}







const fonts=availableCodexFonts();
const fontSelect=(id,initial)=>`<select id="${id}">${fonts.map(f=>`<option ${f===initial?'selected':''}>${E(f)}</option>`).join("")}</select>`;
$('brush-font').innerHTML=fonts.map(f=>`<option>${E(f)}</option>`).join("");
$('brush-font').parentElement.insertAdjacentHTML("afterend",uiTemplate`<label class="cx-control">Police des titres${fontSelect('brush-title-font','Georgia')}</label><label class="cx-control">Police de navigation${fontSelect('brush-nav-font','Arial')}</label>`);



root.addEventListener("change",ev=>{if(ev.target.id!=="brush-language"&&ev.target.id?.startsWith("brush-")&&ev.target.closest("#brush-panel"))savePersonal()});
root.addEventListener("input",ev=>{if(ev.target.id!=="brush-language"&&ev.target.id?.startsWith("brush-")&&ev.target.closest("#brush-panel"))savePersonal()});
installProfileEvents();restorePrefs();render();busy=true;root.setAttribute("aria-busy","true");void hydrate().then(()=>render()).catch(err=>ui.notifications.error("Sources : "+err.message)).finally(()=>{busy=false;root.removeAttribute("aria-busy")});
return {autoRefresh,refreshShared,isRelevantDocument,confirmLeaveDraft,isBusy:()=>busy||playerNoteOpen()};
}

function mountPickers(root){
 const panel=root.querySelector('#brush-panel');
 const pickers=[];
 function closeAll(except=null){for(const p of pickers){if(p===except)continue;p.menu.hidden=true;p.trigger.setAttribute('aria-expanded','false');}}
 function sync(){for(const p of pickers){
   const selected=p.select.options[p.select.selectedIndex];
   p.value.textContent=selected?.textContent||'';
   p.trigger.setAttribute('aria-label',p.label+': '+p.value.textContent);
   p.buttons.forEach((b,i)=>{const checked=i===p.select.selectedIndex;b.setAttribute('aria-pressed',String(checked));b.lastElementChild.textContent=checked?'✓':'';});
 }}
 function open(p,focus=false){
   closeAll(p);p.menu.hidden=false;p.trigger.setAttribute('aria-expanded','true');
   p.wrapper.classList.remove('cx-picker-up');p.menu.style.maxHeight='none';
   const box=p.wrapper.getBoundingClientRect(), bounds=panel.getBoundingClientRect(), h=p.menu.offsetHeight;
   const below=bounds.bottom-box.bottom-12,above=box.top-bounds.top-12;
   if(below<h&&above>below)p.wrapper.classList.add('cx-picker-up');
   p.menu.style.maxHeight=Math.max(80,p.wrapper.classList.contains('cx-picker-up')?above:below)+'px';p.menu.style.overflowY='auto';
   if(focus)p.buttons[Math.max(0,p.select.selectedIndex)]?.focus();
 }
 for(const select of panel.querySelectorAll('select')){
   const old=select.parentElement,label=old.firstChild.textContent.trim();
   const field=document.createElement('div');field.className='cx-control';
   const title=document.createElement('span');title.textContent=label;field.append(title);
   old.replaceWith(field);
   const wrapper=document.createElement('div');wrapper.className='cx-picker';field.append(wrapper);
   select.hidden=true;select.classList.add('cx-picker-select');wrapper.append(select);
   const trigger=document.createElement('button');trigger.type='button';trigger.className='cx-picker-trigger cursor-interaction';trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',select.id+'-menu');
   const value=document.createElement('span');const chevron=document.createElement('span');chevron.className='cx-picker-chevron';chevron.setAttribute('aria-hidden','true');trigger.append(value,chevron);wrapper.append(trigger);
   const menu=document.createElement('div');menu.id=select.id+'-menu';menu.className='cx-picker-menu';menu.hidden=true;menu.setAttribute('role','group');menu.setAttribute('aria-label',label);wrapper.append(menu);
   const p={select,label,wrapper,trigger,value,menu,buttons:[]};pickers.push(p);
   Array.from(select.options).forEach((opt,i)=>{
     const b=document.createElement('button');b.type='button';b.className='cx-picker-option cursor-interaction';
     const name=document.createElement('span');name.textContent=opt.textContent;const check=document.createElement('span');check.className='cx-picker-check';check.setAttribute('aria-hidden','true');b.append(name,check);menu.append(b);p.buttons.push(b);
     b.addEventListener('click',()=>{select.selectedIndex=i;select.dispatchEvent(new Event('change',{bubbles:true}));sync();closeAll();trigger.focus();});
     b.addEventListener('keydown',e=>{let index=i;if(e.key==='ArrowDown')index=(i+1)%p.buttons.length;else if(e.key==='ArrowUp')index=(i-1+p.buttons.length)%p.buttons.length;else if(e.key==='Home')index=0;else if(e.key==='End')index=p.buttons.length-1;else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeAll();trigger.focus();return;}else return;e.preventDefault();p.buttons[index].focus();});
   });
   trigger.addEventListener('click',()=>{if(menu.hidden)open(p);else closeAll();});
   trigger.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();open(p,true);}else if(e.key==='Escape'&&!menu.hidden){e.stopPropagation();closeAll();}});
   wrapper.addEventListener('focusout',e=>{if(e.relatedTarget&&!wrapper.contains(e.relatedTarget))closeAll();});
 }
 root.addEventListener('click',e=>{if(!e.target.closest('.cx-picker'))closeAll();sync();});
 root.addEventListener('change',sync);
 sync();

}

const previous=globalThis.__codexPrototype;
if(previous?.rendered){await previous.close();if(previous.rendered)throw Error("Ferme d’abord l’ancienne fenêtre du Codex.");}
let initial=store.load();
if(isGM&&initial.revision===0){await store.save(initial,0);initial=store.load();}
else if(isGM)await arrangeTechnicalJournals();
if(isGM){try{initial=await syncContractState(initial);}catch(err){console.error("Codex : passerelle contrats",err);ui.notifications.warn(tr("Synchronisation des contrats non confirmée. Actualise le Codex."));initial=store.load();}}
function installLanguagePicker(root,app){
 const select=root.querySelector("#brush-language");let changing=false;
 const reset=()=>{select.value=language;select.dispatchEvent(new Event("change",{bubbles:true}));};
 select.addEventListener("change",async()=>{
  const desired=normalizeLanguage(select.value);
  if(changing||desired===language)return;
  if(app.codexController?.isBusy()){ui.notifications.warn(tr("Le Codex termine une opération. Patiente un instant."));reset();return;}
  changing=true;
  try{
   // Normal close guards protect drafts and modal note editors.
   await app.close();
   if(app.rendered){reset();return;}
   if(!writeLanguage(localStorage,game.world?.id,game.user.id,desired))ui.notifications.warn(tr("L’apparence locale n’a pas pu être enregistrée."));
   await game.modules.get("le-codex")?.api?.open();
  }catch(err){console.error("Codex: language",err);if(app.rendered)reset();}
  finally{changing=false;}
 });
}
class CodexApp extends foundry.applications.api.ApplicationV2 {
 static DEFAULT_OPTIONS={id:"codex-campaign",tag:"div",classes:["codex-window"],position:{width:Math.min(1120,window.innerWidth-40),height:Math.min(850,window.innerHeight-60)},window:{title:"Le Codex • V1.0.0",resizable:true}};
 async close(options={}){if(this.codexController?.isBusy()){ui.notifications.warn(tr("Le Codex termine une opération. Patiente un instant."));return this;}if(this.codexController?.confirmLeaveDraft?.()===false)return this;return super.close(options);}
 async _renderHTML(){const host=document.createElement("div");host.innerHTML=MARKUP;return host;}
 _replaceHTML(result,content){content.replaceChildren(result);}
 async _onRender(context,options){await super._onRender(context,options);const root=this.element.querySelector("#codex-brush-app");if(root&&!root.dataset.mounted){root.dataset.mounted="true";this.codexController=mountUI(root,store.load());root.querySelector("#brush-language").value=language;mountPickers(root);installLanguagePicker(root,this);}}
}
const app=new CodexApp();globalThis.__codexPrototype=app;await app.render({force:true});return app;
}
