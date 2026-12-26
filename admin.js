'use strict';
const $ = id => document.getElementById(id);
const nav = [...document.querySelectorAll('nav button')];
let token='', admin=false, page=0, report=null, serial=0, editing=false;
const labels=['Employee','Current role','Reviews','Positive','Issues','Technical savviness','Net points'];
for(let i=0;i<26;i++){
 const path=document.createElementNS('http://www.w3.org/2000/svg','path');
 path.setAttribute('d',`M-10 ${30+4*i} C120 ${-20+i*8} 165 ${245-i*6} 310 ${90+i*3} S455 ${28+6*i} 520 ${45+4*i}`);
 path.setAttribute('stroke','#91e5b788');path.setAttribute('fill','none');$('wave').append(path);
}
function el(tag,text,cls=''){
 const node=document.createElement(tag);node.textContent=text;node.className=cls;return node;
}
function notice(message=''){
 $('notice').hidden=!message;$('notice').textContent=message;
}
function clearSession(){
 presence={};
 endLive();
 token='';admin=false;report=null;serial++;page=0;
 $('desk').hidden=true;$('entry').hidden=false;$('editor').close();
 for(const id of ['stats','rows','head','chart']) $(id).replaceChildren();
 for(const id of ['search','date','role']) $(id).value='';
 $('signin').reset();$('person').reset();notice();
}
async function api(path,body={}){
 const current=token;
 const response=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 const result=await response.json();
 if(current!==token) throw Error('Session changed.');
 if(response.status===401 && current) {
  clearSession();$('signin').querySelector('.err').textContent='Session ended. Sign in again.';
 }
 if(!response.ok) throw Error(result.error||'Request failed.');
 return result;
}
function submit(id,fn){
 const form=$(id);
 form.onsubmit=async event=>{
  event.preventDefault();
  const button=event.submitter||form.querySelector('.primary');
  const err=form.querySelector('.err');err.textContent='';button.disabled=true;
  try{await fn(Object.fromEntries(new FormData(form)))}
  catch(e){err.textContent=e.message}
  finally{button.disabled=false}
 };
}
submit('signin',async data=>{
 const result=await api('login',data);
 token=result.token;admin=result.access==='admin';$('access').textContent=admin?'Admin':result.department+' manager';
 $('signin').reset();$('desk').hidden=false;$('entry').hidden=true;
 select(0);poll();await load();
});
$('logout').onclick=()=>{api('logout').catch(()=>{});clearSession()};
let presence={};
function updatePresence(){
 for(const cell of document.querySelectorAll('#rows [data-employee]')){
  const id=cell.dataset.employee;
  const online=Object.hasOwn(presence,id);
  const badge=cell.querySelector('span');
  badge.textContent=online?'Online':'Offline';
  badge.className=online?'pill':'pill disabled';
  const button=cell.querySelector('button');
  button.disabled=!online || !presence[id] || cell.dataset.disabled==='1';
  button.title=online && !presence[id]?'Live listening unavailable':'';
 }
}
let polling=false;
async function poll(){
 if(!token||polling)return;
 polling=true;
 try{
  presence=await api('presence');
  updatePresence();
 }catch{presence={};updatePresence()}finally{polling=false}
}
setInterval(poll,3000);
async function load(message=''){
 if(!token)return;
 const id=++serial;
 if(report&&$('date').value!==report.days[6]){report=null;render()}
 try{
  const result=await api('report',{day:$('date').value});
  if(id!==serial)return;
  if(!message && JSON.stringify(report)===JSON.stringify(result))return;
  report=result;$('date').value=result.days[6];$('date').max=result.today;
  render();notice(message);
 }catch(e){
  if(id===serial){report=null;render();notice('Report unavailable. '+e.message)}
 }
}
setInterval(()=>{if(!document.hidden&&token&&!$('editor').open)load()},4000);
function select(i){
 page=i;
 nav.forEach((n,k)=>n.setAttribute('aria-current',i===k));
 const performance=i===0;
 $('title').textContent=nav[i].textContent;
 $('search').hidden=!performance;
 $('add').hidden=!performance||!admin;
 $('export').hidden=performance;
 $('stats').hidden=performance;
 $('overview').hidden=!performance;
 $('tableTitle').textContent=performance?'Employees':'Daily breakdown';
 $('foot').textContent=performance?'Session scores update automatically for screened work speech. Nearby voices may affect scores. Review before using them for feedback.':'Net points include positive points, issue deductions and technical savviness. A dash means no reviews.';
 notice();render();
}
nav.forEach((n,i)=>n.onclick=()=>{select(i);load()});
$('role').onchange=render;$('search').oninput=render;
$('date').onchange=()=>{if($('date').checkValidity())load();else $('date').value=report?.days[6]||''};
function filtered(){
 const q=$('search').value.trim().toLowerCase();
 return report.people.filter(p=>(!$('role').value||p.role===$('role').value)&&(page!==0||(p.name+' '+p.username).toLowerCase().includes(q)));
}
const sum=values=>values.reduce((a,b)=>a+b,0);
const fmt=(day,options={month:'short',day:'numeric'})=>new Date(day+'T12:00:00').toLocaleDateString('en-US',options);
const signed=n=>n>0?'+'+n:String(n);
function render(){
 for(const id of ['stats','chart','head','rows','reportDay','range']) $(id).replaceChildren();
 $('export').disabled=!report;
 if(!report)return;
 const people=filtered(), days=report.days;
 const totals=days.map((_,i)=>sum(people.map(p=>p.counts[i])));
 const points=[0,1,2].map(i=>sum(people.map(p=>p.points[i])));
 const count=totals[6], reviewed=people.filter(p=>p.counts[6]).length;
 const metrics=[['Work reviews',count,reviewed+(reviewed===1?' employee reviewed':' employees reviewed')],['Positive points',signed(points[0]),'Communication'],['Issue points',signed(points[1]),'Deductions'],['Technical savviness',signed(points[2]),'Technical problem-solving']];
 metrics.forEach(([name,value,note],i)=>{
  const card=el('div','','stat');card.append(el('span',name),el('b',!count&&i?'—':value),el('small',note));$('stats').append(card)
 });
 $('range').textContent=fmt(days[0])+' – '+fmt(days[6]);
 totals.forEach((n,i)=>{
  const bar=el('div','','bar');bar.style.height=105*n/Math.max(1,...totals)+'px';
  const col=el('div','','day');col.title=fmt(days[i])+' · '+n+' reviews';
  col.append(el('span',n),bar,el('small',fmt(days[i],{weekday:'short'})));$('chart').append(col)
 });
 const performance=page===0;
 $('reportDay').textContent=performance?people.length+' employees':fmt(days[6],{dateStyle:'long'});
 const header=el('tr','');
 const columns=performance?['Employee','Live audio',...labels.slice(2),...(admin?['Actions']:[])]:labels;
 for(const name of columns)header.append(el('th',name));
 $('head').append(header);
 for(const p of people){
  const row=el('tr',''), name=el('td','');
  name.append(el('strong',p.name),el('small',p.username));row.append(name);
  if(performance){
   name.append(el('small',p.department===p.role?p.role:p.department+' · '+p.role));
   const audioCell=el('td','');
   const button=el('button','Listen','primary');
   button.disabled=!!p.disabled;
   button.setAttribute('aria-label','Listen to '+p.name);
   button.onclick=()=>listen(p);
   audioCell.dataset.employee=p.username;
   audioCell.dataset.disabled=String(p.disabled);
   audioCell.append(el('span','Offline','pill disabled'),button);
   row.append(audioCell);
   row.append(el('td',p.counts[6]));
   for(const n of [...p.points,sum(p.points)]) row.append(el('td',p.counts[6]?signed(n):'—'));
   if(admin){
    const controls=el('td',''), edit=el('button','Edit');
    edit.onclick=()=>editor(p);
    controls.append(edit);row.append(controls);
   }
  }else{
   row.append(el('td',p.role),el('td',p.counts[6]));
   for(const n of [...p.points,sum(p.points)]) row.append(el('td',p.counts[6]?signed(n):'—'));
  }
  $('rows').append(row);
 }
 updatePresence();
 if(!people.length){
  const row=el('tr',''),cell=el('td','No employees match this view.','muted');
  cell.colSpan=header.children.length;row.append(cell);$('rows').append(row);
 }
}
function editor(person){
 const f=$('person');f.reset();editing=!!person;
 f.querySelector('.err').textContent='';$('heading').textContent=editing?'Edit employee':'Add employee';
 for(const field of ['username','name','role','department'])if(person)f.elements[field].value=person[field];
 f.elements.username.readOnly=editing;f.elements.password.required=!editing;
 $('hint').textContent=editing?'Leave the passphrase blank to keep it. Saving signs this employee out.':'Use 2–40 letters, digits, dots, underscores or hyphens for the ID and at least 12 characters for the passphrase.';
 $('editor').showModal();
}
$('editor').onclose=()=>$('person').reset();
$('cancel').onclick=()=>$('editor').close();
$('add').onclick=()=>editor();
submit('person',async data=>{
 await api(editing?'edit':'create',data);$('editor').close();$('search').value='';$('role').value='';
 await load(editing?'Employee updated.':'Employee created. They can now sign in on mobile.');
});
$('export').onclick=()=>{
 if(!report)return;
 const day=report.days[6];
 const rows=[['Date','Employee ID',...labels],...filtered().map(p=>[day,p.username,p.name,p.role,p.counts[6],...(p.counts[6]?[...p.points,sum(p.points)]:['','','',''])])];
 const quote=x=>{
  const value=typeof x==='string'&&/^\s*[=+@-]/.test(x)?"'"+x:String(x);
  return '"'+value.replaceAll('"','""')+'"';
 };
 const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n');
 const a=el('a','');a.download='Turnwise-'+day+'.csv';
 a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};

let live=null;
function endLive(message=''){
 const call=live;
 live=null;
 $('live').hidden=true;
 if(!call)return;
 clearTimeout(call.timer);
 clearTimeout(call.watchdog);
 call.audio?.disconnect().catch(()=>{});
 if(call.request && token)api('stop',{request:call.request}).catch(()=>{});
 if(message)notice(message);
}
$('hangup').onclick=()=>endLive();
document.addEventListener('visibilitychange',()=>{if(document.hidden)endLive()});
window.addEventListener('pagehide',()=>endLive());
async function listen(person){
 if(live){notice('Stop the current request before choosing another employee.');return}
 const call={};
 live=call;
 $('live').hidden=false;
 $('who').textContent=person.name+' · '+person.username;
 $('signal').textContent='Connecting…';
 try{
  const result=await api('listen',{username:person.username});
  if(call!==live){await api('stop',result);return}
  call.request=result.request;
  pollAudio(call);
  const access=await api('livekit-token',{request:call.request});
  if(call!==live){await api('stop',{request:call.request});return}
  call.audio=await window.TurnwiseAudio.connect(access.url,access.token,state=>{
   if(live===call)$('signal').textContent=state;
  });
  if(live!==call)await call.audio.disconnect();
 }catch(e){if(call===live)endLive(e.message)}
}
async function pollAudio(call){
 call.watchdog=setTimeout(()=>{if(call===live)endLive('Live connection interrupted.')},3500);
 try{
  const data=await api('poll',{request:call.request});
  if(live!==call)return;
  clearTimeout(call.watchdog);
  if(data.ended){endLive('Live sharing ended.');return}
  $('signal').textContent=data.state;
  $('signal').title=data.peak==null?'Waiting for microphone data':
    'Last microphone peak: '+Math.round(100*data.peak/32768)+'%';
  call.timer=setTimeout(()=>pollAudio(call),750);
 }catch(e){if(live===call)endLive(e.message)}
}
