/* Read the line layers from visible / selected OpenMapTiles and Shortbread
   tiles. Use class + access tags as a discovery filter, never as routing. */
const ScoutRoads=(()=>{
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
  const classes={track:'Mapped track',trunk:'Trunk road',primary:'Primary road',secondary:'Secondary road',tertiary:'Tertiary road',
    minor:'Local road',residential:'Residential road',unclassified:'Local road',road:'Local road',living_street:'Residential road'};
  const flagged=v=>!!v&&!['no','0','false'].includes(v);
  const blocked=new Set(['no','private','customers','permit','restricted','agricultural','forestry','delivery','destination','emergency','use_sidepath']);
  const allowed=t=>Object.hasOwn(classes,t.class||t.kind)&&t.brunnel!=='tunnel'&&!flagged(t.expressway)&&
    ![t.rail,t.ramp,t.indoor,t.construction,t.tunnel].some(flagged)&&
    ![t.access,t.motorcar,t.motor_vehicle,t.vehicle,t.motorcycle].some(v=>blocked.has(v));
  function decode(bytes,x,y,z){
    const roads=[],network=[],nTiles=2**z,delta=n=>(n>>>1)^-(n&1);
    reader(bytes).fields((n,layer)=>{
      if(n!==3)return;
      let name,extent=4096;
      const keys=[],values=[],features=[];
      reader(layer).fields((k,v)=>{
        if(k===1)name=decoder.decode(v);
        if(k===2)features.push(v);
        if(k===3)keys.push(decoder.decode(v));
        if(k===4)values.push(v);
        if(k===5)extent=v;
      });
      if(!['transportation','streets'].includes(name)||!extent)return;
      const vals=values.map(value);
      for(const feature of features){
        const t=Object.create(null);
        let type,geom;
        reader(feature).fields((k,v)=>{
          if(k===2){const tags=reader(v);while(tags.more())t[keys[tags.read()]]=vals[tags.read()]}
          if(k===3)type=v;if(k===4)geom=v;
        });
        if(type!==2||!geom)continue;
        const kind=t.class||t.kind,eligible=allowed(t);
        // Include through roads and services in the junction graph even if
        // they cannot be selected. Footpaths and railway lines do not count.
        if(!eligible&&(!['service','motorway','trunk','primary','secondary','tertiary','minor','residential','unclassified','track'].includes(kind)||t.rail||t.indoor))continue;
        const stream=reader(geom);
        let u=0,v=0,seg;
        while(stream.more()){
          const cmd=stream.read(),op=cmd&7,count=cmd>>>3;
          if(op!==1&&op!==2)break;
          for(let j=0;j<count;j++){
            u+=delta(stream.read());v+=delta(stream.read());
            if(op===1){
              seg={pts:[],kind,eligible,label:t.name_en||t.name||t.ref||classes[kind],
                surface:t.surface||'',bridge:t.brunnel==='bridge'||flagged(t.bridge),
                level:t.layer??t.brunnel??'ground',ref:t.ref||''};
              network.push(seg);
              if(eligible&&kind!=='track')roads.push(seg);
            }
            if(seg)seg.pts.push({x:(x+u/extent)/nTiles,y:(y+v/extent)/nTiles});
          }
        }
      }
    });
    // Tracks are opt-in. Keep the existing 2D overlay and normal picks unchanged.
    roads.tracks=network.filter(s=>s.kind==='track'&&s.eligible);
    roads.network=network;
    return roads;
  }
  // The public TileJSON points at a versioned data set. Resolve it once.
  let endpoint;
  async function planet(){
    const res=await fetch('https://tiles.openfreemap.org/planet',{signal:AbortSignal.timeout(4700)});
    if(!res.ok)throw Error('OpenFreeMap is unavailable');
    const spec=await res.json(),url=spec.tiles?.[0];
    if(!url?.startsWith('https://tiles.openfreemap.org/')||!url.includes('{x}'))throw Error('Invalid address');
    return url;
  }
  async function request(x,y,z,source){
    let url;
    if(source==='shortbread')url='https://vector.openstreetmap.org/shortbread_v1/'+z+'/'+x+'/'+y+'.mvt';
    else{
      endpoint??=planet().catch(e=>{endpoint=null;throw e});
      url=(await endpoint).replace('{x}',x).replace('{y}',y).replace('{z}',z);
    }
    const r=await fetch(url,{signal:AbortSignal.timeout(5300)});
    if(!r.ok)throw Error('No road tile');
    const bytes=new Uint8Array(await r.arrayBuffer());
    if(bytes.length>8*1024*1024)throw Error('Oversized tile');
    return decode(bytes,x,y,z);
  }
  const cache=new Map();
  function load(x,y,z,source='planet'){
    const key=[source,x,y,z].join('/');
    if(!cache.has(key)){
      if(cache.size>=52)cache.delete(cache.keys().next().value);
      cache.set(key,request(x,y,z,source).catch(e=>{cache.delete(key);throw e}));
    }
    return cache.get(key);
  }
  return {load,decode,allowed};
})();
if(typeof module!=='undefined')module.exports=ScoutRoads;
