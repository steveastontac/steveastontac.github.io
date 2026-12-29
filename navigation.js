'use strict';
const contacts=new Map(),minZoom=.45,maxZoom=20;
let drag=null,pinch=null,panMode=false,pan={x:0,y:0};
function navigationHint(){
  if(profileMode)return;
  $('viewHint').innerHTML=panMode?
    'Drag to pan · pinch or scroll to zoom<br>Turn Pan off to rotate':
    'Drag to rotate · pinch or scroll to zoom<br>Shift-drag or use two fingers to pan';
}
function setPanMode(on){
  panMode=on;
  $('panMode').setAttribute('aria-pressed',String(on));
  $('panMode').classList.toggle('active',on);
  terrain.classList.toggle('pan',on);
  navigationHint();
}
function scaleAt(z){
  return TerrainEngine.cameraFrame(terrain.clientWidth,terrain.clientHeight,region,exag,z).scale;
}
function centreOn(point){
  const view=viewFrame(0,0);
  // Unit scale and zero translation give the offset required to put any
  // marker under the centre, independent of zoom and viewport dimensions.
  view.scale=1;view.pan={x:0,y:0};
  const p=TerrainEngine.project(point,0,0,view,az,pitch,region,exag);
  pan={x:-p.x,y:-p.y};render();
}
function positionDelta(offset,dx,dy){
  // Allow every corner to reach the centre. Limit dragging far into empty space.
  const z=(region.max-region.min)*exag/(region.w*1000);
  const radius=Math.hypot(.71,z+.055)*(focusAnchor?2:1);
  return {x:clamp(offset.x+dx,-radius,radius),y:clamp(offset.y+dy,-radius,radius)};
}
function zoomAt(next,from={x:0,y:0},to=from,oldZoom=zoom,oldPan=pan){
  if(!mesh)return;
  const z=clamp(next,minZoom,maxZoom);
  const offset=TerrainEngine.panZoom(oldPan,from,to,scaleAt(oldZoom),scaleAt(z));
  pan=positionDelta(offset,0,0);zoom=z;render();
}
function resetZoom(){
  endFocus();pan={x:0,y:0};zoom=1;render();
}
function reset(){clearGesture();setPanMode(false);resetZoom();az=-.65;pitch=.78;render()}
$('reset').onclick=reset;
$('panMode').onclick=()=>setPanMode(!panMode);
$('north').onclick=()=>{az=0;render()};
$('plus').onclick=()=>zoomAt(zoom*1.3);
$('minus').onclick=()=>zoomAt(zoom/1.3);
$('zoomReadout').onclick=resetZoom;
const pointer=e=>{
  const rect=terrain.getBoundingClientRect();
  return {x:e.clientX-rect.left-rect.width/2,y:e.clientY-rect.top-rect.height/2};
};
function gesture(){
  const [a,b]=contacts.values();
  return {pos:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},span:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}
function clearGesture(){
  contacts.clear();drag=pinch=null;terrain.classList.remove('dragging');
}
terrain.oncontextmenu=e=>e.preventDefault();
terrain.onpointerdown=e=>{
  if(!mesh||![0,1,2].includes(e.button)||contacts.size>=2)return;
  terrain.setPointerCapture(e.pointerId);
  const pt=pointer(e);
  contacts.set(e.pointerId,pt);
  if(contacts.size===2){pinch={...gesture(),zoom,pan};drag=null}
  else drag={...pt,az,pitch,pan,moved:false,move:panMode||e.shiftKey||e.button!==0,tappable:e.button===0&&!e.shiftKey};
};
terrain.onpointermove=e=>{
  if(!contacts.has(e.pointerId))return;
  const pt=pointer(e);contacts.set(e.pointerId,pt);
  if(pinch){
    const now=gesture();
    zoomAt(pinch.zoom*now.span/pinch.span,pinch.pos,now.pos,pinch.zoom,pinch.pan);
    return;
  }
  const dx=pt.x-drag.x,dy=pt.y-drag.y;
  if(!drag.moved){
    if(Math.hypot(dx,dy)<=4)return;
    drag.moved=true;terrain.classList.add('dragging');
    // After a pan, orbit around the visible terrain rather than a distant centre.
    if(!drag.move&&(Math.abs(pan.x)+Math.abs(pan.y)>.0001)){
      const W=terrain.clientWidth,H=terrain.clientHeight;
      const i=pickTerrain(W/2,H/2,W,H);
      if(i>=0){drag.pivot=mesh[i];drag.screen=projection(drag.pivot,W,H)}
    }
  }
  if(drag.move){
    const s=scaleAt(zoom);pan=positionDelta(drag.pan,dx/s,dy/s);
  }else{
    az=drag.az+dx*.009;pitch=clamp(drag.pitch+dy*.007,.22,1.48);
    if(drag.pivot){
      const W=terrain.clientWidth,H=terrain.clientHeight,view=viewFrame(W,H);
      view.pan=drag.pan;
      const p=TerrainEngine.project(drag.pivot,W,H,view,az,pitch,region,exag);
      pan=positionDelta(drag.pan,(drag.screen.x-p.x)/view.scale,(drag.screen.y-p.y)/view.scale);
    }
  }
  render();
};
function endContact(e){
  if(!contacts.delete(e.pointerId))return;
  pinch=null;
  if(contacts.size){
    // Continue panning after a pinch, without triggering rotation or a tap.
    drag={...contacts.values().next().value,az,pitch,pan,move:true,moved:true,tappable:false};return;
  }
  const pt=pointer(e);
  const tap=e.type==='pointerup'&&drag?.tappable&&!drag.moved&&Math.hypot(pt.x-drag.x,pt.y-drag.y)<=5;
  clearGesture();if(!tap)return;
  if(expanded==='terrain'){exitTerrain();return}
  if(!mesh)return;
  const b=terrain.getBoundingClientRect(),tx=e.clientX-b.left,ty=e.clientY-b.top;
  if(!profileMode&&tapTerrainPin(tx,ty))return;
  const i=pickTerrain(tx,ty,b.width,b.height);
  if(i<0)return;
  if(profileMode){
    if(profileRoad||pickRoadMode){pickRoute(tx,ty,b.width,b.height,i);return}
    if(profilePoints.length===2)profilePoints=[];
    profilePoints.push(i);refreshProfile();
  }else{selected=i;inspectPoint(i)}
  render();
}
terrain.onpointerup=terrain.onpointercancel=terrain.onlostpointercapture=endContact;
terrain.addEventListener('wheel',e=>{
  if(!mesh||contacts.size)return;
  e.preventDefault();
  const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?terrain.clientHeight:1);
  zoomAt(zoom*Math.exp(-clamp(delta,-150,150)*.0018),pointer(e));
},{passive:false});
terrain.onkeydown=e=>{
  if(!mesh||e.ctrlKey||e.metaKey||e.altKey)return;
  const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(dir){const d=(e.shiftKey?100:40)/scaleAt(zoom);pan=positionDelta(pan,dir[0]*d,dir[1]*d);render()}
  else if(e.key==='+'||e.key==='=')zoomAt(zoom*1.3);
  else if(e.key==='-')zoomAt(zoom/1.3);
  else if(e.key==='0')reset();
  else if(e.key.toLowerCase()==='p')setPanMode(!panMode);
  else return;
  e.preventDefault();
};
