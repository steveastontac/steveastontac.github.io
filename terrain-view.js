'use strict';
let analysis=null,colorRoads=false,highlightsOn=true,bendsOn=false,placesOn=true;
let osmRaster=null,osmLoading=false,mapOpacity=.8,sunTime=null;
let discoveries=[],activePlace=null,discoveryTicket=0,mapHits=[],terrainHits=[];
let focusAnchor=null,previousCamera=null,pickRoadMode=false;
let profileRoad=null,chart=null,cursor=-1,profileLayer=null;
let track=null,trackLayer=null,trackProfiles=[],trackTicket=0;
const setPressed=(id,on)=>$(id).setAttribute('aria-pressed',String(on));
const geoDistance=(a,b)=>kmDist(region.geo(a),region.geo(b))*1000;
const fmtDist=d=>d>=1000?(d/1000).toFixed(2)+' km':Math.round(d)+' m';
const metres=h=>Math.round(h).toLocaleString('en-IN')+' m';
const nameAndRef=p=>p.tags.ref&&p.name!==p.tags.ref?p.name+' · '+p.tags.ref:p.name;
function viewFrame(W,H){
  const view=TerrainEngine.cameraFrame(W,H,region,exag,zoom);
  view.fx=focusAnchor?.x||0;view.fy=focusAnchor?.y||0;
  if(focusAnchor)view.pivot=(focusAnchor.h-region.min)*exag/(region.w*1000);
  view.pan=pan;return view;
}
function endFocus(){
  if(previousCamera)({pitch,zoom,az,pan}=previousCamera);
  previousCamera=null;focusAnchor=null;
  $('focusRoute').textContent='Zoom to route';render();
}
function focusProfile(){
  if(!chart)return;
  if(!previousCamera)previousCamera={az,pitch,zoom,pan};
  pan={x:0,y:0};
  const pts=chart.values;
  focusAnchor=pts[cursor>=0?cursor:Math.floor(pts.length/2)].p;
  const extent=pts.reduce((m,{p})=>Math.max(m,Math.hypot(p.x-focusAnchor.x,p.y-focusAnchor.y)),0);
  zoom=clamp(.64/Math.max(.06,extent),1,8);pitch=1.38;
  $('focusRoute').textContent='Overview';render();
}
$('focusRoute').onclick=()=>focusAnchor?endFocus():focusProfile();
function setPickRoad(on){
  pickRoadMode=on;setPressed('pickRoad',on);
  $('pickRoad').textContent=on?'Cancel pick':'Pick road';
}
$('pickRoad').onclick=()=>{
  if(pickRoadMode){openProfile();return}
  openProfile();setPickRoad(true);
  $('viewHint').textContent=$('profileText').textContent='Tap a road on the terrain to trace its elevation.';
  if(!overlay.roads.wanted){overlay.roads.wanted=true;syncOverlays();render()}
};
function resetFindings(){
  endFocus();clearGesture();pan={x:0,y:0};setPanMode(false);setPickRoad(false);setPressed('profileBtn',false);
  resetSatellite();analysis=null;osmRaster=null;osmLoading=false;terrainHits=[];
  chart=profileRoad=profileLayer=trackLayer=null;cursor=-1;trackProfiles=[];
  clearDiscoveries();syncMapMode();fillProfileMenu();
  $('profile').hidden=true;$('profile').style.removeProperty('display');$('profileBtn').disabled=true;
  $('summit').classList.remove('current');
  $('bendInfo').textContent='';$('osmStatus').textContent='Waiting for terrain';$('osmRetry').hidden=true;
}
function syncMapMode(){
  const on=mode==='osm';
  const sat=mode==='satellite';
  $('blend').hidden=!(sat||on);$('osmReport').hidden=!on;
  $('blendName').textContent=sat?'Satellite opacity':'Map opacity';
  $('opacity').value=Math.round(100*blendValue());$('opacityText').textContent=$('opacity').value+'%';
  satelliteReport();
  $('osmCredit').hidden=!(on&&osmRaster&&mapOpacity>0);
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
}
$('opacity').oninput=()=>{
  if(mode==='satellite')satelliteOpacity=+$('opacity').value/100;else mapOpacity=+$('opacity').value/100;
  syncMapMode();render();
};
$('osmRetry').onclick=()=>loadOSM(true);
async function loadOSM(retry=false){
  if(!mesh||mode!=='osm')return;
  $('dataStatus').textContent='Map tiles © OpenStreetMap contributors. Vegetation reflects mapped features.';
  if(osmLoading||osmRaster&&!retry)return;
  const r=region,g=generation;
  osmLoading=true;$('osmStatus').textContent='Loading OpenStreetMap…';$('osmRetry').hidden=true;
  try{
    // Only request tiles intersecting this visible layer. Use the same
    // Web Mercator bounds as the DEM, including the fractional edge tiles.
    const size=clamp(Math.round(Math.max(terrain.clientWidth,terrain.clientHeight)),512,1024);
    const z=clamp(Math.floor(Math.log2(size*1.35*40075*Math.cos(r.target.lat*rad)/(256*r.w))),4,16);
    const nw=xy(r.north,r.west,z),se=xy(r.south,r.east,z),jobs=[];
    for(let y=Math.floor(nw[1]/256);y<Math.ceil(se[1]/256);y++)
      for(let x=Math.floor(nw[0]/256);x<Math.ceil(se[0]/256);x++)jobs.push([x,y]);
    const c=document.createElement('canvas');c.width=c.height=size;
    const ctx=c.getContext('2d',{willReadFrequently:true});
    const X=x=>Math.round((256*x-nw[0])*size/(se[0]-nw[0]));
    const Y=y=>Math.round((256*y-nw[1])*size/(se[1]-nw[1]));
    let next=0,loaded=0;
    await Promise.all(Array.from({length:Math.min(3,jobs.length)},async()=>{
      while(next<jobs.length&&g===generation){
        const [x,y]=jobs[next++];
        try{
          const im=await imageLoad('https://tile.openstreetmap.org/'+z+'/'+x+'/'+y+'.png');
          ctx.drawImage(im,X(x),Y(y),X(x+1)-X(x),Y(y+1)-Y(y));loaded++;
        }catch{}
      }
    }));
    if(g!==generation)return;
    if(!loaded)throw Error('No map tiles');
    const data=ctx.getImageData(0,0,size,size).data;
    if(osmRaster&&osmRaster.w===size)for(let i=0;i<data.length;i+=4){
      if(!data[i+3]&&osmRaster.data[i+3])data.set(osmRaster.data.subarray(i,i+4),i);
    }
    osmRaster={data,w:size,h:size};
    $('osmStatus').textContent=loaded===jobs.length?'':'Some map tiles unavailable. Gaps show terrain colours.';
    $('osmRetry').hidden=loaded===jobs.length;
    if(gpu)gpu.colorKey=null;
  }catch{
    if(g!==generation)return;
    $('osmStatus').textContent=osmRaster?'Map refresh failed. Keeping the last tiles.':'Map unavailable. Showing elevation colours.';
    $('osmRetry').hidden=false;
  }finally{
    if(g===generation){osmLoading=false;syncMapMode();lastLegend='';render()}
  }
}
function prepareRoads(data){
  analysis=RoadAnalysis.analyse(data,geoDistance,region.sample,region.tileResolution);
  fillProfileMenu();syncHighlights();
}
function visibleVectors(){
  const active=region.w<=75,roads=active&&overlay.roads.wanted;
  return {
    water:active&&overlay.water.wanted&&overlay.water.data,
    roads:roads&&(colorRoads&&analysis?analysis.elevations:overlay.roads.data),
    profile:profileMode&&profileRoad&&roads&&!profileRoad.track&&profileLayer,
    track:trackLayer
  };
}
function syncHighlights(){
  const peak=mesh?.[region?.peak],st=overlay.roads,available=region?.w<=75,roads=available&&st.wanted;
  const high=roads&&analysis?.highestRoad;
  $('pickRoad').hidden=!analysis?.paths?.length;
  $('profileBtn').disabled=!mesh;
  $('summit').disabled=!peak;
  $('summitValue').textContent=peak?metres(peak.h):'Waiting for terrain';
  $('summitCoords').textContent=peak?coords(peak):'';
  $('summit').title=peak?'Inspect highest sample · '+coords(peak):'';
  $('highRoad').disabled=!high;
  $('highRoadLink').hidden=!high;
  if(high)$('highRoadLink').href=mapsLink(region.geo(high.point));
  $('roadValue').textContent=high?metres(high.height):!available?'Choose 75 km or less':!st.wanted?'Roads hidden':
    st.state==='error'?'Road data unavailable':st.state==='ready'?'No eligible roads':mesh?'Loading roads…':'Waiting for terrain';
  $('roadName').textContent=high?nameAndRef(high.path):'';
  $('roadCoords').textContent=high?coords(region.geo(high.point)):'';
  $('highRoad').title=high?'Centre the highest sampled road point':'';
  $('roadColors').disabled=$('bendsToggle').disabled=!available;
  setPressed('roadColors',colorRoads&&roads);setPressed('bendsToggle',bendsOn&&roads);
  setPressed('highlightsToggle',highlightsOn);
  $('roadKey').hidden=!(high&&colorRoads);
  if(high){
    const flat=Math.round(high.height)===Math.round(analysis.low);
    $('roadMin').textContent=metres(analysis.low);
    $('roadMax').textContent=flat?'':metres(high.height);
    $('roadRamp').style.background=flat?RoadAnalysis.palette[2]:'linear-gradient(to right,'+RoadAnalysis.palette.join(',')+')';
  }
  $('bendInfo').hidden=!(roads&&bendsOn&&analysis);
  $('bendInfo').textContent=analysis?analysis.bends.length+' possible hairpin'+(analysis.bends.length===1?'':'s')+' · turns of at least 135° over 100 m':'';
  $('roadInfo').textContent=(high?'Tap Highest road to centre the view. ':'')+
    'Elevation is estimated from terrain along loaded roads. Tagged bridges and tunnels are excluded.'+
    (high&&st.data?.limited?' Road coverage is partial. Try a smaller region.':
      region?.tileResolution>50?' Try a smaller region for finer detail.':'');
  if((!st.wanted||!available)&&profileRoad&&!profileRoad.track)closeProfile();
  if(mesh)drawMap();
}
function toggleRoadDetail(which){
  if(which==='height')colorRoads=!(colorRoads&&overlay.roads.wanted);
  else bendsOn=!(bendsOn&&overlay.roads.wanted);
  overlay.roads.wanted=true;queueOverlay('roads');syncOverlays();render();
}
$('roadColors').onclick=()=>toggleRoadDetail('height');
$('bendsToggle').onclick=()=>toggleRoadDetail('bends');
$('highlightsToggle').onclick=()=>{highlightsOn=!highlightsOn;syncHighlights();render()};
function showTerrainOnMobile(){
  if(matchMedia('(max-width:1100px)').matches&&!expanded)terrain.scrollIntoView({block:'center',behavior:'smooth'});
}
$('summit').onclick=()=>{
  if(!mesh||region.peak<0)return;
  closeProfile();selected=region.peak;highlightsOn=true;
  centreOn(mesh[selected]);inspectPoint(selected);syncHighlights();showTerrainOnMobile();
};
$('highRoad').onclick=()=>{
  const high=analysis?.highestRoad;
  if(!high||!overlay.roads.wanted)return;
  // Locating a feature never starts a road profile or switches tap behaviour.
  closeProfile();highlightsOn=true;
  centreOn(high.point);syncHighlights();showTerrainOnMobile();
};
function nearbyResults(items,radiusMetres){
  const seen=new Set(),results=[];
  const valid=items.filter(p=>typeof p?.name==='string'&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)
    &&Number.isFinite(p.d)&&p.d>=0&&p.d<=radiusMetres/1000);
  for(const p of valid.sort((a,b)=>a.d-b.d)){
    const key=p.name.trim().toLowerCase();
    if(!key||seen.has(key))continue;
    seen.add(key);results.push(p);
    if(results.length===5)break;
  }
  return results;
}
function clearDiscoveries(){
  discoveryTicket++;discoveries=[];activePlace=null;mapHits=[];terrainHits=[];
  $('hidePlaces').hidden=true;$('findPlaces').disabled=false;
  $('summit').classList.toggle('current',!!mesh&&selected===region?.peak);
  drawMap();render();
}
function setPlaces(on){
  placesOn=on;setPressed('placesToggle',on);
  $('hidePlaces').textContent=on?'Hide pins':'Show pins';drawMap();render();
}
$('hidePlaces').onclick=$('placesToggle').onclick=()=>setPlaces(!placesOn);
function showDiscoveries(items){
  let outside=0;
  discoveries=items.map((x,i)=>{
    const {u,v}=region.uv(x),inside=u>=0&&u<=1&&v>=0&&v<=1;
    if(!inside)outside++;
    const point=inside?{u,v,x:u-.5,y:v-.5,h:interp(u,v)}:null;
    const item=document.createElement('div');item.className='place';
    const place={...x,point,item,label:String(i+1)};
    const number=document.createElement('span');number.className='pinId';number.textContent=place.label;
    const title=btn('',()=>activatePlace(place,true));title.className='locate';title.append(number,document.createTextNode(x.name));title.title='Locate on '+(inside?'both maps':'the region map');
    const sub=document.createElement('div');sub.className='sub';
    sub.textContent=x.kind+' · '+x.d.toFixed(1)+' km'+(inside?' · '+metres(point.h):' · outside terrain');
    const row=document.createElement('div');row.className='inline';row.append(link('Google Maps',mapsLink(x)));
    if(x.article)row.append(link('Wikipedia',x.article));
    item.append(title,sub,row);$('places').append(item);
    return place;
  });
  $('hidePlaces').hidden=!items.length;
  if(items.length)$('placeStatus').textContent+=' '+(items.length-outside)+' on this terrain. Tap a name to locate it.';
  setPlaces(placesOn);
}
function activatePlace(place,locate=false){
  activePlace=place;
  for(const p of discoveries)p.item.classList.toggle('current',place===p);
  if(locate){
    mapCenter={lat:place.lat,lon:place.lon};
    if(place.point){endFocus();centreOn(place.point);showTerrainOnMobile()}
    else map.scrollIntoView({block:'center',behavior:'smooth'});
  }else{
    const list=$('places');
    list.scrollTop+=place.item.getBoundingClientRect().top-list.getBoundingClientRect().top;
  }
  setPlaces(true);
}
function drawDiscoveryMap(x0,y0,W,H){
  mapHits=[];if(picking||!placesOn||!discoveries.length)return;
  mc.save();
  for(const p of [...discoveries].reverse().sort((a,b)=>Number(a===activePlace)-Number(b===activePlace))){
    const [sx,sy]=xy(p.lat,p.lon,mapZ),x=sx-x0,y=sy-y0;
    if(x<-12||x>W+12||y<-12||y>H+12)continue;
    const active=p===activePlace;
    pinCircle(mc,x,y,p.label,active?'#382265':'#6946bc',active?13:10);
    mapHits.push({x,y,p});
    if(active)pinLabel(mc,p.name,x,y-19,W,H,'#382265');
  }
  mc.restore();
}
function tapMapPin(x,y){
  const hit=mapHits.findLast(h=>Math.hypot(h.x-x,h.y-y)<15);
  if(!hit)return false;activatePlace(hit.p);return true;
}
function pinCircle(ctx,x,y,text,color,size){
  ctx.beginPath();ctx.arc(x,y,size,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
  ctx.fillStyle='white';ctx.font='bold 12px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,x,y);
}
function pinLabel(ctx,text,x,y,W,H,color){
  ctx.font='600 13px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
  const limit=Math.max(30,Math.min(W-34,215));
  if(ctx.measureText(text).width>limit){
    while(text.length>1&&ctx.measureText(text+'…').width>limit)text=text.slice(0,-1);
    text+='…';
  }
  const w=ctx.measureText(text).width+18,h=25;
  const cx=clamp(x,6+w/2,W-w/2-6),cy=clamp(y-h/2,18,H-18);
  ctx.beginPath();ctx.roundRect(cx-w/2,cy-h/2,w,h,7);
  ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.3;ctx.strokeStyle='#ffffffed';ctx.stroke();
  ctx.fillStyle='white';ctx.fillText(text,cx,cy);
  return {x:cx,y:cy,w,h};
}
function drawFindings(W,H){
  terrainHits=[];
  const occupied=[],labels=[],marks=[];
  const roads=overlay.roads.wanted&&analysis,peak=mesh[region.peak];
  const add=(point,kind,text,color,action,label,priority=0)=>{
    const pos=projection(point,W,H);
    if(pos.x<0||pos.x>W||pos.y<0||pos.y>H)return;
    marks.push({...pos,kind,text,color,action,label,priority});
  };
  if(placesOn)for(const p of discoveries)if(p.point)add(p.point,'poi',p.label,p===activePlace?'#382265':'#6946bc',()=>activatePlace(p),p===activePlace?p.name:'',p===activePlace?6:2);
  if(highlightsOn&&peak)add(peak,'summit','▲','#15543d',()=>$('summit').click(),metres(peak.h),5);
  if(highlightsOn&&roads?.highestRoad){
    const high=roads.highestRoad;
    add(high.point,'road','R','#16578c',()=>$('highRoad').click(),'Road · '+metres(high.height),4);
  }
  if(bendsOn&&roads)for(const b of roads.bends)add(b.point,'bend','↶','#945007',()=>{openProfile(b.path,b.d);focusProfile()},'',1);
  tc.save();
  for(const pin of marks.sort((a,b)=>b.priority-a.priority)){
    const {x,y,kind,text,color,label,priority}=pin;
    const r=kind==='bend'?8:priority===6?13:10;
    // Reserve both badge and label space. A leader always ends at the
    // original geographic point even if a nearby label needs to move.
    tc.font='600 13px system-ui';
    const labelW=label?Math.min(tc.measureText(label).width+18,233,W-8):0;
    let cx=x,cy=y,fit=false;
    const offsets=kind==='bend'?[[0,0]]:[[0,-16],[28,-14],[-28,-14],[0,-45],[30,-43],[-30,-43],[0,22],[56,-10],[-56,-10],[0,-74],[48,20],[-48,20],[80,-20],[-80,-20]];
    for(const [dx,dy] of offsets){
      cx=clamp(x+dx,Math.max(r,labelW/2)+5,W-Math.max(r,labelW/2)-5);
      cy=clamp(y+dy,r+(label?35:4),H-r-5);
      if(occupied.some(p=>Math.abs(p.x-cx)<p.w/2+r+3&&Math.abs(p.y-cy)<p.h/2+r+3))continue;
      if(label&&occupied.some(p=>Math.abs(p.x-cx)<(p.w+labelW)/2+3&&Math.abs(p.y-(cy-r-17))<p.h/2+15))continue;
      fit=true;break;
    }
    if(!fit&&priority<4){
      if(kind==='bend'){
        pinCircle(tc,x,y,'',color,3.5);
        terrainHits.push({x,y,r:4,action:pin.action});
      }
      continue;
    }
    if(cy!==y||cx!==x){
      tc.lineWidth=3;tc.strokeStyle='white';tc.beginPath();tc.moveTo(x,y);tc.lineTo(cx,cy);tc.stroke();
      tc.lineWidth=1.4;tc.strokeStyle=color;tc.stroke();
      tc.fillStyle=color;tc.beginPath();tc.arc(x,y,2.5,0,2*Math.PI);tc.fill();
    }
    occupied.push({x:cx,y:cy,w:r*2,h:r*2});
    if(label)occupied.push({x:cx,y:cy-r-17,w:labelW,h:25});
    labels.push({x:cx,y:cy,r,action:pin.action,color,text,label});
  }
  for(const p of labels.reverse()){
    pinCircle(tc,p.x,p.y,p.text,p.color,p.r);
    terrainHits.unshift(p);
    if(p.label){
      const box=pinLabel(tc,p.label,p.x,p.y-p.r-4,W,H,p.color);
      terrainHits.unshift({...box,action:p.action});
    }
  }
  if(profileMode&&chart&&cursor>=0&&chart.values[cursor]){
    const pt=projection(chart.values[cursor].p,W,H);
    pinCircle(tc,pt.x,pt.y,'','#0b3544',6);
  }
  tc.restore();
}
function tapTerrainPin(x,y){
  const hit=terrainHits.find(h=>h.w?Math.abs(x-h.x)<=h.w/2&&Math.abs(y-h.y)<=h.h/2:Math.hypot(x-h.x,y-h.y)<h.r+5);
  if(!hit)return false;
  hit.action();return true;
}

function fillProfileMenu(){
  const menu=$('profileSource'),prev=menu.value||'line';
  menu.replaceChildren(new Option('Two terrain points','line'));
  for(const [i,p] of trackProfiles.entries())menu.add(new Option(p.name+' · '+fmtDist(p.length),'track'+i));
  if(analysis?.paths.length){
    const group=document.createElement('optgroup');group.label='Mapped road sections';
    const sorted=[...analysis.paths].sort((a,b)=>b.length-a.length);
    for(const p of sorted){
      const name=nameAndRef(p)+' · '+fmtDist(p.length)+(p.highest?' · high '+metres(p.highest.height):'');
      group.append(new Option(name,'road'+p.key));
    }
    menu.append(group);
  }
  menu.value=prev;if(menu.selectedIndex<0)menu.value='line';
}
function closeProfile(){
  endFocus();setPickRoad(false);
  profileMode=false;profilePoints=[];profileRoad=null;profileLayer=null;chart=null;cursor=-1;
  $('profileBtn').classList.remove('active');setPressed('profileBtn',false);
  $('profile').hidden=true;
  navigationHint();
  render();
}
function openProfile(path=null,d=null){
  endFocus();setPickRoad(false);
  profileMode=true;profilePoints=[];profileRoad=path;
  if(path&&!path.track&&!overlay.roads.wanted){overlay.roads.wanted=true;syncOverlays()}
  profileLayer=path?RoadAnalysis.section(path,0,path.length,[.01,.36,.49],4.8):null;
  $('profileSource').value=path?(path.track?'track'+trackProfiles.indexOf(path):'road'+path.key):'line';
  $('profileBtn').classList.add('active');setPressed('profileBtn',true);
  $('profile').hidden=false;$('profileTitle').textContent=path?path.name:'Elevation profile';
  $('viewHint').textContent=path?(path.track?'Move along the chart to trace the track':'Tap another road or trace the chart'):'Tap two points or choose a road below';
  refreshProfile(d);
}
$('profileSource').onchange=e=>{
  const key=e.target.value;
  openProfile(key==='line'?null:key.startsWith('track')?trackProfiles[+key.slice(5)]:analysis.paths[+key.slice(4)]);
};
$('profileBtn').onclick=()=>profileMode?closeProfile():openProfile();
$('clearProfile').onclick=()=>profileRoad||!profilePoints.length?closeProfile():openProfile();
function pickRoute(x,y,W,H,index){
  if(!overlay.roads.wanted||!analysis||index<0)return;
  let best=15,chosen=null,d=0;
  const hit=mesh[index];
  for(const p of analysis.paths)for(let j=0;j<p.lines.length;j++){
    const l=p.lines[j],a=projection(l.a,W,H),b=projection(l.b,W,H);
    const dx=b.x-a.x,dy=b.y-a.y;
    const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
    const distance=Math.hypot(x-a.x-dx*t,y-a.y-dy*t);
    if(distance>=best)continue;
    const along=p.dist[j]+t*(p.dist[j+1]-p.dist[j]),at=RoadAnalysis.at(p,along);
    if(Math.hypot(at.u-hit.u,at.v-hit.v)>25/frame.scale+2/N)continue;
    best=distance;chosen=p;d=along;
  }
  if(chosen){
    const focused=!!focusAnchor;
    openProfile(chosen,d);if(focused)focusProfile();
  }else if(pickRoadMode)$('viewHint').textContent='No road here. Tap closer to a mapped road.';
}
function refreshProfile(d=null){
  chart=null;cursor=-1;
  if(profileRoad)chart=RoadAnalysis.profile(profileRoad,region.sample,region.tileResolution);
  else if(profilePoints.length===2){
    const points=profilePoints.map(i=>mesh[i]);
    const p=RoadAnalysis.measure({points},geoDistance);
    if(p.length>0)chart=RoadAnalysis.profile(p,region.sample,region.tileResolution);
    else profilePoints.pop();
  }
  if(chart&&d!=null)cursor=clamp(Math.round(d/chart.length*(chart.values.length-1)),0,chart.values.length-1);
  $('profileCanvas').hidden=$('focusRoute').hidden=!chart;
  $('roadLocation').hidden=!profileRoad?.highest;
  if(profileRoad?.highest)$('roadLocation').href=mapsLink(region.geo(profileRoad.highest.point));
  $('profileReadout').textContent='';
  $('clearProfile').textContent=profileRoad||!profilePoints.length?'Close':'Clear';
  $('profileText').textContent=chart?fmtDist(chart.length)+' · '+metres(chart.min)+'–'+metres(chart.max)+' · Ascent '+metres(chart.gain)+' · Descent '+metres(chart.loss)
    +(profileRoad?.bends?.length?' · '+profileRoad.bends.length+' possible hairpin'+(profileRoad.bends.length===1?'':'s'):'')
    :profilePoints.length?'Choose a different point for B.':'Choose points A and B on the terrain, or select a loaded route.';
  drawProfile();render();
}
function drawProfile(){
  if(!profileMode||!chart||expanded)return;
  const canvas=$('profileCanvas'),{w,h,d}=resize(canvas),ctx=canvas.getContext('2d'),W=w/d,H=h/d;
  if(!W||!H)return;
  const {min,max,values,length}=chart;
  const X=s=>53+s/length*(W-68),Y=z=>H-28-(z-min)/Math.max(1,max-min)*(H-47);
  const dark=document.documentElement.classList.contains('night');
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,W,H);
  ctx.lineWidth=1;ctx.font='12px system-ui';ctx.fillStyle=dark?'#cedfd4':'#475e52';ctx.textAlign='right';ctx.textBaseline='middle';
  for(const z of new Set([min,max])){
    ctx.fillText(metres(z),47,Y(z));ctx.strokeStyle=dark?'#41594e':'#d9e3df';
    ctx.beginPath();ctx.moveTo(53,Y(z));ctx.lineTo(W-15,Y(z));ctx.stroke();
  }
  ctx.fillText(fmtDist(length),W-14,H-11);ctx.textAlign='left';ctx.fillText('0 m',53,H-11);
  ctx.beginPath();ctx.moveTo(53,H-27);
  for(const v of values)ctx.lineTo(X(v.d),Y(v.h));
  ctx.lineTo(W-15,H-27);ctx.closePath();
  const fill=ctx.createLinearGradient(0,0,0,H);
  fill.addColorStop(0,dark?'#95d8a68c':'#3e9a6e80');fill.addColorStop(1,'#62ac7705');
  ctx.fillStyle=fill;ctx.fill();
  ctx.beginPath();for(const v of values)ctx.lineTo(X(v.d),Y(v.h));
  ctx.lineWidth=2;ctx.strokeStyle=dark?'#acd9a3':'#296345';ctx.stroke();
  const v=values[cursor];
  if(v){
    ctx.beginPath();ctx.moveTo(X(v.d),8);ctx.lineTo(X(v.d),H-27);ctx.lineWidth=1.5;ctx.stroke();
    pinCircle(ctx,X(v.d),Y(v.h),'',dark?'#a2c7b7':'#17463b',5);
    $('profileReadout').textContent=fmtDist(v.d)+' from start · '+metres(v.h)+' elevation · '+coords(region.geo(v.p));
  }else $('profileReadout').textContent='Move along the chart to locate a point on the terrain.';
}
function traceChart(e){
  if(!chart)return;
  const b=e.currentTarget.getBoundingClientRect();
  cursor=Math.round(clamp((e.clientX-b.left-53)/(b.width-68),0,1)*(chart.values.length-1));
  drawProfile();render();
}
$('profileCanvas').onpointerdown=$('profileCanvas').onpointermove=traceChart;
$('profileCanvas').onkeydown=e=>{
  if(!chart||!['ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();cursor=clamp(cursor+(e.key==='ArrowRight'?1:-1),0,chart.values.length-1);drawProfile();render();
};
new ResizeObserver(drawProfile).observe($('profileCanvas'));
$('theme').addEventListener('click',()=>requestAnimationFrame(drawProfile));
// GPX is parsed locally. Split at track segments and outside the region.
// Display terrain elevations, never device-recorded altitudes.
function projectTrack(){
  trackLayer=null;trackProfiles=[];lastLegend='';
  if(profileRoad?.track)closeProfile();
  if(track&&mesh){
    const data=TerrainEngine.buildVectors(track,'roads',region,mesh,N,region.uv,SEGMENT_LIMIT);
    for(const path of data.paths){
      RoadAnalysis.measure(path,geoDistance);
      if(path.length<=0)continue;
      path.track=true;path.name='GPX section '+(trackProfiles.length+1);trackProfiles.push(path);
    }
    trackLayer={lines:data.lines.map(line=>({...line,rgb:[0,.49,.65],width:4.5}))};
    $('trackStatus').textContent=trackProfiles.length?fmtDist(trackProfiles.reduce((a,p)=>a+p.length,0))+' on this terrain · '+trackProfiles.length+' section'+(trackProfiles.length===1?'':'s')+'.'+(data.truncated?' Detail capped.':''):'Track outside this terrain. Select a region along your route.';
  }
  fillProfileMenu();render();
}
$('trackFile').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  const ticket=++trackTicket;
  try{
    if(file.size>12*1024*1024)throw Error('Choose a GPX file under 12 MB.');
    const raw=await file.text();if(ticket!==trackTicket)return;
    if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('GPX with a document type is unsupported.');
    const xml=new DOMParser().parseFromString(raw,'application/xml');
    if(xml.documentElement.localName!=='gpx'||xml.querySelector('parsererror'))throw Error('Choose a valid GPX file.');
    const parts=[];
    for(const part of [...xml.getElementsByTagNameNS('*','trkseg'),...xml.getElementsByTagNameNS('*','rte')]){
      const geometry=[];
      for(const node of part.children){
        if(!['trkpt','rtept'].includes(node.localName))continue;
        const lat=parseFloat(node.getAttribute('lat')),lon=parseFloat(node.getAttribute('lon'));
        geometry.push(Math.abs(lat)<=90&&Math.abs(lon)<=180?{lat,lon}:null);
      }
      if(geometry.length>1)parts.push({geometry,tags:{highway:'track'}});
    }
    if(!parts.length)throw Error('No route or track points found.');
    track=parts;$('clearTrack').hidden=false;$('trackStatus').textContent='Track ready. Generate terrain to view it.';
    projectTrack();if(trackProfiles.length)openProfile(trackProfiles[0]);
  }catch(err){$('trackStatus').textContent=err.message}
};
$('clearTrack').onclick=()=>{
  ++trackTicket;track=null;$('trackFile').value='';$('clearTrack').hidden=true;
  $('trackStatus').textContent='Track removed.';projectTrack();
};
function sunVector(){
  if(sunTime===null)return [-.5,-.65,1];
  const now=new Date(Date.now()+330*60000);
  const day=(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-Date.UTC(now.getUTCFullYear(),0,0))/86400000;
  const decl=23.44*rad*Math.sin(2*Math.PI*(day-81)/365.25);
  const lat=region.target.lat*rad,ha=(sunTime/4-180+region.target.lon-82.5)*rad;
  const z=Math.sin(lat)*Math.sin(decl)+Math.cos(lat)*Math.cos(decl)*Math.cos(ha);
  $('clock').textContent=String(Math.floor(sunTime/60)).padStart(2,'0')+':'+String(sunTime%60).padStart(2,'0')+(z<0?' · below horizon':'');
  return z<0?[0,0,-1]:[-Math.cos(decl)*Math.sin(ha),Math.sin(lat)*Math.cos(decl)*Math.cos(ha)-Math.cos(lat)*Math.sin(decl),z];
}
$('daylight').oninput=e=>{sunTime=+e.target.value;render()};
$('studio').onclick=()=>{sunTime=null;$('clock').textContent='Studio';$('daylight').value=720;render()};
syncMapMode();
document.querySelector('.canvasframe').after($('profile'));
