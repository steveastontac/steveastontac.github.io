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
function satelliteMosaic(r,g){
  return TerrainData.photo(r,()=>g===generation&&mode==='satellite','2016');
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
    const active=()=>g===generation&&mode==='satellite';
    imageryMessage='Loading Sentinel-2 satellite imagery…';satelliteReport();
    try{
      layer=await TerrainData.photo(r,active);
    }catch{
      if(!active())return;
      try{
        const raster=await getRaster(r,'esa-worldcover-s2rgbnir-10m-2021-v2_tcc',1024);
        layer={...raster,label:'Sentinel-2 true colour · 2021',source:'ESA WorldCover · Sentinel-2',url:'https://esa-worldcover.org/en/data-access',
          credit:'ESA WorldCover · modified Copernicus Sentinel-2 data (2021) via Terrascope. Terrain shading applied.'};
      }catch{
        if(!active())return;
        imageryMessage='Trying earlier satellite imagery…';satelliteReport();
        layer=await satelliteMosaic(r,g);
      }
    }
    if(!active())return;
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
