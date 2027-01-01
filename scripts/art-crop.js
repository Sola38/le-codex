/* Non-destructive display geometry, independent of Foundry permissions or files. */
const bounded=(v,min,max,def)=>typeof v==="number"&&Number.isFinite(v)?Math.round(Math.max(min,Math.min(max,v))*100)/100:def;
export function normalizeCrop(v){
 return {fit:v?.fit==="contain"?"contain":"cover",x:bounded(v?.x,0,100,50),y:bounded(v?.y,0,100,50),zoom:bounded(v?.zoom,1,3,1)};
}
export function normalizeArtCrop(v){
 return {portrait:normalizeCrop(v?.portrait),thumbnail:normalizeCrop(v?.thumbnail)};
}
export function storedArtCrop(v){
 const c=normalizeArtCrop(v),d=normalizeArtCrop();
 return JSON.stringify(c)===JSON.stringify(d)?undefined:c;
}
export function cropStyle(v){
 const c=normalizeCrop(v);
 return "--cx-crop-fit:"+c.fit+";--cx-crop-x:"+c.x+"%;--cx-crop-y:"+c.y+"%;--cx-crop-zoom:"+c.zoom;
}
// CSS object-position and transform-origin use the same normalized focal point.
// A positive pointer delta moves the drawn image in the same direction.
export function dragCrop(v,width,height,naturalWidth,naturalHeight,dx,dy){
 const c=normalizeCrop(v);
 if(![width,height,naturalWidth,naturalHeight,dx,dy].every(Number.isFinite)||Math.min(width,height,naturalWidth,naturalHeight)<=0)return c;
 const scale=(c.fit==="contain"?Math.min:Math.max)(width/naturalWidth,height/naturalHeight)*c.zoom;
 const freeX=width-naturalWidth*scale,freeY=height-naturalHeight*scale;
 return normalizeCrop({...c,x:Math.abs(freeX)<0.5?c.x:c.x+dx/freeX*100,y:Math.abs(freeY)<0.5?c.y:c.y+dy/freeY*100});
}
