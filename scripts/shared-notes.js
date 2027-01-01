/* Private player request + GM-owned read-only projection.
 * Never grant privileges via a custom socket. Native document ownership authorizes writes. */
import {cleanRich,plainRich} from "./rich-text.js";
export const SHARED_NOTE_FLAG="codexPlayerShareV1"; // unused legacy placeholders, V0.4.3
export const REQUEST_FLAG="codexPlayerShareRequestV1", PROJECTION_FLAG="codexPlayerShareProjectionV1";
const RECEIPT_FLAG="codexPlayerShareReceiptV1";
export const SHARED_NOTE_FOLDER="shared-notes";
const scope="world", validId=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(x)&&!["__proto__","constructor","prototype","default"].includes(x);
const arr=x=>Array.isArray(x)?x:[], ids=x=>[...new Set(arr(x).filter(validId))];
const date=x=>typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=8640000000000000?x:null;
const flag=(d,k)=>d?.getFlag?.(scope,k);
const path=k=>"flags."+scope+"."+k;
const own=(d,u)=>d?.ownership?.[u.id]===3&&d.testUserPermission?.(u,"OWNER")===true;
const allowed=(d,u)=>d?.ownership?.[u.id]===2&&d.testUserPermission?.(u,"OBSERVER")===true;
const noPages=d=>(d.pages?.size??d.pages?.length??0)===0;
export const isSharedNoteDocument=d=>!!(flag(d,SHARED_NOTE_FLAG)||flag(d,REQUEST_FLAG)||flag(d,PROJECTION_FLAG));
export const isShareRequest=d=>!!flag(d,REQUEST_FLAG);
const effectiveUsers=users=>Array.from(users).filter(u=>validId(u.id)&&u.role!==0);
const privateOwner=(d,u)=>!!u&&!u.isGM&&own(d,u)&&d.ownership.default===0&&noPages(d)&&Object.entries(d.ownership).every(([k,v])=>k==="default"||k===u.id||v===0);
function requestRecord(d,users){
 const r=flag(d,REQUEST_FLAG),u=users.find(u=>u.id===r?.author);
 return r?.schema===1&&validId(d.id)&&validId(r.author)&&validId(r.noteId)&&validId(r.operation)&&privateOwner(d,u)&&!flag(d,PROJECTION_FLAG)?r:null;
}
function projectionRecord(d,users){
 const r=flag(d,PROJECTION_FLAG);
 if(r?.schema!==1||!validId(r.requestId)||!validId(r.author)||!validId(r.noteId)||!validId(r.operation)||!noPages(d)||d.ownership?.default!==0||flag(d,REQUEST_FLAG))return null;
 // Only a GM may own the projection. Reject any player-owned lookalike.
 if(Object.entries(d.ownership).some(([k,v])=>k!=="default"&&v>2&&!users.find(u=>u.id===k)?.isGM))return null;
 return r;
}
function safeSnapshot(r,clean,plain){
 if(typeof r?.title!=="string"||!r.title.trim()||r.title.length>160||typeof r.html!=="string"||r.html.length>40000)return null;
 const html=clean(r.html);
 if(html.length>40000||plain(html).length>5000)return null;
 return {title:r.title.trim(),html,created:date(r.created),updated:date(r.updated)};
}
function validAudience(values,users,author){
 const allowedIds=new Set(users.filter(u=>u.id!==author).map(u=>u.id)),selected=ids(values);
 if(!Array.isArray(values)||values.length>200||values.some(x=>!validId(x)||!allowedIds.has(x)))throw Error("Destinataires invalides ou indisponibles.");
 return selected;
}
function nativeOwnership(d,viewers,ownerId=null){
 const o={default:0};
 for(const id of Object.keys(d?.ownership||{}))if(validId(id))o[id]=0;
 for(const id of viewers)o[id]=2;
 if(ownerId)o[ownerId]=3;
 return o;
}
function projectionACL(d,viewers,users){
 const o=d?.ownership||{};
 return o.default===0&&viewers.every(id=>o[id]===2)&&Object.entries(o).every(([k,v])=>k==="default"||viewers.includes(k)||v===0||(v===3&&users.some(u=>u.id===k&&u.isGM)));
}
const blank=(r,requestId,now)=>({schema:1,requestId,author:r.author,noteId:r.noteId,operation:r.operation,active:false,recipients:[],title:"",html:"",created:null,updated:now()});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Player-side operations: no ownership update, only a private request flag.
export function createSharedNotes({documents,users,current,create,canCreate,folder,cleanHTML=cleanRich,plainHTML=plainRich,now=()=>Date.now(),makeId=()=>foundry.utils.randomID(),activeGM=()=>game.users.activeGM,wait=pause}){
 const all=()=>Array.from(documents()),people=()=>effectiveUsers(users()),actor=()=>current();
 function existing(noteId){
  const u=actor(),found=all().filter(d=>{const r=requestRecord(d,people());return r?.noteId===noteId&&r.author===u.id;});
  if(found.length>1)throw Error("Demandes en double : demande au MJ de vérifier le dossier technique.");
  if(found.length)return found[0];
  const old=all().filter(d=>{const r=flag(d,SHARED_NOTE_FLAG);return r?.schema===1&&r.author===u.id&&r.noteId===noteId&&r.active!==true&&privateOwner(d,u)&&!flag(d,REQUEST_FLAG)&&!flag(d,PROJECTION_FLAG);});
  return old.length===1?old[0]:null;
 }
 function list({includeInactive=false}={}){
  const u=actor(),p=people(),docs=all(),rows=[],ownRows=new Map();
  for(const d of docs){
   const r=projectionRecord(d,p);
   if(!r?.active||!allowed(d,u)||!projectionACL(d,[...ids(r.recipients),r.author],p))continue;
   const mine=r.author===u.id;
   if(!mine&&!ids(r.recipients).includes(u.id))continue;
   if(mine&&u.isGM)continue;
   const note=safeSnapshot(r,cleanHTML,plainHTML);if(!note)continue;
   const row={docId:d.id,requestId:r.requestId,noteId:r.noteId,author:r.author,mine,active:true,recipients:mine?ids(r.recipients):[],...note};
   rows.push(row);if(mine)ownRows.set(r.requestId,row);
  }
  if(!u.isGM)for(const d of docs){
   const r=requestRecord(d,p);
   if(!r||r.author!==u.id)continue;
   const receipt=flag(d,RECEIPT_FLAG),status=receipt?.operation===r.operation?receipt.status:"pending";
   const row=ownRows.get(d.id);
   if(row){if(status!=="ok"){row.status=status;row.withdrawing=r.action==="revoke";}continue;}
   if(status!=="ok"){
    const note=safeSnapshot(r,cleanHTML,plainHTML);
    rows.push({docId:d.id,requestId:d.id,noteId:r.noteId,author:r.author,mine:true,active:false,pending:true,status,withdrawing:r.action==="revoke",recipients:ids(r.recipients),title:note?.title||"Retrait du partage",html:note?.html||"",created:note?.created??null,updated:date(r.updated)});
   }else if(includeInactive)rows.push({docId:d.id,noteId:r.noteId,author:r.author,mine:true,active:false,recipients:[]});
  }
  if(includeInactive&&!u.isGM)for(const d of docs){
   const r=flag(d,SHARED_NOTE_FLAG);
   if(r?.schema===1&&r.active!==true&&r.author===u.id&&privateOwner(d,u)&&!flag(d,REQUEST_FLAG))rows.push({docId:d.id,noteId:r.noteId,author:u.id,mine:true,active:false,recipients:[]});
  }
  return rows.sort((a,b)=>(b.updated??0)-(a.updated??0));
 }
 let inFlight=false;
 async function submit(noteId,action,note,values){
  if(inFlight)throw Error("Une demande est déjà en cours.");
  inFlight=true;
  try{
   const u=actor(),p=people();if(u.isGM||!validId(u.id)||!validId(noteId))throw Error("Action réservée à l’auteur joueur.");
   const selected=action==="publish"?validAudience(values,p,u.id):[];
   const clean=action==="publish"?safeSnapshot(note,cleanHTML,plainHTML):{title:"",html:"",created:null};
   if(!clean||action==="publish"&&!selected.length)throw Error("Titre, contenu ou destinataires invalides.");
   let d=existing(noteId);
   if(!d&&action==="revoke")return {status:"ok"};
   if(!d){
    if(!canCreate())throw Error("Création de journaux non autorisée pour ton rôle.");
    // Previous version proved creation is allowed; create a totally empty private request first.
    d=await create({name:"Codex · Demande de partage",folder:folder()||null,ownership:nativeOwnership(null,[],u.id),pages:[],flags:{[scope]:{[SHARED_NOTE_FLAG]:{schema:1,author:u.id,noteId,active:false}}}});
   }
   if(!d?.id||!privateOwner(d,u))throw Error("Journal privé non confirmé : aucun texte envoyé.");
   const operation=makeId();if(!validId(operation))throw Error("Identifiant de demande invalide.");
   const r={schema:1,author:u.id,noteId,operation,action,recipients:selected,...clean,updated:now()};
   // Never update ownership here; the native owner can modify its own flag.
   await d.update({[path(REQUEST_FLAG)]:r});
   const read=()=>all().find(x=>x.id===d.id)||d;
   if(flag(read(),REQUEST_FLAG)?.operation!==operation)throw Error("Enregistrement de la demande non confirmé.");
   if(!activeGM())return {status:"pending"};
   for(let i=0;i<24;i++){
    const receipt=flag(read(),RECEIPT_FLAG);
    if(receipt?.operation===operation){
     if(receipt.status==="error")throw Error("Le MJ automatique n’a pas confirmé le partage. Réessaie ou demande au MJ de vérifier les journaux techniques.");
     if(receipt.status==="ok"){
      if(action==="revoke"||list().some(x=>x.mine&&x.requestId===d.id&&x.active&&!x.status))return {status:"ok"};
     }
    }
    await wait(350);
   }
   return {status:"pending"};
  }finally{inFlight=false;}
 }
 return {list,publish:(note,values)=>submit(note.id,"publish",note,values),revoke:id=>submit(id,"revoke",null,[]),canCreate,availableRecipients:()=>people().filter(u=>u.id!==actor().id),ownActive:noteId=>list().find(x=>x.mine&&x.noteId===noteId)||null};
}

// GM-side service is executed by exactly the elected active GM (not by a player).
export function createShareRelay({documents,users,current,isActiveGM,create,folder,cleanHTML=cleanRich,plainHTML=plainRich,now=()=>Date.now(),log=()=>{}}){
 const all=()=>Array.from(documents()),people=()=>effectiveUsers(users()),running=()=>current()?.isGM&&isActiveGM();
 const find=id=>all().find(d=>d.id===id);
 let busy=false;
 function targets(request,r){return all().filter(d=>{const p=projectionRecord(d,people());return p?.requestId===request.id&&p.author===r.author&&p.noteId===r.noteId;});}
 async function setProjection(d,r,viewers){
  if(!running())throw Error("MJ actif indisponible.");
  const returned=await d.update({ownership:nativeOwnership(d,viewers,viewers.includes(current().id)?null:current().id),[path(PROJECTION_FLAG)]:r});
  const live=find(d.id)||returned,record=projectionRecord(live,people());
  if(!record||record.operation!==r.operation||record.active!==r.active||record.title!==r.title||record.html!==r.html||JSON.stringify(record.recipients)!==JSON.stringify(r.recipients)||!projectionACL(live,viewers,people()))throw Error("Projection non confirmée.");
  return live;
 }
 async function process(d,r){
  const latest=()=>{const doc=find(d.id);return doc&&requestRecord(doc,people())?.operation===r.operation&&running()?doc:null;};
  let projections=targets(d,r),ok=false;
  try{
   if(!latest())return;
   const selected=r.action==="publish"?validAudience(r.recipients,people(),r.author):[];
   if(!["publish","revoke"].includes(r.action)||r.action==="publish"&&!selected.length)throw Error("Demande invalide.");
   const content=r.action==="publish"?safeSnapshot(r,cleanHTML,plainHTML):null;
   if(r.action==="publish"&&!content)throw Error("Contenu invalide.");
   // Withdraw old audience and clear old content BEFORE the new version is copied.
   for(const p of projections)await setProjection(p,blank(r,d.id,now),[]);
   if(!latest())return;
   if(r.action==="publish"){
    if(projections.length>1)throw Error("Projections en double, retirées par précaution.");
    let p=projections[0];
    if(!p){
     const f=blank(r,d.id,now);
     p=await create({name:"Codex · Note partagée",folder:folder()||null,ownership:nativeOwnership(null,[],current().id),pages:[],flags:{[scope]:{[PROJECTION_FLAG]:f}}});
     if(!p?.id||!projectionRecord(p,people())||!projectionACL(p,[],people()))throw Error("Création de projection privée non confirmée.");
     projections=[p];
    }
    if(!latest())return;
    await setProjection(find(p.id)||p,{...blank(r,d.id,now),active:true,recipients:selected,...content,updated:now()},[r.author,...selected]);
   }
   ok=true;
  }catch(err){
   log(err);
   // Fail closed on all known matching projections; never touch a nontechnical journal.
   if(running())for(const p of targets(d,r))try{await setProjection(p,blank(r,d.id,now),[]);}catch(e){log(e);}
  }
  const doc=latest();
  if(doc)try{await doc.update({[path(RECEIPT_FLAG)]:{operation:r.operation,status:ok?"ok":"error"}});}catch(err){log(err);}
 }
 async function scan(){
  if(!running()||busy)return;
  busy=true;
  try{
   const snapshot=all(), byId=new Map(snapshot.map(d=>[d.id,d])), accounts=people();
   // If the request was deleted or its native ownership was changed, withdraw its projection.
   for(const p of snapshot){
    if(!running())break;
    const r=projectionRecord(p,accounts);if(!r?.active)continue;
    const d=byId.get(r.requestId),q=d&&requestRecord(d,accounts);
    if(!q||q.author!==r.author||q.noteId!==r.noteId)try{await setProjection(p,blank(r,r.requestId,now),[]);}catch(err){log(err);}
   }
   for(const d of snapshot){
    if(!running())break;
    const r=requestRecord(d,accounts);if(!r||flag(d,RECEIPT_FLAG)?.operation===r.operation)continue;
    await process(d,r);
   }
  }finally{busy=false;}
 }
 return {scan};
}
