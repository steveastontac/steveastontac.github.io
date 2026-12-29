// Counts page openings in this browser. Nothing is sent to a counter service.
(()=>{
  'use strict';
  const page=document.currentScript.dataset.page, list=document.querySelector('[data-catalogue]');
  const sort=document.getElementById('sortTools'), prefix='terra.visit.';
  const read=key=>{try{return localStorage.getItem(prefix+key)}catch{return null}};
  const save=(key,value)=>{try{localStorage.setItem(prefix+key,String(value));return true}catch{return false}};
  const count=key=>{
    const n=Number(read(key));return Number.isSafeInteger(n)&&n>0?n:0;
  };
  const label=n=>n.toLocaleString()+(n===1?' visit':' visits');
  const local=save(page,count(page)+1);
  function draw(){
    for(const node of document.querySelectorAll('[data-visit-count]')){
      node.textContent=local?label(count(page))+' in this browser':'Visit counts unavailable';
    }
    if(!list)return;
    sort.disabled=!local;
    sort.value=local&&read('order')==='popular'?'popular':'name';
    const cards=[...list.querySelectorAll('[data-tool]')].map(node=>{
      const key=node.dataset.tool,hits=count(key);
      node.querySelector('[data-tally]').textContent=local?label(hits):'';
      return {node,hits,name:node.querySelector('h2').textContent};
    });
    cards.sort((a,b)=>(sort.value==='popular'?b.hits-a.hits:0)||a.name.localeCompare(b.name,'en'));
    for(const {node} of cards)list.append(node);
  }
  if(sort)sort.onchange=()=>{save('order',sort.value);draw()};
  window.addEventListener('pageshow',e=>{if(e.persisted){save(page,count(page)+1);draw()}});
  window.addEventListener('storage',e=>{if(!e.key||e.key.startsWith(prefix))draw()});
  draw();
})();
