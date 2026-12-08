const $=id=>document.getElementById(id);
const levels=['中一','中二','中三','中四','中五','中六'],rounds=[...levels.map(g=>g+'細獎'),'特獎','特別大獎'];
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const encode=a=>btoa(String.fromCharCode(...a));
const utf=new TextEncoder(),read=new TextDecoder();
const rosterDomain=utf.encode('xmas-2026-roster-v1'),stateDomain=utf.encode('xmas-2026-results-v1');
let key,people=[],byId=new Map(),state,busy=false,stateKey='',stamp=null;
const idOf=p=>p.class+'-'+p.no;
const element=(tag,label,cls)=>{const n=document.createElement(tag);n.textContent=label;if(cls)n.className=cls;return n};
function randomBelow(n){
 const data=new Uint32Array(1),limit=Math.floor(4294967296/n)*n;
 do crypto.getRandomValues(data);while(data[0]>=limit);return data[0]%n;
}
function pick(pool,n){
 const units=[...pool];
 for(let i=0;i<n;i++){const j=i+randomBelow(units.length-i);[units[i],units[j]]=[units[j],units[i]]}
 return units.slice(0,n).map(idOf);
}
const blank=()=>({at:0,picks:[],absent:[],rev:crypto.randomUUID()});
function poolFor(at,picks,absent){
 const used=new Set([...picks.flat(),...absent]);return people.filter(p=>(at>=6||p.class[0]===String(at+1))&&!used.has(idOf(p)));
}
function verified(data){
 if(!data||!Number.isInteger(data.at)||data.at<0||data.at>8||!Array.isArray(data.picks)||
    data.picks.length<data.at||data.picks.length>Math.min(data.at+1,8)||typeof data.rev!=='string')throw Error('state');
 const seen=new Set();
 data.picks.forEach((group,i)=>{
   if(!Array.isArray(group))throw Error('state');
   group.forEach(id=>{const p=byId.get(id);if(!p||seen.has(id)||(i<6&&p.class[0]!==String(i+1)))throw Error('state');seen.add(id)});
 });
 const absent=data.absent===undefined?[]:data.absent;
 if(!Array.isArray(absent))throw Error('state');
 for(const id of absent){if(!byId.has(id)||seen.has(id))throw Error('state');seen.add(id)}
 return {...data,absent};
}
async function persist(next){
 const iv=crypto.getRandomValues(new Uint8Array(12)),raw=utf.encode(JSON.stringify(next));
 const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:stateDomain},key,raw));
 const record=JSON.stringify({iv:encode(iv),data:encode(cipher)});
 const run=()=>{
   if(localStorage.getItem(stateKey)!==stamp)throw Error('stale');
   localStorage.setItem(stateKey,record);stamp=record;state=next;
 };
 if(navigator.locks)await navigator.locks.request(stateKey,run);else run();
}
function message(e){($('results').open?$('redrawStatus'):$('error')).textContent=e?.message==='stale'?'另一個分頁已更新抽獎。請關閉這個分頁，用原本專用連結重新開啟。':'無法儲存抽獎進度。請確認瀏覽器允許儲存資料，再試一次。'}
async function act(fn){
 if(busy)return;busy=true;
 document.querySelectorAll('button').forEach(n=>n.disabled=true);
 try{await fn()}catch(e){message(e)}
 finally{document.querySelectorAll('button').forEach(n=>n.disabled=false);busy=false}
}
function render(){
 const {at,picks,absent}=state,finished=at===8,done=picks.length>at,n=finished?0:poolFor(at,picks,absent).length;
 $('error').textContent='';
 $('steps').replaceChildren(...rounds.map((label,i)=>{
   const canReview=Boolean(picks[i]?.length);
   const e=element(canReview?'button':'div',(i<picks.length?'✓ ':'')+label,'step'+(i===at?' current':i<at?' done':''));
   if(canReview){e.type='button';e.setAttribute('aria-label','查看'+label+'結果');e.addEventListener('click',()=>show(i))}
   if(i===at)e.setAttribute('aria-current','step');return e;
 }));
 $('stepLabel').textContent=finished?'✦  MERRY CHRISTMAS  ✦':'ROUND '+String(at+1).padStart(2,'0')+' ／ 08';
 $('roundTitle').textContent=finished?'抽獎完成':rounds[at];
 $('roundText').textContent=finished?'多謝參與，祝大家聖誕快樂！':at<6?'本輪只由'+levels[at]+'抽出。':'全校未曾中獎的同學均可參與。';
 $('total').textContent='抽獎名單：'+people.length+' 人　｜　已抽出：'+picks.flat().length+' 人';
 $('roundPanel').hidden=finished;$('summary').hidden=!finished;
 $('already').hidden=!done;$('controls').hidden=done||n===0;$('skip').hidden=done;$('next').hidden=!done;
 $('qty').max=String(n);$('eligible').textContent='本輪可抽 '+n+' 人；同一人全場只可中獎一次。';
 $('alreadyText').textContent=done?'本輪'+(picks[at].length?'已抽出 '+picks[at].length+' 人':'已略過'):'';
 $('show').hidden=!done||!picks[at]?.length;
 if(!finished&&!done&&n===0)$('error').textContent='本輪沒有合資格人選，可略過。';
 $('next').textContent=at===7?'查看抽獎總結 →':'下一輪 →';
 if(finished)$('summary').replaceChildren(...rounds.map((label,i)=>{
   const wrap=element('div','','resultRound');wrap.append(element('strong',label));
   const members=picks[i];wrap.append(element('span',members.length+' 位得獎者'));
   if(members.length){const btn=element('button','查看','plain');btn.type='button';btn.addEventListener('click',()=>show(i));wrap.append(btn)}
   return wrap;
 }));
}
function show(at){
 $('redrawStatus').textContent='';
 $('modalTitle').textContent=rounds[at]+'・得獎名單';
 $('winnerList').replaceChildren(...state.picks[at].map((id,index)=>{
   const p=byId.get(id);const card=element('article','','winner');
   const redrawButton=element('button','重抽','redraw');
   redrawButton.type='button';redrawButton.setAttribute('aria-label','為 '+p.name+' 重抽（缺席）');
   redrawButton.addEventListener('click',()=>requestRedraw(at,index,id));
   card.append(element('strong',p.name),element('span',p.class+' 班　｜　學號 '+p.no),redrawButton);return card;
 }));
 $('modalNext').hidden=state.at!==at;
 $('modalNext').textContent=at===7?'查看抽獎總結 →':'下一輪 →';
 if(!$('results').open)$('results').showModal();
}
function requestRedraw(at,index,id){
 if(busy||state.picks[at]?.[index]!==id)return;
 const pool=poolFor(at,state.picks,state.absent);
 if(!pool.length){$('redrawStatus').textContent='本輪沒有其他合資格同學，原結果未有變動。';return}
 const person=byId.get(id);
 if(!confirm('確認 '+person.name+' 缺席並重抽？只替換這一位，缺席同學不會再參與本場抽獎。'))return;
 act(async()=>{
   const [replacement]=pick(pool,1);
   const picks=state.picks.map((g,i)=>i===at?g.map((w,j)=>j===index?replacement:w):g);
   await persist({...state,picks,absent:[...state.absent,id],rev:crypto.randomUUID()});
   render();show(at);
   const name=byId.get(replacement).name;
   $('redrawStatus').textContent='已重抽：'+name+'。其他得獎結果不變。';
   $('winnerList').children[index]?.querySelector('.redraw')?.focus();
 });
}
async function record(ids){
 const at=state.at;if(at>=8||state.picks.length>at)return;
 await persist({...state,picks:[...state.picks,ids],rev:crypto.randomUUID()});
 render();if(ids.length)show(at);
}
async function next(){
 if(state.at>=8||state.picks.length<=state.at)return;
 await persist({...state,at:state.at+1,rev:crypto.randomUUID()});
 if($('results').open)$('results').close();
 $('qty').value='';render();$('roundTitle').focus();
}
$('controls').addEventListener('submit',e=>{
 e.preventDefault();act(async()=>{
   const n=$('qty').valueAsNumber,eligible=poolFor(state.at,state.picks,state.absent);
   if(!Number.isInteger(n)||n<1||n>eligible.length){$('error').textContent='請輸入有效的獎品份數。';return}
   await record(pick(eligible,n))
 });
});
$('next').addEventListener('click',()=>act(next));
$('modalNext').addEventListener('click',()=>act(next));
$('skip').addEventListener('click',()=>{if(!busy&&confirm('確定這一輪不抽獎？'))act(()=>record([]))});
$('show').addEventListener('click',()=>show(state.at));
$('closeResults').addEventListener('click',()=>$('results').close());
$('reset').addEventListener('click',()=>{if(!busy&&confirm('確定清除所有得獎結果，重新由中一細獎開始？'))act(async()=>{await persist(blank());$('qty').value='';render()})});
$('full').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{}});
document.addEventListener('fullscreenchange',()=>$('full').textContent=document.fullscreenElement?'離開全螢幕':'全螢幕');
window.addEventListener('storage',ev=>{if(ev.key===stateKey&&ev.newValue!==stamp&&!$('app').hidden)message(new Error('stale'))});
async function init(){
 const hash=new URLSearchParams(location.hash.slice(1)).get('k');
 if(location.hash)history.replaceState(null,'',location.pathname+location.search);
 if(!hash||!/^[A-Za-z0-9_-]{43}$/.test(hash)){$('loading').textContent='請用主持人專用連結開啟。此頁沒有公開學生名單。';return}
 key=await crypto.subtle.importKey('raw',decode(hash),'AES-GCM',false,['decrypt','encrypt']);
 const res=await fetch('./roster.enc.json',{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
 if(!res.ok)throw Error('roster');
 const payload=await res.json();
 const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(payload.iv),additionalData:rosterDomain},key,decode(payload.data));
 people=JSON.parse(read.decode(raw));
 if(!Array.isArray(people)||!people.length)throw Error('roster');
 for(const p of people){
   if(!/^[1-6][A-Z]$/.test(p.class)||!Number.isInteger(p.no)||p.no<1||typeof p.name!=='string'||!p.name||byId.has(idOf(p)))throw Error('roster');
   byId.set(idOf(p),p);
 }
 stateKey='xmas-draw-2026:'+payload.iv;
 stamp=localStorage.getItem(stateKey);state=blank();
 if(stamp){
   const record=JSON.parse(stamp);
   const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(record.iv),additionalData:stateDomain},key,decode(record.data));
   state=verified(JSON.parse(read.decode(decoded)));
 }
 $('loading').hidden=true;$('app').hidden=false;render();
}
init().catch(()=>{$('loading').textContent='未能解鎖名單或讀取進度。請用原本的主持人專用連結，並確認瀏覽器允許本機儲存。'});
