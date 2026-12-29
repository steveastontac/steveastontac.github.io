/* Measure road distances horizontally. Elevations come from unscaled DEM
   samples. Only the position of a marker follows the display mesh. */
(() => {
  'use strict';
  const step=10;
  const palette=['#5255c8','#218dde','#12ccbc','#ffdb58','#ff703c'];
  const colors=palette.map(hex=>hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255));
  const neutral=[.53,.57,.6];
  function elevationColor(height,low,high){
    if(!Number.isFinite(height))return neutral;
    const t=low===high?.5:Math.min(1,Math.max(0,(height-low)/(high-low)));
    const x=t*(colors.length-1),i=Math.min(colors.length-2,Math.floor(x));
    return colors[i].map((v,j)=>v+(colors[i+1][j]-v)*(x-i));
  }
  function highest(mesh) {
    let best=-1;
    for(let i=0;i<mesh.length;i++)if(Number.isFinite(mesh[i].h)&&(best<0||mesh[i].h>mesh[best].h))best=i;
    return best;
  }
  function eligible(t) {
    return !!t.highway && !/^(path|footway|cycleway|bridleway|steps|pedestrian|construction|proposed|corridor)$/.test(t.highway)
      && !['bridge','tunnel','covered','area'].some(k=>t[k]&&t[k]!=='no')
      && t.motor_vehicle!=='no' && t.vehicle!=='no';
  }
  function mix(a,b,f){
    const u=a.u+(b.u-a.u)*f,v=a.v+(b.v-a.v)*f;
    return {u,v,x:u-.5,y:v-.5,h:a.h+(b.h-a.h)*f};
  }
  // Each path edge is wholly on a single terrain triangle, even across bends.
  function at(path,s){
    const {points,dist}=path;
    if(s<=0)return points[0];
    if(s>=path.length)return points.at(-1);
    let lo=0,hi=points.length-1;
    while(hi-lo>1){const m=(lo+hi)>>1;if(dist[m]<=s)lo=m;else hi=m}
    return mix(points[lo],points[hi],(s-dist[lo])/(dist[hi]-dist[lo]));
  }
  function section(path,start,end,color,width){
    const lines=[];
    let a=at(path,start);
    for(let i=1;i<path.points.length;i++){
      if(path.dist[i]<=start)continue;
      const b=path.dist[i]>=end?at(path,end):path.points[i];
      lines.push({a,b,rgb:color,width});
      if(path.dist[i]>=end)break;
      a=b;
    }
    return {lines};
  }
  function measure(path,distance){
    const dist=[0],pts=path.points;
    for(let i=1;i<pts.length;i++)dist.push(dist[i-1]+distance(pts[i-1],pts[i]));
    path.dist=dist;path.length=dist.at(-1);
    return path;
  }
  function detectBends(path){
    const candidates=[];
    const heading=(a,b)=>Math.atan2(b.v-a.v,b.u-a.u);
    const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));
    for(let d=50;d<=path.length-50;d+=step){
      const a=at(path,d-50),b=at(path,d-30),c=at(path,d+30),e=at(path,d+50);
      const enter=heading(a,b),leave=heading(c,e);
      if(Math.abs(angle(leave-enter))<135*Math.PI/180)continue;
      // Reject zigzags and full loops. Look for a single, sustained reversal.
      let sum=0,total=0,prev=enter,p=b;
      for(let j=-20;j<=40;j+=step){
        const q=at(path,d+j),next=j===40?leave:heading(p,q),delta=angle(next-prev);
        sum+=delta;total+=Math.abs(delta);prev=next;p=q;
      }
      if(Math.abs(sum)>Math.PI*1.22||total-Math.abs(sum)>.52)continue;
      const turn=Math.round(Math.abs(angle(leave-enter))*180/Math.PI);
      const mid=at(path,d);
      const score=turn+100*Math.hypot(mid.x-(a.x+e.x)/2,mid.y-(a.y+e.y)/2);
      const last=candidates.at(-1);
      if(last&&d-last.d<75){
        if(last.score>=score)continue;
        candidates.pop();
      }
      candidates.push({path,d,turn,point:mid,score});
    }
    return candidates;
  }
  function analyse(data,distance,sample,spacing){
    const paths=[],bends=[],elevations={lines:[]};
    let highestRoad=null,low=Infinity;
    const interval=Math.min(50,Math.max(5,spacing/2));
    // Evaluate clipped endpoints, bends, and intermediate heights. Include
    // short roads. Never bridge missing geometry or extrapolate outside a tile.
    for(const path of data.paths){
      if(!eligible(path.tags)){
        for(const line of path.lines)elevations.lines.push({...line,rgb:neutral,width:1.2});
        continue;
      }
      measure(path,distance);
      if(path.length<.01)continue;
      const t=path.tags;
      path.name=t['name:en']||t.name||t.ref||'Unnamed '+t.highway.replaceAll('_',' ')+(t.highway==='road'?'':' road');
      path.key=paths.length;paths.push(path);
      path.bends=['roundabout','circular'].includes(t.junction)?[]:detectBends(path);bends.push(...path.bends);
      path.highest=null;
      const record=(point,d)=>{
        const height=sample(point);
        if(!Number.isFinite(height)||height===-32768)return null;
        if(!path.highest||height>path.highest.height)path.highest={height,point,d};
        low=Math.min(low,height);
        return height;
      };
      let previous=record(path.points[0],0);
      for(let i=0;i<path.lines.length;i++){
        const line=path.lines[i],start=path.dist[i],length=path.dist[i+1]-start;
        const steps=Math.max(1,Math.ceil(length/interval));
        let a=line.a;
        for(let j=1;j<=steps;j++){
          const b=j===steps?line.b:mix(line.a,line.b,j/steps);
          const height=record(b,start+length*j/steps);
          const value=height===null||previous===null?null:(previous+height)/2;
          elevations.lines.push({a,b,value,width:value===null?1.3:Math.max(2.7,line.width+1.3)});
          a=b;previous=height;
        }
      }
      if(path.highest&&(!highestRoad||path.highest.height>highestRoad.height))
        highestRoad={...path.highest,path};
    }
    for(const line of elevations.lines)if(!line.rgb)
      line.rgb=elevationColor(line.value,low,highestRoad?.height);
    return {highestRoad,paths,bends,elevations,low:highestRoad?low:null};
  }
  function profile(path,sample,spacing){
    const n=Math.max(1,Math.min(5000,Math.ceil(path.length/Math.max(5,spacing/2))));
    const values=[];
    let gain=0,loss=0,min=Infinity,max=-Infinity;
    for(let i=0;i<=n;i++){
      const d=path.length*i/n,p=at(path,d),h=sample(p);
      const prev=values.at(-1);
      if(prev){gain+=Math.max(0,h-prev.h);loss+=Math.max(0,prev.h-h)}
      min=Math.min(min,h);max=Math.max(max,h);
      values.push({p,d,h});
    }
    return {values,gain,loss,min,max,length:path.length};
  }
  globalThis.RoadAnalysis={highest,analyse,measure,at,profile,section,palette,elevationColor,eligible};
})();
