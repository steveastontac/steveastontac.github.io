'use strict';
let satelliteOpacity=1,imageryMessage='',imageryFailed=false;
function blendValue(){
  return mode==='osm'?mapOpacity:mode==='satellite'?satelliteOpacity:1;
}
function resetSatellite(){
  imageryMessage='';imageryFailed=false;$('satCredit').hidden=true;
}
function satelliteReport(){
  $('satReport').hidden=mode!=='satellite'||!imageryMessage;
  $('satStatus').textContent=imageryMessage;
  $('satRetry').hidden=!imageryFailed;
}
function rasterURL(r,layer,size){
  const nw=xy(r.north,r.west,0),se=xy(r.south,r.east,0),m=20037508.342789244;
  const bbox=[nw[0]/128*m-m,m-se[1]/128*m,se[0]/128*m-m,m-nw[1]/128*m];
  return 'https://titiler.terrascope.be/wms?'+new URLSearchParams({
    SERVICE:'WMS',VERSION:'1.3.0',REQUEST:'GetMap',LAYERS:layer,STYLES:'',
    CRS:'EPSG:3857',BBOX:bbox.join(','),WIDTH:size,HEIGHT:size,FORMAT:'image/png',TRANSPARENT:'TRUE'
  });
}
async function getRaster(r,layer,size=512){
  const im=await imageLoad(rasterURL(r,layer,size),true,7000);
  const raster=pixelData(im);
  if(raster.w!==size||raster.h!==size)throw Error('Invalid raster size');
  let count=0,partial=false;
  for(let i=0;i<raster.data.length;i+=4){
    if(!raster.data[i+3])partial=true;
    else if(raster.data[i]||raster.data[i+1]||raster.data[i+2])count++;
  }
  if(count<size*size*.01)throw Error('No imagery over selected region');
  return {...raster,partial};
}
// Bounded requests for the visible region only. Image and height samples
// use the same Mercator extent. Partial tiles never replace a complete layer.
async function satelliteMosaic(r,g){
  const z=clamp(Math.floor(Math.log2(4.8*40075*Math.cos(r.target.lat*rad)/r.w)),8,14);
  const nw=xy(r.north,r.west,z),se=xy(r.south,r.east,z);
  const jobs=[];
  for(let y=Math.floor(nw[1]/256);y<Math.ceil(se[1]/256);y++)
    for(let x=Math.floor(nw[0]/256);x<Math.ceil(se[0]/256);x++)jobs.push([x,y]);
  const size=Math.round(se[0]-nw[0]),canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const X=x=>Math.round((x*256-nw[0])*size/(se[0]-nw[0]));
  const Y=y=>Math.round((y*256-nw[1])*size/(se[1]-nw[1]));
  let next=0,loaded=0;
  const until=Date.now()+14000;
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{
    while(next<jobs.length&&g===generation&&mode==='satellite'&&Date.now()<until){
      const [x,y]=jobs[next++];
      try{
        const im=await imageLoad('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/'+z+'/'+y+'/'+x+'.jpg',true,Math.min(8000,until-Date.now()));
        if(im.naturalWidth<128)continue;
        ctx.drawImage(im,X(x),Y(y),X(x+1)-X(x),Y(y+1)-Y(y));loaded++;
      }catch{}
      if(!loaded&&next>=4&&Date.now()>until-6000)return;
    }
  }));
  if(!loaded)throw Error('No satellite tiles');
  const data=ctx.getImageData(0,0,size,size).data;
  let filled=0;
  for(let i=3;i<data.length;i+=4)if(data[i])filled++;
  if(filled<.05*size*size)throw Error('Insufficient imagery');
  return {data,w:size,h:size,partial:filled<size*size,
    label:'Sentinel-2 cloudless · 2016–17',source:'EOX · Sentinel-2',url:'https://s2maps.eu',
    credit:'Sentinel-2 cloudless by EOX IT Services GmbH · modified Copernicus Sentinel data, 2016–17. Terrain shading applied.'};
}
async function loadSatellite(retry=false){
  if(!mesh||mode!=='satellite')return;
  if(satellite&&!retry){$('dataStatus').textContent=satellite.credit;return}
  $('dataStatus').textContent='Satellite imagery is a composite. Coverage varies by region.';
  if(rasterLoading)return;
  const g=generation,r=region;
  rasterLoading=true;imageryFailed=false;
  try{
    let layer;
    imageryMessage='Loading Sentinel-2 imagery…';satelliteReport();
    try{
      const raster=await getRaster(r,'esa-worldcover-s2rgbnir-10m-2021-v2_tcc',1024);
      layer={...raster,label:'Sentinel-2 true colour · 2021',source:'ESA WorldCover · Sentinel-2',url:'https://esa-worldcover.org/en/data-access',
        credit:'ESA WorldCover · modified Copernicus Sentinel-2 data (2021) via Terrascope. Terrain shading applied.'};
    }catch{
      if(g!==generation||mode!=='satellite')return;
      imageryMessage='Loading EOX cloudless imagery…';satelliteReport();
      layer=await satelliteMosaic(r,g);
    }
    if(g!==generation||mode!=='satellite')return;
    satellite=layer;
    if(gpu)gpu.colorKey=null;
    $('satCredit').href=layer.url;$('satCredit').textContent=layer.source;
    if(mode==='satellite')$('dataStatus').textContent=layer.credit;
    imageryFailed=!!layer.partial;
    imageryMessage=layer.partial?'Gaps in the satellite image show elevation colours.':'';
  }catch{
    if(g!==generation||mode!=='satellite')return;
    imageryFailed=true;
    imageryMessage=satellite?'Some imagery is still unavailable.':'Satellite imagery unavailable here. Showing elevation colours.';
  }finally{
    if(g===generation){rasterLoading=false;satelliteReport();lastLegend='';render()}
  }
}
$('satRetry').onclick=()=>loadSatellite(true);
