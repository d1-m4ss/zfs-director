// Services paused or starting: what Overview and Jobs say, and what "Start now" does.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {installDialogs} from './helpers/dialogs.mjs';

const settle=async()=>{for(let n=0;n<150;n++)await Promise.resolve();};
const CRON='The system cron table has an entry that no plugin has saved. Director left it unchanged.';
const service=(state,extra={})=>({paused:!['running','starting'].includes(state),state,code:null,reason:null,since:null,schedules:5,...extra});
const failed=(extra={})=>service('failed',{code:'external_cron',reason:CRON,...extra});
const PAUSED='ZFS Director is paused. 5 scheduled snapshot policies and replications are not running.';
const STARTING='ZFS Director is starting after a reboot. Scheduled jobs run again in a few minutes.';
const HEALTHY='All 1 pool is healthy';

async function setup({services,worker=false,query='?section=overview',collapsible=false}={}){
 const dom=new JSDOM('<main id="root"></main>',{url:'http://fixture.local/'+query,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,root=w.document.querySelector('main');
 const timers=new Map(),calls=[];let sequence=0;
 w.setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;};w.clearTimeout=id=>timers.delete(id);
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.scrollTo=()=>{};w.ResizeObserver=class{observe(){}disconnect(){}};
 w.zfsmFormatDateTime=String;installDialogs(w);
 for(const name of ['ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview','ZFSMWorkspace'])w.eval(readFileSync('src/frontend/'+name+'.js','utf8'));
 const state={services,worker,resume:null,hold:null};
 const request=async fields=>{
  calls.push(structuredClone(fields));
  if(fields.cmd==='conversionjobs'){const answer={jobs:[],worker_running:state.worker,counts:{active:0,needs_attention:0},...(state.services?{services:structuredClone(state.services)}:{})};const hold=state.hold;state.hold=null;if(hold)await hold;return answer;}
  if(fields.cmd==='resumeservices')return state.resume();
  if(fields.cmd==='inventory')return {op:'getAll',...(fields.stored?{stored:true,now:100}:{}),data:{pools:{tank:{Health:'ONLINE',Size:1000,Used:100,Guid:'1',Media:'hdd',CheckedAt:100}},datasets:{tank:{name:'tank',type:'filesystem',child:{},directories:[],snapshots:[]}},devices:{tank:''},errors:{}}};
  if(fields.cmd==='pooldiagnostics')return {pool:'tank',health:'ONLINE',severity:'ok',stale:false,reasons:[],command_errors:[],status:{text:'ok',state:'ONLINE',rows:[{name:'tank',state:'ONLINE',read:'0',write:'0',cksum:'0'}]},information:{text:'ok',columns:['NAME','SIZE','ALLOC','FREE','CKPOINT','EXPANDSZ','FRAG','CAP','DEDUP','HEALTH','ALTROOT'],rows:[{name:'tank',health:'ONLINE'}]}};
  throw Error('Unexpected '+fields.cmd);
 };
 const app=w.zfsmCreateWorkspace({root,collapsible,config:{refresh_hdd:0,refresh_ssd:0},request});
 await settle();
 const click=async selector=>{const item=root.querySelector(selector);assert.ok(item,selector);item.click();await settle();};
 return {w,root,app,calls,state,timers,click,
  async poll(){const found=[...timers].find(([,t])=>t.ms===2500);assert.ok(found,'a poll is armed');timers.delete(found[0]);found[1].fn();await settle();},
  metric:()=>[...root.querySelectorAll('.zfsm-dashboard-metric')].find(m=>m.querySelector('span').textContent==='Background tasks').querySelector('strong').textContent,
  box:()=>root.querySelector('.zfsm-dashboard-summary'),
  first:()=>root.querySelector('.zfsm-summary-item'),
  notice:()=>root.querySelector('.zfsm-section .zfsm-notice'),
  button:()=>root.querySelector('[data-service-action]'),
  spoken:()=>root.querySelector('[data-service-announcer]').textContent,
  resumes:()=>calls.filter(c=>c.cmd==='resumeservices').length,
  reads:()=>calls.filter(c=>c.cmd==='inventory'||c.cmd==='inventorysnapshots').length,
  close(){app.stop();w.close();}};
}
const lines=item=>[...item.querySelector('div').children].map(n=>n.textContent);

test('Overview says that a failed start paused Director and offers Start now',async()=>{
 const x=await setup({services:failed()});try{
  assert.equal(x.metric(),'Paused');assert.equal(x.box().dataset.state,'attention');
  assert.equal(x.first().dataset.severity,'warning');assert.equal(x.first().querySelector('.zfsm-health-icon').textContent,'⚠');
  assert.deepEqual(lines(x.first()),[PAUSED,'Reason: the system cron table has an entry that no plugin has saved. Director left it unchanged.']);
  assert.equal(x.button().textContent,'Start now');
  assert.match(x.box().textContent,new RegExp(HEALTHY+'\\.'));assert.doesNotMatch(x.box().textContent,/no job needs attention/);
 }finally{x.close();}
});

for(const [schedules,text]of [[1,'1 scheduled snapshot policy or replication is not running.'],[0,'Background tasks are not running.'],[null,'Background tasks are not running.']])test('the pause sentence with '+schedules+' schedules',async()=>{
 const x=await setup({services:failed({schedules})});try{assert.equal(lines(x.first())[0],'ZFS Director is paused. '+text);}finally{x.close();}
});

test('a reason keeps its first letter unless it starts with an article, and may be absent',async()=>{
 const x=await setup({services:failed({reason:'ZFS is busy.'})});try{
  assert.equal(lines(x.first())[1],'Reason: ZFS is busy.');
  x.state.services=failed({reason:null});await x.poll();assert.deepEqual(lines(x.first()),[PAUSED]);
 }finally{x.close();}
});

test('recovery leads to Jobs, maintenance offers nothing, starting is only information',async()=>{
 const x=await setup({services:service('recovery',{code:'recovery',reason:'The server restarted while a replication was running. Check that job first.'})});try{
  assert.equal(x.metric(),'Paused');assert.equal(x.button().textContent,'Open Jobs');
  x.state.services=service('maintenance');await x.poll();assert.equal(x.metric(),'Paused');assert.equal(x.button(),null);assert.equal(x.box().dataset.state,'attention');
  x.state.services=service('starting');await x.poll();
  assert.equal(x.metric(),'Starting');assert.equal(x.box().dataset.state,'ok');assert.equal(x.button(),null);
  assert.equal(x.first().dataset.severity,'info');assert.deepEqual(lines(x.first()),[STARTING]);
  assert.doesNotMatch(x.box().textContent,/no job needs attention/);assert.match(x.box().textContent,new RegExp(HEALTHY));
  x.state.services=service('recovery');await x.poll();x.button().click();await settle();
  assert.equal(x.app.getState().section,'jobs');assert.equal(x.resumes(),0);
 }finally{x.close();}
});

test('without services, or with running ones, Overview and Jobs are as before',async()=>{
 for(const services of [undefined,service('running')]){
  const x=await setup({services});try{
   assert.equal(x.metric(),'Stopped');assert.match(x.box().textContent,new RegExp(HEALTHY+' and no job needs attention\\.'));assert.equal(x.button(),null);assert.equal(x.box().dataset.state,'ok');
   await x.click('[data-section=jobs]');assert.equal(x.notice().textContent,'Stopped. Queued tasks wait for the background worker.');
   x.state.worker=true;await x.poll();assert.equal(x.notice().textContent,'Ready · No active jobs.');
  }finally{x.close();}
 }
});

test('the Jobs notice says why tasks wait',async()=>{
 const x=await setup({services:failed(),query:'?section=jobs'});try{
  assert.equal(x.notice().querySelector('strong').textContent,PAUSED);
  assert.equal(x.notice().querySelector('span').textContent,'Reason: the system cron table has an entry that no plugin has saved. Director left it unchanged. Queued tasks wait too.');
  assert.equal(x.button().textContent,'Start now');
  x.state.services=service('recovery');await x.poll();assert.equal(x.button().textContent,'Start now');assert.equal(x.notice().querySelector('span').textContent,'Queued tasks wait too.');
  x.state.services=service('maintenance');await x.poll();assert.equal(x.button(),null);assert.equal(x.notice().querySelector('strong').textContent,PAUSED);
  x.state.services=service('starting');await x.poll();assert.equal(x.notice().textContent,STARTING);assert.equal(x.button(),null);
 }finally{x.close();}
});

for(const query of ['?section=overview','?section=jobs'])test('Start now works once, keeps focus and shows the fresh state: '+query,async()=>{
 const x=await setup({services:failed(),query});try{
  let release;x.state.resume=()=>new Promise(resolve=>release=resolve);
  const reads=x.reads();x.button().focus();x.button().click();await settle();
  const busy=()=>{assert.equal(x.button().textContent,'Starting…');assert.equal(x.button().getAttribute('aria-disabled'),'true');assert.equal(x.w.document.activeElement,x.button(),'focus stays');};
  busy();x.button().click();await settle();assert.equal(x.resumes(),1);
  await x.poll();busy();
  // A poll that began before the start finished must not end the busy state with old news.
  let old;x.state.hold=new Promise(resolve=>old=resolve);await x.poll();
  x.state.services=service('running');x.state.worker=true;release({succeeded:{services:'Started'},failed:{},services:x.state.services});await settle();
  busy();old();await settle();
  assert.equal(x.button(),null);assert.notEqual(x.w.document.activeElement,x.w.document.body,'focus is not lost');
  if(query.endsWith('jobs'))assert.equal(x.notice().textContent,'Ready · No active jobs.');else{assert.equal(x.metric(),'Ready · No active jobs');assert.match(x.box().textContent,/and no job needs attention/);}
  assert.equal(x.reads(),reads,'no inventory read');assert.deepEqual(x.calls.filter(c=>c.cmd==='resumeservices'),[{cmd:'resumeservices'}]);
 }finally{x.close();}
});

test('a failed start shows the new reason in both places and announces it',async()=>{
 const x=await setup({services:failed()});try{
  const reason='Another operation is running.';
  x.state.resume=()=>{x.state.services=failed({code:'busy',reason});return {succeeded:{},failed:{services:reason},services:x.state.services};};
  const reads=x.reads();x.button().focus();x.button().click();await settle();
  assert.deepEqual(lines(x.first()),[PAUSED,'Reason: another operation is running.','Start failed.']);
  assert.equal(x.spoken(),'Start failed. Reason: another operation is running.');
  assert.equal(x.button().textContent,'Start now');assert.equal(x.button().getAttribute('aria-disabled'),null);assert.equal(x.w.document.activeElement,x.button());
  await x.poll();assert.equal(lines(x.first()).at(-1),'Start failed.');assert.equal(x.w.document.activeElement,x.button());
  await x.click('[data-section=jobs]');assert.match(x.notice().textContent,/another operation is running\. Queued tasks wait too\.Start failed\./);
  x.state.services=service('running');await x.poll();
  x.state.services=failed();await x.poll();assert.doesNotMatch(x.notice().textContent,/Start failed/,'an old failure is not repeated');
  assert.equal(x.reads(),reads);
 }finally{x.close();}
});

test('a start request that gets no answer says so and can be repeated',async()=>{
 const x=await setup({services:failed()});try{
  x.state.resume=()=>{throw Error('Request timed out.');};x.button().click();await settle();
  assert.equal(lines(x.first()).at(-1),'Start failed. Request timed out.');assert.match(x.spoken(),/^Start failed\. Request timed out\./);
  x.button().click();await settle();assert.equal(x.resumes(),2);
 }finally{x.close();}
});

test('polling notices a pause and its end, also after collapsing',async()=>{
 const x=await setup({services:service('running'),worker:true,collapsible:true});try{
  assert.equal(x.metric(),'Ready · No active jobs');
  x.state.services=failed();await x.poll();assert.equal(x.metric(),'Paused');assert.equal(lines(x.first())[0],PAUSED);
  x.state.services=service('running');await x.poll();assert.equal(x.metric(),'Ready · No active jobs');assert.equal(x.button(),null);
  await x.click('[data-collapse-toggle]');assert.equal([...x.timers.values()].filter(t=>t.ms===2500).length,0);
  x.state.services=failed();await x.click('[data-collapse-toggle]');assert.equal(x.metric(),'Paused');
  assert.equal(x.calls.filter(c=>c.cmd==='inventory'&&!c.stored).length,0,'no hard disk read');
 }finally{x.close();}
});
