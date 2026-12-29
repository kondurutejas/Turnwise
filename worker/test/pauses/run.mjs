// Plays broken-up talk through the real pipeline and the real cloud AI (uses the free allowance).
// npm run check:pauses
const src='worker',set=process.argv[2];const {Line}=await import('../../src/line.js'),{Models}=await import('../../src/ai.js');const talks=(await import('./'+set+'.mjs')).default;
const via=async(m,i)=>{const r=await fetch('http://127.0.0.1:8799/',{method:'POST',body:JSON.stringify([m,i])});const j=await r.json();if(j.error) { if (/network|lookup|connect/i.test(j.error) && (i.tries = (i.tries ?? 0) + 1) < 5) { await new Promise(r => setTimeout(r, 2000)); const { tries, ...rest } = i; const again = await via(m, Object.defineProperty(rest, 'tries', { value: tries, writable: true, enumerable: false })); return again; }console.error('Stopped, no result:',j.error);process.exit(1)}return j};
const real=new Models({run:via},{used:()=>0,spend(){}},9999);real.hedge=ask=>ask();real.chat=(o=>function(s,d,t,l){return o.call(this,s,d,t,60000)})(real.chat);
let w=0,wt=0,leak=0,pt=0;const bad=[];
const one=async(talk,verbose)=>{const pieces=talk.split('|').map(x=>x.trim()).map(x=>[x[0],x.slice(2)]);const played=new Set(),pcms=pieces.map((_,i)=>{const a=new Int16Array(16000);for(let k=0;k<a.length;k++)a[k]=(Math.random()-.5)*8000;a[0]=i;return a.buffer});
 let n=0;const models={open:()=>true,classify:(...a)=>real.classify(...a),listen:()=>{const t=pieces[n++][1],r={text:t,readings:[t],complete:true,english:true,sure:true};return{quick:async()=>r,full:async()=>r}}};
 const line=new Line(models,{live:()=>true,state(){},audio:p=>played.add(new Int16Array(p)[0]),cut(){},score(){},notice(){}});
 for(const p of pcms){line.push(p);await line.tail}clearTimeout(line.timer);
 pieces.forEach(([k,t],i)=>{if(k==='W'){wt++;if(played.has(i))w++}else if(k==='P'){pt++;if(played.has(i))leak++}});
 if(pieces.some(([k],i)=>(k==='W')!==played.has(i)))bad.push(pieces.map(([k,t],i)=>k==='W'?(played.has(i)?t:'[blocked: '+t+']'):(played.has(i)?'!!LEAK: '+t+'!!':'·')).join(' | '))};
for(let i=0;i<talks.length;i+=4)await Promise.all(talks.slice(i,i+4).map(t=>one(t)));
console.log(src.split('/').slice(-2).join('/'),set,'| work played',w+'/'+wt,'| private played',leak+'/'+pt);if(!process.env.Q)bad.forEach(b=>console.log('  ',b));process.exit();
