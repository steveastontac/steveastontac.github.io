/* Coordinates are degrees. Ground distances are kilometres.
   World points are normalised Web Mercator coordinates. */
const ScoutGeo=(()=>{
  'use strict';
  const D=Math.PI/180,R=6371.0088;
  const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
  const wrap=x=>((x%1)+1)%1;
  const world=p=>({x:(p.lon+180)/360,y:.5-Math.asinh(Math.tan(clamp(p.lat,-85,85)*D))/(2*Math.PI)});
  const geo=(x,y)=>({lon:wrap(x)*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*clamp(y,0,1))))/D});
  const delta=x=>x-Math.round(x);
  const distance=(a,b)=>{
    const h=Math.sin((a.lat-b.lat)*D/2)**2+Math.cos(a.lat*D)*Math.cos(b.lat*D)*Math.sin((a.lon-b.lon)*D/2)**2;
    return 2*R*Math.asin(Math.min(1,Math.sqrt(h)));
  };
  function random(origin,radius,rng=Math.random){
    const angle=2*Math.PI*rng(),d=2*Math.asin(Math.sqrt(rng())*Math.sin(radius/(2*R)));
    const lat=origin.lat*D;
    const phi=Math.asin(Math.sin(lat)*Math.cos(d)+Math.cos(lat)*Math.sin(d)*Math.cos(angle));
    const dl=Math.atan2(Math.sin(angle)*Math.sin(d)*Math.cos(lat),Math.cos(d)-Math.sin(lat)*Math.sin(phi));
    return {lat:phi/D,lon:(origin.lon+dl/D+540)%360-180};
  }
  function heading(a,b){
    const dx=(b.lon-a.lon)*D,x=Math.sin(dx)*Math.cos(b.lat*D);
    const y=Math.cos(a.lat*D)*Math.sin(b.lat*D)-Math.sin(a.lat*D)*Math.cos(b.lat*D)*Math.cos(dx);
    const deg=(Math.atan2(x,y)/D+360)%360;
    return ['N','NE','E','SE','S','SW','W','NW'][Math.round(deg/45)%8];
  }
  function coord(p){return p.lat.toFixed(6)+','+p.lon.toFixed(6)}
  function links(p){
    const q=encodeURIComponent(coord(p)),base='https://www.google.com/maps/';
    return {pano:base+'@?api=1&map_action=pano&viewpoint='+q,
      satellite:base+'@?api=1&map_action=map&center='+q+'&zoom=18&basemap=satellite',
      pin:base+'search/?api=1&query='+q,
      terra:p.lat>=6&&p.lat<=37.5&&p.lon>=67&&p.lon<=98?'/#spot='+coord(p):null};
  }
  function select(roads,target,origin,radius,recent=[]){
    const t=world(target);
    let best=null;
    // Use the closest point along a segment. A vertex-only match favours
    // junctions and bends and can miss the nearest part of a long road.
    for(const way of roads){
      const pts=way.pts;
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i],dx=b.x-a.x,dy=b.y-a.y;
        if(!dx&&!dy)continue;
        const k=clamp((dx*delta(t.x-a.x)+dy*(t.y-a.y))/(dx*dx+dy*dy),0,1);
        const p=geo(a.x+k*dx,a.y+k*dy);
        const d=distance(p,target);
        if(d>2.7||best&&d>=best.distance||distance(origin,p)>radius-0.0001)continue;
        if(recent.some(q=>distance(p,q)<Math.min(.45,radius/12)))continue;
        best={...p,distance:d,road:way};
      }
    }
    return best;
  }
  function parsePoint(text){
    const m=text.trim().match(/^([+-]?\d+(?:\.\d+)?)(?:\s*,\s*|\s+)([+-]?\d+(?:\.\d+)?)$/);
    return m&&Math.abs(+m[1])<=79&&Math.abs(+m[2])<=180?{lat:+m[1],lon:+m[2]}:null;
  }
  return {D,R,clamp,wrap,world,geo,delta,distance,heading,random,coord,links,select,parsePoint};
})();
if(typeof module!=='undefined')module.exports=ScoutGeo;
