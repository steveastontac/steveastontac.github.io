// The standard tiles cover only the terrain currently being viewed. Opaque
// artwork is all-or-nothing, so an incomplete mosaic cannot tint the relief.
const ScoutSurfaces=(()=>{
  'use strict';
  function layout(r){
    const z=ScoutGeo.clamp(Math.floor(Math.log2(3.8*40075*Math.cos(r.target.lat*Math.PI/180)/r.w)),4,15);
    const nw=TerrainData.xy(r.north,r.west,z),se=TerrainData.xy(r.south,r.east,z);
    const jobs=[];
    for(let y=Math.floor(nw[1]/256);y<Math.ceil(se[1]/256);y++)
      for(let x=Math.floor(nw[0]/256);x<Math.ceil(se[0]/256);x++){
        const tx=(x+2**z)%2**z;
        jobs.push({x:x*256-nw[0],y:y*256-nw[1],url:'https://tile.openstreetmap.org/'+z+'/'+tx+'/'+y+'.png'});
      }
    return {jobs,width:se[0]-nw[0],height:se[1]-nw[1]};
  }
  async function osm(r,live){
    const {jobs,width,height}=layout(r),canvas=document.createElement('canvas');
    const w=canvas.width=Math.round(width),h=canvas.height=Math.round(height);
    const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false});
    const until=Date.now()+12000;
    let next=0,finished=0,failed=false;
    async function work(){
      while(next<jobs.length&&live()&&!document.hidden&&!failed&&Date.now()<until){
        const job=jobs[next++];
        try{
          const image=await TerrainData.imageLoad(job.url,true,Math.min(7200,until-Date.now()));
          if(image.naturalWidth!==256||image.naturalHeight!==256)throw Error('Missing map tile');
          const x=Math.round(job.x*w/width),y=Math.round(job.y*h/height);
          ctx.drawImage(image,x,y,Math.round((job.x+256)*w/width)-x,Math.round((job.y+256)*h/height)-y);
          finished++;
        }catch{failed=true}
      }
    }
    await Promise.all([work(),work(),work()]);
    if(!live()||finished!==jobs.length)throw Error('Incomplete street map');
    return {w,h,data:ctx.getImageData(0,0,w,h).data,kind:'osm'};
  }
  async function texture(style,r,live){
    if(style==='relief')return null;
    if(style==='osm')return osm(r,live);
    try{return await TerrainData.photo(r,live,'2024',2.8)}
    catch{if(!live())return null;return TerrainData.photo(r,live,'2016',2.8)}
  }
  function resolution(gpu,rotating,W,H,ratio){
    const max=gpu?4200000:rotating?460000:1600000;
    return Math.min(gpu?2.5:2,Math.max(1,ratio),Math.sqrt(max/Math.max(1,W*H)));
  }
  return {layout,osm,texture,resolution};
})();
if(typeof module!=='undefined')module.exports=ScoutSurfaces;
