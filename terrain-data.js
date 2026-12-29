// Terrain and image samples use the same Web Mercator coordinates in both viewers.
const TerrainData=(()=>{
'use strict';
const xy=(lat,lon,z)=>[(lon+180)/360*2**z*256,(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z*256];
function imageLoad(url,cor=true,deadline=18000){return new Promise((res,rej)=>{let img=new Image();if(cor)img.crossOrigin='anonymous';const timer=setTimeout(()=>{img.src='';rej(Error('Request timed out'))},deadline);img.onload=()=>{clearTimeout(timer);res(img)};img.onerror=()=>{clearTimeout(timer);rej(Error('Data service unavailable'))};img.src=url})}
function pixelData(im){let c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;let x=c.getContext('2d',{willReadFrequently:true});x.drawImage(im,0,0);return {data:x.getImageData(0,0,c.width,c.height).data,w:c.width,h:c.height}}
const elevationCache=new Map();
function getTile(z,x,y){
  x=(x+2**z)%2**z;
  const key=z+'/'+x+'/'+y;let p=elevationCache.get(key);if(p)return p;
  p=imageLoad('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+key+'.png',true,8500).then(pixelData).catch(e=>{elevationCache.delete(key);throw e});
  elevationCache.set(key,p);if(elevationCache.size>80)elevationCache.delete(elevationCache.keys().next().value);return p;
}
async function elevationMosaic(r,z,active=()=>true){
  const nw=xy(r.north,r.west,z),se=xy(r.south,r.east,z),tiles=new Map(),jobs=[];
  for(let x=Math.floor((nw[0]-.5)/256);x<=Math.floor((se[0]+.5)/256);x++)for(let y=Math.floor((nw[1]-.5)/256);y<=Math.floor((se[1]+.5)/256);y++)jobs.push([x,y]);
  let next=0;
  await Promise.all(Array.from({length:Math.min(6,jobs.length)},async()=>{while(next<jobs.length&&active()){const [x,y]=jobs[next++];tiles.set(x+','+y,await getTile(z,x,y));}}));
  const val=(x,y)=>{const tx=Math.floor(x/256),ty=Math.floor(y/256),tile=tiles.get(tx+','+ty);
    if(!tile)throw Error('Missing elevation tile');const i=((y-ty*256)*tile.w+x-tx*256)*4;return tile.data[i]*256+tile.data[i+1]+tile.data[i+2]/256-32768};
  function sample(x,y){x-=.5;y-=.5;const a=Math.floor(x),b=Math.floor(y),f=x-a,g=y-b;
    return val(a,b)*(1-f)*(1-g)+val(a+1,b)*f*(1-g)+val(a,b+1)*(1-f)*g+val(a+1,b+1)*f*g;
  }
  return {nw,se,sample,z};
}
// Limit downloads to the requested area. Stop dequeuing tiles after a mode
// change and leave transparent gaps for the elevation layer underneath.
async function photo(r,active=()=>true,year='2024',span=4.1){
  const z=Math.min(14,Math.max(4,Math.floor(Math.log2(span*40075*Math.cos(r.target.lat*Math.PI/180)/r.w))));
  const nw=xy(r.north,r.west,z),se=xy(r.south,r.east,z),jobs=[];
  for(let y=Math.floor(nw[1]/256);y<Math.ceil(se[1]/256);y++)
    for(let x=Math.floor(nw[0]/256);x<Math.ceil(se[0]/256);x++)jobs.push([x,y]);
  const size=Math.max(1,Math.round(se[0]-nw[0])),canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const X=x=>Math.round((x*256-nw[0])*size/(se[0]-nw[0]));
  const Y=y=>Math.round((y*256-nw[1])*size/(se[1]-nw[1]));
  let next=0,loaded=0,errors=0;
  const until=Date.now()+10000,modern=year==='2024';
  const layer=modern?'s2cloudless-2024_3857':'s2cloudless_3857';
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{
    while(active()&&next<jobs.length&&Date.now()<until&&(loaded||errors<4)){
      const [x,y]=jobs[next++],tx=(x+2**z)%2**z;
      try{
        const im=await imageLoad('https://tiles.maps.eox.at/wmts/1.0.0/'+layer+'/default/g/'+z+'/'+y+'/'+tx+'.jpg',true,Math.min(6500,until-Date.now()));
        if(im.naturalWidth<128)throw Error('Empty tile');
        ctx.drawImage(im,X(x),Y(y),X(x+1)-X(x),Y(y+1)-Y(y));loaded++;
      }catch{errors++}
    }
  }));
  if(!loaded||!active())throw Error('No satellite tiles');
  const data=ctx.getImageData(0,0,size,size).data;
  let filled=0;
  for(let i=3;i<data.length;i+=4)if(data[i])filled++;
  if(filled<size*size*.05)throw Error('Insufficient imagery');
  const years=modern?'2024':'2016 & 2017';
  return {data,w:size,h:size,partial:filled<size*size,year,label:'Sentinel-2 cloudless · '+years,
    source:'EOxCloudless · '+years,url:'https://cloudless.eox.at',
    credit:'EOxCloudless by EOX IT Services GmbH (Contains modified Copernicus Sentinel data '+years+'). Terrain shading applied.'};
}
return {imageLoad,pixelData,elevationMosaic,photo,xy};
})();
if(typeof module!=='undefined')module.exports=TerrainData;
