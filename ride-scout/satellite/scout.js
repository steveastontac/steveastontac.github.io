(()=>{
  'use strict';
  const {coord,world,heading,distance,random,links,parsePoint,select}=ScoutGeo;
  const presets=[
    ['Bengaluru',12.9716,77.5946],['Moodubidire',13.075,74.997],['Kudremukh',13.13,75.27],
    ['Coorg',12.42,75.74],['Mangaluru',12.9141,74.856],['Mysuru',12.2958,76.6394],
    ['Udupi',13.3409,74.7421],['Nilgiris',11.41,76.7],['Munnar',10.09,77.08],['Manali',32.24,77.19],
    ['Darjeeling',27.04,88.26],['Jaisalmer',26.92,70.91]
  ].map(([name,lat,lon])=>({name,lat,lon}));
  let origin={...presets[0],radius:50},draft,previousView,spot=null,spots=[],index=-1;
  let roads=true,ticket=0,loading=false,auto=null,areaRequest=0;
  let filters={...ScoutFinder.defaults};
  let duration=20,seconds=20;
  const valid=n=>Number.isInteger(n)&&n>=5&&n<=600;
  try{const n=Number(localStorage.getItem('scout.interval'));if(valid(n))duration=n}catch{}
  const intervals=[$('seconds'),$('fullSeconds')];
  function countdown(){
    const on=auto!==null;
    $('autoLabel').textContent=$('timeLeft').textContent=on?seconds+'s':'Auto';
    $('auto').title=on?'Pause auto':'Show a new spot every '+duration+' seconds';
    if(on)$('auto').setAttribute('aria-label','Pause auto');
    else $('auto').removeAttribute('aria-label');
    $('autoFull').title=on?'Pause auto':'Play auto';
    $('autoFull').setAttribute('aria-label',$('autoFull').title);
    for(const id of ['auto','autoFull'])$(id).setAttribute('aria-pressed',String(on));
    $('autoIcon').setAttribute('d',on?'M8 5v14M16 5v14':'M6 4 20 12 6 20Z');
    $('transportIcon').setAttribute('href',on?'#pause':'#play');
  }
  for(const input of intervals){
    input.value=duration;
    input.oninput=()=>{
      const n=Number(input.value);
      if(!valid(n))return;
      duration=seconds=n;
      for(const field of intervals)if(field!==input)field.value=n;
      try{localStorage.setItem('scout.interval',String(n))}catch{}
      countdown();
    };
    input.onchange=()=>{
      input.value=input.value?Math.max(5,Math.min(600,Math.round(Number(input.value)))):duration;
      input.oninput();
    };
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur()}};
  }
  const sync=()=>ScoutPlayer.sync(spot,loading,$('notice').textContent);
  const message=t=>{$('notice').textContent=t;$('notice').hidden=!t;sync()};
  function stop(){
    clearInterval(auto);auto=null;
    countdown();$('auto').disabled=!spot||loading;sync();
  }
  function status(){
    $('next').disabled=loading;
    $('nextLabel').textContent=loading?'Finding…':spot?'Next spot':'Find a spot';
    $('back').disabled=loading||index<=0;
    $('auto').disabled=!auto&&(!spot||loading);
    $('copy').disabled=!spot;
    $('links').hidden=!spot;
    $('spotNo').textContent=loading?'Searching…':spot?'Spot '+String(spot.no).padStart(2,'0'):'No spot selected';
    if(!spot){
      $('spotTitle').textContent=loading?(roads?'Looking for roads…':'Choosing a spot…'):'Try another spot';
      $('relative').textContent='Within '+origin.radius+' km of '+origin.name;
      $('coords').textContent='Coordinates';$('evidence').hidden=true;
    }
    sync();
  }
  function label(){
    $('areaLabel').textContent=origin.name+' · '+origin.radius+' km';
    $('edit').title='Change search area · '+$('areaLabel').textContent;
  }
  function display(p){
    spot=p;seconds=duration;countdown();ScoutMap.show(p);
    $('spotTitle').textContent=p.road?.label||'Random point';
    const d=distance(origin,p);
    $('relative').textContent=(d<1?Math.round(d*1000)+' m':d.toFixed(1)+' km')+' '+heading(origin,p)+' of '+origin.name;
    const facts=[];
    if(p.turn)facts.push('Hairpin · '+p.turn+'°');
    else if(p.shape==='winding')facts.push('Winding road');
    if(Number.isFinite(p.elevation))facts.push('~'+Math.round(p.elevation).toLocaleString()+' m elevation');
    if(p.junctions!==undefined)facts.push(p.junctions+' junction'+(p.junctions===1?'':'s')+' within 350 m');
    if(p.road?.kind==='track'&&p.road.label!=='Mapped track')facts.push('Mapped track');
    if(ScoutFinder.unpaved(p.road?.surface))facts.push('Tagged unpaved');
    else if(p.road?.kind==='track')facts.push(p.road.surface==='paved'?'Paved':'Surface unknown');
    $('evidence').textContent=facts.join(' · ');$('evidence').hidden=!facts.length;
    $('coords').textContent=coord(p).replace(',',', ');
    for(const [id,url] of Object.entries(links(p))){
      $(id).hidden=!url;if(url)$(id).href=url;else $(id).removeAttribute('href');
    }
    status();
  }
  async function pick(){
    if(loading)return;
    const id=++ticket;loading=true;message('');status();
    if(!spot)ScoutMap.waitForSpot(origin);
    if(index<spots.length-1){loading=false;display(spots[++index]);return}
    const recent=spots.slice(-10);
    let pick=null,responded=false,reason='';
    const filtered=roads&&ScoutFinder.active(filters);
    if(filtered){
      const live=()=>ticket===id;
      if(filters.from>=origin.radius)reason='Minimum distance must be smaller than your search radius. Edit Road filters.';
      else try{
        const result=await ScoutFinder.search(origin,filters,recent,live,t=>{if(live())message(t)});
        if(!live())return;
        pick=result.spot;reason=result.error;
      }catch{reason='The filtered search could not finish. Try another area or reset Road filters.'}
    }
    const start=Date.now();
    for(let i=0;i<(filtered?0:roads?6:1);i++){
      const t=random(origin,origin.radius);
      if(!roads){pick=t;break}
      const m=world(t),z=13,x=Math.floor(m.x*(2**z)),y=Math.floor(m.y*(2**z));
      try{
        const candidates=await ScoutRoads.load(x,y,z);
        if(ticket!==id)return;
        responded=true;
        pick=select(candidates,t,origin,origin.radius,recent);
        if(pick)break;
      }catch{break}
      if(Date.now()-start>9500)break;
    }
    if(ticket!==id)return;
    loading=false;message('');
    if(!pick&&filtered){
      status();
      if(auto&&spot){seconds=duration;countdown()}else stop();
      if(!spot)ScoutMap.waitForSpot(origin,false);
      message(reason||'No match. Adjust Road filters or try again.');
      return;
    }
    if(!pick){
      status();
      if(auto&&spot){
        seconds=duration;countdown();
        message(responded?'No new road found. Trying again next stop.':'Road data unavailable. Retrying next stop.');
        return;
      }
      stop();
      if(!spot&&!responded){
        moveToMode(false);
        message('Road data unavailable. Showing a random point. Select On roads to retry.');
        return;
      }
      if(!spot)ScoutMap.waitForSpot(origin,false);
      message(responded?'No new road found nearby. Try again, change the area or choose Anywhere.':'Road data unavailable. Try again or choose Anywhere for a random pin.');
      return;
    }
    pick.no=(spots.at(-1)?.no||0)+1;
    spots.push(pick);if(spots.length>45)spots.shift();
    index=spots.length-1;display(pick);
  }
  $('back').onclick=()=>{stop();message('');if(index>0)display(spots[--index])};
  $('next').onclick=()=>{stop();pick()};
  function moveToMode(on,force=false){
    stop();message('');
    if(!force&&roads===on&&spot&&!loading)return;
    ++ticket;loading=false;roads=on;filterLabel();
    $('onRoad').setAttribute('aria-pressed',on);$('any').setAttribute('aria-pressed',!on);
    $('modeHint').textContent=on?'Picks a mapped road. Access and Street View coverage can vary.':'Picks a point anywhere inside your radius, including forests and water.';
    index=-1;spots=[];spot=null;pick();
  }
  function filterLabel(){
    const label=ScoutFinder.title(filters),on=roads&&!!label;
    $('filters').classList.toggle('active',on);$('filterFull').classList.toggle('active',on);
    $('filterCount').textContent=on?'Edit':!roads?'Switch to roads':'Any road';
    $('filterSummary').hidden=!on;$('filterSummary').textContent=label;
    $('filterFull').title=on?'Road filters · '+label:'Road filters';
  }
  function describeFilters(){
    const f=$('findForm').elements.shape.value;
    $('shapeHint').textContent={
      any:'Choose any mapped road that matches your settings.',
      winding:'Looks for repeated bends in both directions along one road. A single square corner won’t qualify.',
      hairpin:'Looks for a sustained turn of about 130° or more, away from junctions.'
    }[f];
    $('surfaceHint').textContent={
      roads:'Includes local roads with unknown surface. Excludes tracks.',
      all:'Includes mapped tracks, even when the surface is unknown.',
      rough:'Includes unpaved roads and tracks with no known paving. Some tracks lack surface tags.',
      unpaved:'Requires an unpaved surface tag. Coverage can be sparse.'
    }[$('surfacePick').value];
  }
  function fillFilters(f){
    $('findForm').elements.shape.value=f.shape;
    $('minimum').value=f.minimum??'';
    $('fromCentre').value=f.from||'';
    $('surfacePick').value=f.surface;
    $('quiet').checked=f.quiet;$('skipHighways').checked=f.skipHighways;
    describeFilters();
  }
  $('filters').onclick=$('filterFull').onclick=()=>{
    stop();
    $('filterArea').textContent='Within '+origin.radius+' km of '+origin.name;
    $('fromCentre').max=(origin.radius-.1).toFixed(1);
    fillFilters(filters);$('finder').showModal();
  };
  $('findForm').onchange=describeFilters;
  $('cancelFilters').onclick=()=>$('finder').close();
  $('resetFilters').onclick=()=>fillFilters(ScoutFinder.defaults);
  $('findForm').onsubmit=e=>{
    e.preventDefault();
    if(!$('findForm').reportValidity())return;
    filters={shape:$('findForm').elements.shape.value,surface:$('surfacePick').value,
      quiet:$('quiet').checked,skipHighways:$('skipHighways').checked,
      minimum:$('minimum').value===''?null:+$('minimum').value,from:+$('fromCentre').value};
    $('finder').close();moveToMode(true,true);
    if(!$('viewer').classList.contains('immersive')&&matchMedia('(max-width:760px)').matches)
      $('viewer').scrollIntoView({block:'start'});
  };
  $('onRoad').onclick=()=>moveToMode(true);
  $('any').onclick=()=>moveToMode(false);
  function start(){
    if(auto||!spot)return;
    if(!ScoutMap.state().sat)$('sat').click();
    seconds=duration;
    auto=setInterval(()=>{
      if(loading||document.hidden||ScoutTerrain.busy()||ScoutMap.busy()||intervals.includes(document.activeElement))return;
      if(--seconds<=0){seconds=duration;pick()}
      countdown();
    },1000);
    countdown();status();
  }
  $('auto').onclick=()=>auto?stop():start();
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&!ScoutPlayer.hidden())stop()});
  window.addEventListener('pagehide',stop);
  $('links').addEventListener('click',stop);
  $('copy').onclick=async()=>{
    stop();if(!spot)return;
    const p=spot;
    try{await navigator.clipboard.writeText(coord(p));
      if(spot===p){$('coords').textContent='Copied';setTimeout(()=>{if(spot===p)$('coords').textContent=coord(p).replace(',',', ')},1400)}
    }catch{message('Coordinates · '+coord(p))}
  };
  function hideHits(){$('hits').replaceChildren();$('hits').hidden=true}
  function showArea(p){
    if(!draft)return;areaRequest++;hideHits();
    if(!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||Math.abs(p.lat)>79||Math.abs(p.lon)>180){
      $('areaStatus').textContent='Choose a centre between 79° S and 79° N.';return;
    }
    draft={...p,radius:draft.radius,name:p.name||'Map centre'};
    $('preset').value=presets.find(x=>x.name===p.name)?.name||'';
    $('originLabel').textContent=draft.name;$('originCoords').textContent=coord(p).replace(',',', ');
    $('areaStatus').textContent=$('apply').disabled?'Enter a radius of 1–500 km.':'';$('query').value='';
    ScoutMap.preview(draft);
  }
  $('edit').onclick=()=>{
    if(draft){$('cancel').click();return}
    stop();ticket++;loading=false;status();
    previousView=ScoutMap.state();draft={...origin};
    $('scout').hidden=true;$('area').hidden=false;
    $('range').value=$('radius').value=draft.radius;
    $('apply').disabled=false;
    $('areaLabel').textContent='Close settings';$('edit').title='Keep the previous search area';
    $('edit').setAttribute('aria-expanded','true');
    showArea(origin);
    if(matchMedia('(max-width:760px)').matches)$('area').scrollIntoView({block:'nearest'});
  };
  function closeArea(){
    if(!draft)return;
    areaRequest++;draft=null;hideHits();
    $('area').hidden=true;$('scout').hidden=false;
    ScoutMap.restore(previousView);label();$('edit').setAttribute('aria-expanded','false');$('edit').focus({preventScroll:true});
  }
  $('cancel').onclick=()=>{closeArea();if(!spot)pick()};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&draft)$('cancel').click()});
  presets.forEach(p=>$('preset').add(new Option(p.name,p.name)));
  $('preset').onchange=()=>showArea(presets.find(p=>p.name===$('preset').value));
  function radiusInput(v){
    if(!draft)return;
    if(v<1||v>500||!Number.isInteger(v)){$('areaStatus').textContent='Enter a radius of 1–500 km.';$('apply').disabled=true;return}
    $('apply').disabled=false;$('areaStatus').textContent='';
    draft.radius=v;$('range').value=$('radius').value=v;ScoutMap.preview(draft);
  }
  $('range').oninput=e=>radiusInput(+e.target.value);
  $('radius').oninput=e=>radiusInput(+e.target.value);
  $('apply').onclick=()=>{
    if(!draft||!$('radius').checkValidity()||!$('radius').value)return;
    origin=draft;closeArea();spots=[];index=-1;spot=null;
    pick();if(matchMedia('(max-width:760px)').matches)$('edit').scrollIntoView({block:'start'});
  };
  $('locate').onclick=()=>{
    if(!navigator.geolocation){$('areaStatus').textContent='Location is unavailable. Tap the map instead.';return}
    const id=++areaRequest;
    $('areaStatus').textContent='Locating…';
    navigator.geolocation.getCurrentPosition(pos=>{
      if(id===areaRequest)showArea({name:'My location',lat:pos.coords.latitude,lon:pos.coords.longitude});
    },()=>{if(id===areaRequest)$('areaStatus').textContent='Couldn’t get a location. Try a place name or tap the map.'},{timeout:9000});
  };
  $('query').oninput=()=>{areaRequest++;hideHits()};
  $('search').onsubmit=async e=>{
    e.preventDefault();const q=$('query').value.trim();if(!q)return;
    hideHits();
    const point=parsePoint(q);
    if(point){showArea(point);return}
    if(/^[\d., +\-]+$/.test(q)){$('areaStatus').textContent='Use decimal latitude, longitude. For example, 12.97, 77.59.';return}
    const matches=presets.filter(p=>p.name.toLowerCase()===q.toLowerCase());
    if(matches.length){showArea(matches[0]);return}
    const id=++areaRequest;$('areaStatus').textContent='Searching…';
    try{
      const response=await fetch('https://photon.komoot.io/api/?'+new URLSearchParams({q,limit:5,lang:'en'}),{signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw Error('Search unavailable');
      const data=await response.json();if(id!==areaRequest)return;
      for(const f of data.features||[]){
        const [lon,lat]=f.geometry.coordinates,v=f.properties;
        if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lat)>79||!v.name)continue;
        const b=document.createElement('button');b.type='button';
        b.textContent=[...new Set([v.name,v.state,v.country].filter(Boolean))].join(' · ');
        b.onclick=()=>showArea({lat,lon,name:v.name});$('hits').append(b);
      }
      $('hits').hidden=!$('hits').childElementCount;
      $('areaStatus').textContent=$('hits').hidden?'No matches. Try a region or coordinates.':'';
    }catch{if(id===areaRequest)$('areaStatus').textContent='Search unavailable. Use coordinates, a preset or the map.'}
  };
  ScoutPlayer.init(start,stop);countdown();filterLabel();
  ScoutMap.init(origin,showArea,stop);label();pick();
})();
