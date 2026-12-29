// Full-screen mode also works as a fixed viewport when native fullscreen
// is unavailable. Hide controls separately from advancing the slideshow.
const ScoutPlayer=(()=>{
  'use strict';
  const viewer=$('viewer'),doc=document,body=doc.body;
  let fullscreen=false,clean=false,native=false,lock=null,lockRequest=0,tip=null;
  let saver=false,stop=()=>{},returnFocus=null;
  const outside=[doc.querySelector('.top'),doc.querySelector('.title'),doc.querySelector('.panel')];
  async function wake(){
    const ticket=++lockRequest;
    if(!clean||doc.hidden){
      const previous=lock;lock=null;
      if(previous)try{await previous.release()}catch{}
      return;
    }
    if(lock||!navigator.wakeLock)return;
    try{
      const held=await navigator.wakeLock.request('screen');
      if(ticket!==lockRequest){await held.release();return}
      lock=held;
      held.addEventListener('release',()=>{if(held===lock)lock=null},{once:true});
    }catch{/* Browser or power settings can deny the optional screen lock. */}
  }
  function hide(on){
    clean=on;viewer.classList.toggle('clean',on);
    $('restore').hidden=!on;
    clearTimeout(tip);$('restoreTip').hidden=!on;
    if(on){
      $('restore').focus({preventScroll:true});
      tip=setTimeout(()=>{$('restoreTip').hidden=true},2100);
    }else if(fullscreen)$('hideUI').focus({preventScroll:true});
    wake();
  }
  function full(on){
    if(on===fullscreen)return;
    fullscreen=on;
    if(on)returnFocus=doc.activeElement;
    else{
      hide(false);
      if(saver)stop();
      saver=false;
    }
    viewer.classList.toggle('immersive',on);body.classList.toggle('presenting',on);
    outside.forEach(el=>{el.inert=on});
    $('full').title=on?'Exit full screen':'Full screen';
    $('full').setAttribute('aria-label',$('full').title);
    $('full').setAttribute('aria-pressed',String(on));
    $('fullIcon').setAttribute('href',on?'#shrink':'#expand');
    if(on){
      $('full').focus({preventScroll:true});
      if(doc.fullscreenEnabled&&viewer.requestFullscreen){
        viewer.requestFullscreen({navigationUI:'hide'}).catch(()=>{});
      }
    }else{
      if(doc.fullscreenElement===viewer)doc.exitFullscreen().catch(()=>{});
      native=false;returnFocus?.focus({preventScroll:true});
    }
  }
  function init(start,pause){
    stop=pause;
    $('full').onclick=()=>full(!fullscreen);
    $('hideUI').onclick=()=>{full(true);hide(true)};
    $('restore').onclick=()=>hide(false);
    $('saver').onclick=()=>{
      saver=true;full(true);
      if(ScoutMap.state().relief)ScoutTerrain.spin(true);
      start();hide(true);
    };
    $('lastFull').onclick=()=>$('back').click();
    $('nextFull').onclick=()=>$('next').click();
    $('autoFull').onclick=()=>$('auto').click();
    $('panoFull').addEventListener('click',stop);
    doc.addEventListener('visibilitychange',wake);
    window.addEventListener('pagehide',()=>{if(fullscreen)full(false)});
    doc.addEventListener('fullscreenchange',()=>{
      if(doc.fullscreenElement===viewer){native=true;if(!fullscreen)doc.exitFullscreen().catch(()=>{})}
      else if(native){native=false;full(false)}
    });
    doc.addEventListener('keydown',e=>{
      if(!fullscreen||e.key!=='Escape')return;
      e.preventDefault();
      if(clean)hide(false);else full(false);
    });
  }
  function sync(p,waiting,message=''){
    $('lastFull').disabled=$('back').disabled;
    $('nextFull').disabled=waiting;
    $('autoFull').disabled=$('auto').disabled;
    $('saver').disabled=!p||waiting;
    $('panoFull').setAttribute('aria-disabled',String(!p));
    if(p)$('panoFull').href=$('pano').href;
    else $('panoFull').removeAttribute('href');
    $('dockInfo').textContent=waiting?'Finding a spot…':message||(p?$('spotTitle').textContent+' · '+$('relative').textContent:'No spot selected');
  }
  return {init,sync,hidden:()=>clean};
})();
