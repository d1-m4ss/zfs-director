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

async function setup({hdd=0,ssd=30,ages={tank:5000,vault:7200},query='?pool=vault',jobs=[],media={tank:'ssd',vault:'hdd'},hidden=false,answers={},protection=false,collapsible=false}={}){
 const dom=new JSDOM('<main id="root"></main>',{url:'http://fixture.local/'+query,runScripts:'outside-only',pretendToBeVisual:!hidden}),w=dom.window,root=w.document.querySelector('main');
 const timers=new Map(),calls=[];let sequence=0;
 w.setTimeout=(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;};w.clearTimeout=id=>timers.delete(id);
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.scrollTo=()=>{};w.ResizeObserver=class{observe(){}disconnect(){}};
 w.zfsmFormatDateTime=()=>'26-12-2026 20:06';w.zfsmFormatTime=()=>'20:06';installDialogs(w);
 for(const name of ['ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview',...(protection?['ZFSMProtection']:[]),'ZFSMWorkspace'])w.eval(readFileSync('src/frontend/'+name+'.js','utf8'));
 const state={ages:{...ages},fail:false,hold:null,guids:{tank:'2',vault:'3'}};
 const answer=(names,isStored)=>{
  const data={pools:{},datasets:{},devices:{},errors:{}};
  for(const name of names){
   const age=isStored?state.ages[name]:0,known=age!==null&&age!==undefined;
   data.pools[name]={Health:'ONLINE',Size:1000,Used:100,Media:media[name],MountPoint:known?'/mnt/'+name:'',Snapshots:known?1:null,CheckedAt:known?NOW-age:null};
   data.datasets[name]=known?tree(name,state.guids[name]):{};data.devices[name]=name+'-disk';
  }
  return data;
 };
 const request=async fields=>{
  calls.push(structuredClone(fields));
  if(fields.cmd==='inventory'){
   if(state.fail)throw Error('simulated timeout');
   if(state.hold&&!fields.stored)await state.hold;
   const all=Object.keys(state.ages),names=fields.pools?fields.pools.filter(name=>all.includes(name)):all;
   if(fields.stored)return {op:'getAll',stored:true,now:NOW,data:answer(all,true)};
   for(const name of names)state.ages[name]=0;
   return {op:'getAll',now:NOW,data:answer(names,false),...(fields.pools?{imported:Object.fromEntries(all.map(name=>[name,{Health:'ONLINE',Size:1000,Used:100}]))}:{})};
  }
  if(fields.cmd==='pooldiagnostics')throw Error('unavailable');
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
 return {w,root,app,calls,state,timers,click,byText,inventory,reads,jobs,
  status:()=>root.querySelector('.zfsm-refresh-status').textContent,
  notice:()=>root.querySelector('.zfsm-stored-notice'),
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

test('a recent stored result of an automatically refreshed pool waits for its interval without a notice',async()=>{
 const x=await setup({ages:{tank:10,vault:7200},query:'?pool=tank'});try{
  assert.deepEqual(x.inventory(),[stored]);
  assert.equal(x.notice(),null);assert.match(x.status(),/^Last checked just now/);
  assert.equal(x.root.querySelector('[data-section=create]').disabled,true,'stored data never allows a change');
  assert.equal([...x.timers.values()].filter(t=>t.ms===20000).length,1);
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

test('each media group has its own timer and nothing is read while the page is hidden',async()=>{
 const x=await setup({hdd:300,ssd:30,ages:{tank:10,vault:60}});try{
  assert.deepEqual(x.inventory(),[stored]);
  assert.deepEqual([...x.timers.values()].map(t=>t.ms).filter(ms=>ms>5000).sort((a,b)=>a-b),[20000,240000]);
  Object.defineProperty(x.w.document,'hidden',{configurable:true,get:()=>true});
  await x.fire();assert.equal(x.inventory().length,1);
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
  await x.click('[aria-label=Refresh]');assert.deepEqual(asked().at(-1),{cmd:'protectiondata'});
  assert.deepEqual(x.reads('vault'),[]);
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
  x.byText('Refresh pool').click();await settle();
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
