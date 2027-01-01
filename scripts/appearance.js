export const THEME_PALETTES={"paper":["#f3eee1","#e9e1d0","#29271f","#704a24","#baa88d","#51412d","#694a33","#fff5e3","#e6c58e","#3d3224"],"magic":["#f0e9f4","#e4d8ec","#302139","#68377f","#b9a2c6","#4d2d59","#321d3e","#fbf3ff","#e4bceb","#3e2649"],"night":["#1b1215","#29191e","#fff0e8","#ff9aa1","#79505a","#2e1018","#89111e","#fff4eb","#b6192d","#4d0b17"],"future":["#0a142d","#12234b","#eef7ff","#70fff2","#4a78dc","#122456","#1649df","#f2f8ff","#32f9ed","#1538af"],"neutral":["#f5f1ed","#e9ded6","#332a25","#8a4533","#bfb0a4","#e5d2c5","#3d3935","#fff9f3","#a5523b","#685046"],"steam":["#efe1ca","#e5d1b3","#3d2c1f","#784723","#aa8c68","#754b2a","#49311f","#fff3db","#e4b66d","#563c28"],"forest":["#e9eee2","#dce5d2","#293522","#4e612b","#a6b298","#516038","#293f29","#f5fae9","#d0df9e","#37482e"],"rokugan":["#f7efdf","#e8dac0","#38251d","#813627","#b3a083","#642f28","#8c332c","#fff6de","#dfbd78","#422a26"],"space":["#111c27","#1d2937","#ecf5ff","#85dfff","#627e91","#263746","#344957","#f4faff","#8deafa","#1b2b38"],"cyberpunk":["#1a112b","#2c1b40","#f8efff","#ff89dc","#8654a2","#32214b","#492072","#fff3ff","#55f5ea","#25163a"]};
export const MATERIALS={paper:"leather",magic:"leather",night:"aged-leather",future:"metal",space:"metal",cyberpunk:"metal",rokugan:"silk",steam:"bronze",neutral:"linen",forest:"linen"};
export const DEFAULT_IMMERSION=Object.freeze({materialStrength:16,immersiveEffects:true,effectLevel:"light",transitions:true});
export function normalizeImmersion(p={}){
 const d=DEFAULT_IMMERSION;
 return {materialStrength:Number.isFinite(p.materialStrength)?Math.round(Math.max(0,Math.min(50,p.materialStrength))):d.materialStrength,immersiveEffects:typeof p.immersiveEffects==="boolean"?p.immersiveEffects:d.immersiveEffects,effectLevel:["light","balanced","immersive"].includes(p.effectLevel)?p.effectLevel:d.effectLevel,transitions:typeof p.transitions==="boolean"?p.transitions:d.transitions};
}
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
function luminance(c){return c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);}
function ratio(a,b){return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);}
export function safeMaterialAlpha(base,inks,desired){
 const b=rgb(base), ls=inks.map(c=>luminance(rgb(c)));
 const safe=a=>{const low=luminance(b.map(v=>Math.floor(v*(1-a)))),high=luminance(b.map(v=>Math.ceil(v*(1-a)+255*a)));return ls.every(l=>l<low?ratio(l,low)>=4.5:l>high?ratio(l,high)>=4.5:false);};
 let a=Math.floor(Math.max(0,Math.min(.5,desired))*1000)/1000;
 while(a>0&&!safe(a))a=Math.max(0,Math.round((a-.005)*1000)/1000);
 return a;
}
export function materialVeil(base,inks,desired){const a=safeMaterialAlpha(base,inks,desired);return "rgba("+rgb(base).join(",")+","+(1-a).toFixed(3)+")";}

export const MATERIAL_CHOICES=Object.freeze(["auto","leather","aged-leather","metal","silk","bronze","linen"]);
export const AMBIENCE_CHOICES=Object.freeze(["auto","none","dust","magic","blood","scan","neon","petals","gears"]);
const DEFAULT_AMBIENCE={paper:"dust",forest:"dust",magic:"magic",night:"blood",future:"scan",space:"scan",cyberpunk:"neon",rokugan:"petals",steam:"gears",neutral:"none"};
export function normalizeStyleOverrides(p={}){
 return {materialKind:MATERIAL_CHOICES.includes(p?.materialKind)?p.materialKind:"auto",ambienceKind:AMBIENCE_CHOICES.includes(p?.ambienceKind)?p.ambienceKind:"auto"};
}
// Built-in palette selection restores the corresponding default ambience.
// Loading a saved profile intentionally bypasses this operation.
export function styleOverridesForThemeSelection(p={}){
 return {...normalizeStyleOverrides(p),ambienceKind:"auto"};
}
export function resolveStyleOverrides(theme,p={}){
 const safe=Object.hasOwn(THEME_PALETTES,theme)?theme:"paper",v=normalizeStyleOverrides(p);
 return {material:v.materialKind==="auto"?MATERIALS[safe]:v.materialKind,ambience:v.ambienceKind==="auto"?DEFAULT_AMBIENCE[safe]:v.ambienceKind};
}

// Bound any full-area atmosphere by the remaining contrast budget after the material.
export function safeAmbienceAlpha(base,inks,materialStrength,requested){
 const texture=safeMaterialAlpha(base,inks,materialStrength);
 const total=safeMaterialAlpha(base,inks,Math.min(.5,texture+(1-texture)*Math.max(0,Math.min(.5,requested))));
 return Math.max(0,Math.floor(((total-texture)/(1-texture))*1000)/1000);
}
export const AMBIENCE_STRENGTH=Object.freeze({light:.16,balanced:.30,immersive:.48});
