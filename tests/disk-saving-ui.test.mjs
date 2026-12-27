// Disk saving mode in the workspace: what the page asks the server for, and what it lets the user change.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {installDialogs} from './helpers/dialogs.mjs';

const settle=async()=>{for(let n=0;n<120;n++)await Promise.resolve();};
const NOW=1798000000;
const tree=(pool,guid)=>({name:pool,type:'filesystem',guid,mountpoint:'/mnt/'+pool,used:'100',available:'900',encryption:'off',keystatus:'none',directories:[],snapshots:[{name:pool+'@one',guid:guid+'9',creation:'1'}],child:{[pool+'/data']:{name:pool+'/data',type:'filesystem',guid:guid+'1',mountpoint:'/mnt/'+pool+'/data',used:'10',available:'900',encryption:'off',keystatus:'none',directories:[],snapshots:[],child:{}}}});
const stored={cmd:'inventory',stored:'1'};
const RETAINED='/mnt/vault/.zfsm-restore-20261226-120000-abcdefabcdef';

async function setup({hdd=0,ssd=30,ages={tank:5000,vault:7200},query='?pool=vault',jobs=[],media={tank:'ssd',vault:'hdd'},hidden=false,answers={},protection=false,collapsible=false,failStored=false,failLive=false,retained=false}={}){
 const dom=new JSDOM('<main id="root"></main>',{url:'http://fixture.local/'+query,runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,root=w.document.querySelector('main');
 if(hidden)Object.defineProperty(w.document,'hidden',{configurable:true,get:()=>true});
 const timers=new Map(),calls=[];let sequence=0;
 w.setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;};w.clearTimeout=id=>timers.delete(id);
 const intervals=new Map();w.setInterval=(fn,ms)=>{intervals.set(++sequence,{fn,ms});return sequence;};w.clearInterval=id=>intervals.delete(id);
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.scrollTo=()=>{};w.ResizeObserver=class{observe(){}disconnect(){}};
 w.zfsmFormatDateTime=()=>'26-12-2026 20:06';w.zfsmFormatTime=()=>'20:06';installDialogs(w);
 for(const name of ['ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview',...(protection?['ZFSMProtection']:[]),'ZFSMWorkspace'])w.eval(readFileSync('src/frontend/'+name+'.js','utf8'));
 const state={ages:{...ages},fail:false,failStored,hold:null,guids:{tank:'2',vault:'3'}};
 const answer=(names,isStored)=>{
  const data={pools:{},datasets:{},devices:{},errors:{}};
  for(const name of names){
   const age=isStored?state.ages[name]:0,known=age!==null&&age!==undefined;
   data.pools[name]={Health:state.health?.[name]||'ONLINE',Size:1000,Used:100,Media:media[name],MountPoint:known?'/mnt/'+name:'',Snapshots:known?1:null,CheckedAt:known?NOW-age:null};
   data.datasets[name]=known?tree(name,state.guids[name]):{};data.pools[name].Guid=state.guids[name];
   if(!isStored&&state.broken?.[name]){data.errors[name]=state.broken[name]+' ';data.datasets[name]={name,type:'filesystem',mountpoint:'none',child:{},directories:[],snapshots:[],total_snapshots:0,_error:state.broken[name]};Object.assign(data.pools[name],{MountPoint:'none',Snapshots:0,CheckedAt:null});}
   if(!isStored&&state.noSnapshots?.[name]){data.errors[name]=state.noSnapshots[name]+' ';data.datasets[name]={...data.datasets[name],snapshots:[],total_snapshots:0,_snapshot_error:state.noSnapshots[name]};Object.assign(data.pools[name],{Snapshots:0,CheckedAt:null});}
   if(known&&retained&&name==='vault')data.datasets[name].directories=[RETAINED];data.devices[name]=name+'-disk';
  }
  return data;
 };
 const request=async fields=>{
  calls.push(structuredClone(fields));
  if(fields.cmd==='inventory'){
   if(state.fail||state.failStored&&fields.stored||failLive&&!fields.stored)throw Error('simulated timeout');
   if(state.hold&&!fields.stored)await state.hold;
   const all=Object.keys(state.ages),names=fields.pools?fields.pools.filter(name=>all.includes(name)):all;
   if(fields.stored)return {op:'getAll',stored:true,now:NOW,data:answer(all,true)};
   for(const name of names)state.ages[name]=0;
   const data=answer(names,false);if(state.part)for(const name of names){if(data.datasets[name].snapshots)data.datasets[name].snapshots=[];data.pools[name].Snapshots=null;}
   return {op:state.part?'getDatasets':'getAll',now:NOW,data,...(fields.pools?{imported:Object.fromEntries(all.map(name=>[name,{Health:'ONLINE',Size:1000,Used:100,Guid:state.guids[name]}]))}:{})};
  }
  if(fields.cmd==='inventorysnapshots'&&state.part){await state.part(fields.pool);return {op:'getAll',now:NOW,data:answer([fields.pool],false)};}
  if(fields.cmd==='pooldiagnostics')throw Error('unavailable');
  if(fields.cmd==='conversionjobs'&&state.jobsHold)await state.jobsHold;
  if(fields.cmd==='conversionjobs')return {jobs:structuredClone(jobs),worker_running:true,counts:{active:jobs.filter(j=>['queued','running'].includes(j.state)).length}};
  if(fields.cmd==='getdatasetproperties'){const pool=fields.zdataset.split('/')[0];return {...tree(pool,state.guids[pool]),_sources:{}};}
  if(answers[fields.cmd])return answers[fields.cmd](fields);
  throw Error('Unexpected '+fields.cmd);
 };
 const app=w.zfsmCreateWorkspace({root,collapsible,config:{refresh_hdd:hdd,refresh_ssd:ssd,destructive_mode:1},request});
 await settle();
 const click=async selector=>{const item=root.querySelector(selector);assert.ok(item,selector);item.click();await settle();};
 const byText=label=>[...root.querySelectorAll('button')].find(b=>b.textContent===label);
 const inventory=()=>calls.filter(c=>c.cmd==='inventory');
 // Requests that would read the disks of the named pool.
 const reads=pool=>calls.filter(c=>(c.cmd==='inventory'&&!c.stored&&(!c.pools||c.pools.includes(pool)))||(c.cmd==='inventorysnapshots'&&c.pool===pool)||(c.zdataset||c.snapshot||c.directory||'').includes(pool));
 return {w,root,app,calls,state,timers,intervals,click,byText,inventory,reads,jobs,
  status:()=>root.querySelector('.zfsm-refresh-status').textContent,
  notice:()=>root.querySelector('.zfsm-stored-notice'),
  async later(ms){const now=w.Date.now;w.Date.now=()=>now()+ms;},
  async visibility(value){Object.defineProperty(w.document,'hidden',{configurable:true,get:()=>value});w.document.dispatchEvent(new w.Event('visibilitychange'));await settle();},
  async fire(){for(const [id,timer] of [...timers]){timers.delete(id);timer.fn();}await settle();},
  close(){app.stop();w.close();}};
}
const mutations=['Take snapshot','Rename dataset','Edit dataset','Destroy dataset'];
const disabled=(x,label)=>[...x.root.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label)?.disabled;

test('opening and navigating a stored hard disk pool sends no request that reads its disks',async()=>{
 const x=await setup();try{
  assert.deepEqual(x.inventory(),[stored,{cmd:'inventory',pools:['tank']}]);
  await x.click('[data-node="vault/data"]');
  for(const tab of ['properties','snapshots','files','actions','overview'])await x.click('[data-tab='+tab+']');
  await x.click('[data-pool=tank]');await x.click('[data-pool=vault]');
  for(const section of ['overview','jobs','settings','datasets'])await x.click('[data-section='+section+']');
  for(let n=0;n<3;n++){x.state.ages.tank=0;await x.fire();}
  assert.deepEqual(x.reads('vault'),[]);
  assert.equal(x.w.localStorage.getItem('zfsm-workspace-inventory-v1'),null,'the server result replaces the browser cache');
 }finally{x.close();}
});

test('a stored pool shows its data with the age, blocks changes and offers Refresh pool',async()=>{
 const x=await setup();try{
  assert.equal(x.status(),'Last checked 2 h ago · 20:06');
  assert.match(x.notice().textContent,/^Showing the last check\. Refresh this pool before making changes\./);
  assert.ok(x.root.querySelector('[data-node="vault/data"]'),'stored datasets are listed');
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
  assert.equal(x.byText('Take snapshot').disabled,true);
  assert.doesNotMatch(x.root.textContent,/Stale data|Cached inventory is stale/);
  await x.click('[data-tab=snapshots]');
  assert.equal(x.root.querySelectorAll('.zfsm-snapshot-table tbody tr').length,1,'stored snapshots are listed');
  assert.doesNotMatch(x.root.textContent,/Loading snapshots|Unable to load snapshots/);
  await x.click('[data-node="vault/data"]');await x.click('[data-tab=actions]');
  for(const label of mutations)assert.equal(disabled(x,label),true,label);
  x.byText('Refresh pool').click();await settle();
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['vault']});
  for(const label of mutations)assert.equal(disabled(x,label),false,label);
  assert.equal(x.status(),'Updated 20:06');assert.equal(x.notice(),null);
 }finally{x.close();}
});

test('freshness is per pool: a stored hard disk pool does not block a fresh solid state pool',async()=>{
 const x=await setup();try{
  await x.click('[data-pool=tank]');
  assert.equal(x.status(),'Updated 20:06');assert.equal(x.notice(),null);
  assert.equal(x.root.querySelector('[data-section=create]').disabled,false);
  await x.click('[data-tab=actions]');
  for(const label of ['Take snapshot','Edit dataset'])assert.equal(disabled(x,label),false,label);
 }finally{x.close();}
});

test('opening reads a solid state pool with an interval at once, not after the interval',async()=>{
 const x=await setup({ages:{tank:10,vault:7200},query:'?pool=tank'});try{
  assert.deepEqual(x.inventory(),[stored,{cmd:'inventory',pools:['tank']}]);
  assert.equal(x.notice(),null);assert.equal(x.root.querySelector('[data-section=create]').disabled,false);
  assert.equal([...x.timers.values()].filter(t=>t.ms===30000).length,1);
 }finally{x.close();}
});

test('opening reads an automatically refreshed hard disk pool only when the result is older than the interval',async()=>{
 const x=await setup({hdd:300,ssd:0,ages:{tank:10,vault:60}});try{
  assert.deepEqual(x.inventory(),[stored]);
  assert.match(x.notice().textContent,/^Showing the last check\./);assert.ok(x.byText('Refresh pool'));
 }finally{x.close();}
 const old=await setup({hdd:300,ssd:0,ages:{tank:10,vault:400}});try{
  assert.deepEqual(old.inventory(),[stored,{cmd:'inventory',pools:['vault']}]);
 }finally{old.close();}
});

test('a tab opened hidden reads what is due when it is first shown',async()=>{
 const x=await setup({hidden:true,ages:{tank:10,vault:7200}});try{
  assert.deepEqual(x.inventory(),[stored]);
  await x.visibility(false);assert.deepEqual(x.inventory(),[stored,{cmd:'inventory',pools:['tank']}]);
  await x.visibility(true);await x.visibility(false);assert.equal(x.inventory().length,2,'only the first time');
 }finally{x.close();}
});

test('a pool that was never checked explains itself and reads only on Check now',async()=>{
 const x=await setup({ages:{tank:5000,vault:null}});try{
  const detail=x.root.querySelector('.zfsm-unchecked');
  assert.ok(detail);
  assert.equal(detail.querySelector('strong').textContent,'This pool has not been checked since the server started');
  assert.equal(detail.querySelector('small').textContent,'Pool health and capacity above are current. Datasets and snapshots are read only when you ask, because that can wake sleeping disks.');
  assert.match(x.root.querySelector('.zfsm-browser').textContent,/No datasets read yet/);
  assert.equal(x.status(),'Not checked yet');
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
  assert.equal(x.notice(),null);
  await x.click('[data-section=overview]');
  assert.match(x.root.querySelector('.zfsm-dashboard-metrics').textContent,/Datasets2.*vault not checked yet/);
  await x.click('[data-section=datasets]');
  assert.deepEqual(x.reads('vault'),[]);
  x.byText('Check now').click();await settle();
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['vault']});
  assert.ok(x.root.querySelector('[data-node="vault/data"]'));assert.equal(x.root.querySelector('.zfsm-unchecked'),null);
 }finally{x.close();}
});

test('an SSD pool that was never checked is not described as sleeping',async()=>{
 const x=await setup({ssd:0,ages:{tank:null,vault:10},query:'?pool=tank'});try{
  assert.equal(x.root.querySelector('.zfsm-unchecked small').textContent,'Pool health and capacity above are current. Datasets and snapshots are read only when you ask.');
 }finally{x.close();}
});

test('an unchecked pool with automatic refresh is not described as read only on request',async()=>{
 const x=await setup({hdd:300,ages:{tank:10,vault:null},failLive:true});try{
  assert.equal(x.root.querySelector('.zfsm-unchecked small')?.textContent,'Pool health and capacity above are current.');
 }finally{x.close();}
});

test('a live read of a hard disk pool stops counting when the browser clock went back',async()=>{
 const x=await setup();try{
  x.byText('Refresh pool').click();await settle();
  assert.match(x.status(),/^Updated/);const reads=x.reads('vault').length;
  await x.later(-3600000);await x.fire();
  assert.doesNotMatch(x.status(),/^Updated/);assert.equal(x.reads('vault').length,reads,'expiry reads no disk');
 }finally{x.close();}
});

test('each media group has its own timer and nothing is read while the page is hidden',async()=>{
 const x=await setup({hdd:300,ssd:30,ages:{tank:10,vault:60}});try{
  assert.deepEqual(x.inventory(),[stored,{cmd:'inventory',pools:['tank']}]);
  assert.deepEqual([...x.timers.values()].map(t=>t.ms).filter(ms=>ms>5000).sort((a,b)=>a-b),[30000,240000]);
  Object.defineProperty(x.w.document,'hidden',{configurable:true,get:()=>true});
  await x.fire();assert.equal(x.inventory().length,2);
  Object.defineProperty(x.w.document,'hidden',{configurable:true,get:()=>false});
  const hidden=[...x.timers].find(([,t])=>t.ms===30000);assert.ok(hidden,'the SSD group waits a full interval again');
  x.timers.delete(hidden[0]);const now=x.w.Date.now;x.w.Date.now=()=>now()+30000;hidden[1].fn();await settle();
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['tank']});
 }finally{x.close();}
});

test('Refresh reads the selected pool in Datasets and every pool in Overview',async()=>{
 const x=await setup({ssd:0});try{
  assert.deepEqual(x.inventory(),[stored]);
  await x.click('[aria-label=Refresh]');assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['vault']});
  await x.click('[data-section=overview]');await x.click('[aria-label=Refresh]');
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory'});
 }finally{x.close();}
});

test('a failed refresh blocks only the pool it was for',async()=>{
 const x=await setup();try{
  x.state.fail=true;x.byText('Refresh pool').click();await settle();
  assert.match(x.status(),/^Stale data — last successful refresh .*simulated timeout/);
  await x.click('[data-pool=tank]');
  assert.equal(x.root.querySelector('[data-section=create]').disabled,false);
 }finally{x.close();}
});

test('after a confirmed change only the changed pool is read again',async()=>{
 const x=await setup({query:'?pool=tank',answers:{snapshotdataset:()=>({succeeded:{'tank@x':'Created'},failed:{}})}});try{
  await x.click('[data-tab=actions]');
  [...x.root.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Take snapshot').click();await settle();
  const form=x.root.querySelector('.zfsm-form');form.dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  form.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='snapshotdataset'));
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['tank']});
  assert.deepEqual(x.reads('vault'),[]);
 }finally{x.close();}
});

for(const [name,job,pools] of [
 ['a restore from one pool into another',{type:'restore',source:'vault@one',destination:'/mnt/tank/data'},['tank','vault']],
 ['a started replication',{type:'replication',trigger:'manual',source:'vault/data',target:'tank/backup'},['tank','vault']],
 ['a replication to a remote server',{type:'replication',trigger:'manual',source:'vault/data',target:'tank/backup',definition:{mode:'remote'}},['vault']],
 // A scheduled run is not the user's action: the sleeping pool is only marked as not current.
 ['a scheduled replication',{type:'replication',trigger:'schedule',source:'vault/data',target:'tank/backup'},['tank']],
])test('a finished job reads only its pools: '+name,async()=>{
 const x=await setup({jobs:[{id:'20261226-120000-000000000001',state:'running',actions:{},...job}]});try{
  x.byText('Refresh pool').click();await settle();
  const before=x.inventory().length;x.jobs[0].state='completed';
  const poll=[...x.timers].find(([,t])=>t.ms===2500);x.timers.delete(poll[0]);poll[1].fn();await settle();
  assert.deepEqual(x.inventory().slice(before).map(c=>[...c.pools].sort()),[pools]);
  assert.equal(x.notice()===null,pools.includes('vault'),'a pool that was not read again is no longer current');
 }finally{x.close();}
});

test('a timer refresh of another pool does not read the selected sleeping pool again',async()=>{
 const x=await setup();try{
  x.byText('Refresh pool').click();await settle();
  const count=()=>x.calls.filter(c=>c.cmd==='getdatasetproperties'&&c.zdataset.startsWith('vault')).length;
  assert.equal(count(),1,'the user asked for this pool');
  x.state.ages.tank=0;const now=x.w.Date.now;x.w.Date.now=()=>now()+31000;await x.fire();
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['tank']});
  await x.click('[data-pool=tank]');await x.click('[data-pool=vault]');
  assert.equal(count(),1);
 }finally{x.close();}
});

test('General settings have one interval per disk type and say what the hard disk one does',async()=>{
 const x=await setup({query:'?section=settings'});try{
  const general=x.root.querySelector('.zfsm-general-settings');general.open=true;general.dispatchEvent(new x.w.Event('toggle'));await settle();
  const hdd=x.root.querySelector('[name=refresh_hdd]'),ssd=x.root.querySelector('[name=refresh_ssd]'),field=control=>control.closest('.zfsm-field');
  assert.equal(field(hdd).querySelector('span').textContent,'Refresh interval: HDD');assert.equal(field(ssd).querySelector('span').textContent,'Refresh interval: SSD / NVMe');
  assert.deepEqual([hdd.value,ssd.value],['0','30']);
  assert.equal(field(hdd).querySelector('small').textContent,'Hard disk pools are read only when you press Refresh, so sleeping disks are not woken.');
  assert.equal(field(ssd).querySelector('small').textContent,'Works while the page is open.');
  hdd.value='300';hdd.dispatchEvent(new x.w.Event('change',{bubbles:true}));
  assert.equal(field(hdd).querySelector('small').textContent,'Regular checks can keep hard disks spinning.');
  assert.equal(x.root.querySelector('[name=refresh_interval]'),null);
 }finally{x.close();}
});

test('the policy screens name only the pools already read, and everything on Refresh',async()=>{
 const x=await setup({protection:true,query:'?section=protection',answers:{
  protectiondetect:()=>({installed:true,enabled:true,compatible:true,visible:true,state:'healthy',issues:[],sanoid:{},syncoid:{},configuration_status:{}}),
  protectiondata:()=>({datasets:[],policies:[],replications:[],jobs:[],unchecked:['vault']})}});try{
  const asked=()=>x.calls.filter(c=>c.cmd==='protectiondata');
  assert.ok(asked().length);for(const call of asked())assert.equal(call.stored,'1');
  await x.click('[data-section=datasets]');await x.click('[data-section=protection]');
  assert.deepEqual(asked().at(-1),{cmd:'protectiondata',stored:'1',pools:['tank']});
  assert.deepEqual(x.reads('vault'),[]);
  // Refresh on this screen reads the sleeping pool for the page and the server, so it stays read.
  x.root.querySelector('[aria-label=Refresh]').click();assert.equal(label(x),'Refreshing…');await settle();assert.equal(label(x),null);assert.equal(phase(x),'none');
  assert.deepEqual(asked().at(-1),{cmd:'protectiondata'});
  assert.deepEqual(x.reads('vault'),[{cmd:'inventory',pools:['vault']}]);
  await x.click('[data-section=datasets]');await x.click('[data-section=protection]');
  assert.deepEqual(asked().at(-1),{cmd:'protectiondata',stored:'1',pools:['tank','vault']});
 }finally{x.close();}
});

test('reading one pool again keeps the order of the pools',async()=>{
 const x=await setup();try{
  const order=()=>[...x.root.querySelectorAll('.zfsm-pool-button')].map(b=>b.dataset.pool);
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['tank']});
  assert.deepEqual(order(),['tank','vault']);
 }finally{x.close();}
});

test('collapsing during a read leaves the pool not read, not reading for ever',async()=>{
 const x=await setup({query:'',collapsible:true});try{
  await x.click('[data-pool=vault]');
  let release;x.state.hold=new Promise(resolve=>release=resolve);
  x.app.refresh();await settle();
  await x.click('[data-collapse-toggle]');x.state.hold=null;release();await settle();
  x.state.ages.vault=7200;await x.click('[data-collapse-toggle]');
  assert.match(x.status(),/^Last checked/);assert.ok(x.notice());
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
 }finally{x.close();}
});

test('a pool that left and came back is not current until it is read',async()=>{
 const x=await setup();try{
  x.byText('Refresh pool').click();await settle();assert.equal(x.notice(),null);
  await x.click('[data-pool=tank]');delete x.state.ages.vault;await x.click('[aria-label=Refresh]');
  x.state.ages.vault=7200;await x.click('[aria-label=Refresh]');
  await x.click('[data-pool=vault]');
  assert.match(x.status(),/^Last checked/);assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
 }finally{x.close();}
});

test('a failed first request shows the error and is retried every minute when no interval is set',async()=>{
 const x=await setup({ssd:0,failStored:true});try{
  assert.match(x.status(),/^Stale data — last successful refresh unknown\..*simulated timeout/);
  assert.equal(x.root.querySelector('.zfsm-refresh-status').getAttribute('role'),'alert');
  assert.equal(x.root.querySelector('[aria-label=Refresh]').disabled,false);
  const retry=()=>[...x.timers.values()].filter(t=>t.ms===60000);
  assert.equal(retry().length,1);
  await x.fire();assert.deepEqual(x.inventory(),[stored,stored]);assert.equal(retry().length,1,'and again after a second failure');
  x.state.failStored=false;await x.fire();
  assert.equal(x.inventory().length,3);assert.ok(x.root.querySelector('[data-node="vault/data"]'));assert.equal(retry().length,0);
  assert.match(x.status(),/^Last checked/);
 }finally{x.close();}
});

test('a failed first request is retried at the shortest interval, and Refresh works before it',async()=>{
 const x=await setup({hdd:300,failStored:true});try{
  assert.equal([...x.timers.values()].filter(t=>t.ms===30000).length,1);
  await x.click('[aria-label=Refresh]');
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory'});assert.ok(x.root.querySelector('[data-node="vault/data"]'));
  assert.equal(x.status(),'Updated 20:06');
 }finally{x.close();}
});

test('a pool waiting in the queue for its refresh after a change is not current',async()=>{
 const x=await setup({ssd:0,answers:{snapshotdataset:()=>({succeeded:{'vault@x':'Created'},failed:{}})}});try{
  x.byText('Refresh pool').click();await settle();
  await x.click('[data-pool=tank]');
  let release;x.state.hold=new Promise(resolve=>release=resolve);
  await x.click('[aria-label=Refresh]');
  await x.click('[data-pool=vault]');await x.click('[data-tab=actions]');
  [...x.root.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Take snapshot').click();await settle();
  const form=x.root.querySelector('.zfsm-form');form.dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  form.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='snapshotdataset'));
  await x.click('[aria-label="Close action"]');
  for(const label of mutations)assert.equal(disabled(x,label),true,label);
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
  x.state.hold=null;release();await settle();
  assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['vault']});
  assert.equal(disabled(x,'Take snapshot'),false);
 }finally{x.close();}
});

test('a pool recreated under the same name is not shown with the old live tree',async()=>{
 const x=await setup({ssd:0});try{
  x.byText('Refresh pool').click();await settle();
  await x.click('[data-pool=tank]');
  x.state.guids.vault='8';x.state.ages.vault=null;
  await x.click('[aria-label=Refresh]');
  assert.deepEqual(x.inventory().at(-1),stored);
  await x.click('[data-pool=vault]');
  assert.ok(x.root.querySelector('.zfsm-unchecked'),'the old datasets and live state are gone');
 }finally{x.close();}
});

test('a stored answer about a recreated pool replaces what the page read before',async()=>{
 const x=await setup({ssd:0,collapsible:true,query:''});try{
  await x.click('[data-pool=vault]');x.byText('Refresh pool').click();await settle();
  x.state.guids.vault='8';x.state.ages.vault=7200;
  await x.click('[data-collapse-toggle]');await x.click('[data-collapse-toggle]');
  assert.match(x.status(),/^Last checked 2 h ago/);assert.ok(x.notice());
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
 }finally{x.close();}
});

const fresh=x=>x.root.querySelector('[data-section=create]').disabled===false;
async function readVault(options={}){const x=await setup({ssd:0,...options});x.byText('Refresh pool').click();await settle();assert.ok(fresh(x));return x;}

test('a hard disk pool without refresh stops being current ten minutes after its read',async()=>{
 const x=await readVault();try{
  await x.later(599000);await x.fire();assert.ok(fresh(x));
  await x.later(2000);const before=x.calls.length;await x.fire();
  assert.equal(fresh(x),false);assert.ok(x.notice());assert.match(x.status(),/^Last checked 10 min ago/);
  for(const tab of ['properties','snapshots','actions','overview'])await x.click('[data-tab='+tab+']');
  assert.deepEqual(x.calls.slice(before).filter(c=>c.cmd!=='conversionjobs'&&c.cmd!=='pooldiagnostics'),[],'expiry and navigation read nothing');
 }finally{x.close();}
});

test('the age is checked when the page is used, also if no timer ran',async()=>{
 const x=await readVault();try{
  await x.click('[data-tab=actions]');await x.later(601000);const before=x.calls.length;
  await x.click('[aria-label="Take snapshot"]');
  assert.equal(x.root.querySelector('dialog[open]'),null);assert.ok(x.notice());assert.equal(fresh(x),false);
  assert.deepEqual(x.calls.slice(before).filter(c=>c.cmd==='getdatasetproperties'),[]);
 }finally{x.close();}
});

test('a solid state or automatically refreshed pool does not expire',async()=>{
 const x=await setup({ssd:0,query:'?pool=tank'});try{
  await x.click('[aria-label=Refresh]');await x.later(3600000);await x.fire();await x.click('[data-pool=tank]');
  assert.ok(fresh(x));
 }finally{x.close();}
});

test('an open dialog keeps the pool current until it is closed',async()=>{
 const x=await readVault();try{
  await x.click('[data-tab=actions]');await x.click('[aria-label="Take snapshot"]');
  await x.later(601000);await x.fire();assert.ok(fresh(x));
  await x.click('[aria-label="Close action"]');
  assert.equal(fresh(x),false);assert.ok(x.notice());
 }finally{x.close();}
});

test('ticked snapshot rows keep the pool current until they are cleared',async()=>{
 const x=await readVault();try{
  await x.click('[data-tab=snapshots]');
  const box=()=>x.root.querySelector('.zfsm-snapshot-table tbody input[type=checkbox]');
  box().click();await settle();await x.later(601000);await x.fire();assert.ok(fresh(x));
  box().click();await settle();assert.equal(fresh(x),false);assert.ok(x.notice());
 }finally{x.close();}
});

test('an unsaved inline property edit keeps the pool current',async()=>{
 const x=await readVault({answers:{}});try{
  await x.click('[data-tab=properties]');
  const control=x.root.querySelector('.zfsm-property-field input, .zfsm-property-field select');assert.ok(control);
  control.dispatchEvent(new x.w.Event('input',{bubbles:true}));
  await x.later(601000);await x.fire();assert.ok(fresh(x));
  await x.click('[data-tab=overview]');assert.equal(fresh(x),false);
 }finally{x.close();}
});

test('the retained files of a restore are read once per read of their pool',async()=>{
 const x=await setup({ssd:0,retained:true,answers:{restoreinfo:()=>({directory:RETAINED})}});try{
  x.byText('Refresh pool').click();await settle();
  await x.click('[data-section=jobs]');x.byText('Show recovery files').click();await settle();
  await x.click('[data-node="'+RETAINED+'"]');await x.click('[data-tab=actions]');
  const asked=()=>x.calls.filter(c=>c.cmd==='restoreinfo').length;
  assert.equal(asked(),1);
  await x.click('[data-pool=tank]');await x.click('[aria-label=Refresh]');await x.click('[data-pool=vault]');
  await x.click('[data-node="'+RETAINED+'"]');await x.click('[data-tab=actions]');
  assert.equal(asked(),1,'another pool was operated on');
  assert.match(x.root.querySelector('[data-retained-restore]').textContent,/Files replaced by a restore .*Delete them when you no longer need them\./);
  await x.click('[aria-label=Refresh]');assert.equal(asked(),2);
 }finally{x.close();}
});

test('after a scheduled job marked a pool stale, expanding shows the newer stored result',async()=>{
 const job={id:'20261226-120000-000000000001',type:'replication',trigger:'schedule',source:'vault/data',target:'vault/backup',state:'running',actions:{}};
 const x=await setup({ssd:0,jobs:[job],collapsible:true,query:''});try{
  await x.click('[data-pool=vault]');x.byText('Refresh pool').click();await settle();
  x.jobs[0].state='completed';
  const poll=[...x.timers].find(([,t])=>t.ms===2500);x.timers.delete(poll[0]);poll[1].fn();await settle();
  assert.ok(x.notice());
  x.state.ages.vault=120;await x.click('[data-collapse-toggle]');await x.click('[data-collapse-toggle]');
  assert.match(x.status(),/^Last checked 2 min ago/);
 }finally{x.close();}
});

for(const [field,value] of [['exclusion','data']])test('saving a changed '+field+' leaves a read hard disk pool as the last check',async()=>{
 const x=await readVault({answers:{saveconfig:()=>({succeeded:{config:'Saved'},failed:{}}),validatesettings:()=>({valid:true,errors:{}})}});try{
  await x.click('[data-section=settings]');
  const general=x.root.querySelector('.zfsm-general-settings');general.open=true;general.dispatchEvent(new x.w.Event('toggle'));await settle();
  const control=x.root.querySelector('[name='+field+']');assert.ok(control,field);control.value=value;
  control.dispatchEvent(new x.w.Event('input',{bubbles:true}));control.dispatchEvent(new x.w.Event('change',{bubbles:true}));await settle();
  const form=control.closest('form');form.dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  x.root.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='saveconfig'),'saved');
  await x.click('[data-section=datasets]');
  assert.equal(fresh(x),false);assert.ok(x.notice());
  assert.deepEqual(x.reads('vault').filter(c=>c.cmd!=='getdatasetproperties'),[{cmd:'inventory',pools:['vault']}],'only the read the user asked for');
  assert.equal(x.calls.filter(c=>c.cmd==='getdatasetproperties'&&c.zdataset==='vault').length,1,'the stored pool is not read for its overview');
 }finally{x.close();}
});

const definitions={policy:{id:'a1',owner:'managed',name:'Vault',dataset:'vault/data',enabled:true,schedule:'* * * * *',hourly:24,daily:7,weekly:0,monthly:0,yearly:0,frequently:0,hourly_min:0,daily_hour:3,daily_min:0,autosnap:true,autoprune:false,dataset_present:null},
 replication:{id:'b1',owner:'managed',name:'Copy',source:'vault/data',target:'vault/backup',mode:'local',schedule:'0 * * * *',enabled:true}};
async function protectionScreen(section,extra={}){
 let x;const read=()=>x?.state.ages.vault===0;
 x=await setup({ssd:0,protection:true,query:'?section='+section,...extra,answers:{
  protectiondetect:()=>({installed:true,enabled:true,compatible:true,visible:true,state:'healthy',issues:[],sanoid:{},syncoid:{},configuration_status:{}}),
  protectiondata:()=>({datasets:[{name:'tank',guid:'2'},...(read()?[{name:'vault',guid:'3'},{name:'vault/data',guid:'31'}]:[])],unchecked:read()?[]:['vault'],stored:[],
   policies:[definitions.policy],replications:[definitions.replication],templates:{},jobs:[],credentials:[],issues:[],scheduler:{external:[],issues:[]},snapshot_defaults:{}}),
  protectionpolicypreview:()=>({preview_id:'p',token:'t',review:{}}),...extra.answers}});
 return x;
}
const dialog=x=>x.root.querySelector('dialog[open]');
const inDialog=(x,label)=>[...dialog(x).querySelectorAll('button')].find(b=>b.textContent===label);

test('a saved policy on a pool that was not checked can be edited',async()=>{
 const x=await protectionScreen('protection');try{
  x.byText('Edit').click();await settle();
  assert.equal(dialog(x).querySelector('[name=dataset]').value,'vault/data');
  inDialog(x,'Review changes').click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='protectionpolicypreview'&&c.data.dataset==='vault/data'),dialog(x).textContent);
  assert.deepEqual(x.reads('vault').filter(c=>c.cmd==='inventory'),[]);
 }finally{x.close();}
});

test('a saved replication from a pool that was not checked can be edited',async()=>{
 const x=await protectionScreen('replication');try{
  x.byText('Edit').click();await settle();
  inDialog(x,'Next').click();await settle();
  assert.ok(dialog(x).querySelector('[name=target_parent]'),'the destination step opens: '+dialog(x).textContent);
 }finally{x.close();}
});

test('a new policy says which pool was not checked and reads it on Check now',async()=>{
 const x=await protectionScreen('protection');try{
  x.byText('New policy').click();await settle();
  assert.match(dialog(x).textContent,/vault: This pool has not been checked since the server started/);
  inDialog(x,'Check now').click();await settle();
  assert.deepEqual(x.reads('vault').filter(c=>c.cmd==='inventory'),[{cmd:'inventory',pools:['vault']}]);
  assert.ok(dialog(x),'the editor stays open');
  assert.ok([...dialog(x).querySelector('[name=dataset]').options].some(o=>o.value==='vault/data'));
  assert.doesNotMatch(dialog(x).textContent,/has not been checked/);
  assert.deepEqual(x.calls.filter(c=>c.cmd==='protectiondata').at(-1),{cmd:'protectiondata',stored:'1',pools:['vault']});
 }finally{x.close();}
});

test('actions behind the result dialog are usable again once the pool was read',async()=>{
 const x=await setup({query:'?pool=tank',answers:{snapshotdataset:()=>({succeeded:{'tank@x':'Created'},failed:{}})}});try{
  await x.click('[data-tab=actions]');await x.click('[aria-label="Take snapshot"]');
  const form=x.root.querySelector('.zfsm-form');form.dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  form.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='snapshotdataset'));assert.ok(x.root.querySelector('dialog[open]'));
  await x.click('[aria-label="Close action"]');
  assert.equal(disabled(x,'Take snapshot'),false);
 }finally{x.close();}
});

test('a queued read dropped by collapsing leaves its pool to the stored result',async()=>{
 const x=await setup({ssd:0,query:'',collapsible:true,answers:{snapshotdataset:()=>({succeeded:{'vault@x':'Created'},failed:{}})}});try{
  await x.click('[data-pool=vault]');x.byText('Refresh pool').click();await settle();
  await x.click('[data-pool=tank]');
  let release;x.state.hold=new Promise(resolve=>release=resolve);
  await x.click('[aria-label=Refresh]');
  await x.click('[data-pool=vault]');await x.click('[data-tab=actions]');await x.click('[aria-label="Take snapshot"]');
  const form=x.root.querySelector('.zfsm-form');form.dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  form.querySelector('[data-confirm-operation]')?.click();await settle();
  await x.click('[aria-label="Close action"]');await x.click('[data-collapse-toggle]');
  x.state.hold=null;release();await settle();
  x.state.ages.vault=120;await x.click('[data-collapse-toggle]');
  assert.match(x.status(),/^Last checked 2 min ago/);assert.ok(x.notice());
 }finally{x.close();}
});

// Final review before the release.
const poll=async x=>{const found=[...x.timers].find(([,t])=>t.ms===2500);x.timers.delete(found[0]);found[1].fn();await settle();};
const scheduled=()=>({id:'20261226-120000-000000000001',type:'replication',trigger:'schedule',source:'vault/data',target:'vault/backup',state:'running',actions:{}});
const openSettings=async x=>{const general=x.root.querySelector('.zfsm-general-settings');general.open=true;general.dispatchEvent(new x.w.Event('toggle'));await settle();};

test('saving a changed exclusion marks a solid state pool without refresh stale too',async()=>{
 const x=await setup({ssd:0,query:'?pool=tank',answers:{saveconfig:()=>({succeeded:{config:'Saved'},failed:{}}),validatesettings:()=>({valid:true,errors:{}})}});try{
  await x.click('[aria-label=Refresh]');assert.ok(fresh(x));
  await x.click('[data-section=settings]');await openSettings(x);
  const control=x.root.querySelector('[name=exclusion]');control.value='data';
  for(const type of ['input','change'])control.dispatchEvent(new x.w.Event(type,{bubbles:true}));await settle();
  control.closest('form').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  x.root.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='saveconfig'),'saved');
  await x.click('[data-section=datasets]');assert.equal(fresh(x),false);assert.ok(x.notice());
 }finally{x.close();}
});

for(const [dataset,expected] of [['vault/data',['vault/data','snapshots']],['vault/gone',['vault','snapshots']]])test('a link to '+dataset+' on a pool not checked yet is applied after Check now',async()=>{
 const x=await setup({ssd:0,ages:{tank:10,vault:null},query:'?section=datasets&pool=vault&dataset='+dataset+'&tab=snapshots'});try{
  x.byText('Check now').click();await settle();
  assert.deepEqual([x.app.getState().selection,x.app.getState().tab],expected);
 }finally{x.close();}
});

test('a scheduled job that ends under an open dialog takes the freshness away only when it is closed',async()=>{
 const x=await readVault({jobs:[scheduled()]});try{
  await x.click('[data-tab=actions]');await x.click('[aria-label="Take snapshot"]');
  x.jobs[0].state='completed';await poll(x);
  assert.ok(fresh(x),'nothing changes under the dialog');
  await x.click('[aria-label="Close action"]');
  assert.equal(fresh(x),false);assert.ok(x.notice());assert.deepEqual(x.reads('vault').filter(c=>c.cmd==='inventory'),[{cmd:'inventory',pools:['vault']}]);
 }finally{x.close();}
});

test('a scheduled job that ends while its pool is read leaves the result stale, the next read is current',async()=>{
 const x=await setup({ssd:0,jobs:[scheduled()]});try{
  let release;x.state.hold=new Promise(resolve=>release=resolve);
  x.byText('Refresh pool').click();await settle();
  x.jobs[0].state='completed';await poll(x);
  x.state.hold=null;release();await settle();
  assert.equal(fresh(x),false);assert.ok(x.notice());
  x.byText('Refresh pool').click();await settle();assert.ok(fresh(x));
 }finally{x.close();}
});

test('expanding again shows the newer health of a pool this page has read',async()=>{
 const x=await readVault({collapsible:true,query:''});try{
  await x.click('[data-pool=vault]');x.byText('Refresh pool')?.click();await settle();
  x.state.health={vault:'FAULTED'};await x.click('[data-collapse-toggle]');await x.click('[data-collapse-toggle]');
  assert.ok(fresh(x),'the live tree is still the one read here');
  await x.click('[data-section=overview]');
  assert.deepEqual([...x.root.querySelectorAll('.zfsm-pool-state')].map(n=>n.textContent),['ONLINE','FAULTED']);
 }finally{x.close();}
});

test('the age of the last check is updated on an idle page without requests or announcements',async()=>{
 const x=await setup({ssd:0,collapsible:true,query:''});
 const line=()=>x.root.querySelector('.zfsm-refresh-status');
 const tick=()=>{for(const t of x.intervals.values())t.fn();};
 try{
  await x.click('[data-pool=vault]');assert.match(x.status(),/^Last checked 2 h ago/);
  assert.deepEqual([...x.intervals.values()].map(t=>t.ms),[60000]);
  const calls=x.calls.length;await x.later(3600000);tick();
  assert.match(x.status(),/^Last checked 3 h ago/);assert.equal(line().getAttribute('aria-live'),'off');assert.equal(x.calls.length,calls);
  await x.visibility(true);await x.later(3600000);tick();assert.match(x.status(),/^Last checked 3 h ago/,'hidden');
  await x.visibility(false);assert.match(x.status(),/^Last checked 4 h ago/,'shown again');
  await x.click('[data-collapse-toggle]');await x.later(3600000);tick();assert.match(x.status(),/^Last checked 4 h ago/,'collapsed');
  await x.click('[data-collapse-toggle]');x.byText('Refresh pool').click();await settle();
  assert.equal(line().getAttribute('aria-live'),null,'a new state is announced');assert.equal(x.status(),'Updated 20:06');
  await x.later(3600000*9);x.app.stop();assert.equal(x.intervals.size,0);
 }finally{x.close();}
});

test('Check now in the policy form says why the pool is still not read',async()=>{
 const x=await protectionScreen('protection');try{
  x.byText('New policy').click();await settle();
  x.state.fail=true;inDialog(x,'Check now').click();await settle();
  assert.match([...dialog(x).querySelectorAll('[role=alert]')].map(n=>n.textContent).join(),/^vault: .*simulated timeout/);
  inDialog(x,'Check now').click();await settle();assert.equal(dialog(x).querySelectorAll('[role=alert]').length,1,'one message');
  x.state.fail=false;inDialog(x,'Check now').click();await settle();assert.equal(dialog(x).querySelectorAll('[role=alert]').length,0);
 }finally{x.close();}
});

test('automatic refresh goes on after the browser clock went back',async()=>{
 const x=await setup();try{
  const count=x.inventory().length;await x.later(-3600000);await x.fire();
  assert.equal(x.inventory().length,count+1);assert.deepEqual(x.inventory().at(-1),{cmd:'inventory',pools:['tank']});
  for(const timer of x.timers.values())assert.ok(timer.ms<=30000,'wait '+timer.ms);
 }finally{x.close();}
});

test('a server that fails after the browser clock went back is asked once per interval',async()=>{
 const x=await setup();try{
  await x.later(-3600000);x.state.fail=true;const count=x.inventory().length;await x.fire();
  assert.equal(x.inventory().length,count+1);
  assert.ok([...x.timers.values()].every(t=>t.ms>1000),'waits '+[...x.timers.values()].map(t=>t.ms));
  assert.ok([...x.timers.values()].some(t=>t.ms>=29000&&t.ms<=30000));
 }finally{x.close();}
});

test('saving a changed exclusion while a pool is read leaves that result stale',async()=>{
 const x=await setup({ssd:0,answers:{saveconfig:()=>({succeeded:{config:'Saved'},failed:{}}),validatesettings:()=>({valid:true,errors:{}})}});try{
  let release;x.state.hold=new Promise(resolve=>release=resolve);
  x.byText('Refresh pool').click();await settle();
  await x.click('[data-section=settings]');await openSettings(x);
  const control=x.root.querySelector('[name=exclusion]');control.value='data';
  for(const type of ['input','change'])control.dispatchEvent(new x.w.Event(type,{bubbles:true}));await settle();
  control.closest('form').dispatchEvent(new x.w.Event('submit',{bubbles:true,cancelable:true}));await settle();
  x.root.querySelector('[data-confirm-operation]')?.click();await settle();
  assert.ok(x.calls.some(c=>c.cmd==='saveconfig'),'saved');
  x.state.hold=null;release();await settle();
  await x.click('[data-section=datasets]');assert.equal(fresh(x),false);assert.ok(x.notice());
 }finally{x.close();}
});

const focused=x=>{const a=x.w.document.activeElement;return a.dataset.tab||a.getAttribute('aria-label')||a.textContent||a.tagName;};

test('focus stays in the panel after Refresh pool and Check now',async()=>{
 const x=await setup({ssd:0});try{
  const button=x.byText('Refresh pool');button.focus();button.click();await settle();
  assert.equal(focused(x),'overview');
 }finally{x.close();}
 const y=await setup({ssd:0,ages:{tank:10,vault:null}});try{
  let release;y.state.hold=new Promise(resolve=>release=resolve);
  const button=y.byText('Check now');button.focus();button.click();await settle();
  assert.ok(y.w.document.activeElement.closest('.zfsm-unchecked'),'while reading: '+focused(y));
  y.state.hold=null;release();await settle();assert.equal(focused(y),'overview');
 }finally{y.close();}
});

test('expiry keeps the focused control, or its tab when it is gone, and takes no focus from elsewhere',async()=>{
 for(const [tab,pick,expected] of [['actions',x=>x.root.querySelector('[aria-label="Take snapshot"]'),'actions'],['overview',x=>x.root.querySelector('[data-pool=tank]'),null],['overview',x=>x.root.querySelector('[aria-label=Theme]'),'Theme']]){
  const x=await readVault();try{
   await x.click('[data-tab='+tab+']');const control=pick(x);control.focus();const before=focused(x);
   await x.later(601000);await x.fire();assert.equal(fresh(x),false);
   assert.equal(focused(x),expected||before);
  }finally{x.close();}
 }
});

test('Settings shows no datasets: opening, recheck and Refresh there name no pool to read',async()=>{
 const x=await protectionScreen('datasets');try{
  await x.click('[data-pool=vault]');
  const asked=()=>x.calls.filter(c=>c.cmd==='protectiondata'),bare={cmd:'protectiondata',stored:'1'};
  x.byText('Refresh pool').click();await settle();assert.ok(fresh(x));
  await x.click('[data-section=settings]');assert.deepEqual(asked().at(-1),bare,'open');
  x.byText('Recheck Sanoid / Syncoid').click();await settle();assert.equal(asked().length,2);assert.deepEqual(asked().at(-1),bare,'recheck');
  await x.click('[aria-label=Refresh]');assert.equal(asked().length,3);assert.deepEqual(asked().at(-1),bare,'Refresh');
  assert.equal(x.reads('vault').filter(c=>c.cmd==='inventory').length,1,'only the Refresh pool above');
  await x.click('[data-section=protection]');assert.deepEqual(asked().at(-1),{...bare,pools:['vault']},'another section gets its own listing');
 }finally{x.close();}
});

test('watching a run asks for job states only, no dataset of a pool read before',async()=>{
 const x=await protectionScreen('datasets',{answers:{protectionrunpreview:()=>({preview_id:'p',token:'t',review:{}}),protectionrun:()=>({job:{id:'j1'}})}});try{
  await x.click('[data-pool=vault]');
  x.byText('Refresh pool').click();await settle();
  await x.click('[data-section=replication]');x.byText('Run now').click();await settle();inDialog(x,'Run reviewed job').click();await settle();
  const before=x.calls.length;
  for(const ms of [1000,2000]){const found=[...x.timers].find(([,t])=>t.ms===ms);assert.ok(found,'poll after '+ms);x.timers.delete(found[0]);found[1].fn();await settle();}
  assert.deepEqual(x.calls.slice(before).filter(c=>c.cmd==='protectiondata'),[{cmd:'protectiondata',stored:'1'},{cmd:'protectiondata',stored:'1'}]);
 }finally{x.close();}
});

// A failed or unfinished live read must not stand in front of the last good result.
const collapseExpand=async x=>{await x.click('[data-collapse-toggle]');await x.click('[data-collapse-toggle]');};
const snapshotRows=async x=>{await x.click('[data-tab=snapshots]');return x.root.querySelectorAll('.zfsm-snapshot-table tbody tr').length;};

test('a pool whose live read answered an error takes the stored result again',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true});try{
  x.state.broken={vault:'dataset read failed'};x.byText('Refresh pool').click();await settle();
  assert.match(x.status(),/^Stale data.*dataset read failed/);
  x.state.ages.vault=120;await collapseExpand(x);
  assert.match(x.status(),/^Last checked 2 min ago/);assert.ok(x.notice());
 }finally{x.close();}
});

test('a failed live read keeps the datasets shown before, as stale',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  x.state.broken={vault:'dataset read failed'};x.byText('Refresh pool').click();await settle();
  assert.ok(x.root.querySelector('[data-node="vault/data"]'),'previous datasets stay');
  assert.match(x.status(),/^Stale data.*dataset read failed/);
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
  assert.equal(await snapshotRows(x),1,'previous snapshots stay');
  await x.click('[data-node="vault/data"]');await x.click('[data-tab=actions]');
  for(const label of mutations)assert.equal(disabled(x,label),true,label);
  assert.deepEqual([...x.root.querySelectorAll('.zfsm-pool-button')].map(b=>b.dataset.pool),['tank','vault']);
  assert.equal(x.reads('vault').filter(c=>c.cmd==='inventory').length,1);
 }finally{x.close();}
});

test('a failed live read of a recreated pool keeps nothing of the old one',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  x.state.guids.vault='9';x.state.broken={vault:'dataset read failed'};x.byText('Refresh pool').click();await settle();
  assert.equal(x.root.querySelector('[data-node="vault/data"]'),null);assert.match(x.status(),/dataset read failed/);
 }finally{x.close();}
});

test('a progressive read whose second phase answers an error keeps what was shown before the read',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  x.state.part=()=>{x.state.broken={vault:'snapshot phase failed'};};x.byText('Refresh pool').click();await settle();
  assert.ok(x.root.querySelector('[data-node="vault/data"]'));assert.equal(await snapshotRows(x),1);
  assert.match(x.status(),/snapshot phase failed/);assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
 }finally{x.close();}
});

test('snapshots that never arrived do not keep a pool current after a failed first load',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true,failStored:true});try{
  x.state.part=()=>{throw Error('simulated timeout');};await x.click('[aria-label=Refresh]');
  x.state.failStored=false;x.state.ages.vault=120;await collapseExpand(x);
  assert.equal(await snapshotRows(x),1,'the stored result replaced the half read tree');
 }finally{x.close();}
});

test('snapshots skipped by collapsing do not keep a pool current after a failed first load',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true,failStored:true});try{
  let release;const held=new Promise(resolve=>release=resolve);x.state.part=()=>held;
  x.app.refresh();await settle();await x.click('[data-collapse-toggle]');release();await settle();
  assert.deepEqual(x.calls.filter(c=>c.cmd==='inventorysnapshots').map(c=>c.pool),['tank']);
  x.state.failStored=false;x.state.ages.vault=120;await x.click('[data-collapse-toggle]');
  assert.equal(await snapshotRows(x),1);
 }finally{x.close();}
});

test('a pool that answered an error is not read again at once by its timer',async()=>{
 const x=await setup({hdd:300,ssd:0,query:'?pool=vault',failStored:true});try{
  x.state.broken={vault:'dataset read failed'};await x.click('[aria-label=Refresh]');
  for(const timer of x.timers.values())assert.ok(timer.ms>1000,'waits '+timer.ms);
 }finally{x.close();}
});

test('the status does not keep the age of a result the server no longer has',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true});try{
  await x.click('[data-pool=tank]');await x.click('[aria-label=Refresh]');await x.click('[data-pool=vault]');
  assert.match(x.status(),/^Last checked 2 h ago/,'a refresh of one pool keeps the age of the others');
  x.state.ages.vault=null;await collapseExpand(x);
  assert.ok(x.root.querySelector('.zfsm-unchecked'));assert.equal(x.status(),'Not checked yet');
 }finally{x.close();}
});

// The first load failed, so the read names no pool: the first pool is read completely, the second is interrupted.
for(const [name,interrupt] of [
 ['a timeout',async x=>{x.state.part=pool=>{if(pool==='vault')throw Error('simulated timeout');};await x.click('[aria-label=Refresh]');await x.click('[data-collapse-toggle]');}],
 ['collapsing',async x=>{let release;const held=new Promise(resolve=>release=resolve);x.state.part=pool=>pool==='vault'?held:undefined;x.app.refresh();await settle();await x.click('[data-collapse-toggle]');release();await settle();}],
])test('a read interrupted by '+name+' leaves no pool half current and reads none again',async()=>{
 const x=await setup({hdd:300,ssd:0,media:{tank:'hdd',vault:'hdd'},query:'?pool=tank',collapsible:true,failStored:true});try{
  await interrupt(x);x.state.failStored=false;await x.click('[data-collapse-toggle]');
  assert.match(x.status(),/^Last checked/);assert.ok(x.notice());
  for(const timer of x.timers.values())assert.ok(timer.ms>1000,'waits '+timer.ms);
  assert.equal(x.inventory().filter(c=>!c.stored).length,1,'only the Refresh of the user');
  assert.equal(x.calls.filter(c=>c.cmd==='inventorysnapshots').length,2);
 }finally{x.close();}
});

for(const [name,fail,message] of [
 ['timeout',x=>{x.state.part=()=>{throw Error('simulated timeout');};},/simulated timeout/],
 ['snapshot error',x=>{x.state.part=()=>{x.state.noSnapshots={vault:'snapshot read failed'};};},/snapshot read failed/],
 ['snapshot error in one phase',x=>{x.state.noSnapshots={vault:'snapshot read failed'};},/snapshot read failed/],
])test('a '+name+' keeps the snapshots shown before, as stale',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  fail(x);x.byText('Refresh pool').click();await settle();
  assert.match(x.status(),/^Stale data/);assert.match(x.status(),message);
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true);
  assert.equal(await snapshotRows(x),1);
 }finally{x.close();}
});

test('a snapshot error on a pool with no earlier result still shows its datasets',async()=>{
 const x=await setup({ssd:0,ages:{tank:10,vault:null},query:'?pool=vault'});try{
  x.state.noSnapshots={vault:'snapshot read failed'};x.byText('Check now').click();await settle();
  assert.ok(x.root.querySelector('[data-node="vault/data"]'));assert.match(x.status(),/snapshot read failed/);
 }finally{x.close();}
});

test('a stored result shown after a timeout replaces the error of that read',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true});try{
  x.state.fail=true;x.byText('Refresh pool').click();await settle();assert.match(x.status(),/^Stale data.*simulated timeout/);
  x.state.fail=false;await collapseExpand(x);
  assert.match(x.status(),/^Last checked 2 h ago/);assert.ok(x.notice());
 }finally{x.close();}
});

test('the error of a read stays when no stored result replaced what is shown',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',collapsible:true});try{
  x.state.fail=true;x.byText('Refresh pool').click();await settle();
  x.state.fail=false;x.state.ages.vault=null;await collapseExpand(x);
  assert.match(x.status(),/^Stale data.*simulated timeout/);
 }finally{x.close();}
});

// Progress of a check the user started, in the header.
const refreshButton=x=>x.root.querySelector('.zfsm-refresh-button'),phase=x=>x.root.querySelector('.zfsm-header').dataset.check;
const line=x=>x.root.querySelector('.zfsm-check-line').textContent,hint=x=>x.root.querySelector('.zfsm-check-hint').textContent;
const label=x=>{const item=x.root.querySelector('.zfsm-refresh-label');return item.hidden?null:item.textContent;};
const announced=x=>x.root.querySelector('[data-check-announcer]').textContent;
const holdReads=x=>{let release;x.state.hold=new Promise(resolve=>release=resolve);return async()=>{x.state.hold=null;release();await settle();};};
const second=async(x,ms)=>{await x.later(ms);for(const t of [...x.intervals.values()])if(t.ms===1000)t.fn();};
const fireAfter=async(x,ms)=>{for(const [id,t] of [...x.timers])if(t.ms===ms){x.timers.delete(id);t.fn();}await settle();};
const overview=async options=>{const x=await setup({ssd:0,query:'?section=overview',...options});assert.equal(phase(x),'none');assert.equal(line(x),'');return x;};

test('Refresh counts the seconds, explains a sleeping disk after five and ends with a tick, then the time',async()=>{
 const x=await overview();try{
  const release=holdReads(x),button=refreshButton(x);button.focus();button.click();await settle();
  assert.equal(phase(x),'running');assert.equal(line(x),'Checking 2 pools · 0:00');assert.equal(label(x),'Checking…');assert.equal(button.dataset.manual,'true');
  assert.equal(button.getAttribute('aria-busy'),'true');assert.equal(x.w.document.activeElement,button,'focus stays on the button');
  assert.equal(announced(x),'Checking 2 pools');const calls=x.calls.length;
  await second(x,3000);assert.equal(line(x),'Checking 2 pools · 0:03');assert.equal(hint(x),'');
  await second(x,2000);assert.equal(hint(x),'A sleeping hard disk needs up to a minute to spin up. You can keep using the page.');
  await second(x,60000);assert.equal(line(x),'Checking 2 pools · 1:05');
  assert.equal(announced(x),'Checking 2 pools','the seconds are not announced');assert.equal(x.calls.length,calls,'the counter asks the server for nothing');
  button.click();await settle();assert.equal(x.calls.length,calls,'a second press while busy does nothing');
  await release();
  assert.equal(phase(x),'done');assert.equal(line(x),'✓ Checked just now');assert.equal(hint(x),'');assert.equal(label(x),null);assert.equal(announced(x),'Checked just now');
  assert.equal(x.w.document.activeElement,button);assert.deepEqual([...x.intervals.values()].map(t=>t.ms),[60000],'the counter is gone');
  await fireAfter(x,5000);assert.equal(phase(x),'idle');assert.equal(line(x),'Last checked just now · 20:06');assert.equal(announced(x),'');
  await x.click('[data-section=datasets]');assert.equal(line(x),'','Datasets shows the time in its own line');
 }finally{x.close();}
});
test('one solid state pool is named and gets no word about hard disks',async()=>{
 const x=await setup({ssd:0,query:'?pool=tank'});try{
  const release=holdReads(x);x.byText('Refresh pool').click();await settle();await second(x,9000);
  assert.equal(line(x),'Checking pool tank · 0:09');assert.equal(hint(x),'');await release();assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a failed check stays until the next one, with the time of the results shown and the reason in its place',async()=>{
 const x=await overview();try{
  x.state.fail=true;refreshButton(x).click();await settle();
  assert.equal(phase(x),'failed');assert.equal(line(x),'✕ Check failed · showing results from 20:06');assert.equal(announced(x),'Check failed · showing results from 20:06');
  assert.match(x.status(),/simulated timeout/);await fireAfter(x,5000);assert.equal(phase(x),'failed');
  await x.click('[data-section=jobs]');assert.match(line(x),/^✕ Check failed/);
  x.state.fail=false;await x.click('[data-section=overview]');refreshButton(x).click();await settle();assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a failed first check has no earlier results to name',async()=>{
 const x=await setup({ssd:0,query:'?section=overview',failStored:true,failLive:true});try{
  const release=holdReads(x);refreshButton(x).click();await settle();
  assert.equal(phase(x),'failed');assert.equal(line(x),'✕ Check failed');await release();
 }finally{x.close();}
});
test('a check that read only some pools is not a success; a later automatic read of the rest ends the error',async()=>{
 const x=await overview();try{
  x.state.broken={vault:'I/O error'};refreshButton(x).click();await settle();
  assert.equal(phase(x),'failed');assert.equal(line(x),'✕ 1 of 2 pools could not be checked');
  x.state.broken=null;x.app.refresh();await settle();assert.equal(phase(x),'idle');assert.match(line(x),/^Last checked/);
 }finally{x.close();}
});
test('an automatic refresh shows the spinning icon and nothing else',async()=>{
 const x=await setup({query:'?section=overview',ages:{tank:5,vault:7200}});try{
  const release=holdReads(x);await x.later(30000);await fireAfter(x,30000);
  assert.ok(x.inventory().some(c=>c.pools?.includes('tank')),'the timer read the pool');
  assert.equal(refreshButton(x).getAttribute('aria-busy'),'true');assert.equal(phase(x),'none');assert.equal(line(x),'');assert.equal(label(x),null);assert.equal(refreshButton(x).dataset.manual,'false');assert.equal(announced(x),'');
  await release();assert.equal(phase(x),'none');assert.equal(line(x),'');assert.equal(refreshButton(x).getAttribute('aria-busy'),'false');
 }finally{x.close();}
});
test('a running check survives redraws, another section and collapsing, and still ends with its result',async()=>{
 const x=await setup({ssd:0,query:'',collapsible:true});try{
  const release=holdReads(x),host=x.root.querySelector('.zfsm-check');await x.click('[data-pool=vault]');x.byText('Refresh pool').click();await settle();await second(x,2000);
  await x.click('[data-section=jobs]');await x.click('[data-section=overview]');await x.click('[data-section=datasets]');
  assert.equal(x.root.querySelector('.zfsm-check'),host);assert.equal(line(x),'Checking pool vault · 0:02');assert.equal(label(x),'Checking…');
  await x.click('[data-collapse-toggle]');await second(x,1000);assert.equal(line(x),'Checking pool vault · 0:03');assert.equal(host.closest('[hidden]'),null,'visible in the collapsed panel');
  await release();assert.equal(line(x),'✓ Checked just now');
  await x.click('[data-collapse-toggle]');assert.equal(line(x),'✓ Checked just now');assert.match(x.status(),/^Updated/);assert.equal(x.notice(),null);
 }finally{x.close();}
});
test('a check waiting for a running read is not lost by collapsing',async()=>{
 const x=await setup({ssd:30,query:'',collapsible:true,ages:{tank:5,vault:7200}});try{
  await x.click('[data-pool=vault]');const release=holdReads(x);await x.later(30000);await fireAfter(x,30000);
  const read=()=>x.inventory().filter(c=>c.pools?.includes('vault')).length,before=read();x.byText('Refresh pool').click();await settle();
  assert.equal(read(),before,'the solid state pool is still being read');assert.match(line(x),/^Checking pool vault/);
  await x.click('[data-collapse-toggle]');await release();
  assert.equal(read(),before+1);assert.equal(line(x),'✓ Checked just now');
 }finally{x.close();}
});
test('Refresh on Jobs says Refreshing… without a counter or a word about disks',async()=>{
 const x=await setup({ssd:0,query:'?section=jobs'});try{
  const button=refreshButton(x);button.focus();button.click();
  assert.equal(label(x),'Refreshing…');assert.equal(phase(x),'none');assert.equal(line(x),'');assert.equal(button.getAttribute('aria-busy'),'true');
  await settle();assert.equal(label(x),null);assert.equal(button.getAttribute('aria-busy'),'false');assert.equal(x.w.document.activeElement,button);assert.equal(x.reads('vault').length,0);
 }finally{x.close();}
});
test('stopping the page during a check removes its timers',async()=>{
 const x=await overview();const release=holdReads(x);refreshButton(x).click();await settle();
 assert.ok([...x.intervals.values()].some(t=>t.ms===1000));x.app.stop();assert.equal(x.intervals.size,0);
 await release();assert.equal(x.intervals.size,0);assert.ok(![...x.timers.values()].some(t=>t.ms===5000));x.w.close();
});
test('a check of every pool includes a pool the page did not know yet',async()=>{
 const x=await overview();try{
  x.state.ages.extra=0;x.state.guids.extra='4';x.state.broken={extra:'I/O error'};refreshButton(x).click();await settle();
  assert.equal(phase(x),'failed');assert.equal(line(x),'✕ 1 of 3 pools could not be checked');
 }finally{x.close();}
});
test('the error of a check ends when the pool that failed is exported, and leaves the screen reader text',async()=>{
 const x=await overview({collapsible:true});try{
  x.state.broken={vault:'I/O error'};refreshButton(x).click();await settle();assert.equal(line(x),'✕ 1 of 2 pools could not be checked');assert.equal(announced(x),'1 of 2 pools could not be checked');
  delete x.state.ages.vault;await x.click('[data-collapse-toggle]');await x.click('[data-collapse-toggle]');
  assert.equal(phase(x),'idle');assert.match(line(x),/^Last checked/);assert.equal(announced(x),'');
 }finally{x.close();}
});
test('an automatic read neither changes nor extends the error of a check while it runs or fails',async()=>{
 const x=await overview();try{
  x.state.broken={vault:'I/O error'};refreshButton(x).click();await settle();const text='✕ 1 of 2 pools could not be checked';assert.equal(line(x),text);
  let release;const held=new Promise(resolve=>release=resolve);x.state.part=()=>held;x.app.refresh();await settle();assert.equal(line(x),text,'the snapshots are still being read');
  release();await settle();assert.equal(line(x),text);x.state.part=null;x.state.fail=true;x.app.refresh();await settle();assert.equal(line(x),text);
 }finally{x.close();}
});
test('a refresh that hangs in one section does not block Refresh in another',async()=>{
 const x=await setup({ssd:0,query:'?section=jobs'});try{
  let release;const held=new Promise(resolve=>release=resolve);x.state.jobsHold=held;refreshButton(x).click();await settle();assert.equal(label(x),'Refreshing…');
  await x.click('[data-section=overview]');assert.equal(label(x),null);refreshButton(x).click();await settle();assert.equal(phase(x),'done');
  await x.click('[data-section=jobs]');assert.equal(label(x),'Refreshing…');x.state.jobsHold=null;release();await settle();assert.equal(label(x),null);
 }finally{x.close();}
});
test('Refresh on Jobs during a running poll says Refreshing… until the read it asked for ends',async()=>{
 const x=await setup({ssd:0,query:'?section=jobs'});try{
  const count=()=>x.calls.filter(c=>c.cmd==='conversionjobs').length;let release;x.state.jobsHold=new Promise(resolve=>release=resolve);
  await fireAfter(x,2500);const before=count();refreshButton(x).click();await settle();assert.equal(label(x),'Refreshing…');assert.equal(count(),before);
  const first=release;x.state.jobsHold=new Promise(resolve=>release=resolve);first();await settle();assert.equal(count(),before+1);assert.equal(label(x),'Refreshing…','the poll that already ran is not the answer');
  x.state.jobsHold=null;release();await settle();assert.equal(label(x),null);
 }finally{x.close();}
});
test('Overview shows the time of the pool checked longest ago',async()=>{
 const x=await setup({ssd:0,query:'?pool=tank'});try{
  x.byText('Refresh pool').click();await settle();assert.equal(phase(x),'done');await fireAfter(x,5000);await x.click('[data-section=overview]');
  assert.match(line(x),/^Last checked 2 h/);
 }finally{x.close();}
});
test('a second press for a pool that is being checked reads it once',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  const release=holdReads(x),before=x.inventory().length,button=x.byText('Refresh pool');button.click();button.click();await settle();await release();
  assert.equal(x.inventory().length,before+1);assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a check that goes on in the collapsed panel starts no automatic read',async()=>{
 const x=await setup({ssd:30,query:'?pool=vault',collapsible:true});try{
  const release=holdReads(x);x.byText('Refresh pool').click();await settle();await x.click('[data-collapse-toggle]');const before=x.inventory().length;
  await x.later(31000);await fireAfter(x,30000);await release();await fireAfter(x,30000);
  assert.equal(phase(x),'done');assert.equal(x.inventory().length,before);
 }finally{x.close();}
});
test('a check of a pool that is gone is not a success',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault'});try{
  delete x.state.ages.vault;x.byText('Refresh pool').click();await settle();assert.equal(phase(x),'failed');assert.equal(line(x),'✕ Check failed');
 }finally{x.close();}
});
test('the longest texts of the header are reserved outside the text a screen reader gets',async()=>{
 const x=await overview();try{
  const reserved=[...x.root.querySelectorAll('.zfsm-check-reserve')];assert.equal(reserved.length,2);
  assert.ok(reserved.every(box=>box.getAttribute('aria-hidden')==='true'&&box.textContent===''));
  assert.deepEqual(reserved.flatMap(box=>[...box.children].map(item=>item.dataset.text)),['Checking pool vault · 00:00','A sleeping hard disk needs up to a minute to spin up. You can keep using the page.','✕ Check failed · showing results from 20:06']);
 }finally{x.close();}
});
test('a request that failed is not a success when no pool was known',async()=>{
 const x=await overview({ages:{}});try{
  x.state.fail=true;refreshButton(x).click();await settle();assert.equal(phase(x),'failed');assert.equal(line(x),'✕ Check failed');
  x.state.fail=false;refreshButton(x).click();await settle();assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a first check goes on in the collapsed panel when no pool was known',async()=>{
 const x=await overview({ages:{},collapsible:true});try{
  x.state.ages.tank=0;let release;const held=new Promise(resolve=>release=resolve);x.state.part=()=>held;refreshButton(x).click();await settle();
  await x.click('[data-collapse-toggle]');release();await settle();assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a pool that failed can be read again while the check still reads another one',async()=>{
 const x=await setup({ssd:0,query:'?pool=vault',ages:{tank:7200,vault:7200}});try{
  let first,second;x.state.broken={vault:'I/O error'};x.state.hold=new Promise(resolve=>first=resolve);x.byText('Refresh pool').click();await settle();
  await x.click('[data-pool=tank]');x.byText('Refresh pool').click();await settle();
  x.state.hold=new Promise(resolve=>second=resolve);first();await settle();assert.deepEqual(x.inventory().at(-1).pools,['tank']);
  await x.click('[data-pool=vault]');x.byText('Actions').click();await settle();const button=x.byText('Refresh inventory');assert.ok(button);x.state.broken=null;x.state.hold=null;button.click();button.click();await settle();
  assert.equal(phase(x),'running');second();await settle();
  assert.deepEqual(x.inventory().slice(-2).map(c=>c.pools),[['tank'],['vault']]);assert.equal(phase(x),'done');
 }finally{x.close();}
});
test('a check ends with its own reads, not with automatic ones queued behind it',async()=>{
 const x=await setup({ssd:0,query:'?pool=tank'});try{
  let first,second;x.state.hold=new Promise(resolve=>first=resolve);x.byText('Refresh pool').click();await settle();x.app.refresh();
  x.state.hold=new Promise(resolve=>second=resolve);first();await settle();
  assert.equal(phase(x),'done');assert.equal(label(x),null);assert.equal(refreshButton(x).getAttribute('aria-busy'),'true','the automatic read still runs');
  x.state.fail=true;second();await settle();assert.equal(phase(x),'done');assert.equal(refreshButton(x).getAttribute('aria-busy'),'false');
 }finally{x.close();}
});
test('the error ends as soon as the pool that failed is known to be gone, also when the read then fails',async()=>{
 const x=await overview();try{
  x.state.broken={vault:'I/O error'};refreshButton(x).click();await settle();assert.equal(phase(x),'failed');
  let release;const held=new Promise((_,reject)=>release=reject);held.catch(()=>{});delete x.state.ages.vault;x.state.part=()=>held;x.app.refresh();await settle();assert.equal(phase(x),'idle');
  release(Error('simulated timeout'));await settle();assert.equal(phase(x),'idle');
 }finally{x.close();}
});
