/* A rotating 5 km window at the selected spot. Elevation, colour and the
   selected road share a pixel extent, including at the antimeridian. */
const ScoutTerrain=(()=>{
  'use strict';
  const {clamp,delta}=ScoutGeo,T=TerrainEngine;
  function extent(p){
    const w=5,dy=w/222.39,dx=dy/Math.cos(p.lat*Math.PI/180);
    return {target:p,w,north:p.lat+dy,south:p.lat-dy,west:p.lon-dx,east:p.lon+dx};
  }
  function build(r,mosaic,N){
    const {nw,se,sample,z}=mosaic,mesh=[],mid=(N-1)/2;
    const center=TerrainData.xy(r.target.lat,r.target.lon,z),size=256*2**z;
    r.min=Infinity;r.max=-Infinity;
    for(let j=0;j<N;j++)for(let i=0;i<N;i++){
      const u=i/(N-1),v=j/(N-1);
      const h=(i===mid&&j===mid)?sample(...center):sample(nw[0]+(se[0]-nw[0])*u,nw[1]+(se[1]-nw[1])*v);
      if(!Number.isFinite(h)||h<-11000||h>9100)throw Error('Missing terrain');
      mesh.push({x:u-.5,y:v-.5,h,u,v});
      r.min=Math.min(r.min,h);r.max=Math.max(r.max,h);
    }
    const step=r.w*1000/(N-1);
    for(let i=0;i<mesh.length;i++){
      const p=mesh[i],a=i%N?mesh[i-1]:p,b=(i+1)%N?mesh[i+1]:p,c=mesh[i-N]||p,d=mesh[i+N]||p;
      p.dx=(b.h-a.h)/(step*(a===p||b===p?1:2));p.dy=(d.h-c.h)/(step*(c===p||d===p?1:2));
    }
    // Smooth normals across a one-cell neighbourhood, preserving every
    // original height, road anchor and summit.
    const derivatives=new Float32Array(mesh.length*2);
    for(let i=0;i<mesh.length;i++){
      derivatives[i*2]=mesh[i].dx;derivatives[i*2+1]=mesh[i].dy;
    }
    for(let j=1;j<N-1;j++)for(let i=1;i<N-1;i++){
      const k=j*N+i,p=mesh[k],n=k*2;
      p.dx=(2*derivatives[n]+derivatives[n-2*N]+derivatives[n+2*N])*.25;
      p.dy=(2*derivatives[n+1]+derivatives[n-1]+derivatives[n+3])*.25;
    }
    const lines=[],points=r.target.road?.pts||[];
    const uv=q=>({u:delta(q.x-nw[0]/size)*size/(se[0]-nw[0]),v:(q.y*size-nw[1])/(se[1]-nw[1])});
    for(let i=1;i<points.length&&lines.length<4000;i++){
      const seg=T.clipSegment(uv(points[i-1]),uv(points[i]));
      if(seg)T.drapeSegment(seg[0],seg[1],N,mesh,r,(a,b)=>{lines.push({a,b,rgb:[1,.75,.29],width:2.6})});
    }
    const color=p=>{
      const stops=[[44,98,91],[103,150,100],[178,177,111],[187,145,94],[242,230,197]];
      const v=(p.h-r.min)/Math.max(1,r.max-r.min)*4,i=Math.min(3,Math.floor(v));
      return stops[i].map((c,j)=>c+(stops[i+1][j]-c)*(v-i));
    };
    return {r,N,mesh,color,point:mesh[(mesh.length-1)/2],route:{lines},exag:Math.min(4,3100/Math.max(1,r.max-r.min))};
  }
  if(typeof document==='undefined')return {build,extent};
  const layer=$('stage'),base=$('land'),c=$('relief'),tc=c.getContext('2d'),pin=$('anchor');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let gpu=null,tested=false,active=false,spot=null,model=null,run=0,loading=false;
  let style='photo',surfaces={},layerTicket=0,loadingLayer=false;
  const surface=()=>surfaces[style]||null;
  let spinning=!reduced.matches,roads=true,az=-.6,pitch=.71,zoom=1,pan={x:0,y:0};
  let last=0,req=0,gesture=null,interact=()=>{},W=0,H=0;
  const fingers=new Map(),light=[-.6,-.5,.88];
  const note=text=>{$('terrainNote').textContent=text;$('terrainNote').hidden=!text};
  function reset(){zoom=1;pan={x:0,y:0};az=-.6;pitch=.71;paint()}
  function buttons(){
    $('spin').setAttribute('aria-pressed',String(spinning));
    $('spin').title=spinning?'Pause rotation':'Start rotation';
    $('spin').setAttribute('aria-label',$('spin').title);
    $('spinIcon').setAttribute('href',spinning?'#pause':'#orbit');
    for(const name of ['photo','osm','relief'])$(name+'3d').setAttribute('aria-pressed',String(style===name));
  }
  function credits(){
    if(!active)return;
    const photo=style==='photo'&&surface();
    $('satCredit').hidden=!photo;
    $('terrainCredit').hidden=false;
    $('osmTop').hidden=style!=='osm';
    if(photo){
      const modern=photo.year==='2024';
      $('vintage').textContent=modern?'2024':'2016 & 2017';
      $('license').textContent=modern?'CC BY-NC-SA 4.0':'CC BY 4.0';
      $('license').href='https://creativecommons.org/licenses/'+(modern?'by-nc-sa':'by')+'/4.0/';
    }
  }
  function useGPU(){
    if(tested)return;
    tested=true;
    try{gpu=new T.Renderer(base)}catch{gpu=null}
    base.hidden=!gpu;
  }
  function updateSurface(){
    if(!active||!model)return;
    const {mesh,N,r,color,route}=model;
    if(gpu){
      try{
        if(gpu.mesh!==mesh){gpu.setTerrain(mesh,N,r);gpu.setVectors('road',route)}
        gpu.setColors(surface()||'relief',color,surface());
      }catch{gpu=null;base.hidden=true}
    }
    credits();paint();
  }
  function paint(){if(active&&model&&!document.hidden&&!req)req=requestAnimationFrame(frame)}
  function camera(){
    const size=T.cameraFrame(W,H,model.r,model.exag,zoom);
    // A portrait display has extra vertical space. Fill its width with the
    // model while retaining a stable rotation axis, even on steep terrain.
    size.scale*=Math.min(1.035,Math.max(1,H/W*.87));
    return {...size,fx:0,fy:0,pan};
  }
  function frame(now){
    req=0;
    if(!active||!model||document.hidden)return;
    const dt=last?Math.max(0,now-last):0;
    if(spinning&&dt>0&&dt<(gpu?15:34)){paint();return}
    if(spinning)az=(az+Math.min(dt,120)*Math.PI/30000)%(Math.PI*2);
    last=now;
    if(!W||!H)return;
    const {r,mesh,N,point,exag,route,color}=model;
    const cam=camera(),visible={road:roads&&route.lines.length?route:null};
    const projection=(p,w,h,b)=>T.project(p,w,h,cam,az,pitch,r,exag,b);
    if(gpu){
      try{
        gpu.draw({W,H,d:ScoutSurfaces.resolution(true,spinning,W,H,devicePixelRatio||1),az,pitch,frame:cam,
          exag,opacity:1,satellite:!!surface(),light},visible);
      }catch{gpu=null;base.hidden=true}
    }
    if(!gpu){
      const d=ScoutSurfaces.resolution(false,spinning,W,H,devicePixelRatio||1);
      const w=Math.max(1,Math.round(W*d)),h=Math.max(1,Math.round(H*d));
      if(c.width!==w||c.height!==h){c.width=w;c.height=h}
      tc.setTransform(w/W,0,0,h/H,0,0);
      drawTerrainCPU(W,H,visible,{terrain:c,tc,mesh,N,mode:surface()?(style==='photo'?'satellite':'osm'):'elevation',
        satellite:surfaces.photo,osmRaster:surfaces.osm,
        exag,sunTime:0,sunVector:()=>light,blendValue:()=>1,projection,color,css:rgb=>'rgb('+rgb.join(',')+')'});
    }
    const anchor=projection(point,W,H);
    pin.style.transform='translate('+anchor.x+'px,'+anchor.y+'px)';
    $('northArrow').style.transform='rotate('+az+'rad)';
    if(spinning)paint();
  }
  function cancelLayer(){
    layerTicket++;loadingLayer=false;
  }
  function layerMessage(){
    const missing=style!=='relief'&&!surface(),partial=surface()?.partial;
    $('retry3d').hidden=!(missing||partial);
    note(missing?(style==='osm'?'OSM unavailable. Showing relief.':'Satellite imagery unavailable. Showing relief.'):
      partial?'Gaps show elevation colours.':'');
  }
  async function changeStyle(name,retry=false){
    if(!active)return;
    style=name;buttons();cancelLayer();credits();
    $('retry3d').hidden=true;
    if(loading||!model){
      if(!loading&&spot)$('retry3d').hidden=false;
      return;
    }
    updateSurface();
    if(style==='relief'||(surface()&&!retry)){layerMessage();return}
    const stamp=layerTicket,id=run,live=()=>active&&run===id&&stamp===layerTicket;
    loadingLayer=true;note(style==='osm'?'Loading OpenStreetMap…':'Adding satellite imagery…');
    try{
      const tex=await ScoutSurfaces.texture(name,model.r,live);
      if(live()&&tex){surfaces[name]=tex;updateSurface()}
    }catch{/* A missing map leaves the elevation surface visible. */}
    finally{if(live()){loadingLayer=false;layerMessage()}}
  }
  async function load(p){
    cancelLayer();
    const id=++run,live=()=>active&&id===run;
    const hold=!!model&&$('viewer').classList.contains('clean');
    if(!hold){model=null;surfaces={};layer.classList.remove('ready')}
    layer.classList.toggle('pending',hold);
    spot=p;loading=true;last=0;useGPU();
    $('heightLabel').textContent='';credits();
    note('Building 3D terrain…');$('retry3d').hidden=true;
    const region=extent(p);
    const z=clamp(Math.round(Math.log2(1.45*40075*Math.cos(p.lat*Math.PI/180)/region.w)),6,13);
    try{
      let tiles;
      try{tiles=await TerrainData.elevationMosaic(region,z,live)}
      catch{if(!live())return;tiles=await TerrainData.elevationMosaic(region,z-1,live)}
      if(!live())return;
      // 241² vertices plus edge walls fit within WebGL 1's index budget.
      const nextModel=build(region,tiles,gpu?241:113);
      const requested=style,stamp=layerTicket;
      let raster=null;
      if(hold&&requested!=='relief'){
        try{raster=await ScoutSurfaces.texture(requested,region,()=>live()&&stamp===layerTicket)}catch{}
      }
      if(!live())return;
      surfaces={};if(raster)surfaces[requested]=raster;
      model=nextModel;loading=false;
      layer.classList.remove('pending');layer.classList.add('ready');
      $('heightLabel').textContent=Math.round(model.point.h).toLocaleString()+' m · 5 km view';
      if(hold&&stamp===layerTicket){updateSurface();layerMessage()}
      else changeStyle(style);
    }catch{
      if(live()){
        model=null;surfaces={};layer.classList.remove('pending','ready');credits();
        loading=false;note('Terrain unavailable here. Try another spot or switch to Satellite.');
        $('retry3d').hidden=false;
      }
    }
  }
  function spin(on){spinning=on;last=0;buttons();paint()}
  $('spin').onclick=()=>spin(!spinning);
  for(const name of ['photo','osm','relief'])$(name+'3d').onclick=()=>changeStyle(name);
  $('retry3d').onclick=()=>model?changeStyle(style,true):load(spot);
  function enter(p,showRoad,stop){
    active=true;interact=stop;roads=showRoad;layer.hidden=false;buttons();
    W=c.clientWidth;H=c.clientHeight;
    if(!p){
      run++;cancelLayer();spot=model=null;surfaces={};loading=false;layer.classList.remove('ready','pending');note('Finding a spot…');
      $('heightLabel').textContent='';$('retry3d').hidden=true;credits();return;
    }
    if(p===spot&&(loading||loadingLayer)){credits();return}
    if(p!==spot||!model||model.r.target!==p){pan={x:0,y:0};load(p)}
    else changeStyle(style);
  }
  function leave(){
    if(!active)return;
    active=false;run++;cancelLayer();loading=false;last=0;layer.hidden=true;fingers.clear();gesture=null;
    cancelAnimationFrame(req);req=0;$('northArrow').style.transform='';
  }
  function scaleBy(factor,from={x:0,y:0},to=from){
    if(!model)return;
    const old=camera().scale;zoom=clamp(zoom*factor,.6,7);
    pan=T.panZoom(pan,from,to,old,camera().scale);paint();
  }
  const measure=()=>{
    const [a,b]=fingers.values();
    return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,span:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}:a;
  };
  const pos=e=>{const b=c.getBoundingClientRect();return {x:e.clientX-b.left-b.width/2,y:e.clientY-b.top-b.height/2}};
  c.onpointerdown=e=>{
    if(e.button!==0||fingers.size>=2)return;
    c.setPointerCapture(e.pointerId);fingers.set(e.pointerId,pos(e));gesture=measure();
  };
  c.onpointermove=e=>{
    if(!fingers.has(e.pointerId)||!gesture||!model)return;
    const prev=gesture;fingers.set(e.pointerId,pos(e));gesture=measure();
    const dx=gesture.x-prev.x,dy=gesture.y-prev.y;
    if(!dx&&!dy&&prev.span===gesture.span)return;
    interact();spin(false);
    if(gesture.span)scaleBy(gesture.span/prev.span,prev,gesture);
    else if(e.shiftKey)scaleBy(1,prev,gesture);
    else{az+=dx*.009;pitch=clamp(pitch+dy*.006,.16,Math.PI/2);paint()}
  };
  c.onpointerup=c.onlostpointercapture=c.onpointercancel=e=>{
    fingers.delete(e.pointerId);gesture=fingers.size?measure():null;
  };
  c.addEventListener('wheel',e=>{e.preventDefault();interact();scaleBy(Math.exp(clamp(-e.deltaY*.002,-.45,.45)),pos(e))},{passive:false});
  c.onkeydown=e=>{
    if(!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp','+','=','-','0',' '].includes(e.key))return;
    e.preventDefault();interact();
    if(e.key===' ')spin(!spinning);
    else if(e.key==='0')reset();
    else if(e.key.length===1)scaleBy(e.key==='-'?.8:1.25);
    else{
      spin(false);
      az+=e.key==='ArrowLeft'?-.16:e.key==='ArrowRight'?.16:0;
      pitch=clamp(pitch+(e.key==='ArrowUp'?-.1:e.key==='ArrowDown'?.1:0),.16,Math.PI/2);paint();
    }
  };
  new ResizeObserver(()=>{W=c.clientWidth;H=c.clientHeight;paint()}).observe(c);
  document.addEventListener('visibilitychange',()=>{last=0;paint()});
  base.addEventListener('webglcontextlost',e=>{e.preventDefault();gpu=null;base.hidden=true;paint()});
  base.addEventListener('webglcontextrestored',()=>{
    tested=false;c.width=1;useGPU();updateSurface();
  });
  return {enter,leave,scaleBy,reset,spin,busy:()=>active&&(loading||loadingLayer),showRoad:on=>{roads=on;paint()}};
})();
if(typeof module!=='undefined')module.exports=ScoutTerrain;
