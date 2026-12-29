// Depth-buffered, textured software renderer for devices without WebGL.
const drawTerrainCPU=(()=>{
'use strict';
let shadedCache=null;
function drawCompatibility(W,H,visible,options){
  const {terrain,tc,mesh,N,mode,cover,osmRaster,satellite,exag,sunTime,sunVector,blendValue,projection,color,css}=options;
  const w=terrain.width,h=terrain.height;
  const image=tc.createImageData(w,h),rgba=image.data,depth=new Float32Array(w*h).fill(-Infinity);
  const rgb=mode==='cover'?cover:null,opacity=blendValue();
  const texture=opacity===0?null:mode==='osm'?osmRaster:mode==='satellite'?satellite:null;
  const [lx,ly,lz]=sunVector(),sunLength=Math.hypot(lx,ly,lz);
  if(shadedCache?.mesh!==mesh||shadedCache.mode!==mode||shadedCache.rgb!==rgb||shadedCache.exag!==exag||shadedCache.time!==sunTime){
    const colors=mesh.map(p=>{
      const dx=p.dx*exag,dy=p.dy*exag;
      const light=.49+.57*Math.max(0,(lz-lx*dx-ly*dy)/(Math.hypot(dx,dy,1)*sunLength));
      const result=color(p).map(c=>c*light);result.light=light;return result
    });
    shadedCache={mesh,mode,rgb,exag,colors,time:sunTime}
  }
  function vertex(p,rgb,base=false){
    const q=projection(p,W,H,base);
    return {x:q.x*w/W,y:q.y*h/H,z:q.depth,u:p.u,v:p.v,light:rgb.light,r:rgb[0],g:rgb[1],b:rgb[2]}
  }
  function triangle(a,b,c){
    const x0=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x))),x1=Math.min(w-1,Math.floor(Math.max(a.x,b.x,c.x)));
    const y0=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y))),y1=Math.min(h-1,Math.floor(Math.max(a.y,b.y,c.y)));
    const det=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
    if(Math.abs(det)<1e-10)return;
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const l=((b.y-c.y)*(x-c.x)+(c.x-b.x)*(y-c.y))/det;
      const m=((c.y-a.y)*(x-c.x)+(a.x-c.x)*(y-c.y))/det,n=1-l-m;
      if(Math.min(l,m,n)<-1e-6)continue;
      const z=l*a.z+m*b.z+n*c.z,i=y*w+x;if(z<depth[i])continue;
      depth[i]=z;
      if(texture&&a.light&&b.light&&c.light){
        const tx=Math.round((l*a.u+m*b.u+n*c.u)*(texture.w-1)),ty=Math.round((l*a.v+m*b.v+n*c.v)*(texture.h-1));
        const k=(ty*texture.w+tx)*4,light=(l*a.light+m*b.light+n*c.light),alpha=opacity*texture.data[k+3]/255,surfaceLight=mode==='satellite'?.35+.65*light:light;
        rgba[4*i]=(1-alpha)*(l*a.r+m*b.r+n*c.r)+alpha*texture.data[k]*surfaceLight;
        rgba[4*i+1]=(1-alpha)*(l*a.g+m*b.g+n*c.g)+alpha*texture.data[k+1]*surfaceLight;
        rgba[4*i+2]=(1-alpha)*(l*a.b+m*b.b+n*c.b)+alpha*texture.data[k+2]*surfaceLight;
        rgba[4*i+3]=255;continue
      }
      rgba[4*i]=l*a.r+m*b.r+n*c.r;rgba[4*i+1]=l*a.g+m*b.g+n*c.g;rgba[4*i+2]=l*a.b+m*b.b+n*c.b;rgba[4*i+3]=255
    }
  }
  const pts=mesh.map((p,i)=>vertex(p,shadedCache.colors[i]));
  for(let y=0;y<N-1;y++)for(let x=0;x<N-1;x++){
    const i=y*N+x;triangle(pts[i],pts[i+1],pts[i+N+1]);triangle(pts[i],pts[i+N+1],pts[i+N])
  }
  for(const edge of [i=>i,i=>i*N,i=>N*N-1-i,i=>N*i+N-1]){
    for(let k=0;k<N-1;k++){
      const p=mesh[edge(k)],q=mesh[edge(k+1)];
      const a=vertex(p,[98,109,87]),b=vertex(q,[98,109,87]),c=vertex(q,[51,64,53],true),d=vertex(p,[51,64,53],true);
      triangle(a,b,c);triangle(a,c,d)
    }
  }
  tc.putImageData(image,0,0);
  tc.lineCap='round';
  for(const data of Object.values(visible))if(data){
    for(const line of data.lines){
      const a=projection(line.a,W,H),b=projection(line.b,W,H);
      const x=Math.round((a.x+b.x)*w/(2*W)),y=Math.round((a.y+b.y)*h/(2*H));
      if(x<0||y<0||x>=w||y>=h||(a.depth+b.depth)/2+.003<depth[y*w+x])continue;
      tc.beginPath();tc.moveTo(a.x,a.y);tc.lineTo(b.x,b.y);tc.strokeStyle=css(line.rgb.map(c=>255*c));tc.lineWidth=line.width;tc.stroke()
    }
  }
}
return drawCompatibility;
})();
