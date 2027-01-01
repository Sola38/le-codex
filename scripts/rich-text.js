const escapeHTML=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const richTags=new Set("P DIV BR H2 H3 H4 UL OL LI B STRONG EM I U S STRIKE SPAN BLOCKQUOTE FONT".split(" "));
export function rgbHex(v){
 v=String(v||"").trim().toLowerCase();
 if(/^#[0-9a-f]{6}$/.test(v))return v;
 if(/^#[0-9a-f]{3}$/.test(v))return "#"+v.slice(1).split("").map(x=>x+x).join("");
 const m=v.match(/^rgb\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\s*\)$/);
 return m&&m.slice(1).every(n=>Number(n)<=255)?"#"+m.slice(1).map(n=>Number(n).toString(16).padStart(2,"0")).join(""):null;
}
export function cleanRich(html){
 const t=document.createElement("template");t.innerHTML=String(html??"");
 const blocked=new Set("SCRIPT STYLE IFRAME OBJECT EMBED FORM INPUT BUTTON VIDEO AUDIO SVG MATH LINK META TEMPLATE NOSCRIPT CANVAS SLOT IMG".split(" "));
 function walk(n){
  if(n.nodeType===3)return escapeHTML(n.textContent);
  if(n.nodeType!==1||blocked.has(n.tagName)||n.hasAttribute("hidden")||n.getAttribute("aria-hidden")==="true"||n.style?.display==="none"||["hidden","collapse"].includes(n.style?.visibility))return "";
  const inner=Array.from(n.childNodes).map(walk).join("");
  if(!richTags.has(n.tagName))return inner;
  if(n.tagName==="BR")return "<br>";
  const tag=n.tagName==="FONT"?"span":n.tagName.toLowerCase(),st=n.style,styles=[];
  const align=st.textAlign||n.getAttribute("align");if(["left","right","center","justify"].includes(align))styles.push("text-align:"+align);
  if(["bold","700","600"].includes(st.fontWeight))styles.push("font-weight:700");else if(["normal","400"].includes(st.fontWeight))styles.push("font-weight:400");
  if(["italic","normal"].includes(st.fontStyle))styles.push("font-style:"+st.fontStyle);
  const dec=st.textDecorationLine||st.textDecoration;if(/^(none|underline|line-through)( (underline|line-through))?$/.test(dec))styles.push("text-decoration:"+dec);
  const legacySize={"1":12,"2":14,"3":16,"4":18,"5":22,"6":26,"7":32}[n.getAttribute("size")];
  const size=legacySize||(/^(?:\d{1,2})px$/.test(st.fontSize)?Number.parseInt(st.fontSize):0);
  if(size>=12&&size<=36)styles.push("font-size:"+size+"px");
  const ink=rgbHex(st.color||n.getAttribute("color")||n.getAttribute("data-cx-ink"));if(ink)styles.push("color:"+ink);
  const attr=(styles.length?' style="'+styles.join(";")+'"':"")+(ink?' data-cx-ink="'+ink+'"':"");
  return "<"+tag+attr+">"+inner+"</"+tag+">";
 }
 return Array.from(t.content.childNodes).map(walk).join("");
}
export function plainRich(html){
 const t=document.createElement("template");t.innerHTML=cleanRich(html);
 function walk(n){if(n.nodeType===3)return n.textContent;if(n.nodeType!==1)return "";if(n.tagName==="BR")return "\n";return Array.from(n.childNodes).map(walk).join("")+(["P","DIV","H2","H3","H4","LI","BLOCKQUOTE"].includes(n.tagName)?"\n":"");}
 return Array.from(t.content.childNodes).map(walk).join("").trim();
}
