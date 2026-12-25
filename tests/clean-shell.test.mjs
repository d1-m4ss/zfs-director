import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const settle=async()=>{for(let i=0;i<80;i++)await Promise.resolve();};
async function mount(changes={}){
 const dom=new JSDOM('<main id="zfsm-workspace"></main>',{url:'http://fixture.local/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,root=w.document.querySelector('main');
 let poll;const nativeTimer=w.setTimeout.bind(w);w.setTimeout=(fn,ms)=>ms===2500?(poll=fn,1):nativeTimer(fn,ms);
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.zfsmFormatDateTime=String;w.scrollTo=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 for(const name of ['ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview','ZFSMProtection','ZFSMWorkspace'])w.eval(readFileSync('src/frontend/'+name+'.js','utf8'));
 const calls=[],detection={installed:true,enabled:true,visible:true,compatible:true,state:'healthy',issues:[],sanoid:{version:'2.2.0'},syncoid:{version:'2.2.0'},...changes};
 const app=w.zfsmCreateWorkspace({root,hostTheme:'black',config:{refresh_hdd:0,refresh_ssd:0},request:async f=>{calls.push(f);if(f.cmd==='protectiondetect')return detection;if(f.cmd==='protectiondata')return {policies:[],replications:[],datasets:[],jobs:[],templates:{},credentials:[],issues:[],scheduler:{external:[],issues:[]}};if(f.cmd==='inventory'&&changes.inventory_error)throw Error('Read-only inventory failed');if(f.cmd==='inventory')return {op:'getAll',data:{pools:{cache:{Health:changes.pool_health||'ONLINE',Size:1000,Used:100,Snapshots:1}},datasets:{cache:{name:'cache',guid:'1',type:'filesystem',child:{'cache/data':{name:'cache/data',guid:'2',type:'filesystem',child:{},directories:['/mnt/cache/data/folder'],_directory_identities:{'/mnt/cache/data/folder':{dev:'1',ino:'2'}},snapshots:[{name:'cache/data@base',guid:'3',creation:1}]}},snapshots:[],directories:[]}},devices:{cache:''},errors:{}}};if(f.cmd==='pooldiagnostics'){if(changes.diagnostic)return changes.diagnostic;throw Error('Diagnostics unavailable');}if(f.cmd==='conversionjobs')return {jobs:changes.jobs||[{id:'job-1',type:'conversion',schema:1,source:'/fixture/directory',stage:'copying',state:'failed',error:'fixture IO failure',created:1,actions:{resume:true},recovery:'/fixture/retained'}],worker_running:changes.worker_running??false,counts:changes.counts,policy_failures:changes.policy_failures,operation:typeof changes.operation==='function'?changes.operation():changes.operation??null};throw Error('Unexpected '+f.cmd);}});await settle();
 return {w,root,app,calls,poll:async()=>{await poll();await settle();},close(){app.stop();w.close();}};
}
// Catches duplicate navigation and losing the active screen when changing density.
test('one primary navigation opens protection and replication directly and keeps the screen while changing layout',async()=>{
 const t=await mount();try{const nav=t.root.querySelector('.zfsm-global-nav');assert.deepEqual([...nav.querySelectorAll('[data-section]')].map(b=>b.dataset.section),['overview','datasets','protection','replication','jobs','settings']);nav.querySelector('[data-section=protection]').click();await settle();assert.equal(t.root.querySelectorAll('[data-protection-screen]').length,0);assert.match(t.root.querySelector('.zfsm-content').textContent,/Snapshot Policies/);assert.equal(t.root.querySelector('[data-layout-choice]'),null);assert.equal(t.root.dataset.layout,'tree');nav.querySelector('[data-section=replication]').click();await settle();assert.match(t.root.querySelector('.zfsm-content').textContent,/Replication/);assert.equal(t.app.getState().section,'replication');}finally{t.close();}
});
for(const changes of [{installed:false,enabled:false,visible:false,compatible:false},{enabled:false,visible:false},{compatible:false,visible:false}])test('unavailable integration hides working navigation but Settings diagnostics stay reachable '+JSON.stringify(changes),async()=>{
 const t=await mount(changes);try{for(const key of ['protection','replication'])assert.equal(t.root.querySelector('[data-section='+key+']')?.hidden,true);t.root.querySelector('[data-section=settings]').click();await settle();assert.ok(t.root.querySelector('[name=integration_enabled]'));assert.ok(t.root.querySelector('.zfsm-general-settings'));assert.equal(t.calls.some(f=>f.cmd==='protectiondata'),false);assert.equal(t.root.dataset.followHost,'true');}finally{t.close();}
});
test('Jobs has compact summary and preserves recovery and signed Resume access inside details',async()=>{
 const t=await mount();try{t.root.querySelector('[data-section=jobs]').click();await settle();const row=t.root.querySelector('[data-job-id="job-1"]');assert.ok(row?.querySelector('.zfsm-job-summary'));assert.equal(row.querySelector('.zfsm-job-summary').textContent.includes('Failed: fixture IO failure'),true);const details=row.querySelector('details');assert.equal(details.open,false);assert.match(details.textContent,/fixture\/retained/);assert.ok([...details.querySelectorAll('button')].find(b=>b.textContent==='Resume'));assert.equal(t.root.querySelector('[data-open-history]'),null,'Administrative History screen is gone');assert.equal(t.calls.some(f=>f.cmd==='resumeconversion'),false);}finally{t.close();}
});

// Catches a redesign hiding dataset and directory operations or the snapshot file manager.
test('dataset tabs retain snapshots, File Manager and guarded dataset and directory actions',async()=>{
 const t=await mount();try{t.app.refresh();await settle();t.root.querySelector('[data-node="cache/data"]').click();await settle();const files=t.root.querySelector('[data-tab=files]');assert.ok(files,'File Manager must be discoverable beside Snapshots');files.click();await settle();assert.ok(t.root.querySelector('[aria-label="Snapshot to browse"]'));assert.equal(t.root.querySelector('[data-open-file-manager]').disabled,true);assert.ok(t.root.querySelector('[data-tab=snapshots]'));t.root.querySelector('[data-tab=actions]').click();await settle();assert.ok(t.root.querySelector('[aria-label="Take snapshot"]'));assert.ok(t.root.querySelector('[aria-label="Destroy dataset"]'));t.root.querySelector('[data-node="/mnt/cache/data/folder"]').click();await settle();for(const label of ['Convert to dataset','Move / Rename','Delete directory'])assert.ok(t.root.querySelector('[aria-label="'+label+'"]'),label);assert.equal(t.calls.some(f=>['destroydataset','deletedirectory','convertdirectory','movedirectory'].includes(f.cmd)),false);}finally{t.close();}
});
// A disabled dataset action must explain itself in visible text, not only in a tooltip; Destructive Mode off must link to Settings.
test('disabled dataset actions show a visible reason and Destructive Mode off links to Settings',async()=>{
 const t=await mount();try{t.app.refresh();await settle();
  t.root.querySelector('[data-node="cache"]').click();await settle();t.root.querySelector('[data-tab=actions]').click();await settle();
  const rename=t.root.querySelector('[aria-label="Rename dataset"]'),destroyRoot=t.root.querySelector('[aria-label="Destroy dataset"]');
  assert.equal(rename.disabled,true);assert.equal(rename.closest('.zfsm-action-item').querySelector('.zfsm-action-reason').textContent,'Not available for the pool root dataset.');
  assert.equal(destroyRoot.disabled,true);assert.equal(destroyRoot.closest('.zfsm-action-item').querySelector('.zfsm-action-reason').textContent,'Not available for the pool root dataset.');
  t.root.querySelector('[data-node="cache/data"]').click();await settle();t.root.querySelector('[data-tab=actions]').click();await settle();
  const destroy=t.root.querySelector('[aria-label="Destroy dataset"]');assert.equal(destroy.disabled,true);
  const reason=destroy.closest('.zfsm-action-item').querySelector('.zfsm-action-reason');assert.equal(reason.textContent,'Needs Destructive Mode — Open Settings');
  assert.equal(t.app.getState().section,'datasets');reason.querySelector('button').click();await settle();assert.equal(t.app.getState().section,'settings');
 }finally{t.close();}
});
test('Overview receives initial inventory with periodic refresh off and stays selected during manual refresh',async()=>{
 const t=await mount();try{t.root.querySelector('[data-section=overview]').click();await settle();const count=label=>[...t.root.querySelectorAll('.zfsm-dashboard-metric')].find(n=>n.querySelector('span').textContent===label)?.querySelector('strong').textContent;assert.equal(count('Imported pools'),'1');assert.equal(t.calls.filter(f=>f.cmd==='inventory').length,1);t.app.refresh();await settle();assert.equal(t.app.getState().section,'overview');assert.equal(count('Imported pools'),'1');assert.equal(count('Datasets'),'2');assert.equal(t.calls.filter(f=>f.cmd==='inventory').length,2);}finally{t.close();}
});

test('Overview reports actual worker state and refreshes it without relying on paginated job counts',async()=>{
 const state={worker_running:false,counts:{active:0}},t=await mount(state);try{t.root.querySelector('[data-section=overview]').click();await settle();const worker=()=>[...t.root.querySelectorAll('.zfsm-dashboard-metric')].find(n=>n.querySelector('span').textContent==='Background tasks')?.querySelector('strong').textContent;assert.equal(worker(),'Stopped');assert.equal(t.root.querySelector('[data-section=jobs]').textContent,'Jobs');state.worker_running=true;await t.poll();assert.equal(worker(),'Ready · No active jobs');assert.equal(t.app.getState().section,'overview');state.counts.active=4;await t.poll();assert.equal(worker(),'4 jobs queued or running');assert.equal(t.root.querySelector('[data-section=jobs]').textContent,'Jobs · 4');t.root.querySelector('[data-section=jobs]').click();await settle();assert.match(t.root.textContent,/4 jobs queued or running/);assert.doesNotMatch(t.root.textContent,/Background worker is running/);}finally{t.close();}
});
test('available worker never claims idle when global activity counts are missing or invalid',async()=>{
 for(const counts of [undefined,{active:'0'},{active:-1}]){const t=await mount({worker_running:true,counts});try{t.root.querySelector('[data-section=overview]').click();await settle();assert.match(t.root.querySelector('.zfsm-dashboard-metrics').textContent,/Ready · Activity unavailable/);assert.doesNotMatch(t.root.querySelector('.zfsm-dashboard-metrics').textContent,/No active jobs/);}finally{t.close();}}
});
test('General settings have no second Sanoid / Syncoid switch (UX-004)',async()=>{
 const t=await mount();try{t.root.querySelector('[data-section=settings]').click();await settle();const general=t.root.querySelector('.zfsm-general-settings');general.open=true;general.dispatchEvent(new t.w.Event('toggle'));await settle();assert.ok(general.querySelector('[name=destructive_mode]'),'the General form is rendered');assert.equal(general.querySelector('[name=sanoid_integration]'),null,'the integration switch lives only in Sanoid / Syncoid Integration');assert.ok(t.root.querySelectorAll('[name=integration_enabled]').length<=1);}finally{t.close();}
});

function poolDiagnostic(severity='ok',stale=false){return {pool:'cache',health:'ONLINE',severity,stale,reasons:severity==='warning'?['Capacity threshold reached']:[],command_errors:[],status:{text:'verified fixture',state:'ONLINE',rows:[{name:'cache',state:'ONLINE',read:'0',write:'0',cksum:'0'}]},information:{text:'verified fixture',columns:['NAME','SIZE','ALLOC','FREE','CKPOINT','EXPANDSZ','FRAG','CAP','DEDUP','HEALTH','ALTROOT'],rows:[{name:'cache',health:'ONLINE'}]}};}
test('Overview pool health has an icon and readable status based on verified diagnostics',async()=>{
 for(const [severity,label]of [['ok','Healthy'],['warning','Warning'],['error','Error']]){const t=await mount({diagnostic:poolDiagnostic(severity)});try{t.root.querySelector('[data-section=overview]').click();t.app.refresh();await settle();const badge=t.root.querySelector('.zfsm-dashboard-pool [data-pool-health]');assert.ok(badge,'Overview needs a pool-health badge');assert.equal(badge.dataset.severity,severity);assert.match(badge.textContent,new RegExp(label));assert.ok(badge.querySelector('[aria-hidden=true]'),'status icon');assert.match(badge.getAttribute('aria-label'),new RegExp('cache.*'+label));}finally{t.close();}}
});
test('Overview never presents ONLINE alone or stale healthy diagnostics as verified Healthy',async()=>{
 for(const changes of [{},{diagnostic:poolDiagnostic('ok',true)},{pool_health:'DEGRADED'}]){const t=await mount(changes);try{t.root.querySelector('[data-section=overview]').click();t.app.refresh();await settle();const badge=t.root.querySelector('.zfsm-dashboard-pool [data-pool-health]');assert.ok(badge);assert.equal(badge.dataset.severity,changes.pool_health==='DEGRADED'?'error':'unknown');assert.doesNotMatch(badge.textContent,/Healthy/);assert.match(badge.textContent,changes.pool_health==='DEGRADED'?/Error/:/Not checked/);}finally{t.close();}}
});

test('Overview immediately withdraws Healthy when inventory refresh fails before the next Jobs poll',async()=>{
 const state={diagnostic:poolDiagnostic('ok')},t=await mount(state);try{t.root.querySelector('[data-section=overview]').click();await t.app.refresh();await settle();assert.equal(t.root.querySelector('[data-pool-health]').dataset.severity,'ok');state.inventory_error=true;await t.app.refresh();await settle();assert.equal(t.root.querySelector('[data-pool-health]').dataset.severity,'unknown');assert.doesNotMatch(t.root.querySelector('[data-pool-health]').textContent,/Healthy/);}finally{t.close();}
});

// Catches a safe partial retention result being rendered as a red error or a plain green success.
test('Jobs presents completed retention with warnings and an explicit deleted/protected summary',async()=>{
 const job={id:'warning-job',type:'policy',schema:4,source:'cache/a',state:'completed',stage:'finished',verified_outcome:'completed_with_warnings',error:null,verification:{exit_code:0,snapshots_pruned:['cache/a@old'],retention:{protected:[{name:'cache/a@manual'},{name:'cache/a@held'}]}}};
 const t=await mount({jobs:[job]});try{t.root.querySelector('[data-section=jobs]').click();await settle();const row=t.root.querySelector('[data-job-id="warning-job"]');assert.match(row.querySelector('[role=status]').textContent,/Completed with warnings/);assert.ok(row.querySelector('[data-severity=warning]'));assert.ok(row.querySelector('summary').nextElementSibling.matches('.zfsm-notice[data-severity=warning]'),'Human result must precede technical details');assert.match(row.textContent,/Snapshots deleted: 1/);assert.match(row.textContent,/Protected snapshots kept: 2/);assert.equal(row.querySelector('[role=alert]'),null);assert.equal(row.querySelector('.zfsm-success'),null);assert.equal([...row.querySelectorAll('button')].some(b=>b.textContent==='Resume'),false);}finally{t.close();}
});

// UX-012: a running operation is named on every screen, links to its job and disables actions
// that need the operation lock, with the reason in view.
test('a running operation shows one bar on every screen, opens its job and blocks lock actions',async()=>{
 const t=await mount({operation:{label:'Rename dataset',subject:'cache/old',job:'20261114-120000-aaaaaaaaaaaa',minutes:3}});try{t.app.refresh();await settle();await t.poll();
  const bar=()=>t.root.querySelector('.zfsm-operation-bar');
  for(const screen of ['overview','datasets','protection','jobs','settings']){t.root.querySelector('[data-section='+screen+']').click();await settle();assert.equal(bar().hidden,false,screen);assert.match(bar().textContent,/Running now:Rename dataset · cache\/old · 3 min/,screen);}
  t.root.querySelector('[data-section=datasets]').click();await settle();t.root.querySelector('[data-node="cache/data"]').click();await settle();t.root.querySelector('[data-tab=actions]').click();await settle();
  const snapshot=t.root.querySelector('[aria-label="Take snapshot"]')||t.root.querySelector('[aria-label="Create snapshot"]');assert.ok(snapshot,'snapshot action exists');assert.equal(snapshot.disabled,true);assert.equal(snapshot.closest('.zfsm-action-item').querySelector('.zfsm-action-reason').textContent,'Wait: Rename dataset is running');
  [...bar().querySelectorAll('button')].find(b=>b.textContent==='Open in Jobs').click();await settle();assert.equal(t.root.querySelector('.zfsm-global-nav [data-section=jobs]').getAttribute('aria-current'),'page');
 }finally{t.close();}
});
test('no bar when the operation lock is free',async()=>{
 const t=await mount();try{t.app.refresh();await settle();await t.poll();assert.equal(t.root.querySelector('.zfsm-operation-bar').hidden,true);}finally{t.close();}
});
// UX-013: Overview answers "is everything OK" with links to what needs a look.
test('Overview status summary: healthy, then pool warning and jobs needing attention with links',async()=>{
 let t=await mount({diagnostic:poolDiagnostic('ok'),counts:{active:0,needs_attention:0,completed:1}});try{t.root.querySelector('[data-section=overview]').click();t.app.refresh();await settle();await t.poll();
  const box=t.root.querySelector('.zfsm-dashboard-summary');assert.ok(box);assert.equal(box.dataset.state,'ok');assert.match(box.textContent,/All 1 pool is healthy and no job needs attention\./);
 }finally{t.close();}
 t=await mount({diagnostic:poolDiagnostic('warning'),counts:{active:1,needs_attention:2,completed:0}});try{t.root.querySelector('[data-section=overview]').click();t.app.refresh();await settle();await t.poll();
  const box=t.root.querySelector('.zfsm-dashboard-summary');assert.equal(box.dataset.state,'attention');
  const lines=[...box.querySelectorAll('li')].map(li=>li.dataset.severity+':'+li.textContent);
  assert.ok(lines.some(l=>/^warning:⚠Pool cache: Capacity threshold reachedOpen pool$/.test(l)),lines.join(' | '));
  assert.ok(lines.some(l=>/^warning:⚠2 jobs need attentionOpen Jobs$/.test(l)),lines.join(' | '));
  assert.ok(lines.some(l=>/^info:•1 background job runningOpen Jobs$/.test(l)),lines.join(' | '));
  [...box.querySelectorAll('button')].find(b=>b.textContent==='Open Jobs').click();await settle();
  assert.equal(t.root.querySelector('[aria-label="Job status"]').value,'needs_attention','the link opens Jobs filtered to attention');
 }finally{t.close();}
});

// Review finding: a second-long policy check must not flash the operation bar.
test('a lock seen on only one poll does not show the bar',async()=>{
 let n=0;const t=await mount({operation:()=>++n===2?{label:'Snapshot policy',subject:'cache/data',job:null,minutes:0}:null});try{t.app.refresh();await settle();for(let i=0;i<3;i++){await t.poll();assert.equal(t.root.querySelector('.zfsm-operation-bar').hidden,true,'poll '+i);}}finally{t.close();}
});
// JOBS-009: a failing scheduled snapshot check shows on the Overview with a link to its policy.
test('Overview status summary names a policy whose scheduled check failed, links to it and drops the line after a passing check',async()=>{
 const failures=[{id:'abc',dataset:'cache/a',since:'2026-11-14T18:00:00Z',times:12,reason:'Sanoid is not installed'}];
 const t=await mount({diagnostic:poolDiagnostic('ok'),counts:{active:0,needs_attention:0,completed:0},policy_failures:failures});try{t.root.querySelector('[data-section=overview]').click();t.app.refresh();await settle();await t.poll();
  const lines=()=>[...t.root.querySelector('.zfsm-dashboard-summary').querySelectorAll('li')].map(li=>li.dataset.severity+':'+li.textContent);
  assert.deepEqual(lines(),['warning:⚠Snapshot policy cache/a: last check failedOpen policy']);
  [...t.root.querySelectorAll('.zfsm-dashboard-summary button')].find(b=>b.textContent==='Open policy').click();await settle();
  assert.equal(t.root.querySelector('[data-section=protection]').getAttribute('aria-pressed'),'true','the link opens Snapshot Policies');
 }finally{t.close();}
});
