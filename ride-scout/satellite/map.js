/* Map camera and overlays. Only request what is visible. The imagery is
   enlarged above z14, with vector roads staying sharp at every scale. */
const $=id=>document.getElementById(id);
const ScoutMap=(()=>{
  'use strict';
  const {world,geo,wrap,clamp,delta,D,R}=ScoutGeo;
  const c=$('map'),ctx=c.getContext('2d'),cache=new Map(),roadTiles=new Map(),fingers=new Map();
  const note=$('mapNote'),previous=document.createElement('canvas');
  previous.id='lastMap';previous.hidden=true;previous.setAttribute('aria-hidden','true');c.after(previous);
  let fetching=false;
  function finishTransition(){
    if(previous.hidden)return;
    previous.hidden=true;previous.width=previous.height=1;
  }
  let W=0,H=0,z=15,focus=world({lat:12.97,lon:77.59}),spot=null,area=null,sat=true,overlay=true,relief=false;
  let waiting=true,version='2024',baseFailure=false,onPick=()=>{},interrupt=()=>{},raf=0,timer,gesture,grab,jobs=0;
  const scale=()=>256*(2**z);
  function pos(w){return {x:W/2+delta(w.x-focus.x)*scale(),y:H/2+(w.y-focus.y)*scale()}}
  function move(dx,dy){focus={x:wrap(focus.x+dx),y:clamp(focus.y+dy,.005,.995)}}
  const viewport=zoom=>{
    const n=2**zoom,step=scale()/n,l=focus.x*n-W/2/step,t=focus.y*n-H/2/step,tiles=[];
    for(let j=Math.max(0,Math.floor(t));j<Math.min(n,Math.ceil(t+H/step));j++)
      for(let i=Math.floor(l);i<Math.ceil(l+W/step);i++){
        const x=(i+n)%n,y=j,px=(i-l)*step,py=(j-t)*step;
        tiles.push({x,y,z:zoom,px,py,s:step,id:zoom+'/'+x+'/'+y,dist:Math.hypot(px+.5*step-W/2,py+.5*step-H/2)});
      }
    return tiles.sort((a,b)=>a.dist-b.dist);
  };
  function paint(){if(!raf)raf=requestAnimationFrame(draw)}
  function url(t,provider){
    if(provider==='map')return 'https://tile.openstreetmap.org/'+t.id+'.png';
    const layer=provider==='2016'?'s2cloudless':'s2cloudless-'+provider;
    return 'https://tiles.maps.eox.at/wmts/1.0.0/'+layer+'_3857/default/g/'+t.z+'/'+t.y+'/'+t.x+'.jpg';
  }
  function getTile(t,provider){
    const key=provider+t.id;
    if(cache.has(key))return cache.get(key);
    if(jobs>=4||fingers.size||timer)return null;
    if(cache.size>=130)for(const [k,e] of cache){if(e.state!=='loading'){cache.delete(k);break}}
    const image=new Image(),entry={image,state:'loading'};
    cache.set(key,entry);jobs++;
    const finish=state=>{if(entry.state!=='loading')return;clearTimeout(limit);entry.state=state;jobs--;paint()};
    const limit=setTimeout(()=>{finish('error');image.src=''},7800);
    image.onload=()=>finish(image.naturalWidth>=128?'ok':'error');
    image.onerror=()=>finish('error');
    image.src=url(t,provider);
    return entry;
  }
  function strokePath(line){
    const pts=line.pts;
    if(!pts.length)return;
    const a=pos(pts[0]);ctx.moveTo(a.x,a.y);
    for(let i=1;i<pts.length;i++){
      const p=pos(pts[i]);ctx.lineTo(p.x,p.y);
    }
  }
  function roadPaint(){
    if(!sat||!overlay||area||z<12)return '';
    const tiles=viewport(Math.min(13,Math.floor(z)));
    let working=0,errors=0,ok=0;
    ctx.lineCap=ctx.lineJoin='round';ctx.beginPath();
    for(const t of tiles){
      let entry=roadTiles.get(t.id);
      if(!entry&&!fingers.size&&!timer){
        if(roadTiles.size>40)roadTiles.delete(roadTiles.keys().next().value);
        entry={};roadTiles.set(t.id,entry);
        ScoutRoads.load(t.x,t.y,t.z).catch(()=>{
          if(sat&&!area&&overlay&&viewport(t.z).some(v=>v.id===t.id))return ScoutRoads.load(t.x,t.y,t.z,'shortbread');
          roadTiles.delete(t.id);return [];
        }).then(lines=>{entry.lines=lines;paint()}).catch(()=>{entry.error=true;paint()});
      }
      if(entry?.error)errors++;
      else if(!entry?.lines)working++;
      else{ok++;for(const line of entry.lines)strokePath(line)}
    }
    const width=clamp(1+(z-14)*.3,.7,3.4);
    ctx.strokeStyle='#071913c9';ctx.lineWidth=width+1.55;ctx.stroke();
    ctx.strokeStyle='#fff4d4d9';ctx.lineWidth=width;ctx.stroke();
    if(spot?.road){
      ctx.beginPath();strokePath(spot.road);ctx.strokeStyle='#432014';ctx.lineWidth=width+4.2;ctx.stroke();
      ctx.lineWidth=width+2.3;ctx.strokeStyle='#ffc560';ctx.stroke();
    }
    if(errors&&!working)return ok?'Some roads unavailable':'Road overlay unavailable';
    return '';
  }
  function pin(p,colour){
    const v=pos(world(p)),{x,y}=v;
    ctx.save();ctx.translate(x,y);
    if(area){
      const r=area.radius*scale()/(2*Math.PI*R*Math.cos(p.lat*D));
      ctx.fillStyle='#34a7672b';ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle='#235740';ctx.lineWidth=4;ctx.stroke();
      ctx.lineWidth=2;ctx.setLineDash([7,5]);ctx.strokeStyle='#d9ff99';ctx.stroke();ctx.setLineDash([]);
    }
    ctx.shadowColor='#000b';ctx.shadowBlur=5;
    ctx.beginPath();ctx.arc(0,0,21,0,Math.PI*2);ctx.strokeStyle='#fff9';ctx.lineWidth=1.5;ctx.fillStyle='#1b201965';ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.arc(0,0,9,0,Math.PI*2);ctx.fillStyle=colour;ctx.fill();ctx.lineWidth=3;ctx.strokeStyle='#102219';ctx.stroke();
    ctx.restore();
    return x<0||y<0||x>W||y>H;
  }
  function draw(){
    raf=0;
    if(relief){finishTransition();return}
    const d=Math.min(window.devicePixelRatio||1,2);
    W=c.clientWidth;H=c.clientHeight;if(!W||!H)return;
    if(c.width!==Math.round(W*d)||c.height!==Math.round(H*d)){c.width=Math.round(W*d);c.height=Math.round(H*d)}
    ctx.setTransform(d,0,0,d,0,0);ctx.fillStyle='#23352f';ctx.fillRect(0,0,W,H);
    $('scale').hidden=!spot&&!area;
    if(!spot&&!area){
      note.textContent=waiting?'Finding a spot…':'Adjust road filters or change the area';
      note.hidden=false;fetching=false;finishTransition();return;
    }
    const tiles=viewport(clamp(Math.round(z),3,sat?14:18));
    let failed=0,ready=0,missing=0;
    for(const t of tiles){
      const tile=getTile(t,sat?version:'map');
      if(tile?.state==='ok'){
        const x=Math.floor(t.px),y=Math.floor(t.py);
        ctx.drawImage(tile.image,x,y,Math.ceil(t.px+t.s)-x,Math.ceil(t.py+t.s)-y);ready++;
      }else{
        if(tile?.state==='error')failed++;else missing++;
        ctx.strokeStyle='#395249';ctx.lineWidth=1;ctx.strokeRect(t.px,t.py,t.s,t.s);
      }
    }
    if(sat&&failed&&version==='2024'&&(!missing||(!ready&&failed>=3))){
      version='2016';updateCredit();paint();return;
    }
    fetching=missing>0;
    if(!fetching||area||!$('viewer').classList.contains('clean'))finishTransition();
    baseFailure=failed>0;
    const roadMessage=roadPaint();
    const away=area?pin(area,'#dcffa6'):spot?pin(spot,'#e3ff9a'):false;
    const mpp=2*Math.PI*R*1000*Math.cos(geo(focus.x,focus.y).lat*D)/scale();
    const mag=10**Math.floor(Math.log10(mpp*100)),len=[5,2,1].find(x=>mag*x<=mpp*100)*mag;
    $('scale').textContent=len>=1000?len/1000+' km':len+' m';
    $('scale').style.width=Math.round(len/mpp)+'px';
    const msg=failed?(sat?'Satellite gaps · try Map':'Map gaps · try Satellite'):
      missing&&!ready?'Loading '+(sat?'satellite…':'map…'):away?'Pin off screen · re-centre':roadMessage;
    if(note.textContent!==msg)note.textContent=msg;
    note.hidden=!msg;
  }
  function updateCredit(){
    c.hidden=relief;$('terrainCredit').hidden=!relief;
    $('orbitMode').setAttribute('aria-pressed',String(relief));
    $('spin').hidden=$('surface').hidden=!relief;
    if(!relief)$('osmTop').hidden=sat;
    $('viewer').classList.toggle('in3d',relief);
    $('roadText').textContent=relief?'Road':'Roads';
    $('satCredit').hidden=!sat;$('overlay').hidden=!!area||!sat||(relief&&!spot?.road);
    if(relief){
      $('scale').hidden=true;note.hidden=true;
      ScoutTerrain.enter(spot,overlay,interrupt);
    }else ScoutTerrain.leave();
    $('sat').setAttribute('aria-pressed',sat&&!relief);$('street').setAttribute('aria-pressed',!sat);
    $('overlay').setAttribute('aria-pressed',overlay);
    if(relief)return;
    $('vintage').textContent=version==='2024'?'2024':'2016 & 2017';
    $('license').textContent=version==='2024'?'CC BY-NC-SA 4.0':'CC BY 4.0';
    $('license').href='https://creativecommons.org/licenses/'+(version==='2024'?'by-nc-sa':'by')+'/4.0/';
  }
  function redrawAfterMove(){
    clearTimeout(timer);timer=setTimeout(()=>{timer=null;paint()},160);paint();
  }
  function zoomTo(level,at={x:0,y:0},from=at){
    const old=scale();z=clamp(level,4,18);
    move(from.x/old-at.x/scale(),from.y/old-at.y/scale());redrawAfterMove();
  }
  const pointer=e=>{const b=c.getBoundingClientRect();return {x:e.clientX-b.left-b.width/2,y:e.clientY-b.top-b.height/2}};
  const span=()=>{
    let [a,b]=fingers.values();if(!b)return {point:a,r:1};
    return {point:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},r:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  };
  c.onpointerdown=e=>{
    if(e.button!==0||fingers.size>1)return;
    interrupt();c.setPointerCapture(e.pointerId);
    const p=pointer(e);fingers.set(e.pointerId,p);gesture=span();
    grab=fingers.size===1?p:null;
  };
  c.onpointermove=e=>{
    if(!fingers.has(e.pointerId))return;
    const p=pointer(e);if(grab&&Math.hypot(p.x-grab.x,p.y-grab.y)>4)grab=null;
    fingers.set(e.pointerId,p);const now=span();
    zoomTo(z+Math.log2(now.r/gesture.r),now.point,gesture.point);gesture=now;
  };
  c.onlostpointercapture=c.onpointercancel=c.onpointerup=e=>{
    if(!fingers.delete(e.pointerId))return;
    if(grab&&area&&e.type==='pointerup'){
      const p=pointer(e);
      if(Math.hypot(p.x-grab.x,p.y-grab.y)<6)onPick(geo(focus.x+p.x/scale(),focus.y+p.y/scale()));
    }
    grab=null;gesture=fingers.size?span():null;paint();
  };
  c.addEventListener('wheel',e=>{
    e.preventDefault();interrupt();
    zoomTo(z-clamp(e.deltaY*(e.deltaMode?16:1)*.004,-1,1),pointer(e));
  },{passive:false});
  c.onkeydown=e=>{
    const d={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(d){move(d[0]*75/scale(),d[1]*75/scale());redrawAfterMove()}
    else if(['+','='].includes(e.key))zoomTo(z+1);
    else if(e.key==='-')zoomTo(z-1);
    else if(e.key==='0')recenter();
    else return;
    e.preventDefault();interrupt();
  };
  $('plus').onclick=()=>{interrupt();if(relief)ScoutTerrain.scaleBy(1.3);else zoomTo(Math.floor(z)+1)};
  $('minus').onclick=()=>{interrupt();if(relief)ScoutTerrain.scaleBy(1/1.3);else zoomTo(Math.ceil(z)-1)};
  $('center').onclick=()=>{interrupt();if(relief)ScoutTerrain.reset();else recenter()};
  function layer(on,three=false){
    if(!on)interrupt();sat=on;relief=three;
    if(baseFailure)for(const [key,r] of cache)if(r.state==='error')cache.delete(key);
    updateCredit();paint();
  }
  $('orbitMode').onclick=()=>{if(!area)layer(true,true)};
  $('sat').onclick=()=>layer(true);$('street').onclick=()=>layer(false);
  $('overlay').onclick=()=>{overlay=!overlay;$('overlay').setAttribute('aria-pressed',overlay);if(relief)ScoutTerrain.showRoad(overlay);else paint()};
  function recenter(){
    if(area){
      focus=world(area);
      const px=Math.min(c.clientWidth,c.clientHeight)*.35;
      z=clamp(Math.log2(px*2*Math.PI*R*Math.cos(area.lat*D)/(area.radius*256)),4,17);
    }else if(spot)focus=world(spot);
    paint();
  }
  const state=()=>({focus,z,sat,overlay,relief});
  function restore(o){({focus,z,sat,overlay,relief}=o);area=null;$('frame').classList.remove('pick');updateCredit();paint()}
  function preview(p){
    relief=false;sat=false;area=p;$('frame').classList.add('pick');updateCredit();recenter();redrawAfterMove();
  }
  function waitForSpot(p,busy=true){
    waiting=busy;spot=null;area=null;focus=world(p);
    $('frame').classList.remove('pick');updateCredit();paint();
    if(relief&&!busy)$('terrainNote').textContent='Adjust road filters or change the area.';
  }
  function show(p){
    if(spot&&!relief&&sat&&!area&&$('viewer').classList.contains('clean')){
      previous.width=c.width;previous.height=c.height;
      previous.getContext('2d').drawImage(c,0,0);previous.hidden=false;
    }
    fetching=!relief;
    spot=p;area=null;focus=world(p);
    $('frame').classList.remove('pick');z=clamp(z,14,17);
    updateCredit();paint();
  }
  function init(p,handler,stop){
    focus=world(p);onPick=handler;interrupt=stop;updateCredit();
    new ResizeObserver(()=>area?recenter():paint()).observe(c);
  }
  return {show,init,preview,state,restore,waitForSpot,busy:()=>!relief&&fetching};
})();
