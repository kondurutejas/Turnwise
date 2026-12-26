'use strict';
const $ = id => document.getElementById(id);
const nav = [...document.querySelectorAll('nav button')];
let token='', admin=false, page=0, report=null, serial=0, editing=false;
const labels=['Employee','Current role','Reviews','Positive','Issues','Role skills','Net points'];
const states={
 idle:['Ready for a review','No screening is in progress.'],
 paused:['Privacy pause','The Mac is blocking new reviews.'],
 checking:['Checking privacy','Screening a submitted excerpt in this view.'],
 private:['Personal conversation','Listening is unavailable. This excerpt was excluded from scoring.'],
 uncertain:['Review blocked','Work context could not be confirmed. No points recorded.'],
 work:['Work excerpt cleared','The latest excerpt passed the privacy check.'],
 offline:['Status unavailable','Check the connection to Turnwise.']
};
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
 endLive();
 token='';admin=false;report=null;serial++;page=0;
 $('desk').hidden=true;$('entry').hidden=false;$('editor').close();
 for(const id of ['stats','rows','head','chart']) $(id).replaceChildren();
 for(const id of ['search','date','role']) $(id).value='';
 $('signin').reset();$('person').reset();notice();privacy('offline');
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
 $('scope').textContent=admin?'Mac privacy status':result.department+' privacy status';
 $('signin').reset();$('desk').hidden=false;$('entry').hidden=true;
 select(location.hash==='#employees'?1:0);poll();await load();
});
$('logout').onclick=()=>{api('logout').catch(()=>{});clearSession()};
function privacy(value){
 const [state,detail]=states[value]||states.uncertain;
 $('privacy').dataset.alert=['private','uncertain','paused','offline'].includes(value);
 $('state').textContent=state;$('detail').textContent=detail;
}
let polling=false;
async function poll(){
 if(!token||polling)return;
 polling=true;
 try{privacy((await api('status')).state)}catch{privacy('offline')}finally{polling=false}
}
setInterval(poll,3000);
async function load(message=''){
 if(!token)return;
 const id=++serial;
 if(report&&$('date').value!==report.days[6]){report=null;render()}
 try{
  const result=await api('report',{day:$('date').value});
  if(id!==serial)return;
  report=result;$('date').value=result.days[6];$('date').max=result.today;
  render();notice(message);
 }catch(e){
  if(id===serial){report=null;render();notice('Report unavailable. '+e.message)}
 }
}
setInterval(()=>{if(!document.hidden&&token&&!$('editor').open)load()},30000);
function select(i){
 page=i;
 nav.forEach((n,k)=>n.setAttribute('aria-current',i===k));
 $('title').textContent=['Team overview','Employees','Daily reports'][i];
 $('subtitle').textContent=['Communication feedback from submitted work reviews.',admin?'Manage employee access and job roles.':'View team roles and account access.','Daily rubric totals for the selected team.'][i];
 $('date').hidden=i===1;$('search').hidden=i!==1;$('add').hidden=i!==1||!admin;
 $('export').hidden=i!==2;$('stats').hidden=i===1;$('overview').hidden=i!==0;
 $('tableTitle').textContent=['Employee performance','Team directory','Daily breakdown'][i];
 $('foot').textContent=i===1?'Disabling access keeps past reviews. Account changes end existing mobile sessions.':'Net points combine positive, issue and role skill points. Dashes mean no reviews. Scores reflect review volume and AI estimates. Verify them with employees before drawing conclusions.';
 notice();render();
}
nav.forEach((n,i)=>n.onclick=()=>{select(i);load()});
$('role').onchange=render;$('search').oninput=render;
$('date').onchange=()=>{if($('date').checkValidity())load();else $('date').value=report?.days[6]||''};
function filtered(){
 const q=$('search').value.trim().toLowerCase();
 return report.people.filter(p=>(!$('role').value||p.role===$('role').value)&&(page!==1||(p.name+' '+p.username).toLowerCase().includes(q)));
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
 const metrics=[['Work reviews',count,reviewed+(reviewed===1?' employee reviewed':' employees reviewed')],['Positive points',signed(points[0]),'Communication'],['Issue points',signed(points[1]),'Deductions'],['Role skills',signed(points[2]),'Job-specific points']];
 metrics.forEach(([name,value,note],i)=>{
  const card=el('div','','stat');card.append(el('span',name),el('b',!count&&i?'—':value),el('small',note));$('stats').append(card)
 });
 $('range').textContent=fmt(days[0])+' – '+fmt(days[6]);
 totals.forEach((n,i)=>{
  const bar=el('div','','bar');bar.style.height=105*n/Math.max(1,...totals)+'px';
  const col=el('div','','day');col.title=fmt(days[i])+' · '+n+' reviews';
  col.append(el('span',n),bar,el('small',fmt(days[i],{weekday:'short'})));$('chart').append(col)
 });
 $('reportDay').textContent=page===1?people.length+' accounts':fmt(days[6],{dateStyle:'long'});
 const header=el('tr','');
 for(const name of page===1?['Employee','Live audio','Department','Job role','Access',...(admin?['Actions']:[])]:[labels[0],'Live audio',...labels.slice(1)])header.append(el('th',name));
 $('head').append(header);
 for(const p of people){
  const row=el('tr',''), name=el('td','');
  name.append(el('strong',p.name),el('small',p.username));row.append(name);
  const audioCell=el('td','');
  const button=el('button','Listen','primary');
  button.disabled=!!p.disabled;
  button.setAttribute('aria-label','Listen to '+p.name);
  button.onclick=()=>listen(p);
  audioCell.append(button);
  row.append(audioCell);
  if(page===1)row.append(el('td',p.department));row.append(el('td',p.role));
  if(page===1){
   const status=el('td','');status.append(el('span',p.disabled?'Disabled':'Enabled',p.disabled?'pill disabled':'pill'));row.append(status);
   if(admin){
    const controls=el('td',''), edit=el('button','Edit'), toggle=el('button',p.disabled?'Enable':'Disable');
    edit.onclick=()=>editor(p);
    toggle.onclick=async()=>{
     if(!confirm(toggle.textContent+' access for '+p.name+' ('+p.username+')?'))return;
     try{await api(p.disabled?'enable':'disable',{username:p.username});await load('Account access updated.')}catch(e){notice(e.message)}
    };
    controls.append(edit,toggle);row.append(controls);
   }
  }else{
   row.append(el('td',p.counts[6]));
   for(const n of [...p.points,sum(p.points)]) row.append(el('td',p.counts[6]?signed(n):'—'));
  }
  $('rows').append(row);
 }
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
 call.context.close().catch(()=>{});
 if(call.request && token)api('stop',{request:call.request}).catch(()=>{});
 if(message)notice(message);
}
$('hangup').onclick=()=>endLive();
document.addEventListener('visibilitychange',()=>{if(document.hidden)endLive()});
window.addEventListener('pagehide',()=>endLive());
async function listen(person){
 if(live){notice('Stop the current request before choosing another employee.');return}
 const call={context:new AudioContext()};
 live=call;
 $('live').hidden=false;
 $('who').textContent=person.name+' · '+person.username;
 $('signal').textContent='Requesting consent…';
 try{
  await call.context.resume();
  if(call!==live)return;
  const result=await api('listen',{username:person.username});
  if(call!==live){await api('stop',result);return}
  call.request=result.request;
  pollAudio(call);
 }catch(e){if(call===live)endLive(e.message)}
}
async function pollAudio(call){
 call.watchdog=setTimeout(()=>{if(call===live)endLive('Live connection interrupted.')},3500);
 try{
  const data=await api('poll',{request:call.request});
  if(live!==call)return;
  clearTimeout(call.watchdog);
  if(data.ended){endLive('Request declined, expired or sharing ended.');return}
  $('signal').textContent=data.state;
  if(data.state!=='Work audio cleared' && call.source){
   call.source.stop();call.source=null;
  }
  if(data.audio){
   const bytes=Uint8Array.from(atob(data.audio),c=>c.charCodeAt(0));
   const pcm=new DataView(bytes.buffer);
   const buffer=call.context.createBuffer(1,bytes.length/2,16000);
   const samples=buffer.getChannelData(0);
   for(let i=0;i<samples.length;i++)samples[i]=pcm.getInt16(i*2,true)/32768;
   if(call.source)call.source.stop();
   const source=call.context.createBufferSource();
   source.buffer=buffer;
   source.connect(call.context.destination);
   source.start();
   call.source=source;
  }
  call.timer=setTimeout(()=>pollAudio(call),750);
 }catch(e){if(live===call)endLive(e.message)}
}
