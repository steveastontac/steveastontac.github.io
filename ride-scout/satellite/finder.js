// Road discovery is deliberately separate from routing. Only infer bends
// inside one continuous line, never by turning onto another road at a node.
const ScoutFinder=(()=>{
  'use strict';
  const {world,geo,clamp,delta,distance,random}=ScoutGeo;
  const defaults={shape:'any',surface:'roads',quiet:false,skipHighways:false,minimum:null,from:0};
  const active=f=>Object.keys(defaults).some(k=>f[k]!==defaults[k]);
  const degrees=180/Math.PI,units=40030228.88;
  const unpaved=s=>/^(unpaved|compacted|dirt|earth|fine_gravel|gravel|gravel_turf|ground|mud|pebblestone|sand|grass|rock|stones)$/.test(s);
  function accepts(way,f){
    const track=way.kind==='track';
    if(f.skipHighways&&(/^(trunk|primary|motorway)$/.test(way.kind)||/^(NH|SH|NE)\s?\d/i.test(way.ref)))return false;
    if(f.minimum!==null&&way.bridge)return false;
    if(f.surface==='roads'&&track)return false;
    const unknown=track&&(!way.surface||way.surface==='unknown');
    if(f.surface==='rough'&&!unpaved(way.surface)&&!unknown)return false;
    if(f.surface==='unpaved'&&!unpaved(way.surface))return false;
    return true;
  }
  function title(f){
    const parts=[];
    if(f.shape!=='any')parts.push(f.shape==='hairpin'?'Hairpins':'Winding roads');
    if(f.surface!=='roads')parts.push({all:'Include tracks',rough:'Dirt & tracks',unpaved:'Unpaved'}[f.surface]);
    if(f.quiet)parts.push('Few junctions');
    if(f.skipHighways)parts.push('Avoid highways');
    if(f.from)parts.push('≥ '+f.from+' km away');
    if(f.minimum!==null)parts.push('≥ '+f.minimum+' m');
    return parts.join(' · ');
  }
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const angle=(a,b)=>Math.atan2(a.x*b.y-a.y*b.x,a.x*b.x+a.y*b.y)*degrees;
  function line(way,project){
    const pts=[];
    for(const q of way.pts){
      const p=project(q),prev=pts.at(-1);
      if(prev&&dist(prev,p)<.65)continue;
      p.s=prev?prev.s+dist(prev,p):0;pts.push(p);
    }
    return pts;
  }
  // Project into local metres before measuring turning angles and lengths.
  // Ignore tiny digitising kinks, but retain gradual arcs with several vertices.
  function bends(pts,shape){
    if(pts.length<5)return [];
    const end=pts.at(-1).s,turns=[],hits=[];
    for(let i=1;i<pts.length-1;i++){
      const a=pts[i-1],b=pts[i],c=pts[i+1];
      const t=angle({x:b.x-a.x,y:b.y-a.y},{x:c.x-b.x,y:c.y-b.y});
      if(Math.abs(t)>=3)turns.push({p:b,t});
    }
    if(shape==='hairpin'){
      for(let i=0;i<turns.length-2;i++){
        const a=turns[i],sign=Math.sign(a.t);
        if(a.p.s<16)continue;
        let total=0,max=0,second=0;
        for(let j=i;j<turns.length;j++){
          const {p,t}=turns[j],span=p.s-a.p.s;
          if(span>195||t*sign< -9||end-p.s<16)break;
          total+=t*sign;
          if(t*sign>max){second=max;max=t*sign}
          else second=Math.max(second,t*sign);
          if(max>=95||total>220)break;
          if(total<130||j-i<2||span<11||max>total*.59||max+second>total*.91)continue;
          // Reject a long three-sided block with two near-square corners.
          let half=0,k=i;
          for(;k<=j;k++){half+=turns[k].t*sign;if(half>=total/2)break}
          const center=turns[k].p;
          const before=pointAt(pts,a.p.s-15),after=pointAt(pts,p.s+15);
          const u={x:a.p.x-before.x,y:a.p.y-before.y},v={x:after.x-p.x,y:after.y-p.y};
          const reversal=Math.abs(angle(u,v));
          if(reversal<128)continue;
          hits.push({p:center,turn:Math.round(reversal),guard:turns.slice(i,j+1).map(q=>q.p)});
          i=j;break;
        }
      }
    }else{
      if(end<280)return [];
      // Accumulating absolute angles alone rewards digitising noise on
      // straight roads. Require two opposed, sustained arcs and verify the
      // path actually travels farther than the chord between its ends.
      let arc=null,previous=null;
      for(let i=0;i<turns.length;i++){
        const q=turns[i],sign=Math.sign(q.t);
        if(Math.abs(q.t)>65){arc=previous=null;continue}
        if(!arc||arc.sign!==sign||q.p.s-arc.end>100){
          arc={sign,first:i,start:q.p.s,total:0,peak:0};
        }
        arc.end=q.p.s;arc.last=i;arc.total+=Math.abs(q.t);
        arc.peak=Math.max(arc.peak,Math.abs(q.t));
        if(i+1<turns.length&&Math.sign(turns[i+1].t)===sign&&turns[i+1].p.s-arc.end<=100)continue;
        if(arc.last-arc.first<2||arc.total<46||arc.end-arc.start<18||arc.peak>arc.total*.66)continue;
        const a=previous,b=arc;previous=arc;
        if(!a||a.sign===b.sign||b.end-a.start>800||a.total+b.total<120)continue;
        const lo=Math.max(0,a.start-38),hi=Math.min(end,b.end+38);
        if(hi-lo<160)continue;
        const first=pointAt(pts,lo),last=pointAt(pts,hi);
        if(dist(first,last)*1.10>hi-lo)continue;
        const window=turns.slice(a.first,b.last+1);
        if(!window.some(({p})=>dist(p,closest(p,first,last))>=22))continue;
        const best=a.total>=b.total?a:b;
        let half=best.total/2,k=best.first;
        while(k<best.last&&(half-=Math.abs(turns[k].t))>0)k++;
        hits.push({p:turns[k].p,guard:window.map(q=>q.p)});
      }
    }
    return hits;
  }
  function pointAt(pts,s){
    let i=0,j=pts.length-1;
    while(j-i>1){
      const mid=(i+j)>>1;
      if(pts[mid].s<s)i=mid;else j=mid;
    }
    const a=pts[i],b=pts[j],k=(s-a.s)/(b.s-a.s);
    return {x:a.x+k*(b.x-a.x),y:a.y+k*(b.y-a.y)};
  }
  function closest(p,a,b){
    const dx=b.x-a.x,dy=b.y-a.y;
    const k=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
    return {x:a.x+dx*k,y:a.y+dy*k};
  }
  // Consider distinct legs at a shared vertex and endpoints touching a
  // segment. Separate bridge/tunnel levels. No traffic data is inferred.
  function network(lines){
    const nodes=new Map(),bins=new Map(),junctions=[];
    const key=p=>Math.round(p.x*10)+','+Math.round(p.y*10);
    const cell=(x,y)=>x+':'+y;
    function add(a,b,level){
      const k=key(a)+'/'+level;
      let n=nodes.get(k);
      if(!n){n={p:a,level,legs:new Set()};nodes.set(k,n)}
      n.legs.add(key(b));
    }
    for(const {pts,way} of lines){
      const level=String(way.level??'ground');
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i];
        add(a,b,level);add(b,a,level);
        const L=dist(a,b),num=Math.ceil(L/66);
        for(let j=0;j<num;j++){
          const k=(j+.5)/num,x=a.x+k*(b.x-a.x),y=a.y+k*(b.y-a.y);
          const code=cell(Math.floor(x/100),Math.floor(y/100));
          if(!bins.has(code))bins.set(code,[]);
          bins.get(code).push({x,y,length:L/num,a,b,level});
        }
      }
    }
    for(const n of nodes.values()){
      const {p,legs,level}=n;
      if(legs.size>=3){junctions.push(p);continue}
      if(legs.size!==1)continue;
      const x=Math.floor(p.x/100),y=Math.floor(p.y/100);
      check:for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
        for(const s of bins.get(cell(i,j))||[]){
          if(level!==s.level||dist(p,s)>39||dist(p,s.a)<3||dist(p,s.b)<3)continue;
          if(dist(p,closest(p,s.a,s.b))<=2.4){junctions.push(p);break check}
        }
      }
    }
    // Only inspect nearby intersections, even on densely mapped city tiles.
    const crossroads=new Map();
    for(const q of junctions){
      const k=cell(Math.floor(q.x/100),Math.floor(q.y/100));
      if(!crossroads.has(k))crossroads.set(k,[]);
      crossroads.get(k).push(q);
    }
    function nearJunction(p){
      const x=Math.floor(p.x/100),y=Math.floor(p.y/100);
      for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
        if(crossroads.get(cell(i,j))?.some(q=>dist(p,q)<19))return true;
      }
      return false;
    }
    function sparse(p){
      const x=Math.floor(p.x/100),y=Math.floor(p.y/100);
      const seen=[];
      let length=0;
      for(let i=x-4;i<=x+4;i++)for(let j=y-4;j<=y+4;j++){
        const key=cell(i,j);
        for(const s of bins.get(key)||[])if(dist(p,s)<=350)length+=s.length;
        if(length>2150)return null;
        for(const q of crossroads.get(key)||[]){
          const d=dist(p,q);
          if(d<=75)return null;
          if(d<=350&&!seen.some(z=>dist(q,z)<12))seen.push(q);
          if(seen.length>2)return null;
        }
      }
      return seen.length;
    }
    return {sparse,nearJunction};
  }
  function candidates(ways,target,origin,f,recent=[],bounds=null){
    const center=world(target),scale=units*Math.cos(target.lat/degrees);
    const proj=q=>({x:delta(q.x-center.x)*scale,y:(q.y-center.y)*scale});
    const all=[...ways,...(ways.tracks||[])].filter(way=>accepts(way,f));
    const needsNetwork=f.quiet||f.shape!=='any';
    const lines=new Map();
    const get=w=>{if(!lines.has(w))lines.set(w,line(w,proj));return lines.get(w)};
    const possible=[],zero={x:0,y:0};
    function consider(way,p,info={}){
      const m=Math.hypot(p.x,p.y);
      if(m>4300)return;
      const x=center.x+p.x/scale,y=center.y+p.y/scale;
      const at=geo(x,y),r=distance(origin,at);
      if(r>origin.radius-.0001||(f.from>0&&r<f.from+.0001))return;
      if(f.quiet&&bounds){
        const n=2**bounds.z;
        const mx=x*n-bounds.x,my=y*n-bounds.y;
        if(Math.min(mx,my,1-mx,1-my)*scale/n<350)return;
      }
      if(recent.some(q=>distance(at,q)<Math.min(.45,origin.radius/12)))return;
      possible.push({p,at,way,info,m});
    }
    for(const way of all){
      const pts=get(way);
      if(f.shape!=='any'){
        for(const hit of bends(pts,f.shape))consider(way,hit.p,hit);
        continue;
      }
      let best,minimum=Infinity,last=-Infinity;
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i],p=closest(zero,a,b),m=dist(p,zero);
        if(m<minimum){best=p;minimum=m}
        if((f.quiet||f.minimum!==null||f.from)&&b.s-last>180){
          consider(way,b);last=b.s;
        }
      }
      if(best)consider(way,best);
    }
    if(!possible.length)return [];
    possible.sort((a,b)=>a.m-b.m);
    const context=needsNetwork?network((ways.network||all).map(way=>({way,pts:get(way)}))):null;
    const found=[];
    for(const {p,at,way,info,m} of possible){
      if(found.some(v=>distance(v,at)<.14))continue;
      if(info.guard&&info.guard.some(context.nearJunction))continue;
      const count=f.quiet?context.sparse(p):undefined;
      if(count===null)continue;
      found.push({...at,road:way,distance:m/1000,junctions:count,turn:info.turn,shape:f.shape});
      if(found.length===8)break;
    }
    return found;
  }
  async function elevation(p,live){
    const box={north:p.lat,south:p.lat,east:p.lon,west:p.lon};
    const z=clamp(Math.round(Math.log2(1.45*40075*Math.cos(p.lat/degrees)/5)),6,13);
    for(const zoom of [z,z-1]){
      if(!live())return null;
      try{
        const t=await TerrainData.elevationMosaic(box,zoom,live);
        const h=t.sample(...t.nw);
        if(Number.isFinite(h)&&h>-500&&h<9000)return h;
      }catch{}
    }
    return null;
  }
  function randomTarget(o,from,rng=Math.random){
    // Draw uniformly by area inside the annulus, not uniformly by radius.
    let first=true;
    const f=(Math.sin(from/(2*ScoutGeo.R))/Math.sin(o.radius/(2*ScoutGeo.R)))**2;
    return random(o,o.radius,()=>{if(first){first=false;return rng()}return f+(1-f)*rng()});
  }
  async function search(origin,f,recent,live,progress=()=>{},readRoads=ScoutRoads.load,readAltitude=elevation){
    let responded=false,samples=0,checked=0,missing=0,eligible=0;
    const start=Date.now(),seen=new Set();
    const attempts=(f.quiet||f.shape!=='any'||f.surface==='rough'||f.surface==='unpaved')?8:6;
    for(let i=0;i<attempts*3&&seen.size<attempts&&live();i++){
      if(Date.now()-start>13500||samples>=10)break;
      const t=randomTarget(origin,f.from),m=world(t);
      const z=f.surface==='roads'?13:14,n=2**z,x=Math.floor(m.x*n),y=Math.floor(m.y*n);
      const code=x+','+y;
      if(seen.has(code)&&origin.radius>4)continue;
      if(seen.has(code)&&i>5)break;
      seen.add(code);progress('Checking roads · '+seen.size+' / '+attempts);
      let ways;
      try{ways=await readRoads(x,y,z);responded=true}catch{if(!responded&&seen.size<2)continue;break}
      if(!live())break;
      const options=candidates(ways,t,origin,f,recent,{x,y,z});
      eligible+=options.length;
      if(f.minimum===null){if(options.length)return {spot:options[0]};continue}
      for(const at of options.slice(0,3)){
        if(!live()||samples>=10||Date.now()-start>13500)break;
        samples++;progress('Checking elevation · '+samples);
        const h=await readAltitude(at,live);
        if(!live())break;
        if(h===null||!Number.isFinite(h)){missing++;continue}
        checked++;
        if(h>=f.minimum)return {spot:{...at,elevation:h}};
      }
    }
    let error='No match in the sampled roads. Try again, widen your radius or loosen a filter.';
    if(!responded)error='Road data unavailable. Retry in a moment.';
    else if(missing&&!checked)error='Couldn’t verify road elevation. Retry or clear the elevation limit.';
    else if(eligible&&checked&&f.minimum!==null)error='No sampled road point met the elevation limit. Try again or lower the minimum.';
    return {error};
  }
  return {defaults,active,accepts,candidates,elevation,title,search,randomTarget,unpaved};
})();
if(typeof module!=='undefined')module.exports=ScoutFinder;
