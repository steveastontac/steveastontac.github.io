'use strict';
function getPref(key,fallback){
  try{return JSON.parse(localStorage.getItem('terra.'+key))??fallback}catch{return fallback}
}
function putPref(key,value){
  try{localStorage.setItem('terra.'+key,JSON.stringify(value));return true}catch{return false}
}
const panel=document.querySelector('.selectpanel'),viewer=document.querySelector('.main');
const regions=Array.from($('preset').options).filter(o=>o.value).map(o=>{
  const [lat,lon,w]=o.value.split(',').map(Number);
  return {lat,lon,w,name:o.text.split(' · ')[0],detail:o.text,value:o.value}
});
let expanded='',picking=false,restoreMap=false,selectedPlace=null,originPoint=getPref('origin',null);
let widths=getPref('zooms',[]).filter(w=>Number.isInteger(w)&&w>=3&&w<=80);
const standard=[10,30,75,80];
const within=p=>p&&p.lat>=6&&p.lat<=37.5&&p.lon>=67&&p.lon<=98;
const coords=p=>p.lat.toFixed(4)+', '+p.lon.toFixed(4);
const nearPoint=(a,b)=>a&&b&&Math.abs(a.lat-b.lat)<.0001&&Math.abs(a.lon-b.lon)<.0001;
const compassInk=()=>document.documentElement.classList.contains('night')?'#c6e9ce':'#28553e';
function applyTheme(on){
  document.documentElement.classList.toggle('night',on);
  $('theme').textContent=on?'Light mode':'Dark mode';
  $('theme').setAttribute('aria-pressed',String(on));render()
}
applyTheme(getPref('dark',true));
$('theme').onclick=()=>{const on=!document.documentElement.classList.contains('night');applyTheme(on);putPref('dark',on)};
function fitRegion(){
  mapCenter={...center};
  const w=+$('size').value,rect=map.getBoundingClientRect();
  const span=Math.min(rect.width,rect.height)*.62;
  mapZ=clamp(Math.floor(Math.log2(Math.max(1,span)*40075*Math.cos(center.lat*rad)/(256*w))),4,15);
  drawMap()
}
$('recenter').onclick=fitRegion;
function setExpanded(view){
  const resizeMap=view==='map'||expanded==='map';
  clearGesture();
  expanded=view;
  document.body.dataset.focus=view;
  for(const [el,f] of [[panel,'map'],[viewer,'terrain'],[document.querySelector('header'),''],[document.querySelector('.inspect'),'']]){
    el.inert=!!view&&view!==f;
    el.classList.toggle('expanded',!!view&&view===f);
  }
  $('fullMap').textContent=picking?'Cancel':view==='map'?'Exit full screen':'Full screen';
  $('fullView').textContent=view==='terrain'?'Exit full screen':'Full screen';
  $('fullMap').setAttribute('aria-pressed',String(view==='map'));
  $('fullView').setAttribute('aria-pressed',String(view==='terrain'));
  $('zoomGuide').hidden=true;$('guideBtn').setAttribute('aria-expanded','false');
  requestAnimationFrame(()=>{if(resizeMap)fitRegion();render();if(profileMode&&!expanded)drawProfile()});
}
$('fullMap').onclick=()=>picking?finishPick():setExpanded(expanded?'':'map');
function exitTerrain(){
  if(expanded!=='terrain')return;
  if(document.fullscreenElement===viewer)document.exitFullscreen().catch(()=>{});
  setExpanded('');
  terrain.setAttribute('aria-label','Interactive 3D terrain');
  $('fullView').focus({preventScroll:true});
}
$('fullView').onclick=()=>{
  if(!mesh)return;
  setExpanded('terrain');
  terrain.setAttribute('aria-label','Full screen terrain. Pinch or scroll to zoom. Shift-drag or use two fingers to pan. Tap or press Escape to exit.');
  terrain.focus({preventScroll:true});
  // Embedded browsers may only support the fixed, viewport-sized layout.
  if(document.fullscreenEnabled&&viewer.requestFullscreen)
    viewer.requestFullscreen().catch(()=>{});
};
document.addEventListener('fullscreenchange',()=>{
  if(expanded==='terrain'&&!document.fullscreenElement)exitTerrain();
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape'||$('startDialog').open)return;
  if(expanded==='terrain'){exitTerrain();return}
  if(!$('regionResults').hidden){$('regionResults').hidden=true;return}
  if(picking)finishPick();else if(expanded)setExpanded('');
});
function setOrigin(p){
  if(p&&!within(p)){$('mapHint').textContent='Choose a point in the India region.';return false}
  originPoint=p?{lat:p.lat,lon:p.lon,name:p.name||coords(p)}:null;
  putPref('origin',originPoint);showDistance();drawMap();
  if($('startDialog').open)$('startDialog').close();return true
}
function showDistance(){
  const label=originPoint?.name||'';
  $('originBtn').textContent=label?'From '+label:'Set starting point';
  $('originBtn').title=label?'Change starting point · '+label:'Set starting point';
  $('currentStart').textContent=label?'Current start · '+label:'';
  $('clearStart').hidden=!originPoint;
  const d=$('distance');d.hidden=!(region?.target&&originPoint);
  if(!d.hidden){
    const km=kmDist(originPoint,region.target);
    d.textContent=(km<1?Math.round(km*1000)+' m':km.toLocaleString('en-IN',{maximumFractionDigits:1})+' km')+' from '+label+' · straight line to centre';
  }
}
function drawStart(ctx,x0,y0){
  if(!originPoint)return;
  const [a,b]=xy(originPoint.lat,originPoint.lon,mapZ);
  ctx.save();ctx.translate(a-x0,b-y0);ctx.fillStyle='#be5630';ctx.strokeStyle='white';ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(0,0,8,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='white';ctx.font='bold 10px system-ui';ctx.textAlign='center';ctx.fillText('S',0,3.5);ctx.restore();
}
$('originBtn').onclick=()=>{
  $('originQuery').value='';$('originResults').hidden=true;
  $('useCenter').textContent='Use selected centre · '+coords(center);
  $('startDialog').showModal()
};
$('closeStart').onclick=()=>$('startDialog').close();
$('clearStart').onclick=()=>setOrigin(null);
$('useCenter').onclick=()=>setOrigin({...center,name:regionName(center,true)});
$('pickStart').onclick=()=>{
  $('startDialog').close();restoreMap=expanded==='map';picking=true;panel.classList.add('picking');
  $('mapHeading').textContent='Tap map to set start';$('mapHint').textContent='Choose a starting point on the map.';setExpanded('map')
};
function finishPick(){
  picking=false;panel.classList.remove('picking');$('mapHeading').textContent='Select a region';
  $('mapHint').textContent='Drag to pan · tap to select a centre';setExpanded(restoreMap?'map':'')
}
function regionName(p,asStart=false){
  return [selectedPlace,...regions].find(q=>nearPoint(p,q))?.name||(asStart?coords(p):'Selected region')
}
function chooseRegion(p,fit=true){
  if(!within(p)){$('regionError').textContent='Choose a location in the India region.';return}
  $('regionError').textContent='';center={lat:p.lat,lon:p.lon};selectedPlace=p;
  $('regionQuery').value=p.name||'';$('preset').value=regions.find(q=>nearPoint(q,p))?.value||'';
  updateInputs();if(fit)fitRegion()
}
function describeWidth(w){
  const roads=TerrainEngine.thresholds(w,'roads'),water=TerrainEngine.thresholds(w,'water');
  return roads?roads.label+' · '+water.label:'Terrain only · road and waterway overlays off'
}
function btn(label,fn){
  const el=document.createElement('button');el.type='button';el.textContent=label;el.onclick=fn;return el
}
function applyWidth(w){
  $('size').value=w;$('sizeLabel').textContent=w+' km';
  for(const button of $('zoomBar').children)button.setAttribute('aria-pressed',String(+button.dataset.width===w));
  $('zoomText').textContent=describeWidth(w);
  $('saveZoom').disabled=standard.includes(w)||widths.includes(w);
  $('saveZoom').textContent=$('saveZoom').disabled?'Preset saved':'Save zoom';
  fitRegion()
}
function drawPresets(){
  $('zoomBar').replaceChildren();$('tiers').replaceChildren();$('customList').replaceChildren();
  for(const w of [...standard,...widths].sort((a,b)=>a-b)){
    const choose=()=>{applyWidth(w);$('zoomGuide').hidden=true;$('guideBtn').setAttribute('aria-expanded','false')};
    const b=btn(w+' km',choose);b.dataset.width=w;b.title=describeWidth(w);$('zoomBar').append(b);
    if(widths.includes(w)){
      const row=document.createElement('div');row.className='between';
      row.append(btn(w+' km',choose),btn('Remove',()=>{widths=widths.filter(i=>i!==w);putPref('zooms',widths);drawPresets()}));$('customList').append(row)
    }
  }
  for(const [i,w] of standard.entries()){
    const range=['3–10','11–30','31–75','76–80'][i];
    const row=btn('',()=>{applyWidth(w);$('guideBtn').click()});
    const tag=document.createElement('strong');tag.textContent=range+' km';
    row.append(tag,document.createTextNode(describeWidth(w)));$('tiers').append(row)
  }
  applyWidth(+$('size').value)
}
$('guideBtn').onclick=()=>{$('zoomGuide').hidden=!$('zoomGuide').hidden;$('guideBtn').setAttribute('aria-expanded',String(!$('zoomGuide').hidden))};
$('saveZoom').onclick=()=>{
  const w=+$('size').value;if(!widths.includes(w)&&!standard.includes(w))widths.push(w);
  const saved=putPref('zooms',widths);drawPresets();if(!saved)$('zoomText').textContent='Saved for this session only.'
};
function describeView(){
  const text=mode==='osm'&&osmRaster?'OpenStreetMap · mapped land use and vegetation':mode==='slope'?'Slope in degrees · colour scale from 0° to 45°+':mode==='cover'&&cover?'Land cover · ESA WorldCover 2021':mode==='satellite'&&satellite?'Satellite · '+satellite.label:
    (mode==='elevation'?'Elevation':'Elevation fallback')+' · '+Math.round(region.min)+' to '+Math.round(region.max)+' m';
  $('layerDesc').textContent=text
}
const localPlaces=[...regions,{name:'Mangaluru',lat:12.9141,lon:74.856,detail:'Mangaluru · Karnataka',aliases:'mangalore'},{name:'Mysuru',lat:12.2958,lon:76.6394,detail:'Mysuru · Karnataka',aliases:'mysore'},{name:'Udupi',lat:13.3409,lon:74.7421,detail:'Udupi · Karnataka'}];
const aliases={Moodubidire:'moodabidri moodbidri moodubidri',Bengaluru:'bangalore',Coorg:'kodagu',Kudremukh:'kudremukha'};
function connectSearch(k){
 const form=$(k+'Form'),input=$(k+'Query'),out=$(k+'Results');let ticket=0;
 function display(items,msg){
   out.replaceChildren();out.hidden=false;
   for(const p of items){
     const choice=btn(p.detail||p.name||coords(p),()=>{
       ++ticket;out.hidden=true;
       if(k==='origin')setOrigin(p);else chooseRegion(p)
     });out.append(choice)
   }
   if(msg){const line=document.createElement('p');line.textContent=msg;out.append(line)}
 }
 input.oninput=()=>{++ticket;out.hidden=true};
 document.addEventListener('pointerdown',e=>{if(!form.contains(e.target)){++ticket;out.hidden=true}});
 form.onsubmit=async e=>{
   e.preventDefault();const id=++ticket,q=input.value.trim(),key=q.toLowerCase();
   const match=q.match(/^([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([+-]?\d+(?:\.\d+)?)$/);
   if(match){
     const pt={lat:+match[1],lon:+match[2]};
     if(!within(pt))return display([],'Enter coordinates in the India region.');
     out.hidden=true;return k==='origin'?setOrigin(pt):chooseRegion(pt)
   }
   if(q.length<2)return display([],'Enter at least two letters.');
   const local=localPlaces.filter(p=>[p.name,aliases[p.name],p.aliases].some(s=>s?.toLowerCase().split(' ').includes(key)));
   if(local.length)return display(local);
   display([],'Searching India…');
   try{
     const data=await json('https://photon.komoot.io/api/?'+new URLSearchParams({q,limit:12,lang:'en',bbox:'67,6,98,37.5'}));
     if(id!==ticket)return;
     const rows=[];
     for(const f of data.features||[]){
       const prop=f.properties,[lon,lat]=f.geometry.coordinates;
       if(prop.countrycode?.toUpperCase()!=='IN'||!within({lat,lon}))continue;
       const detail=[...new Set([prop.name,prop.city,prop.county,prop.state].filter(Boolean))].join(', ');
       if(detail&&!rows.some(x=>x.detail===detail))rows.push({name:prop.name||detail,detail,lat,lon});
     }
     display(rows.slice(0,6),rows.length?'':'No match in India. Try a nearby town or coordinates.')
   }catch{if(id===ticket)display([],'Place search unavailable. Enter latitude, longitude or choose a saved region.')}
 };
}
connectSearch('region');connectSearch('origin');drawPresets();showDistance();
