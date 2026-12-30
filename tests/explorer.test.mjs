import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {runtime} from './php-runtime.mjs';

const settle=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const entry=(name,overrides={})=>({name,path:name,type:'file',size:10,mtime:1700000000,available:true,...overrides});
const button=(root,name)=>[...root.querySelectorAll('button')].find(node=>node.getAttribute('aria-label')===name);
test('operation summary precedes a paginated file list and keeps details collapsed',async()=>{
 const f=await explorer(Array.from({length:1001},(_,i)=>entry('file-'+i)));try{
  f.app.updateJobs([{id:'zip1',snapshot:'cache/data@base',type:'archive',state:'running',progress:{percent:43}}]);
  const activity=f.root.querySelector('.zfsm-explorer-jobs'),list=f.root.querySelector('.zfsm-explorer-list');
  assert.ok(activity.compareDocumentPosition(list)&f.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.match(activity.querySelector('[role=status]').textContent,/ZIP.*Running.*43%/);
  assert.equal(activity.querySelector('details').open,false);assert.equal(f.root.querySelectorAll('tr[data-entry]').length,200);
 }finally{f.close();}
});
test('ready ZIP stays downloadable above files and progress updates preserve focused action and open details',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const job={id:'zip1',snapshot:'cache/data@base',type:'archive',state:'completed',expires:Date.now()/1000+3600};
  f.app.updateJobs([job]);const download=button(f.root,'Download ZIP'),details=f.root.querySelector('.zfsm-explorer-jobs details');assert.ok(download);assert.ok(details);
  details.open=true;download.focus();f.app.updateJobs([{...job,updated:1}]);
  assert.equal(f.w.document.activeElement,download);assert.equal(details.open,true);
  download.click();await settle();assert.deepEqual(f.downloads,[{cmd:'downloadsnapshotarchive',job_id:'zip1'}]);
  f.app.updateJobs([{...job,archive_removed:true}]);assert.equal(download.hidden,true);assert.match(f.root.querySelector('.zfsm-explorer-job-summary').textContent,/expired/i);
 }finally{f.close();}
});
test('an older failed operation remains visible ahead of newer successes and does not render error HTML',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.app.updateJobs([{id:'a',snapshot:'cache/data@base',type:'restore',state:'recovery_required',error:'<img src=x> Copy failed',target:'/mnt/cache/data/'+('long/'.repeat(80))},...['b','c','d','e'].map(id=>({id,snapshot:'cache/data@base',type:'restore',state:'completed'}))]);
  const activity=f.root.querySelector('.zfsm-explorer-jobs');assert.match(activity.querySelector('[role=alert]').textContent,/1 operation.*needs attention/i);assert.match(f.root.textContent,/Copy failed/);assert.equal(f.root.querySelector('img'),null);
 }finally{f.close();}
});
test('restore review replaces the file area and closing it returns to the retained selection',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();button(f.root,'Restore selected').click();
  assert.equal(f.root.querySelector('.zfsm-explorer-list').hidden,true);
  assert.ok(f.root.querySelector('.zfsm-explorer-body .zfsm-explorer-restore'));
  button(f.root,'Review restore').click();await settle();assert.ok(f.root.querySelector('.zfsm-restore-review'));
  button(f.root,'Close restore form').click();assert.equal(f.root.querySelector('.zfsm-explorer-list').hidden,false);assert.deepEqual(Array.from(f.app.getState().selection),['notes.txt']);
 }finally{f.close();}
});
test('latest journal state wins and old failures stay marked until details are viewed',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const base={snapshot:'cache/data@base',type:'restore'},failed={...base,id:'1',state:'failed',error:'Permission denied'};
  f.app.updateJobs([failed,{...base,id:'2',state:'completed'}]);assert.equal(f.root.querySelector('.zfsm-explorer-job-summary>[role=status]').textContent,'Restore · Completed');assert.equal(button(f.root,'Operation errors').hidden,false);
  button(f.root,'Operation errors').click();assert.equal(button(f.root,'Operation errors').hidden,true);
  f.app.updateJobs([{...failed,error:'New copy failure'}]);assert.equal(button(f.root,'Operation errors').hidden,true,'Details is open and displays the new failure');
  f.root.querySelector('details').open=false;f.app.updateJobs([{...failed,error:'Another failure'}]);assert.equal(button(f.root,'Operation errors').hidden,false);
  assert.equal(f.calls.filter(c=>['cancelrestore','restoresnapshotfiles','archivesnapshotfiles'].includes(c.cmd)).length,0);
 }finally{f.close();}
});
test('offscreen folder selection remains explicit and can be reviewed and removed before ZIP',async()=>{
 const f=await explorer([entry('folder',{type:'directory'}),entry('inside.txt',{path:'folder/inside.txt'})]);try{
  const check=f.root.querySelector('[aria-label="Select folder"]');check.checked=true;check.dispatchEvent(new f.w.Event('change'));button(f.root,'Open folder').click();await settle();
  assert.match(button(f.root,'Review selected files').textContent,/Selected: 1 folder/);assert.match(f.root.querySelector('.zfsm-explorer-selection-context').textContent,/1 outside this view/);
  button(f.root,'Review selected files').click();assert.equal(f.root.querySelector('.zfsm-explorer-list').hidden,true);assert.match(f.root.querySelector('.zfsm-explorer-selection-review').textContent,/folder/);
  button(f.root,'Remove selected folder').click();assert.equal(f.app.getState().selection.length,0);assert.equal(button(f.root,'Download selected as ZIP').disabled,true);assert.equal(f.calls.filter(c=>c.cmd==='archivesnapshotfiles').length,0);
  button(f.root,'Back to files').click();assert.equal(f.root.querySelector('.zfsm-explorer-list').hidden,false);
 }finally{f.close();}
});
test('successful inventory recovery clears only the obsolete availability warning',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.app.setAvailable(false);assert.match(f.root.textContent,/Snapshot inventory is unavailable/);
  f.app.setAvailable(true);assert.doesNotMatch(f.root.textContent,/Snapshot inventory is unavailable/);assert.equal(button(f.root,'Select page').disabled,false);
 }finally{f.close();}
});
test('inventory recovery preserves an unrelated file backend error',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.app.setAvailable(false);f.model.failure='snapshotfiles';button(f.root,'Refresh files').click();await settle();
  f.app.setAvailable(true);assert.match(f.root.textContent,/Backend unavailable/);assert.equal(button(f.root,'Select page').disabled,true);
 }finally{f.close();}
});
test('file type filter keeps selections outside its visible result set',async()=>{
 const f=await explorer([entry('notes.txt'),entry('folder',{type:'directory'})]);try{
  button(f.root,'Select page').click();const kind=f.root.querySelector('[aria-label="File types"]');assert.ok(kind);kind.value='file';kind.dispatchEvent(new f.w.Event('change'));await settle();
  assert.equal(f.root.querySelectorAll('tr[data-entry]').length,1);assert.equal(f.calls.at(-1).kind,'file');assert.equal(f.app.getState().selection.length,2);
  kind.value='directory';kind.dispatchEvent(new f.w.Event('change'));await settle();assert.equal(f.root.querySelector('tr[data-entry]').dataset.entry,'folder');assert.equal(f.app.getState().selection.length,2);
 }finally{f.close();}
});
async function explorer(entries=[],settings={}) {
 const instance=new JSDOM('<main id="files"></main>',{url:'http://fixture.local',runScripts:'outside-only',pretendToBeVisual:true}),w=instance.window,root=w.document.querySelector('main'),calls=[],downloads=[],timers=new Map();
 let timer=0;
 w.setTimeout=(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;};w.clearTimeout=id=>timers.delete(id);
 w.zfsmFormatDateTime=String;w.eval(readFileSync('src/frontend/ZFSMExplorer.js','utf8'));
 const model={entries,restore:true,guid:'18446744073709551615',failure:null,pause:null,estimate:{},downloadErrors:[],...settings};
 const request=async data=>{
  calls.push(structuredClone(data));if(model.failure===data.cmd)throw Error('Backend unavailable');if(model.pause&&model.pause.cmd===data.cmd)await model.pause.promise;
  if(data.cmd==='snapshotfiles'){
   let list=model.entries.filter(row=>!data.kind||data.kind==='all'||row.type===data.kind).filter(row=>(row.path.includes('/')?row.path.slice(0,row.path.lastIndexOf('/')):'')===data.path).filter(row=>data.hidden==='1'||!row.name.startsWith('.')).filter(row=>row.name.toLowerCase().includes(data.filter.toLowerCase()));
   list.sort((a,b)=>(data.sort==='name'?a.name.localeCompare(b.name):a[data.sort]-b[data.sort])*(data.direction==='desc'?-1:1));
   return {snapshot:data.snapshot,path:data.path,snapshot_guid:model.guid,restore_available:model.restore,entries:list.slice(Number(data.offset),Number(data.offset)+200).map(e=>({...e})),total:list.length};
  }
  if(data.cmd==='snapshotarchiveestimate')return {bytes:10,files:1,directories:0,symlinks:0,entries:1,limit:536870912,delivery:model.restore?'archive':'stream',reason:model.restore?null:'readonly',...model.estimate};
  if(data.cmd==='snapshotfileinfo')return {ready:true,size:model.entries.find(row=>row.path===data.path)?.size};
  if(data.cmd==='archivesnapshotfiles')return {succeeded:{archive:0},failed:{},job:{id:'archive1',type:'archive',state:'queued',snapshot:data.snapshot}};
  if(data.cmd==='previewrestore')return {id:'preview1',token:'signed',selection:data.selection,files:data.selection.length,bytes:10,target:'/mnt/cache/data/restored',conflicts:[],links:model.previewLinks||[],symlinks:(model.previewLinks||[]).length};
  if(data.cmd==='restoresnapshotfiles')return {succeeded:{restore:0},failed:{},job:{id:'restore1',type:'restore',state:'queued'}};
  throw Error('Unexpected command '+data.cmd);
 };
 const app=w.zfsmCreateSnapshotExplorer({host:root,snapshot:'cache/data@base',request,download:async(data,onError)=>{downloads.push(structuredClone(data));model.downloadErrors.push(onError);},getConfig:()=>({destructive_mode:1}),onClose(){},onJobs(){},askBeforeRead:model.ask});await settle();
 return {instance,w,root,calls,downloads,model,app,flush:async()=>{for(const {fn} of [...timers.values()])fn();timers.clear();await settle();},timers,tick:async ms=>{for(const [id,item] of [...timers])if(item.ms===ms){timers.delete(id);item.fn();}await settle();},close:()=>{app.dispose();instance.window.close();}};
}
for(const count of [0,1,14,200,1001])test('top controls and page totals for '+count+' files',async()=>{
 const fixture=await explorer(Array.from({length:count},(_,i)=>entry('file-'+String(i).padStart(4,'0'))));const{root,w}=fixture;
 try {
  const controls=root.querySelector('.zfsm-explorer-controls'),table=root.querySelector('.zfsm-file-table');assert.ok(controls,'selection/pagination toolbar exists');assert.ok(controls.compareDocumentPosition(table)&w.Node.DOCUMENT_POSITION_FOLLOWING,'toolbar precedes table');
  assert.match(controls.textContent,new RegExp('Page 1 / '+Math.max(1,Math.ceil(count/200))));assert.match(controls.textContent,new RegExp(count?'Items 1–'+Math.min(200,count)+' of '+count:'Items 0 of 0'));
  assert.equal(button(root,'Select page').disabled,count===0);assert.equal(button(root,'Previous page').disabled,true);assert.equal(button(root,'Next page').disabled,count<=200);
 }finally{fixture.close();}
});
test('selection spans pages; Select page affects only current page',async()=>{
 const f=await explorer(Array.from({length:205},(_,i)=>entry('file-'+String(i).padStart(3,'0'))));try{
  button(f.root,'Select page').click();assert.equal(f.app.getState().selection.length,200);button(f.root,'Next page').click();await settle();assert.equal(f.app.getState().selection.length,200);assert.equal(f.root.querySelectorAll('tr[data-entry]').length,5);
  button(f.root,'Select page').click();assert.equal(f.app.getState().selection.length,205);assert.match(f.root.querySelector('.zfsm-explorer-controls').textContent,/Selected: 205/);
  button(f.root,'Previous page').click();await settle();assert.equal(f.root.querySelectorAll('input[type=checkbox]:checked').length,200);button(f.root,'Clear selection').click();assert.equal(f.app.getState().selection.length,0);
 }finally{f.close();}
});
for(const restore of [true,false])test('single file direct download on '+(restore?'writable':'readonly')+' dataset',async()=>{
 const f=await explorer([entry('notes.txt')],{restore});try{
  button(f.root,'Download file notes.txt')?.click();await settle();assert.equal(f.calls.filter(c=>c.cmd==='snapshotfileinfo').length,1);assert.equal(f.downloads.length,1);assert.equal(f.downloads[0].cmd,'downloadsnapshotfile');assert.equal(f.downloads[0].snapshot_guid,'18446744073709551615');assert.equal(f.calls.filter(c=>c.cmd==='archivesnapshotfiles').length,0);
 }finally{f.close();}
});
test('folder is explicitly ZIP; selection ZIP and restore controls remain',async()=>{
 const f=await explorer([entry('folder',{type:'directory',size:0})]);try{
  button(f.root,'Prepare ZIP folder')?.click();await settle();assert.equal(f.calls.filter(c=>c.cmd==='archivesnapshotfiles').length,1);assert.deepEqual(f.calls.find(c=>c.cmd==='archivesnapshotfiles').selection,['folder']);assert.equal(f.downloads.length,0);
  assert.ok(button(f.root,'Restore selected'));assert.ok(button(f.root,'Download selected as ZIP'));
 }finally{f.close();}
});
test('refresh removes changed or missing selected entries after a complete listing',async()=>{
 const f=await explorer([entry('changed'),entry('missing'),entry('keep')]);try{
  button(f.root,'Select page').click();f.model.entries=[entry('changed',{mtime:1700000001}),entry('keep')];button(f.root,'Refresh files').click();await settle();assert.deepEqual(Array.from(f.app.getState().selection),['keep']);assert.match(f.root.textContent,/selection.*changed|changed.*selection/i);
 }finally{f.close();}
});
test('filtering preserves offscreen selection; navigating folders preserves paths',async()=>{
 const f=await explorer([entry('notes.txt'),entry('folder',{type:'directory'}),entry('inside.txt',{path:'folder/inside.txt'})]);try{
  const check=f.root.querySelector('[aria-label="Select notes.txt"]');check.checked=true;check.dispatchEvent(new f.w.Event('change'));
  const filter=f.root.querySelector('[aria-label="Filter names"]');filter.value='folder';filter.dispatchEvent(new f.w.Event('input'));await f.flush();assert.deepEqual(Array.from(f.app.getState().selection),['notes.txt']);
  button(f.root,'Open folder').click();await settle();button(f.root,'Select page').click();assert.deepEqual(Array.from(f.app.getState().selection),['notes.txt','folder/inside.txt']);button(f.root,'Snapshot root').click();await settle();assert.equal(f.root.querySelector('[aria-label="Select notes.txt"]').checked,true);
 }finally{f.close();}
});
test('loading and inventory loss disable download and bulk action dispatch',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();let resolve;f.model.pause={cmd:'snapshotfiles',promise:new Promise(r=>resolve=r)};button(f.root,'Refresh files').click();
  assert.equal(button(f.root,'Download selected as ZIP').disabled,true);button(f.root,'Download file notes.txt')?.click();await settle();assert.equal(f.downloads.length,0);assert.equal(f.calls.filter(c=>c.cmd==='snapshotfileinfo').length,0);
  resolve();await settle();f.app.setAvailable(false);assert.equal(button(f.root,'Select page').disabled,true);button(f.root,'Download file notes.txt')?.click();await settle();assert.equal(f.downloads.length,0);
 }finally{f.close();}
});
test('direct download rejects changed size and duplicate submission without retries',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  let resolve;f.model.pause={cmd:'snapshotfileinfo',promise:new Promise(r=>resolve=r)};const direct=button(f.root,'Download file notes.txt');direct?.click();direct?.click();await settle();assert.equal(f.calls.filter(c=>c.cmd==='snapshotfileinfo').length,1);
  f.model.entries=[entry('notes.txt',{size:11})];resolve();await settle();assert.equal(f.downloads.length,0);assert.match(f.root.textContent,/changed|refresh/i);
 }finally{f.close();}
});
test('failed ZIP is explicit and does not retry',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();f.model.failure='archivesnapshotfiles';button(f.root,'Download selected as ZIP').click();await settle();assert.match(f.root.querySelector('[role=alert]').textContent,/Backend unavailable/);assert.equal(f.calls.filter(c=>c.cmd==='archivesnapshotfiles').length,1);
 }finally{f.close();}
});
test('special links and Unicode names render as text without unsupported downloads',async()=>{
 const f=await explorer([entry('<img src=x onerror=alert(1)>.txt'),entry('Привет мир.txt'),entry('pipe',{type:'special',available:false}),entry('link',{type:'symlink',available:false})]);try{
  assert.equal(f.root.querySelectorAll('tr[data-entry]').length,4);assert.equal(f.root.querySelector('img'),null);assert.ok(button(f.root,'Download file Привет мир.txt'));assert.equal(button(f.root,'Download file pipe'),undefined);assert.equal(f.root.querySelector('[aria-label="Select link"]').disabled,true);
 }finally{f.close();}
});
test('safe symlinks are selectable, reviewed with their targets, and unsafe links stay refused',async()=>{
 const f=await explorer([entry('notes.txt'),entry('safe-link',{type:'symlink',size:9,available:true}),entry('unsafe-link',{type:'symlink',size:4,available:false}),entry('pipe',{type:'special',size:0,available:false})]);try{
  const safe=f.root.querySelector('[aria-label="Select safe-link"]'),unsafe=f.root.querySelector('[aria-label="Select unsafe-link"]');assert.equal(safe.disabled,false);assert.equal(unsafe.disabled,true);
  const rowSafe=f.root.querySelector('tr[data-entry="safe-link"]'),rowUnsafe=f.root.querySelector('tr[data-entry="unsafe-link"]'),rowPipe=f.root.querySelector('tr[data-entry="pipe"]');
  assert.match(rowSafe.textContent,/Symbolic link · restored as a link, not followed/);assert.match(rowUnsafe.textContent,/Symbolic link · not selectable \(absolute, escaping or unsupported target\)/);assert.match(rowPipe.textContent,/Unavailable or unsupported/);
  assert.equal(safe.closest('tr').querySelector('[data-icon="link"]')!==null,true);assert.equal(rowSafe.querySelector('[data-icon="download"]'),null);assert.equal(rowSafe.querySelector('[data-icon="archive"]'),null);
  safe.checked=true;safe.dispatchEvent(new f.w.Event('change'));assert.match(button(f.root,'Review selected files').textContent,/Selected: 1 symlink/);
  button(f.root,'Review selected files').click();assert.match(f.root.querySelector('.zfsm-explorer-selection-review').textContent,/safe-link/);assert.ok(f.root.querySelector('.zfsm-explorer-selection-review [data-icon="link"]'));
  f.model.previewLinks=[{path:'safe-link',target:'notes.txt'}];
  button(f.root,'Restore selected').click();button(f.root,'Review restore').click();await settle();
  const review=f.root.querySelector('.zfsm-restore-review');assert.match(review.textContent,/1 files · 1 symbolic link · 10 B/);assert.match(review.textContent,/Symbolic links \(restored as links; targets are not followed\)/);assert.match(review.querySelector('.zfsm-links').textContent,/safe-link → notes\.txt/);
  f.model.previewLinks=[{path:'safe-link',target:42}];button(f.root,'Close restore form').click();button(f.root,'Restore selected').click();button(f.root,'Review restore').click();await settle();
  assert.match(f.root.querySelector('[role=alert]').textContent,/Invalid restore preview/);assert.equal(f.calls.filter(c=>c.cmd==='restoresnapshotfiles').length,0);
 }finally{f.close();}
});
test('file inventory error blocks all mutations until a fresh successful read',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();f.model.failure='snapshotfiles';button(f.root,'Refresh files').click();await settle();assert.match(f.root.querySelector('[role=alert]').textContent,/Backend unavailable/);assert.equal(button(f.root,'Download selected as ZIP').disabled,true);assert.equal(button(f.root,'Restore selected').disabled,true);assert.equal(button(f.root,'Select page').disabled,true);
  f.model.failure=null;button(f.root,'Refresh files').click();await settle();assert.equal(button(f.root,'Download selected as ZIP').disabled,false);
 }finally{f.close();}
});
test('snapshot replacement clears the selection counter and disables bulk work',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();f.model.guid='999';button(f.root,'Refresh files').click();await settle();assert.deepEqual(Array.from(f.app.getState().selection),[]);assert.match(f.root.querySelector('.zfsm-explorer-controls').textContent,/Selected: 0/);assert.equal(button(f.root,'Download selected as ZIP').disabled,true);
 }finally{f.close();}
});
test('restore preview cannot submit after inventory availability is lost',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  button(f.root,'Select page').click();button(f.root,'Restore selected').click();button(f.root,'Review restore').click();await settle();const confirm=f.root.querySelector('.zfsm-restore-review input[type=checkbox]');confirm.checked=true;confirm.dispatchEvent(new f.w.Event('change'));const start=button(f.root,'Start restore');assert.equal(start.disabled,false);
  f.app.setAvailable(false);start.click();await settle();assert.equal(f.calls.filter(c=>c.cmd==='restoresnapshotfiles').length,0);assert.equal(button(f.root,'Start restore'),undefined);
 }finally{f.close();}
});
test('a removed final page returns to a valid page without losing other selections',async()=>{
 const f=await explorer(Array.from({length:205},(_,i)=>entry('file-'+String(i).padStart(3,'0'))));try{
  button(f.root,'Next page').click();await settle();f.model.entries=f.model.entries.slice(0,14);button(f.root,'Refresh files').click();await settle();assert.match(f.root.querySelector('.zfsm-explorer-controls').textContent,/Page 1 \/ 1.*Items 1–14 of 14/);
 }finally{f.close();}
});

test('File Manager tracks a running restore without hiding ready ZIP and never fabricates a percent',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const archive={id:'a',snapshot:'cache/data@base',type:'archive',state:'completed',expires:Date.now()/1000+3600},transfer={id:'b',snapshot:'cache/data@base',type:'restore',state:'running',stage:'copying',progress:{bytes:2,total:10,percent:20}};
  f.app.updateJobs([archive,transfer]);const area=f.root.querySelector('.zfsm-explorer-jobs');assert.match(area.querySelector('[role=status]').textContent,/Restore.*20%/);assert.equal(area.querySelector('progress').value,20);assert.equal(button(f.root,'Download ZIP').hidden,false);
  f.app.updateJobs([{...transfer,progress:{bytes:2,total:10,percent:null}}]);assert.equal(area.querySelector('progress').hasAttribute('value'),false);assert.doesNotMatch(area.querySelector('[role=status]').textContent,/0%/);
  f.app.updateJobs([{...transfer,state:'completed'}]);assert.equal(button(f.root,'Download ZIP').hidden,false);
 }finally{f.close();}
});

const reading='Reading snapshot folder…',stillReading='Still reading. If this pool is on hard disks, they may be waking up. This can take up to a minute.';
const hold=f=>{let release;f.model.pause={cmd:'snapshotfiles',promise:new Promise(r=>release=r)};return release;};
const loading=f=>f.root.querySelector('.zfsm-explorer-loading');
test('a load hides the previous rows at once, shows the spinner after 150 ms and the slow line after 4 s',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const list=f.root.querySelector('.zfsm-explorer-list'),table=list.querySelector('table'),pages=f.root.querySelector('.zfsm-explorer-pagination>span'),release=hold(f);
  button(f.root,'Refresh files').click();
  assert.equal(table.hidden,true);assert.equal(table.getAttribute('aria-busy'),'true');assert.equal(loading(f).closest('[aria-busy=true]'),null,'a busy ancestor silences the loader');assert.equal(pages.textContent,'');assert.equal(loading(f).hidden,false);assert.equal(loading(f).textContent,'');
  assert.equal(loading(f).getAttribute('role'),'status');assert.equal(loading(f).getAttribute('aria-live'),'polite');assert.equal(f.root.querySelector('.zfsm-explorer-status').textContent,'');
  await f.tick(150);assert.equal(loading(f).textContent,reading);assert.ok(loading(f).querySelector('.zfsm-spinner'));
  await f.tick(4000);assert.equal(loading(f).textContent,reading+stillReading);assert.doesNotMatch(f.root.textContent,/Loading files/);
  release();await settle();assert.equal(table.hidden,false);assert.equal(table.getAttribute('aria-busy'),'false');assert.equal(loading(f).hidden,true);assert.equal(loading(f).textContent,'');assert.match(pages.textContent,/Page 1 \/ 1/);assert.equal(f.timers.size,0);
 }finally{f.close();}
});
test('a late answer of an older load neither draws nor clears the loader of the newer one',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const older=hold(f);button(f.root,'Refresh files').click();const newer=hold(f),kind=f.root.querySelector('[aria-label="File types"]');kind.value='directory';kind.dispatchEvent(new f.w.Event('change'));
  await f.tick(150);older();await settle();assert.equal(loading(f).textContent,reading);assert.equal(f.root.querySelector('table').hidden,true);
  newer();await settle();assert.equal(loading(f).hidden,true);assert.equal(f.root.querySelectorAll('tr[data-entry]').length,0);
 }finally{f.close();}
});
for(const message of ['Request timed out. Inspect actual state before retrying.','File request timed out; select a smaller folder','File request timed out'])test('timeout offers Try again which repeats the same load: '+message,async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  let fail;f.model.pause={cmd:'snapshotfiles',promise:new Promise((_,reject)=>fail=reject)};button(f.root,'Refresh files').click();fail(Error(message));await settle();
  const retry=[...f.root.querySelectorAll('button')].find(b=>b.textContent==='Try again');assert.ok(retry);assert.match(f.root.querySelector('.zfsm-explorer-failure [role=alert]').textContent,/Reading the snapshot folder timed out\./);
  assert.equal(f.root.querySelector('table').hidden,true);assert.equal(loading(f).hidden,true);assert.equal(f.root.querySelectorAll('[role=alert]').length,1);assert.equal(f.timers.size,0);
  const before=f.calls.length;f.model.pause=null;retry.click();await settle();
  assert.deepEqual(f.calls.at(-1),f.calls[before-1]);assert.equal(f.root.querySelector('.zfsm-explorer-failure').hidden,true);assert.equal(f.root.querySelector('table').hidden,false);assert.equal(f.root.querySelectorAll('tr[data-entry]').length,1);
 }finally{f.close();}
});
test('other load errors keep the existing message without Try again, and dispose clears loader timers',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.model.failure='snapshotfiles';button(f.root,'Refresh files').click();await settle();
  assert.match(f.root.querySelector('.zfsm-error[role=alert]').textContent,/Backend unavailable/);assert.doesNotMatch(f.root.textContent,/Try again/);assert.equal(f.root.querySelector('table').hidden,false);assert.equal(loading(f).hidden,true);
  f.model.failure=null;hold(f);button(f.root,'Refresh files').click();assert.ok(f.timers.size);f.app.dispose();assert.equal(f.timers.size,0);
 }finally{f.close();}
});
test('focus moves to the name filter after Try again',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.w.document.body.append(f.root);
  let fail;f.model.pause={cmd:'snapshotfiles',promise:new Promise((_,reject)=>fail=reject)};button(f.root,'Refresh files').click();fail(Error('File request timed out'));await settle();
  const retry=[...f.root.querySelectorAll('button')].find(b=>b.textContent==='Try again');retry.focus();f.model.pause=null;retry.click();await settle();
  assert.equal(f.w.document.activeElement,f.root.querySelector('[aria-label="Filter names"]'));
 }finally{f.close();}
});
test('a load over a running one keeps the spinner on screen and restarts the slow line',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  hold(f);button(f.root,'Refresh files').click();await f.tick(150);await f.tick(4000);const spinner=loading(f).querySelector('.zfsm-spinner');assert.ok(spinner);
  const release=hold(f),sort=f.root.querySelector('[aria-label="Sort files"]');sort.value='name:desc';sort.dispatchEvent(new f.w.Event('change'));
  assert.equal(loading(f).querySelector('.zfsm-spinner'),spinner);assert.equal(loading(f).textContent,reading);assert.deepEqual([...f.timers.values()].map(t=>t.ms),[4000]);
  await f.tick(4000);assert.equal(loading(f).textContent,reading+stillReading);assert.equal(loading(f).querySelectorAll('.zfsm-spinner').length,1);release();
 }finally{f.close();}
});
// The client shows "Try again" for a timeout, so the transport must not replace its reason.
test('the server keeps the timeout reason when the file request cannot be delivered in time',async()=>{
 const php=await runtime();
 try{
  const source=php.readFileAsText('/app/src/include/ZFSMExplorer.php'),from=source.indexOf('function zfsmExplorerOpen('),to=source.indexOf('function zfsmExplorerCall(');
  const code=source.slice(from,to).replace('@proc_open(','zfsmTestOpen(');
  const run=await php.run({code:`<?php function zfsmExplorerHelper(){return 'helper';}
   function zfsmTestOpen($command,$spec,&$pipes){$pipes=[0=>fopen('php://memory','w+'),1=>fopen('php://memory','w+'),2=>fopen('php://memory','w+')];return fopen('php://memory','w+');}
   function zfsmProcessInput($p,$pipes,$input,$deadline){throw new RuntimeException($GLOBALS['reason']);}
   function zfsmAbortProcess($p,$pipes){}
   ${code}
   foreach(['Process input timed out','Unable to send process input'] as $reason){$GLOBALS['reason']=$reason;try{zfsmExplorerOpen([]);}catch(RuntimeException $e){echo $e->getMessage(),';';}}`});
  assert.equal(run.text,'File request timed out;Unable to send file request;',run.errors);
 }finally{php.exit();}
});

const panel=f=>f.root.querySelector('.zfsm-explorer-download');
const commands=(f,cmd)=>f.calls.filter(c=>c.cmd===cmd);
const big={bytes:13207024435,files:1842,directories:5,symlinks:0,entries:1847,delivery:'stream',reason:'size'};
const nested=[entry('design',{type:'directory'}),entry('a',{type:'directory'}),entry('deep',{path:'a/b/deep',type:'directory'}),entry('b',{path:'a/b',type:'directory'})];
const select=(f,name)=>{const check=f.root.querySelector('[aria-label="Select '+name+'"]');check.checked=true;check.dispatchEvent(new f.w.Event('change'));};
const holdEstimate=f=>{let release;f.model.pause={cmd:'snapshotarchiveestimate',promise:new Promise(r=>release=r)};return release;};
const zip=f=>button(f.root,'Download selected as ZIP');

test('Prepare ZIP asks for the size first and queues a small selection as before, the count ahead of the paths',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  select(f,'notes.txt');zip(f).click();await settle();
  assert.deepEqual(f.calls.slice(1).map(c=>c.cmd),['snapshotarchiveestimate','archivesnapshotfiles']);
  for(const call of f.calls.slice(1)){assert.deepEqual(Object.keys(call),['cmd','snapshot','snapshot_guid','selection_count','selection']);assert.equal(call.selection_count,1);assert.equal(call.snapshot_guid,'18446744073709551615');}
  assert.equal(panel(f),null);assert.match(f.root.textContent,/ZIP preparation queued/);
 }finally{f.close();}
});
test('a large selection shows the download panel with its size and contents, and queues nothing',async()=>{
 const f=await explorer(nested,{estimate:big});try{
  select(f,'design');zip(f).click();await settle();
  const p=panel(f);assert.ok(p);assert.equal(p.querySelector('h4').textContent,'Download as ZIP');assert.equal(p.querySelector('.zfsm-download-size').textContent,'12.3 GiB');
  assert.equal(p.querySelector('.zfsm-muted').textContent,'5 folders · 1,842 files');
  assert.deepEqual([...p.querySelectorAll('p')].map(n=>n.textContent),['This selection is larger than 512 MiB, so the ZIP is sent straight to your browser. No temporary file is written to the pool.','Keep this browser open until the download finishes. An interrupted download has to start again.']);
  assert.ok(p.querySelectorAll('p')[1].classList.contains('zfsm-notice'));
  assert.deepEqual([...p.querySelectorAll('button')].map(n=>[n.textContent,n.classList.contains('zfsm-primary'),n.disabled]),[['Download now',true,false],['Cancel',false,false]]);
  for(const part of ['.zfsm-explorer-list','.zfsm-explorer-toolbar','.zfsm-explorer-controls'])assert.equal(f.root.querySelector(part).hidden,true,part);
  assert.equal(commands(f,'archivesnapshotfiles').length,0);assert.equal(f.downloads.length,0);
 }finally{f.close();}
});
test('folder counts leave out the parent folders of the selection, and links are counted when present',async()=>{
 const f=await explorer(nested,{estimate:{...big,files:1,directories:3,symlinks:2}});try{
  button(f.root,'Open a').click();await settle();button(f.root,'Open b').click();await settle();select(f,'deep');zip(f).click();await settle();
  assert.equal(panel(f).querySelector('.zfsm-muted').textContent,'1 folder · 1 file · 2 symbolic links');
  button(panel(f),'Cancel').click();f.model.estimate={...big,files:2,directories:0,symlinks:0};button(f.root,'Snapshot root').click();await settle();zip(f).click();await settle();
  assert.equal(panel(f).querySelector('.zfsm-muted').textContent,'2 files');
 }finally{f.close();}
});
test('a read-only dataset enables Prepare ZIP and streams any size; restore stays disabled',async()=>{
 const f=await explorer([entry('folder',{type:'directory'}),entry('notes.txt')],{restore:false,estimate:{bytes:88290099,files:212,directories:1}});try{
  const row=button(f.root,'Prepare ZIP folder');assert.equal(row.disabled,false);select(f,'folder');assert.equal(zip(f).disabled,false);assert.equal(button(f.root,'Restore selected').disabled,true);
  row.click();await settle();
  assert.equal(panel(f).querySelector('p').textContent,'This dataset is read-only, so the ZIP is sent straight to your browser. No temporary file is written to the pool.');
  assert.equal(panel(f).querySelector('.zfsm-download-size').textContent,'84.2 MiB');assert.equal(panel(f).querySelector('.zfsm-muted').textContent,'1 folder · 212 files');
  assert.equal(commands(f,'archivesnapshotfiles').length,0);assert.deepEqual(commands(f,'snapshotarchiveestimate')[0].selection,['folder']);
 }finally{f.close();}
});
test('Download now hands the same fields to the browser download, closes the panel and shows a late refusal',async()=>{
 const f=await explorer([entry('notes.txt')],{estimate:big});try{
  f.w.document.body.append(f.root);select(f,'notes.txt');zip(f).click();await settle();button(panel(f),'Download now').click();await settle();
  assert.deepEqual(f.downloads,[{cmd:'downloadsnapshotselection',snapshot:'cache/data@base',snapshot_guid:'18446744073709551615',selection_count:1,selection:['notes.txt']}]);
  assert.deepEqual(Object.keys(f.downloads[0]),['cmd','snapshot','snapshot_guid','selection_count','selection']);
  assert.equal(panel(f),null);assert.equal(f.root.querySelector('.zfsm-explorer-list').hidden,false);assert.equal(f.w.document.activeElement,zip(f));assert.match(f.root.textContent,/Download requested/);
  f.model.downloadErrors[0]('Snapshot entry is unavailable');assert.match(f.root.querySelector('[role=alert]').textContent,/Snapshot entry is unavailable/);
 }finally{f.close();}
});
test('Cancel returns to the files with the selection, and losing the inventory leaves only Cancel usable',async()=>{
 const f=await explorer([entry('notes.txt')],{estimate:big});try{
  select(f,'notes.txt');zip(f).click();await settle();f.app.setAvailable(false);
  assert.equal(button(panel(f),'Download now').disabled,true);assert.equal(button(panel(f),'Cancel').disabled,false);
  button(panel(f),'Cancel').click();assert.equal(panel(f),null);assert.equal(f.root.querySelector('.zfsm-explorer-controls').hidden,false);assert.deepEqual(Array.from(f.app.getState().selection),['notes.txt']);assert.equal(f.downloads.length,0);
 }finally{f.close();}
});
test('while the size is read the button is busy and a second click or a restore does nothing',async()=>{
 const f=await explorer([entry('folder',{type:'directory'})]);try{
  select(f,'folder');const release=holdEstimate(f);zip(f).click();zip(f).click();button(f.root,'Prepare ZIP folder').click();await settle();
  assert.equal(zip(f).getAttribute('aria-busy'),'true');assert.equal(zip(f).disabled,true);assert.equal(button(f.root,'Restore selected').disabled,true);assert.equal(commands(f,'snapshotarchiveestimate').length,1);
  release();await settle();assert.equal(zip(f).getAttribute('aria-busy'),null);assert.equal(zip(f).disabled,false);assert.equal(commands(f,'archivesnapshotfiles').length,1);
 }finally{f.close();}
});
const dropText='Selection changed. Prepare the ZIP again.',folderText='Folder changed. Prepare the ZIP again.';
const statusText=f=>f.root.querySelector(':scope > .zfsm-explorer-status,:scope > .zfsm-success,:scope > .zfsm-error').textContent;
const filterField=f=>f.root.querySelector('[aria-label="Filter names"]');
const tree=[entry('folder',{type:'directory'}),entry('notes.txt'),entry('inside.txt',{path:'folder/inside.txt'})];
for(const [name,act,text]of [['changed selection',f=>button(f.root,'Clear selection').click(),dropText],['closed File Manager',f=>f.app.dispose(),null]])test('a size answer after a '+name+' is dropped',async()=>{
 const f=await explorer([entry('notes.txt')],{estimate:big});try{
  select(f,'notes.txt');const release=holdEstimate(f);zip(f).click();act(f);release();await settle();
  assert.equal(panel(f),null);assert.equal(commands(f,'archivesnapshotfiles').length,0);assert.equal(f.downloads.length,0);
  if(text)assert.equal(statusText(f),text);else assert.doesNotMatch(f.root.textContent,/Prepare the ZIP again/);
 }finally{f.close();}
});
test('a folder row ZIP ignores a selection change made while the size is read',async()=>{
 const f=await explorer(tree);try{
  const release=holdEstimate(f);button(f.root,'Prepare ZIP folder').click();select(f,'notes.txt');release();await settle();
  assert.deepEqual(commands(f,'archivesnapshotfiles').map(c=>c.selection),[['folder']]);
 }finally{f.close();}
});
for(const delivery of ['archive','stream'])test('an inventory refresh while the size is read does not drop the '+delivery+' answer',async()=>{
 const f=await explorer([entry('notes.txt')],{estimate:delivery==='stream'?big:{}});try{
  select(f,'notes.txt');const release=holdEstimate(f);zip(f).click();f.app.setAvailable(false);release();await settle();
  if(delivery==='stream'){assert.ok(panel(f));assert.equal(button(panel(f),'Download now').disabled,true);f.app.setAvailable(true);assert.equal(button(panel(f),'Download now').disabled,false);}
  else assert.equal(commands(f,'archivesnapshotfiles').length,1);
 }finally{f.close();}
});
for(const reading of [false,true])test('a folder row ZIP is dropped with a message when another folder was opened'+(reading?' and is still being read':''),async()=>{
 const f=await explorer(tree,{estimate:big});try{
  const release=holdEstimate(f);button(f.root,'Prepare ZIP folder').click();
  let listing;f.model.pause={cmd:'snapshotfiles',promise:new Promise(r=>listing=r)};
  button(f.root,'Open folder').click();await settle();if(!reading){listing();await settle();}
  release();await settle();assert.equal(statusText(f),folderText);
  listing();await settle();
  assert.equal(statusText(f),folderText);assert.equal(panel(f),null);assert.equal(commands(f,'archivesnapshotfiles').length,0);
  f.model.pause=null;button(f.root,'Refresh files').click();await settle();assert.equal(statusText(f),'');
 }finally{f.close();}
});
test('a drop message does not come back after a folder that failed to load is read again',async()=>{
 const f=await explorer(tree,{estimate:big});try{
  const release=holdEstimate(f);button(f.root,'Prepare ZIP folder').click();f.model.pause=null;f.model.failure='snapshotfiles';button(f.root,'Open folder').click();await settle();
  release();await settle();assert.equal(statusText(f),folderText);
  f.model.failure=null;button(f.root,'Refresh files').click();await settle();assert.equal(statusText(f),'');
 }finally{f.close();}
});
test('Prepare ZIP keeps its answer when only the folder changed',async()=>{
 const f=await explorer(tree);try{
  select(f,'notes.txt');const release=holdEstimate(f);zip(f).click();button(f.root,'Open folder').click();await settle();release();await settle();
  assert.deepEqual(commands(f,'archivesnapshotfiles').map(c=>c.selection),[['notes.txt']]);
 }finally{f.close();}
});
for(const [name,act,target]of [
 ['the source button',()=>{},f=>button(f.root,'Prepare ZIP folder')],
 ['the filter when the source button is disabled',f=>f.app.setAvailable(false),filterField],
])test('Cancel of the download panel focuses '+name,async()=>{
 const f=await explorer(tree,{estimate:big});try{
  f.w.document.body.append(f.root);button(f.root,'Prepare ZIP folder').click();await settle();act(f);button(panel(f),'Cancel').click();
  assert.equal(f.w.document.activeElement,target(f));
 }finally{f.close();}
});
test('Cancel of the download panel focuses the filter when the source row was drawn again',async()=>{
 const f=await explorer(tree,{estimate:big});try{
  f.w.document.body.append(f.root);const release=holdEstimate(f);button(f.root,'Prepare ZIP folder').click();button(f.root,'Refresh files').click();await settle();
  release();await settle();button(panel(f),'Cancel').click();assert.equal(f.w.document.activeElement,filterField(f));
 }finally{f.close();}
});
for(const [name,act,target]of [
 ['the source button',()=>{},zip],
 ['the filter when the source button is disabled',f=>f.app.setAvailable(false),filterField],
])test('after a failed size request focus returns to '+name,async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  f.w.document.body.append(f.root);select(f,'notes.txt');let fail;f.model.pause={cmd:'snapshotarchiveestimate',promise:new Promise((_,r)=>fail=r)};zip(f).click();
  // A real browser drops focus to the body when the busy button is disabled; jsdom does not.
  filterField(f).focus();filterField(f).blur();assert.equal(f.w.document.activeElement,f.w.document.body);
  act(f);fail(Error('Backend unavailable'));await settle();assert.equal(f.w.document.activeElement,target(f));
 }finally{f.close();}
});
test('a refused or malformed size answer is shown and nothing is queued',async()=>{
 const f=await explorer([entry('notes.txt')],{estimate:{delivery:'other'}});try{
  select(f,'notes.txt');zip(f).click();await settle();assert.match(f.root.querySelector('[role=alert]').textContent,/Invalid download size response/);
  f.model.failure='snapshotarchiveestimate';zip(f).click();await settle();assert.match(f.root.querySelector('[role=alert]').textContent,/Backend unavailable/);
  assert.equal(commands(f,'archivesnapshotfiles').length,0);assert.equal(panel(f),null);
 }finally{f.close();}
});
test('the restore preview sends the selection count ahead of the paths',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  select(f,'notes.txt');button(f.root,'Restore selected').click();button(f.root,'Review restore').click();await settle();
  const call=commands(f,'previewrestore')[0];assert.equal(call.selection_count,1);assert.deepEqual(Object.keys(call).slice(-2),['selection_count','selection']);
 }finally{f.close();}
});

// The real workspace: its request timeouts and the form that hands a download to the browser.
async function workspace(settings={},pool={}){
 const dom=new JSDOM('<main></main>',{url:'http://fixture.local',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,root=w.document.querySelector('main'),calls=[],forms=[],timers=[];
 w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});w.ResizeObserver=class{observe(){}disconnect(){}};w.scrollTo=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.zfsmFormatDateTime=String;
 w.setTimeout=(fn,ms)=>{timers.push({fn,ms,cleared:false});return timers.length;};w.clearTimeout=id=>{if(timers[id-1])timers[id-1].cleared=true;};
 w.HTMLFormElement.prototype.submit=function(){forms.push({target:this.target,rel:this.rel,fields:[...this.querySelectorAll('input')].map(i=>[i.name,i.value])});};
 for(const file of ['ZFSMDateTime','ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview','ZFSMWorkspace'])if(file!=='ZFSMDateTime')w.eval(readFileSync('src/frontend/'+file+'.js','utf8'));
 const snapshot={name:'cache/data@selected',guid:'101',creation:1700000000},child={name:'cache/data',guid:'2',type:'filesystem',encryption:'off',keystatus:'none',child:{},directories:[],snapshots:[snapshot]};
 const data={pools:{cache:{Health:'ONLINE',Size:1000,Used:10,Snapshots:1,...pool}},datasets:{cache:{name:'cache',guid:'1',type:'filesystem',child:{'cache/data':child},directories:[],snapshots:[]}},devices:{cache:''},errors:{}};
 w.fetch=async(url,init)=>{
  const body=new URLSearchParams(init.body),cmd=body.get('cmd');calls.push({cmd,timeout:timers.at(-1).ms});
  const answer=cmd==='conversionjobs'?{jobs:[],worker_running:false}:cmd==='inventory'||cmd==='inventorysnapshots'?{op:'getAll',data}:cmd==='snapshotfiles'?{snapshot:body.get('snapshot'),path:'',snapshot_guid:'101',restore_available:true,entries:[entry('notes.txt'),entry('plan.pdf')],total:2}:cmd==='snapshotarchiveestimate'?{bytes:600000000,files:2,directories:0,symlinks:0,entries:2,limit:536870912,delivery:'stream',reason:'size'}:cmd==='snapshotfileinfo'?{ready:true,size:entry(body.get('path')).size}:{failed:{demo:'not simulated'}};
  return {ok:true,json:async()=>structuredClone(answer)};
 };
 const app=w.zfsmCreateWorkspace({root,url:'/api',csrf:'token',config:{refresh_hdd:30,refresh_ssd:30,destructive_mode:1,...settings}});
 const wait=async()=>{for(let i=0;i<10;i++)await settle();};
 const click=label=>{const control=[...root.querySelectorAll('button')].find(b=>b.dataset.node===label||b.textContent===label||b.getAttribute('aria-label')===label);assert.ok(control,label);control.click();};
 const open=async()=>{await wait();click('cache/data');click('Snapshots');await wait();root.querySelector('[data-file-manager="cache/data@selected"]').click();await wait();};
 return {w,root,calls,forms,timers,app,wait,click,open,close:()=>{app.stop();w.close();}};
}
test('the size request waits as long as a folder listing, and a streamed ZIP is a top-level attachment navigation',async()=>{
 const f=await workspace();try{
  await f.open();f.click('Select page');f.click('Download selected as ZIP');await f.wait();
  const timeout=cmd=>f.calls.find(c=>c.cmd===cmd)?.timeout;assert.equal(timeout('snapshotarchiveestimate'),130000);assert.equal(timeout('snapshotarchiveestimate'),timeout('snapshotfiles'));
  f.click('Download now');await f.wait();
  assert.equal(f.forms.length,1);
  assert.deepEqual(f.forms[0].fields,[['csrf_token','token'],['cmd','downloadsnapshotselection'],['snapshot','cache/data@selected'],['snapshot_guid','101'],['selection_count','2'],['selection[]','notes.txt'],['selection[]','plan.pdf']]);
  assert.equal(f.forms[0].target,'_blank');assert.equal(f.forms[0].rel,'noopener');assert.equal(f.w.document.querySelector('iframe'),null);
  f.click('Download file notes.txt');await f.wait();
  const frame=f.w.document.querySelector('iframe[title="Snapshot download"]');assert.equal(frame.name,f.forms[1].target);assert.equal(f.timers.filter(t=>t.ms===120000&&!t.cleared).length,1);
  frame.contentDocument.body.textContent=JSON.stringify({failed:{request:'Snapshot was replaced'}});frame.dispatchEvent(new f.w.Event('load'));
  assert.match(f.root.querySelector('.zfsm-file-dialog [role=alert]').textContent,/Snapshot was replaced/);
 }finally{f.close();}
});

const sleeping=f=>f.root.querySelector('.zfsm-explorer-sleeping');
const sleepText='Automatic refresh is off, so this snapshot is not read until you ask. If the disks of this pool are asleep, reading the files will spin them up. This can take up to a minute.';
test('with automatic refresh off nothing is read until the user asks, then folders open without asking',async()=>{
 const f=await explorer([entry('folder',{type:'directory'}),entry('inside.txt',{path:'folder/inside.txt'})],{ask:true});try{
  f.w.document.body.append(f.root);
  assert.ok(sleeping(f));assert.equal(sleeping(f).querySelector('strong').textContent,'Files have not been read yet');assert.equal(sleeping(f).querySelector('small').textContent,sleepText);assert.ok(sleeping(f).querySelector('[data-icon="moon"]'));
  const spin=sleeping(f).querySelector('button');assert.equal(spin.textContent,'Spin up and show files');assert.ok(spin.classList.contains('zfsm-primary'));assert.equal(spin.disabled,false);
  for(const part of ['.zfsm-explorer-toolbar','.zfsm-explorer-controls','table'])assert.equal(f.root.querySelector(part).hidden,true,part);
  // None of the other ways into a load may read the snapshot.
  f.root.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'a',bubbles:true}));await f.flush();button(f.root,'Snapshot root').click();button(f.root,'Refresh files').click();f.app.setAvailable(false);f.app.setAvailable(true);
  f.app.updateJobs([{id:'a',snapshot:'cache/data@base',type:'restore',state:'completed'}]);await settle();
  assert.deepEqual(f.calls,[]);assert.equal(f.root.querySelector('[aria-label="Filter names"]').value,'');
  const release=hold(f);spin.click();assert.equal(sleeping(f),null);assert.equal(loading(f).hidden,false);assert.equal(f.root.querySelector('.zfsm-explorer-toolbar').hidden,false);assert.equal(f.root.querySelector('.zfsm-explorer-controls').hidden,false);
  assert.equal(f.w.document.activeElement,f.root.querySelector('[aria-label="Filter names"]'));release();await settle();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].cmd,'snapshotfiles');f.model.pause=null;button(f.root,'Open folder').click();await settle();
  assert.equal(sleeping(f),null);assert.equal(f.calls.length,2);assert.equal(f.root.querySelectorAll('tr[data-entry]').length,1);
 }finally{f.close();}
});
for(const [name,settings,pool,asks]of [
 ['hard disks',{refresh_hdd:0,refresh_ssd:0},{Media:'hdd'},true],['an unknown disk type',{refresh_hdd:0,refresh_ssd:0},{Media:'unknown'},true],['a cached inventory without the disk type',{refresh_hdd:0,refresh_ssd:0},{},true],
 ['solid state disks',{refresh_hdd:0,refresh_ssd:0},{Media:'ssd'},false],['automatic refresh on',{refresh_hdd:30,refresh_ssd:30},{Media:'hdd'},false],
])test('File Manager '+(asks?'asks before reading':'reads at once')+' on '+name,async()=>{
 const f=await workspace(settings,pool);try{
  await f.open();const dialog=f.root.querySelector('.zfsm-file-dialog');assert.ok(dialog);
  assert.equal(f.calls.filter(c=>c.cmd==='snapshotfiles').length,asks?0:1);assert.equal(Boolean(dialog.querySelector('.zfsm-explorer-sleeping')),asks);
  if(asks){assert.equal(f.w.document.activeElement.textContent,'Spin up and show files');f.click('Close File Manager');await f.wait();f.root.querySelector('[data-file-manager="cache/data@selected"]').click();await f.wait();assert.ok(f.root.querySelector('.zfsm-explorer-sleeping'),'a new dialog asks again');assert.equal(f.calls.filter(c=>c.cmd==='snapshotfiles').length,0);}
 }finally{f.close();}
});
test('File Manager opened from the Files tab asks too',async()=>{
 const f=await workspace({refresh_hdd:0,refresh_ssd:0},{Media:'hdd'});try{
  await f.wait();f.click('cache/data');f.root.querySelector('[data-tab="files"]').click();await f.wait();const choice=f.root.querySelector('[aria-label="Snapshot to browse"]');choice.value='cache/data@selected';choice.dispatchEvent(new f.w.Event('change'));f.click('Open File Manager / Diff');await f.wait();
  assert.ok(f.root.querySelector('.zfsm-explorer-sleeping'));assert.equal(f.calls.filter(c=>c.cmd==='snapshotfiles').length,0);
 }finally{f.close();}
});
test('the Prepare ZIP tooltip says where a ZIP goes, with and without a selection',async()=>{
 const f=await explorer([entry('notes.txt')]);try{
  const check=()=>assert.equal(button(f.root,'Download selected as ZIP').title,'Up to 512 MiB: the ZIP is prepared in the background and kept for 1 hour. Larger selections are sent straight to your browser. Selected folders include hidden contents.');
  check();button(f.root,'Select page').click();check();
 }finally{f.close();}
});
