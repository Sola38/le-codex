import {createShareRelay,isShareRequest,isSharedNoteDocument,SHARED_NOTE_FOLDER} from "./shared-notes.js";
import {createCodex} from "./codex.js";

const ID = "le-codex";
const key = k => "LECODEX." + k;
const t = k => game.i18n.localize(key(k));
const setting = k => game.settings.get(ID, k);

let shareRelay=null;
let current = null, opening = null, timer = null, pending = false, fullRefresh = false, reconcile = false, refreshing = false, firstPending = null, retryDelay = 1200;
function report(err) {
  console.error("Le Codex", err);
  ui.notifications.error(t("OpenError") + " " + (err?.message || String(err)));
}

async function openCodex() {
  if (!game.ready) { ui.notifications.warn(t("NotReady")); return null; }
  if (opening) return opening;
  if (current?.rendered) {
    current.bringToFront?.();
    return current;
  }
  opening = (async () => {
    try { current = await createCodex({bridgeEnabled: () => setting("contractBridge")}); return current; }
    catch (err) { report(err); return null; }
    finally { opening = null; }
  })();
  return opening;
}

function schedule(delay=900) {
  clearTimeout(timer);
  timer = setTimeout(flush, delay);
}
function requestRefresh(needsContracts=false, shareOnly=false) {
  if (!game.ready || !current?.rendered || !setting("autoRefresh")) return;
  if (!pending) firstPending = Date.now();
  pending = true;
  reconcile ||= needsContracts;
  fullRefresh ||= !shareOnly || needsContracts;
  // Trailing debounce, with a bound so continuous events cannot starve the refresh.
  // An existing retry for an open editor is retained rather than restarted.
  if (!refreshing && retryDelay === 1200) schedule(Math.max(0, Math.min(900, 5000-(Date.now()-firstPending))));
  else if (!timer && !refreshing) schedule(retryDelay);
}
async function flush() {
  timer = null;
  if (!current?.rendered || !setting("autoRefresh")) { pending = reconcile = fullRefresh = false; firstPending = null; retryDelay = 1200; return; }
  if (!pending) return;
  if (refreshing) { schedule(1200); return; }
  const controller = current.codexController;
  if (!controller) { schedule(1200); return; }
  const wantContracts = reconcile, wantFull = fullRefresh;
  pending = reconcile = fullRefresh = false; firstPending = null;
  refreshing = true;
  try {
    const done = wantFull||!controller.refreshShared?await controller.autoRefresh(wantContracts):await controller.refreshShared();
    if (!done) {
      pending = true; reconcile ||= wantContracts; fullRefresh ||= wantFull;
      firstPending ??= Date.now();
      retryDelay = Math.min(5000, retryDelay * 2);
    } else retryDelay = 1200;
  } catch (err) { console.warn("Le Codex : actualisation", err); }
  finally {
    refreshing = false;
    if (pending) schedule(retryDelay);
  }
}

function isContractChange(doc) {
  if (!doc) return false;
  const reg = d => ["wanted","work","missions"].includes(d?.getFlag?.("world","lbdMercenaryRegistry"));
  return doc.documentName === "JournalEntryPage"
    ? !!doc.getFlag?.("world","lbdMercenaryContractV1") || reg(doc.parent)
    : doc.documentName === "JournalEntry" && reg(doc);
}
function changed(doc) {
  if(shareRelay&&isShareRequest(doc))void shareRelay.scan().catch(err=>console.warn("Codex : relais de notes",err));
  if (!current?.rendered || !setting("autoRefresh")) return;
  if(isSharedNoteDocument(doc)){requestRefresh(false,true);return;}
  const contracts = isContractChange(doc);
  // Only react to relevant documents; no write on Codex's own technical journal events.
  if (contracts || current.codexController?.isRelevantDocument(doc)) requestRefresh(contracts);
}
function addJournalButton(_app, element) {
  if (!(element instanceof HTMLElement) || element.querySelector("[data-le-codex-launch]")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.leCodexLaunch = "true";
  button.className = "le-codex-launch";
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-book-open";
  icon.setAttribute("aria-hidden", "true");
  button.append(icon, document.createTextNode(" " + t("Open")));
  button.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); void openCodex(); });
  const header = element.querySelector(".directory-header, .header-actions");
  if (header) header.append(button);
  else element.prepend(button);
}

Hooks.once("init", () => {
  game.settings.register(ID, "autoRefresh", {
    name:key("AutoRefresh"), hint:key("AutoRefreshHint"), scope:"client", config:true, type:Boolean, default:true,
    onChange: enabled => { if(enabled) requestRefresh(true); }
  });
  game.settings.register(ID, "contractBridge", {
    name:key("ContractBridge"), hint:key("ContractBridgeHint"), scope:"world", config:true, type:Boolean, default:true,
    onChange: enabled => { if(enabled) requestRefresh(true); }
  });
  game.keybindings.register(ID, "open", {
    name:key("Open"), hint:key("OpenHint"), editable:[{key:"KeyC", modifiers:["Alt","Shift"]}],
    restricted:false, onDown: () => { if(!game.ready)return false; void openCodex(); return true; }
  });
  // Native token tool, available to players and GM. A second entry point is in Journaux.
  Hooks.on("getSceneControlButtons", controls => {
    const tools = controls?.tokens?.tools;
    if (!tools || Array.isArray(tools)) return;
    tools.leCodex = {name:"leCodex",title:key("Open"),icon:"fa-solid fa-book-open",order:Math.max(0,...Object.values(tools).map(tool=>Number(tool.order)||0))+1,button:true,visible:true,onChange:()=>{void openCodex();}};
  });
  Hooks.on("renderJournalDirectory", addJournalButton);
  for (const kind of ["JournalEntry","JournalEntryPage","Actor","Item","Scene","RollTable","Cards","Playlist"]) {
    for (const operation of ["create","update","delete"]) Hooks.on(operation+kind, changed);
  }
});

Hooks.once("ready", () => {
  if(game.user.isGM){
    // Persistent queue: active GM processes private requests even when Codex is closed.
    shareRelay=createShareRelay({
      documents:()=>game.journal.contents,users:()=>game.users.contents,current:()=>game.user,
      isActiveGM:()=>game.users.activeGM?.id===game.user.id,
      create:data=>CONFIG.JournalEntry.documentClass.create(data),
      folder:()=>game.folders.contents.find(f=>f.type==="JournalEntry"&&f.getFlag?.("world","codexFolderV1")?.role===SHARED_NOTE_FOLDER)?.id,
      log:err=>console.warn("Codex : relais de notes",err)
    });
    const check=()=>void shareRelay.scan().catch(err=>console.warn("Codex : relais de notes",err));
    check();setInterval(check,2500);
  }
  game.modules.get(ID).api = Object.freeze({open:openCodex, refresh:()=>requestRefresh(true), version:"1.0.0"});
});
