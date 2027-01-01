/* Private player state, exclusively in this browser, never in the world or archive. */
const MAX_KNOWN=20000,MAX_FAVORITES=1000,MAX_HISTORY=100,MAX_NOTES=250,MAX_NOTE_LENGTH=5000,MAX_NOTE_HTML=40000,MAX_LINKS=100,MAX_TITLE=160;
const validId=x=>typeof x==="string"&&x.length>0&&x.length<=160;
const arr=x=>Array.isArray(x)?x:[];
const time=x=>Number.isFinite(x)&&x>=0?x:0;
const distinct=xs=>[...new Set(xs)];
const validDigest=x=>typeof x==="string"&&/^[0-9a-f]{16}$/.test(x);
export function notebookKey(world,system,user){
 return "le-codex-player-v1:"+JSON.stringify([String(world||""),String(system||""),String(user||"")]);
}
// Stable, non-security fingerprint; no source body or private fields are persisted.
function stable(v){
 if(v===null||typeof v!=="object")return JSON.stringify(v)??"null";
 if(Array.isArray(v))return "["+v.map(stable).join(",")+"]";
 return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";
}
function fingerprint(v){
 const s=stable(v);let a=2166136261,b=3335557771;
 for(let i=0;i<s.length;i++){a=Math.imul(a^s.charCodeAt(i),16777619);b=Math.imul(b^s.charCodeAt(i),1597334677);}
 return (a>>>0).toString(16).padStart(8,"0")+(b>>>0).toString(16).padStart(8,"0");
}
// Caller must supply ONLY entries actually visible to an actual player.
export function playerSnapshot(e,title,contract=""){
 const source=e.source?{type:e.source.type||"JournalEntry",pack:e.source.pack||"",docId:e.source.docId||"",pageId:e.source.pageId||""}:null;
 const discoveries=arr(e.discoveries).filter(d=>d?.revealed===true).map(d=>[d.id,d.title,d.textHTML,d.place]);
 const skills=arr(e.nativeSkills).filter(s=>s?.revealed===true).map(s=>[s.id,s.showValue===true]);
 const fields=arr(e.nativeFields).filter(f=>f?.audience==="public").map(f=>[f.path,f.place]);
 return {id:e.id,digest:fingerprint([title,e.cat,e.group,e.type,e.sub,e.art,e.textHTML??e.text,arr(e.facts),arr(e.rel).filter(r=>Array.isArray(r)&&!r[2]),arr(e.pins).filter(p=>p&&!p.hidden),discoveries,skills,fields,source,contract,...(arr(e.publishedSections).length?[arr(e.publishedSections).map(r=>[r.label,r.html])]:[])])};
}
const escapeText=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const textHTML=x=>escapeText(x).replace(/\r?\n/g,"<br>");
const normalizeTitle=x=>typeof x==="string"?x.trim().slice(0,MAX_TITLE):"";
const dateValue=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=8640000000000000?x:null;
const copyNote=n=>({...n,links:[...n.links]});
function load(raw,sanitize){
 let v;try{v=JSON.parse(raw||"null");}catch{v=null;}
 const known=new Map(),unread=new Map(),notes=new Map();
 for(const x of arr(v?.known).slice(0,MAX_KNOWN))if(Array.isArray(x)&&validId(x[0])&&validDigest(x[1]))known.set(x[0],x[1]);
 for(const x of arr(v?.unread).slice(0,MAX_KNOWN))if(Array.isArray(x)&&validId(x[0])&&known.has(x[0])&&["new","updated"].includes(x[1]))unread.set(x[0],x[1]);
 for(const x of arr(v?.notes).slice(0,MAX_NOTES)){
  // V0.4.0/0.4.1 stored [entryId, plainText]. Do not invent dates or resolve titles.
  if(Array.isArray(x)&&validId(x[0])&&typeof x[1]==="string"&&x[1].trim()){
   const id="legacy-"+fingerprint(x[0]);
   if(!notes.has(id))notes.set(id,{id,title:"Note personnelle",html:sanitize(textHTML(x[1].slice(0,MAX_NOTE_LENGTH))),created:null,updated:null,links:[x[0]]});
  }else if(x&&typeof x==="object"&&!Array.isArray(x)&&validId(x.id)&&!notes.has(x.id)&&typeof x.html==="string"&&x.html.length<=MAX_NOTE_HTML){
   notes.set(x.id,{id:x.id,title:normalizeTitle(x.title)||"Note personnelle",html:sanitize(x.html),created:dateValue(x.created),updated:dateValue(x.updated),links:distinct(arr(x.links).filter(validId)).slice(0,MAX_LINKS)});
  }
 }
 const favorites=distinct(arr(v?.favorites).filter(validId)).slice(0,MAX_FAVORITES);
 const history=[],seen=new Set();for(const x of arr(v?.history))if(Array.isArray(x)&&validId(x[0])&&!seen.has(x[0])&&history.length<MAX_HISTORY){seen.add(x[0]);history.push([x[0],time(x[1])]);}
 return {initialized:v?.initialized===true,notifications:v?.notifications!==false,known,unread,notes,favorites,history};
}
export function createPlayerNotebook({storage,key,now=()=>Date.now(),onStorageError=()=>{},sanitizeHTML=escapeText,toPlain=x=>String(x??""),makeId=()=>globalThis.crypto.randomUUID()} ){
 let raw=null,failed=false;
 // Keep the 0.4.0/0.4.1 record untouched for rollback; migrate on first read.
 const upgradedKey=key+":v2";
 const warn=()=>{if(!failed){failed=true;onStorageError();}};
 try{raw=storage.getItem(upgradedKey);if(raw==null)raw=storage.getItem(key);}catch{warn();}
 const sanitize=x=>{try{return String(sanitizeHTML(x??""));}catch{return "";}};
 const m=load(raw,sanitize);let readable=new Set();
 const save=()=>{
  try{
   storage.setItem(upgradedKey,JSON.stringify({version:2,initialized:m.initialized,notifications:m.notifications,known:[...m.known],unread:[...m.unread],notes:[...m.notes.values()],favorites:m.favorites,history:m.history}));
   return true;
  }catch{warn();return false;}
 };
 function sync(rows){
  const before=m.initialized,seen=new Set(),added=[],updated=[];let changed=!before;
  for(const r of rows){
   if(!validId(r?.id)||!validDigest(r.digest)||seen.has(r.id))continue;
   seen.add(r.id);
   const old=m.known.get(r.id);
   if(old===r.digest)continue;
   if(old===undefined&&m.known.size>=MAX_KNOWN)continue;
   m.known.set(r.id,r.digest);changed=true;
   if(before){
    if(old===undefined){m.unread.set(r.id,"new");added.push(r.id);}
    else{if(m.unread.get(r.id)!=="new")m.unread.set(r.id,"updated");updated.push(r.id);}
   }
  }
  // Missing entries are retained, but do not appear in personal views or alerts.
  // Temporary withdrawal during a GM save therefore does not generate false discoveries.
  readable=seen;m.initialized=true;if(changed)save();
  return {added,updated,notify:m.notifications&&before&&(added.length+updated.length>0)};
 }
 const allowed=id=>validId(id)&&readable.has(id);
 function visit(id){
  if(!allowed(id))return false;
  m.unread.delete(id);
  m.history=[[id,now()],...m.history.filter(x=>x[0]!==id)].slice(0,MAX_HISTORY);save();return true;
 }
 function favorite(id){
  if(!allowed(id))return false;
  if(m.favorites.includes(id))m.favorites=m.favorites.filter(x=>x!==id);
  else{if(m.favorites.length>=MAX_FAVORITES)return false;m.favorites.unshift(id);}
  save();return true;
 }
 function listNotes(entryId=null){
  if(entryId!==null&&!allowed(entryId))return [];
  return [...m.notes.values()].filter(n=>entryId===null||n.links.includes(entryId)).sort((a,b)=>(b.updated??b.created??0)-(a.updated??a.created??0)).map(copyNote);
 }
 function getNote(id){const n=m.notes.get(id);return n?copyNote(n):null;}
 function writeNote({id=null,title,html,links=[],keepUnavailable=true}={}){
  const old=id?m.notes.get(id):null;
  if(id&&!old)return {ok:false,saved:false,error:"Note introuvable."};
  if(!old&&m.notes.size>=MAX_NOTES)return {ok:false,saved:false,error:"Limite de 250 notes atteinte."};
  if(typeof title!=="string"||!title.trim()||title.trim().length>MAX_TITLE)return {ok:false,saved:false,error:"Indique un titre (160 caractères maximum)."};
  if(typeof html!=="string"||html.length>MAX_NOTE_HTML)return {ok:false,saved:false,error:"Texte trop volumineux."};
  const clean=sanitize(html);
  if(clean.length>MAX_NOTE_HTML||String(toPlain(clean)).length>MAX_NOTE_LENGTH)return {ok:false,saved:false,error:"Note trop longue (5 000 caractères de texte maximum)."};
  const requested=distinct(arr(links));
  if(!requested.every(allowed))return {ok:false,saved:false,error:"Une fiche sélectionnée n’est plus accessible."};
  const hidden=keepUnavailable&&old?old.links.filter(x=>!allowed(x)):[];
  const finalLinks=distinct([...requested,...hidden]);
  if(finalLinks.length>MAX_LINKS)return {ok:false,saved:false,error:"Limite de 100 fiches liées atteinte."};
  let key=id;
  if(!key){for(let i=0;i<10;i++){const candidate="note-"+String(makeId());if(validId(candidate)&&!m.notes.has(candidate)){key=candidate;break;}}if(!key)return {ok:false,saved:false,error:"Identifiant de note indisponible."};}
  const when=now(),note={id:key,title:normalizeTitle(title),html:clean,created:old?old.created:when,updated:when,links:finalLinks};
  m.notes.set(key,note);return {ok:true,saved:save(),note:copyNote(note)};
 }
 function deleteNote(id){if(!m.notes.has(id))return {ok:false,saved:false};m.notes.delete(id);return {ok:true,saved:save()};}
 function markAll(){let changed=false;for(const id of readable)if(m.unread.delete(id))changed=true;if(changed)save();}
 function markRead(id){if(allowed(id)&&m.unread.delete(id)){save();return true;}return false;}
 function list(tab){
  if(tab==="new")return [...m.unread].reverse().filter(([id])=>allowed(id)).map(([id,kind])=>({id,kind}));
  if(tab==="favorites")return m.favorites.filter(allowed).map(id=>({id}));
  if(tab==="history")return m.history.filter(([id])=>allowed(id)).map(([id,at])=>({id,at}));
  
  return [];
 }
 return {sync,visit,favorite,listNotes,getNote,writeNote,deleteNote,markAll,markRead,list,isFavorite:id=>allowed(id)&&m.favorites.includes(id),unread:id=>allowed(id)?m.unread.get(id)||"": "",notifications:()=>m.notifications,setNotifications:value=>{m.notifications=value===true;save();},clearHistory:()=>{m.history=[];save();},hasStorageError:()=>failed,maxNoteLength:MAX_NOTE_LENGTH,maxNoteHTML:MAX_NOTE_HTML,maxLinks:MAX_LINKS};
}
