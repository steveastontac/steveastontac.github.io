/* Terrain geometry, draped vector layers, and a dependency-free WebGL renderer. */
(() => {
  'use strict';
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const edges=n=>[
    Array.from({length:n},(_,i)=>i),Array.from({length:n},(_,i)=>i*n+n-1),
    Array.from({length:n},(_,i)=>(n-1)*n+n-1-i),Array.from({length:n},(_,i)=>(n-1-i)*n)
  ];
  function heightAt(mesh,n,u,v) {
    const x=clamp(u*(n-1),0,n-1),y=clamp(v*(n-1),0,n-1);
    const i=Math.min(n-2,Math.floor(x)),j=Math.min(n-2,Math.floor(y)),f=x-i,g=y-j;
    const a=mesh[j*n+i].h,b=mesh[j*n+i+1].h,c=mesh[(j+1)*n+i].h,d=mesh[(j+1)*n+i+1].h;
    // Match the same diagonal used by the rendered triangles.
    return f>=g ? a+(b-a)*f+(d-b)*g : a+(d-c)*f+(c-a)*g;
  }
  function clipSegment(a,b) {
    let lo=0,hi=1,dx=b.u-a.u,dy=b.v-a.v;
    for (const [p,q] of [[-dx,a.u],[dx,1-a.u],[-dy,a.v],[dy,1-a.v]]) {
      if(Math.abs(p)<1e-12){if(q<0)return null;continue}
      const t=q/p;
      if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
      if(lo>hi)return null;
    }
    return [{u:clamp(a.u+lo*dx,0,1),v:clamp(a.v+lo*dy,0,1)},{u:clamp(a.u+hi*dx,0,1),v:clamp(a.v+hi*dy,0,1)}];
  }
  // Split at exact mesh-grid and diagonal crossings. Every sub-segment lies
  // on one terrain triangle, so a straight line follows the terrain surface.
  function drapeSegment(a,b,n,mesh,region,emit) {
    const dx=b.u-a.u,dy=b.v-a.v,m=n-1;
    if(Math.abs(dx)+Math.abs(dy)<1e-10)return;
    let ts=[0,1];
    for(const [start,delta] of [[a.u,dx],[a.v,dy],[a.u-a.v,dx-dy]]) {
      if(Math.abs(delta)<1e-12)continue;
      const end=start+delta;
      for(let k=Math.floor(Math.min(start,end)*m)+1;k<=Math.floor(Math.max(start,end)*m);k++){
        const t=(k/m-start)/delta;
        if(t>1e-9&&t<1-1e-9)ts.push(t);
      }
    }
    ts.sort((a,b)=>a-b);
    const make=t=>{const u=clamp(a.u+t*dx,0,1),v=clamp(a.v+t*dy,0,1);
      return {x:u-.5,y:v-.5,h:heightAt(mesh,n,u,v),u,v}};
    let prev=make(ts[0]);
    for(let k=1;k<ts.length;k++){
      if(ts[k]-ts[k-1]<1e-9)continue;
      const p=make(ts[k]); if(emit(prev,p)===false)return false;prev=p;
    }
    return true;
  }
  function vectorStyle(kind,tags) {
    if(kind==='water'){const major=tags.waterway==='river';return {rgb:major?[.16,.55,.84]:[.29,.71,.94],width:major?2.35:1.25,rank:major?3:1}}
    const h=tags.highway||'';
    if(/^(motorway|trunk|primary)(_link)?$/.test(h))return {rgb:[.98,.74,.34],width:2.45,rank:4};
    if(/^(secondary|tertiary)(_link)?$/.test(h))return {rgb:[1,.87,.56],width:1.75,rank:3};
    if(/^(track|path|bridleway|footway|cycleway|steps)$/.test(h))return {rgb:[.88,.79,.63],width:1,rank:1};
    return {rgb:[.97,.94,.81],width:1.15,rank:2};
  }
  function thresholds(width,kind) {
    if(width>75)return null;
    if(kind==='roads')return width<=10
      ? {regex:'^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road|track|path|footway|cycleway|bridleway|pedestrian|steps|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$',label:'Roads, tracks & paths'}
      : width<=30?{regex:'^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$',label:'Major & secondary roads'}
      : {regex:'^(motorway|trunk|primary|motorway_link|trunk_link|primary_link)$',label:'Highways & primary roads'};
    return width<=10?{regex:'^(river|stream|canal|drain|ditch)$',label:'Rivers & streams'}
      :width<=30?{regex:'^(river|canal)$',label:'Rivers & canals'}
      :{regex:'^river$',label:'Mapped rivers'};
  }
  function buildVectors(elements,kind,region,mesh,n,toUV,maxSegments=18000,maxFeatures=Infinity) {
    const lines=[],paths=[];let ways=0,truncated=false;
    // Tiles and spatially ordered queries often deliver one side of a city
    // first. Interleave map cells within a road class before either cap.
    // Keep imported tracks in their original order.
    const counts=new Map(),sorted=[];
    for(const e of elements){
      if(!Array.isArray(e.geometry))continue;
      const s=vectorStyle(kind,e.tags||{});
      let order=0;
      if(Number.isFinite(maxFeatures)){
        const p=e.geometry.find(v=>v&&Number.isFinite(v.lat)&&Number.isFinite(v.lon));
        if(!p)continue;
        const {u,v}=toUV(p);
        const cell=s.rank*64+clamp(Math.floor(u*8),0,7)+8*clamp(Math.floor(v*8),0,7);
        order=counts.get(cell)||0;counts.set(cell,order+1);
      }
      sorted.push({e,s,order});
    }
    sorted.sort((a,b)=>b.s.rank-a.s.rank||a.order-b.order);
    outer:for(const {e,s} of sorted){
      if(ways>=maxFeatures){truncated=true;break}
      let count=0,path=null;
      for(let i=1;i<e.geometry.length;i++){
        const p=e.geometry[i-1],q=e.geometry[i];
        if(!p||!q||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||!Number.isFinite(q.lat)||!Number.isFinite(q.lon)){path=null;continue}
        const c=clipSegment(toUV(p),toUV(q));if(!c){path=null;continue}
        const ok=drapeSegment(c[0],c[1],n,mesh,region,(a,b)=>{
          if(lines.length>=maxSegments){truncated=true;return false}
          const line={a,b,rgb:s.rgb,width:s.width};
          if(kind==='roads'){
            const last=path?.points.at(-1);
            // Overpass can omit an entire stretch outside the selected region.
            if(!last||Math.hypot(last.u-a.u,last.v-a.v)>1e-9){
              path={id:e.id,tags:e.tags||{},points:[a],lines:[]};
              paths.push(path);
            }
            path.points.push(b);path.lines.push(line);
          }
          lines.push(line);count++;return true;
        });
        if(ok===false){if(count)ways++;break outer}
      }
      if(count)ways++;
    }
    return {lines,ways,truncated,paths};
  }
  function geometry(mesh,n,region) {
    const pos=[],indices=[],sources=[];
    const add=(p,nx,ny,nz,top,base,source)=>{
      pos.push(p.x,p.y,base?-.055:(p.h-region.min)/(region.w*1000),nx,ny,nz,top);
      sources.push(source);return sources.length-1;
    };
    for(let i=0;i<mesh.length;i++){const p=mesh[i];add(p,-p.dx,-p.dy,1,1,false,i)}
    for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
      const i=y*n+x;indices.push(i,i+1,i+n+1,i,i+n+1,i+n);
    }
    const normals=[[0,-1],[1,0],[0,1],[-1,0]];
    edges(n).forEach((edge,k)=>{
      const [nx,ny]=normals[k];
      const ids=edge.map(i=>[add(mesh[i],nx,ny,0,0,false,-1),add(mesh[i],nx,ny,0,0,true,-2)]);
      for(let i=0;i<ids.length-1;i++){const [a,b]=ids[i],[c,d]=ids[i+1];indices.push(a,c,d,a,d,b)}
    });
    if(sources.length>65535)throw Error('Terrain mesh exceeds 16-bit index budget');
    return {pos:new Float32Array(pos),indices:new Uint16Array(indices),sources};
  }
  // Enclose the block in a sphere once per viewport/relief change. Its
  // projected radius is independent of both orbit angles.
  function cameraFrame(W,H,region,exag,zoom){
    const peak=(region.max-region.min)*exag/(region.w*1000);
    const pivot=(peak-.055)/2;
    const radius=Math.hypot(.5,.5,peak-pivot);
    return {pivot,scale:.47*Math.min(W,H)/radius*zoom};
  }
  // Pan is a displacement on the camera plane in scene units. Keep the
  // world position at the old pointer under the new pointer as scale changes.
  function panZoom(offset,from,to,oldScale,newScale){
    return {x:offset.x+to.x/newScale-from.x/oldScale,y:offset.y+to.y/newScale-from.y/oldScale};
  }
  function project(p,W,H,view,az,pitch,region,exag,base=false){
    const a=Math.cos(az),b=Math.sin(az),dx=p.x-view.fx,dy=p.y-view.fy;
    const x=dx*a-dy*b,y=dx*b+dy*a;
    const z=(base?-.055:(p.h-region.min)/(region.w*1000)*exag)-view.pivot;
    return {x:W/2+(x+view.pan.x)*view.scale,y:H/2+(y*Math.sin(pitch)-z*Math.cos(pitch)+view.pan.y)*view.scale,
      depth:y*Math.cos(pitch)+z*Math.sin(pitch)};
  }
  const cameraGLSL=`
    uniform vec2 u_focus;uniform vec2 u_pan;uniform vec4 u_cam;uniform vec3 u_scale;uniform float u_exag;
    vec4 project(vec3 p){
      p.xy-=u_focus;float x=p.x*u_cam.x-p.y*u_cam.y;
      float y=p.x*u_cam.y+p.y*u_cam.x;
      float z=(p.z<0.0?p.z:p.z*u_exag)-u_scale.z;
      return vec4((x+u_pan.x)*u_scale.x,-(y*u_cam.z-z*u_cam.w+u_pan.y)*u_scale.y,-(y*u_cam.w+z*u_cam.z)*0.25,1.0);
    }`;
  const surfaceVS=`
    attribute vec3 a_pos;attribute vec3 a_normal;attribute float a_top;attribute vec3 a_color;
    varying mediump vec2 v_uv;varying mediump vec3 v_normal;varying mediump vec3 v_color;varying mediump float v_top;
    ${cameraGLSL}
    void main(){
      gl_Position=project(a_pos);v_uv=a_pos.xy+0.5;v_color=a_color;v_top=a_top;
      v_normal=vec3(a_normal.xy*mix(1.0,u_exag,a_top),a_normal.z);
    }`;
  const surfaceFS=`
    precision mediump float;varying mediump vec2 v_uv;varying mediump vec3 v_normal;varying mediump vec3 v_color;varying mediump float v_top;
    uniform sampler2D u_texture;uniform float u_textured;uniform float u_sat;uniform vec3 u_light;
    void main(){
      vec4 tex=texture2D(u_texture,v_uv);
      vec3 n=normalize(v_normal);float shade=0.49+0.57*max(0.0,dot(n,normalize(u_light)));
      gl_FragColor=vec4(mix(v_color*shade,tex.rgb*mix(shade,1.0,u_sat),tex.a*u_textured*v_top),1.0);
    }`;
  const lineVS=`
    attribute vec3 a_start;attribute vec3 a_end;attribute vec2 a_corner;attribute vec3 a_color;attribute float a_width;
    uniform vec2 u_view;varying mediump vec3 v_color;
    ${cameraGLSL}
    void main(){
      vec4 a=project(a_start),b=project(a_end),p=mix(a,b,a_corner.x);
      vec2 delta=(b.xy-a.xy)*u_view;float len=max(length(delta),0.0001);
      vec2 along=delta/len,perp=vec2(-along.y,along.x);
      p.xy+=(perp*a_corner.y+along*(a_corner.x*2.0-1.0)*0.28)*a_width/u_view;
      p.z-=0.000075;gl_Position=p;v_color=a_color;
    }`;
  const lineFS='precision mediump float;varying mediump vec3 v_color;void main(){gl_FragColor=vec4(v_color,1.0);}';
  function program(gl,vs,fs,attributes,uniforms){
    function compile(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const msg=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(msg||'Shader compilation failed')}return s}
    const v=compile(gl.VERTEX_SHADER,vs),f=compile(gl.FRAGMENT_SHADER,fs);
    const p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);gl.deleteShader(v);gl.deleteShader(f);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p)||'Shader linking failed');
    return {p,a:Object.fromEntries(attributes.map(k=>[k,gl.getAttribLocation(p,k)])),u:Object.fromEntries(uniforms.map(k=>[k,gl.getUniformLocation(p,k)]))};
  }
  class Renderer {
    constructor(canvas){
      this.canvas=canvas;
      const gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,premultipliedAlpha:false});
      if(!gl)throw Error('WebGL unavailable');this.gl=gl;
      this.surface=program(gl,surfaceVS,surfaceFS,['a_pos','a_normal','a_top','a_color'],['u_focus','u_pan','u_cam','u_scale','u_exag','u_texture','u_textured','u_sat','u_light']);
      this.lines=program(gl,lineVS,lineFS,['a_start','a_end','a_corner','a_color','a_width'],['u_focus','u_pan','u_cam','u_scale','u_exag','u_view']);
      this.pos=gl.createBuffer();this.indices=gl.createBuffer();this.colors=gl.createBuffer();this.texture=gl.createTexture();this.vectors={};
      gl.bindTexture(gl.TEXTURE_2D,this.texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,0]));
      gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clearColor(0,0,0,0);
    }
    setTerrain(mesh,n,region){
      const gl=this.gl;this.mesh=mesh;this.region=region;this.g=geometry(mesh,n,region);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.pos);gl.bufferData(gl.ARRAY_BUFFER,this.g.pos,gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,this.indices);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,this.g.indices,gl.STATIC_DRAW);
      this.count=this.g.indices.length;this.colorKey=null;
      Object.values(this.vectors).forEach(v=>gl.deleteBuffer(v.buffer));this.vectors={};
    }
    setColors(key,color,raster){
      if(this.colorKey===key)return;this.colorKey=key;
      const gl=this.gl,colors=new Float32Array(this.g.sources.length*3);
      for(let i=0;i<this.g.sources.length;i++){
        const s=this.g.sources[i],rgb=s>=0?color(this.mesh[s]):s===-1?[101,111,91]:[63,77,65];
        colors.set(rgb.map(v=>v/255),i*3);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,this.colors);gl.bufferData(gl.ARRAY_BUFFER,colors,gl.STATIC_DRAW);
      gl.bindTexture(gl.TEXTURE_2D,this.texture);this.textured=!!raster;
      if(raster)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,raster.w,raster.h,0,gl.RGBA,gl.UNSIGNED_BYTE,raster.data);
      else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,0]));
    }
    setVectors(kind,data) {
      const gl=this.gl;if(this.vectors[kind]?.source===data)return;
      if(this.vectors[kind])gl.deleteBuffer(this.vectors[kind].buffer);
      const buffer=gl.createBuffer(),a=new Float32Array(data.lines.length*6*12);
      const corners=[[0,-1],[0,1],[1,-1],[1,-1],[0,1],[1,1]];
      const z=p=>(p.h-this.region.min)/(this.region.w*1000);let offset=0;
      for(const s of data.lines)for(const c of corners){
        a.set([s.a.x,s.a.y,z(s.a),s.b.x,s.b.y,z(s.b),c[0],c[1],...s.rgb,s.width],offset);offset+=12;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,a,gl.STATIC_DRAW);this.vectors[kind]={buffer,count:data.lines.length*6,source:data};
    }
    draw(view,visible) {
      const gl=this.gl,W=view.W,H=view.H,d=view.d,canvas=this.canvas;
      if(!W||!H||gl.isContextLost())return false;
      const w=Math.round(W*d),h=Math.round(H*d);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      if(!this.count)return true;
      const {scale,pivot}=view.frame;
      const common=p=>{gl.useProgram(p.p);gl.uniform2f(p.u.u_focus,view.frame.fx,view.frame.fy);gl.uniform2f(p.u.u_pan,view.frame.pan.x,view.frame.pan.y);gl.uniform4f(p.u.u_cam,Math.cos(view.az),Math.sin(view.az),Math.sin(view.pitch),Math.cos(view.pitch));gl.uniform3f(p.u.u_scale,2*scale/W,2*scale/H,pivot);gl.uniform1f(p.u.u_exag,view.exag)};
      const attr=(i,size,stride,offset)=>{if(i<0)return;gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,stride,offset)};
      const disable=p=>Object.values(p.a).forEach(i=>{if(i>=0)gl.disableVertexAttribArray(i)});
      const p=this.surface;common(p);gl.bindBuffer(gl.ARRAY_BUFFER,this.pos);attr(p.a.a_pos,3,28,0);attr(p.a.a_normal,3,28,12);attr(p.a.a_top,1,28,24);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.colors);attr(p.a.a_color,3,12,0);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.texture);gl.uniform1i(p.u.u_texture,0);gl.uniform1f(p.u.u_textured,this.textured?view.opacity:0);gl.uniform3fv(p.u.u_light,view.light);gl.uniform1f(p.u.u_sat,view.satellite?.35:0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,this.indices);gl.drawElements(gl.TRIANGLES,this.count,gl.UNSIGNED_SHORT,0);disable(p);
      const q=this.lines;common(q);gl.uniform2f(q.u.u_view,W,H);
      for(const kind of Object.keys(visible)){
        if(!visible[kind])continue;const v=this.vectors[kind];if(!v||!v.count)continue;
        gl.bindBuffer(gl.ARRAY_BUFFER,v.buffer);attr(q.a.a_start,3,48,0);attr(q.a.a_end,3,48,12);attr(q.a.a_corner,2,48,24);attr(q.a.a_color,3,48,32);attr(q.a.a_width,1,48,44);
        gl.drawArrays(gl.TRIANGLES,0,v.count);disable(q);
      }
      return true;
    }
    clear(){const gl=this.gl;gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)}
  }
  globalThis.TerrainEngine={panZoom,project,cameraFrame,Renderer,geometry,heightAt,clipSegment,drapeSegment,thresholds,buildVectors};
})();
