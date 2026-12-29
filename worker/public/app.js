'use strict';
const $ = id => document.getElementById(id);
const nav = [...document.querySelectorAll('nav button')];
let token='', admin=false, page=0, report=null, serial=0, editing=false;
const labels=['Employee','Department','Session time','Reviews','Positive points','Issues','Technical savviness','Net points'];
const duration=m=>m<60?m+' min':Math.floor(m/60)+' h '+m%60+' min';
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
 presence=new Set();
 endLive();
 token='';admin=false;report=null;serial++;page=0;
 $('desk').hidden=true;$('entry').hidden=false;$('editor').close();
 for(const id of ['stats','rows','head','chart']) $(id).replaceChildren();
 for(const id of ['search','date','role','department']) $(id).value='';
 $('details').close();$('options').close();$('settings').hidden=true;
 $('signin').reset();$('person').reset();notice();
}
async function api(path,body={}){
 const current=token;
 const response=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:AbortSignal.timeout(path.startsWith('book')?60000:15000)});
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
 token=result.token;admin=result.access==='admin';$('access').textContent=admin?'Admin':result.department+' manager';$('settings').hidden=!admin;$('department').hidden=!admin;
 $('signin').reset();$('desk').hidden=false;$('entry').hidden=true;
 select(0);poll();await load();
});
$('logout').onclick=()=>{api('logout').catch(()=>{});clearSession()};
let presence=new Set();
function updatePresence(){
 for(const cell of document.querySelectorAll('#rows tr[data-employee]')){
  const id=cell.dataset.employee;
  const online=presence.has(id);
  const badge=cell.querySelector('.pill');
  badge.textContent=online?'Online':'Offline';
  badge.className=online?'pill':'pill disabled';
  const button=cell.querySelector('button.primary');
  button.disabled=!online || cell.dataset.disabled==='1';
  button.title=online?'':'Available when the employee starts a session';
 }
}
let polling=false;
async function poll(){
 if(!token||polling||document.hidden)return;
 polling=true;
 try{
  presence=new Set((await api('presence')).online);
  updatePresence();
 }catch{presence=new Set();updatePresence()}finally{polling=false}
}
setInterval(poll,5000);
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
setInterval(()=>{if(!document.hidden&&token&&!document.querySelector('dialog[open]'))load()},15000);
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
 $('foot').textContent=performance?'Scores update automatically from cleared work speech. AI can be wrong and nearby voices can affect scores, so open an employee and check before giving feedback.':'Net points include positive points, issue deductions and technical savviness. A dash means no reviews.';
 notice();render();
}
nav.forEach((n,i)=>n.onclick=()=>{select(i);load()});
$('role').onchange=$('department').onchange=render;$('search').oninput=render;
$('date').onchange=()=>{if($('date').checkValidity())load();else $('date').value=report?.days[6]||''};
function filtered(){
 const q=$('search').value.trim().toLowerCase();
 return report.people.filter(p=>(!$('department').value||p.department===$('department').value)&&(!$('role').value||p.role===$('role').value)&&(page!==0||(p.name+' '+p.username).toLowerCase().includes(q)));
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
 const columns=performance?['Employee','Department','Status','Live audio',...labels.slice(3),...(admin?['Actions']:[])]:[...labels,'Strengths','To improve'];
 // A heading and its values always share one side: words left, numbers and edit buttons right.
 const words=['Employee','Department','Status','Live audio','Strengths','To improve'];
 const side=name=>words.includes(name)?'words':'numbers';
 for(const name of columns)header.append(el('th',name,side(name)));
 $('head').append(header);
 for(const p of people){
  const row=el('tr',''), name=el('td','');
  const open=el('button',p.name,'link');open.onclick=()=>details(p);
  name.append(open,el('small',p.username));row.append(name,el('td',p.department===p.role?p.department:p.department+' · '+p.role));
  const values=()=>{for(const n of [...p.points,sum(p.points)]) row.append(el('td',p.counts[6]?signed(n):'—'))};
  if(performance){
   const status=el('td',''),audioCell=el('td','');
   const button=el('button','Listen','primary');
   button.disabled=true;
   button.setAttribute('aria-label','Listen to '+p.name);
   button.onclick=()=>listen(p);
   row.dataset.employee=p.username;row.dataset.disabled=String(p.disabled);
   status.append(el('span','Offline','pill disabled'));audioCell.append(button);
   row.append(status,audioCell,el('td',p.counts[6]));values();
   if(admin){
    const controls=el('td',''), edit=el('button','Edit');
    edit.onclick=()=>editor(p);
    controls.append(edit);row.append(controls);
   }
  }else{
   row.append(el('td',duration(p.minutes)),el('td',p.counts[6]));values();
   row.append(el('td',p.top.good.slice(0,2).join(', ')||'—','wrap'),el('td',p.top.improve.slice(0,2).join(', ')||'—','wrap'));
  }
  [...row.children].forEach((cell,i)=>cell.classList.add(side(columns[i])));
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
 const rows=[['Date','Employee ID',...labels.map(n=>n==='Session time'?'Session minutes':n)],...filtered().map(p=>[day,p.username,p.name,p.department,p.minutes,p.counts[6],...(p.counts[6]?[...p.points,sum(p.points)]:['','','',''])])];
 const quote=x=>{
  const value=typeof x==='string'&&/^\s*[=+@-]/.test(x)?"'"+x:String(x);
  return '"'+value.replaceAll('"','""')+'"';
 };
 const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n');
 const a=el('a','');a.download='Turnwise-'+day+'.csv';
 a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};


function eventCard(e,person){
 const card=el('div','','item'+(e.status==='removed'?' gone':''));
 const head=el('div','','row');
 head.append(el('strong',e.title),el('strong',signed(e.points)+(e.status==='removed'?' (removed)':''),e.points<0?'bad':'good'));
 card.append(head,el('small',e.time+' · '+e.group+(e.status==='questioned'?' · Questioned by the employee':e.status==='kept'?' · Checked':'')));
 if(e.citation){card.append(el('q',e.citation.principle),el('small',e.citation.book+' · '+e.citation.location))}
 if(e.points<0||e.status==='questioned'||e.status==='removed'){
  const row=el('div','','actions');
  for(const [status,name] of [['removed','Remove points'],['kept','Keep points']]){
   if(status===e.status||(status==='kept'&&!e.status))continue;
   const b=el('button',name);
   b.onclick=async()=>{b.disabled=true;try{await api('decide',{id:e.id,status});await details(person);load()}catch(x){b.textContent=x.message}};
   row.append(b);
  }
  card.append(row);
 }
 return card;
}
async function details(p){
 const box=$('personEvents');
 $('personName').textContent=p.name;$('personNote').textContent='Loading…';box.replaceChildren();
 if(!$('details').open)$('details').showModal();
 try{
  const d=await api('person',{username:p.username,day:$('date').value});
  $('personNote').textContent=fmt(d.day,{dateStyle:'long'})+' · '+duration(d.minutes)+' in session';
  box.replaceChildren(...d.events.map(e=>eventCard(e,p)));
  if(!d.events.length)box.append(el('p','No scored speech on this day.'));
 }catch(e){$('personNote').textContent=e.message}
}
$('closeDetails').onclick=()=>$('details').close();

let live=null;
const kinds={'Listening live':'live','Private audio':'private','Connection interrupted':'bad','Session ended':'bad'};
function signal(text){$('signal').textContent=text;$('signal').dataset.kind=kinds[text]||(/unavailable|limit|behind|Echo/.test(text)?'bad':'')}
function endLive(message=''){
 const call=live;live=null;
 $('live').hidden=true;
 if(!call)return;
 clearTimeout(call.retry);clearInterval(call.ping);
 call.socket?.close();call.player.close();
 if(message)notice(message);
}
$('hangup').onclick=()=>endLive();
window.addEventListener('pagehide',()=>endLive());
function listen(person){
 if(live){notice('Stop the current employee before choosing another.');return}
 notice();
 const call=live={person,player:new TurnwisePlayer(),tries:0};
 call.player.resume(); // Allowed because this runs inside the click.
 $('live').hidden=false;$('who').textContent=person.name+' · '+person.username;$('delay').textContent='';
 connect(call);
}
function connect(call){
 signal(call.tries?'Connection interrupted':'Connecting');
 const socket=call.socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/api/listen',['turnwise','token.'+token,'employee.'+call.person.username]);
 socket.binaryType='arraybuffer';
 socket.onopen=()=>{call.tries=0;call.ping=setInterval(()=>socket.readyState===1&&socket.send('ping'),15000)};
 socket.onmessage=({data})=>{
  if(live!==call||socket!==call.socket)return;
  if(data instanceof ArrayBuffer){call.wait=call.player.play(data);return}
  if(data==='pong')return;
  const m=JSON.parse(data);
  if(m.type==='cut')call.player.cut();
  if(m.type==='timing')$('delay').textContent='About '+(m.speech+m.screening+(call.wait||0)).toFixed(1)+' s behind live';
  if(m.type==='state'){if(m.state==='Session ended')return endLive('Session ended.');signal(m.state)}
 };
 socket.onclose=event=>{
  clearInterval(call.ping);
  if(live!==call||socket!==call.socket)return;
  if(event.code===4001)return endLive('Signed out. Sign in again to listen.');
  if(event.code===4003)return endLive('You are now listening in another window.');
  if(++call.tries>4)return endLive('Connection interrupted. The employee may be offline.');
  signal('Connection interrupted');
  call.retry=setTimeout(()=>connect(call),1000*call.tries);
 };
}
