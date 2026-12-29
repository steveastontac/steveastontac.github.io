/* Read only the Shortbread street and waterway layers of visible OSM vector
   tiles when the more detailed Overpass request fails. No offscreen prefetch. */
(() => {
  'use strict';
  const decoder=new TextDecoder();
  function reader(buf){
    let i=0;
    const read=()=>{
      let n=0;
      for(let j=0;j<10&&i<buf.length;j++){
        const x=buf[i++];n+=(x&127)*2**(7*j);
        if(!(x&128))return n;
      }
      throw Error('Invalid vector tile integer');
    };
    function fields(fn){
      while(i<buf.length){
        const key=read(),tag=key>>3,wire=key&7;
        if(wire===0)fn(tag,read());
        else if(wire===2){
          const len=read();if(len>buf.length-i)throw Error('Invalid tile size');
          const value=buf.subarray(i,i+len);i+=len;fn(tag,value);
        }else if(wire===1||wire===5)i+=wire===1?8:4;
        else throw Error('Unsupported vector encoding');
      }
    }
    return {read,fields,more:()=>i<buf.length};
  }
  function value(bytes){
    let result;
    reader(bytes).fields((n,v)=>{if(n===1)result=decoder.decode(v);else if(n===7)result=!!v;else result=v});
    return result;
  }
  function parseTile(bytes,x,y,z,kind,match,limit){
    const ways=[],want=kind==='roads'?'streets':'water_lines';
    const delta=n=>(n>>>1)^-(n&1);
    reader(bytes).fields((n,layer)=>{
      if(n!==3)return;
      let name,extent=4096;
      const keys=[],values=[],features=[];
      reader(layer).fields((k,v)=>{
        if(k===1)name=decoder.decode(v);
        if(name&&name!==want)return;
        if(k===2)features.push(v);
        if(k===3)keys.push(decoder.decode(v));
        if(k===4)values.push(value(v));
        if(k===5)extent=v;
      });
      if(name!==want||!extent)return;
      for(const feature of features){
        if(ways.length>=limit)break;
        const t=Object.create(null);
        let type,geom;
        reader(feature).fields((k,v)=>{
          if(k===2){
            const tags=reader(v);
            while(tags.more())t[keys[tags.read()]]=values[tags.read()];
          }
          if(k===3)type=v;
          if(k===4)geom=v;
        });
        if(type!==2||!geom||t.rail||!match.test(t.kind))continue;
        const tags=kind==='roads'?{highway:t.kind,bridge:t.bridge,tunnel:t.tunnel,name:t.name_en||t.name,ref:t.ref,motor_vehicle:t.motorcar}:{waterway:t.kind};
        const stream=reader(geom);
        let u=0,v=0,prev=null,part=null;
        while(stream.more()&&ways.length<limit){
          const cmd=stream.read(),op=cmd&7,count=cmd>>>3;
          if(op!==1&&op!==2)break;
          for(let j=0;j<count;j++){
            u+=delta(stream.read());v+=delta(stream.read());
            const pt={u:u/extent,v:v/extent};
            if(op===1){part=null;prev=pt;continue}
            if(!prev)break;
            // Trim tile gutters to avoid ranking the same geometry twice.
            const pair=TerrainEngine.clipSegment(prev,pt);prev=pt;
            if(!pair){part=null;continue}
            const pos=p=>ll((x+p.u)*256,(y+p.v)*256,z);
            if(!part){part=[pos(pair[0])];ways.push({tags,geometry:part})}
            part.push(pos(pair[1]));
            if(pt.u<0||pt.u>1||pt.v<0||pt.v>1)part=null;
          }
        }
      }
    });
    return ways;
  }
  async function fallback(r,kind,policy,signal,limit){
    const z=clamp(Math.floor(Math.log2(2.6*40075*Math.cos(r.target.lat*rad)/r.w)),10,14);
    const nw=xy(r.north,r.west,z),se=xy(r.south,r.east,z),jobs=[];
    for(let x=Math.floor(nw[0]/256);x<Math.ceil(se[0]/256);x++)
      for(let y=Math.floor(nw[1]/256);y<Math.ceil(se[1]/256);y++)jobs.push([x,y]);
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(14000)]);
    const match=new RegExp(policy.regex);
    let next=0,ok=0;
    const chunks=[];
    await Promise.all(Array.from({length:Math.min(3,jobs.length)},async()=>{
      while(next<jobs.length&&!deadline.aborted){
        const k=next++,[x,y]=jobs[k];
        try{
          const res=await fetch('https://vector.openstreetmap.org/shortbread_v1/'+z+'/'+x+'/'+y+'.mvt',{signal:deadline});
          if(!res.ok)continue;
          const bytes=new Uint8Array(await res.arrayBuffer());
          if(bytes.length>8*1024*1024)continue;
          chunks[k]=parseTile(bytes,x,y,z,kind,match,limit);
          ok++;
        }catch{}
      }
    }));
    if(!ok||signal.aborted)throw Error('Vector tiles unavailable');
    // Clip each tile first. Apply the shared limit only after merging all tiles.
    const elements=[];
    for(const chunk of chunks)if(chunk)for(const way of chunk){
      if(way.geometry.some((p,i)=>i&&TerrainEngine.clipSegment(r.uv(way.geometry[i-1]),r.uv(p))))elements.push(way);
    }
    return {elements,source:ok<jobs.length?'partial OSM tiles':'OSM tiles'};
  }
  globalThis.VectorFallback={parseTile,fallback};
})();
