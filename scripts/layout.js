/* Layout is presentation only: no campaign data or document permissions. */
export const LAYOUT_MODES=Object.freeze(["classic","compact","immersive"]);
export function normalizeLayout(p={}){
 if(!p||typeof p!=="object")p={};
 return {layoutMode:LAYOUT_MODES.includes(p.layoutMode)?p.layoutMode:"classic",immersiveNav:typeof p.immersiveNav==="boolean"?p.immersiveNav:false,immersiveRail:typeof p.immersiveRail==="boolean"?p.immersiveRail:false};
}
export function layoutVisibility(preferences,{home=false,editing=false}={}){
 const p=normalizeLayout(preferences),immersive=p.layoutMode==="immersive";
 return {mode:p.layoutMode,immersive,navOpen:!immersive||p.immersiveNav,railOpen:!home&&(!immersive||p.immersiveRail||editing),railLocked:immersive&&!home&&editing,railAvailable:!home};
}
export function toggleLayoutPanel(preferences,panel,context={}){
 const p=normalizeLayout(preferences),v=layoutVisibility(p,context);
 if(!v.immersive)return p;
 if(panel==="nav")p.immersiveNav=!p.immersiveNav;
 if(panel==="rail"&&v.railAvailable&&!v.railLocked)p.immersiveRail=!p.immersiveRail;
 return p;
}
