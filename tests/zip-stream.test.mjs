// Streamed ZIP of a selection: size estimate, direct download and the selection checks
// shared with the temporary ZIP. The helper itself is covered by native-linux/zip-stream.py.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startIntegration} from './integration/server.mjs';
import {runtime} from './php-runtime.mjs';

const LIMIT=536870912,DATASET='cache/__mock__/project',BOOT="<?php require '/acceptance/system.php';require '/app/src/backend/ZFSMOperations.php';";
async function fixture(t){
 const s=await startIntegration({dependencyUsage:true});t.after(()=>s.close());
 const file='/acceptance/system.php';
 const replace=(marker,code)=>{const text=s.php.readFileAsText(file);assert.ok(text.includes(marker),marker);s.php.writeFile(file,text.replace(marker,marker+code));};
 replace("$m['helper_calls'][]=$request;integrationSave($m);$op=$request['op'];",`
    if($op==='archive-estimate')return ['bytes'=>$m['estimate_bytes']??10,'files'=>2,'directories'=>1,'symlinks'=>0,'entries'=>3];`);
 replace("$m['downloads'][]=$request;",`$m['download_names'][]=[$filename,$type];`);
 const model=s.readModel(),snapshot=Object.keys(model.snapshots).find(name=>name.startsWith(DATASET+'@')),guid=String(model.snapshots[snapshot].guid);
 const change=fn=>{const m=s.readModel();fn(m);s.writeModel(m);};
 // count: undefined sends the real number, null sends no field at all.
 const post=async(cmd,{selection=['notes.txt','folder'],count,guid:sent=guid,fields={}}={})=>{
  const body=new URLSearchParams({csrf_token:'integration-token',cmd,snapshot,snapshot_guid:sent,...fields});
  if(count!==null)body.append('selection_count',String(count??selection.length));
  for(const path of selection)body.append('selection[]',path);
  const response=await fetch(s.url+'/plugins/zfs.master.ui/backend/ZFSMAdmin.php',{method:'POST',body});
  // PHP may print a startup warning before the answer.
  const text=await response.text();let json=null;try{json=JSON.parse(text.slice(text.indexOf('{"')));}catch{}
  return {json,text,headers:response.headers};
 };
 return {s,snapshot,guid,post,change};
}
const failure=answer=>String(answer.json?.failed?.request??answer.text);

test('the estimate chooses the temporary ZIP up to 512 MiB and streaming above it or on a readonly dataset',async t=>{
 const {s,post,change}=await fixture(t);
 const audit=async()=>(await s.run({code:BOOT+"echo count(zfsmAuditList(500));"})).text,before=await audit();
 for(const [bytes,readonly,delivery,reason]of [[LIMIT,'off','archive',null],[LIMIT+1,'off','stream','size'],[1,'on','stream','readonly'],[LIMIT+1,'on','stream','readonly']]){
  change(m=>{m.estimate_bytes=bytes;m.datasets[DATASET].readonly=readonly;});
  const a=await post('snapshotarchiveestimate');
  assert.deepEqual(a.json,{bytes,files:2,directories:1,symlinks:0,entries:3,limit:LIMIT,delivery,reason},a.text);
 }
 const call=s.readModel().helper_calls.at(-1);assert.equal(call.op,'archive-estimate');assert.deepEqual(call.selection,['notes.txt','folder']);assert.ok(call.source.includes('/.zfs/snapshot/'));
 assert.equal(await audit(),before,'a read is not audited');
 assert.deepEqual((await s.run({code:BOOT+"echo json_encode(zfsmPendingJobs());"})).text,'[]');
});

test('the estimate of a snapshot replaced while it was read is refused',async t=>{
 const {s,snapshot,post}=await fixture(t);
 const file='/acceptance/system.php',marker="if($op==='archive-estimate')",text=s.php.readFileAsText(file);assert.ok(text.includes(marker));
 s.php.writeFile(file,text.replace(marker,`if($op==='archive-estimate'){$m['snapshots']['${snapshot}']['guid']='999';integrationSave($m);}\n    `+marker));
 assert.match(failure(await post('snapshotarchiveestimate')),/Snapshot was replaced/);
});

test('a readonly dataset is told that the selection can be streamed, not only single files',async t=>{
 const {post,change}=await fixture(t);
 change(m=>{m.datasets[DATASET].readonly='on';});
 assert.match(failure(await post('archivesnapshotfiles')),/read-only; download the selection directly/);
});

test('a selection is downloaded as a streamed ZIP and journaled like other downloads, also from a readonly dataset',async t=>{
 const {s,snapshot,post,change}=await fixture(t);
 change(m=>{m.datasets[DATASET].readonly='on';});
 const a=await post('downloadsnapshotselection');assert.equal(a.text,'x'.repeat(2048));
 const model=s.readModel(),call=model.downloads.at(-1);
 assert.equal(call.op,'archive-stream');assert.deepEqual(call.selection,['notes.txt','folder']);assert.equal('limit'in call,false);
 assert.deepEqual(model.download_names.at(-1),['project-'+snapshot.split('@')[1].replace(/:/g,'_')+'.zip','application/zip']);
 const jobs=(await s.run({code:BOOT+"echo json_encode(zfsmJobPage(1,50,['filter'=>'all'])['jobs']);"})).text,job=JSON.parse(jobs).find(j=>j.command==='downloadsnapshotselection');
 assert.ok(job,jobs);
 assert.deepEqual([job.type,job.label,job.source,job.snapshot,job.state],['download','Download ZIP',snapshot,snapshot,'completed']);
});

test('a truncated or invalid selection is refused before the helper is called',async t=>{
 const {s,post}=await fixture(t);
 const cases=[[{count:3},/did not arrive completely/],[{count:'2x'},/did not arrive completely/],[{count:null},/did not arrive completely/],[{selection:['']},/inside the snapshot/],[{selection:[]},/between 1 and 1000/],[{selection:Array.from({length:1001},(_,i)=>'f'+i)},/did not arrive completely/],[{selection:['../x']},/Invalid relative path/],[{guid:''},/Reopen the snapshot/]];
 for(const cmd of ['snapshotarchiveestimate','downloadsnapshotselection'])for(const [options,message]of cases){
  const a=await post(cmd,options);assert.match(failure(a),message,cmd+' '+JSON.stringify(options).slice(0,80));
  if(cmd==='downloadsnapshotselection')assert.equal(a.json.job.state,'failed');
 }
 const model=s.readModel();assert.deepEqual([model.helper_calls,model.downloads],[[],[]]);
});

test('the temporary ZIP and restore preview accept the same count and keep working without it',async t=>{
 const {s,post}=await fixture(t);
 const fields={target:'restored-copy',mode:'new'};
 for(const cmd of ['archivesnapshotfiles','previewrestore']){
  assert.match(failure(await post(cmd,{count:3,fields})),/did not arrive completely/,cmd);
 }
 const preview=await post('previewrestore',{count:null,fields});assert.ok(preview.json.token,preview.text);
 const queued=await post('archivesnapshotfiles',{count:null});assert.equal(queued.json.job.state,'queued',queued.text);
 const manifest=await s.run({code:BOOT+`echo file_get_contents(zfsmRestoreManifestFile('${queued.json.job.id}'));`});
 assert.equal(JSON.parse(manifest.text).limit,LIMIT,'the worker gets the limit with the request');
});

test('the archive file name is made of the dataset and snapshot names without unsafe characters',async t=>{
 const {s}=await fixture(t);
 const r=await s.run({code:BOOT+`echo json_encode([zfsmArchiveFileName('tank/media','auto-2026-12-25_00:00'),zfsmArchiveFileName('tank','s'),zfsmArchiveFileName('tank/Мои фильмы','a"b\\\\c'."\\n"),zfsmArchiveFileName('tank/.hidden','x')],JSON_UNESCAPED_UNICODE);`});
 assert.deepEqual(JSON.parse(r.text),['media-auto-2026-12-25_00_00.zip','tank-s.zip','Мои фильмы-a_b_c_.zip','hidden-x.zip'],r.errors);
});

test('a helper that stops right after ready gets an ordinary error before any header',async()=>{
 const php=await runtime();
 try{
  const source=php.readFileAsText('/app/src/include/ZFSMExplorer.php'),start=source.indexOf('function zfsmStreamDownload('),end=source.indexOf('function zfsmRestoreSignature(',start);
  php.writeFile('/stream.php','<?php namespace TransferProbe;use RuntimeException;use Throwable;\n'+source.slice(start,end));
  const run=await php.run({code:`<?php namespace TransferProbe;
   const ZFSM_STREAM_IDLE=120;$GLOBALS['headers']=[];
   function zfsmExplorerOpen($q){return [null,[],[1=>json_encode(['ready'=>true,'size'=>5000])."\\n",2=>'']];}
   function zfsmStreamRead($pipes,&$errors,$length,$deadline=null){$errors='{"error":"Snapshot file identity changed"}';return '';}
   function zfsmExplorerError($text,$fallback){return json_decode($text,true)['error']??$fallback;}
   function zfsmRequestJobStage($s){} function zfsmRequestJobProgress($a,$b){} function zfsmRequestJobFinish(...$a){}
   function header($line){$GLOBALS['headers'][]=$line;} function set_time_limit($s){return true;} function connection_aborted(){return 0;} function ob_get_level(){return 0;} function flush(){}
   require '/stream.php';
   try{zfsmStreamDownload([],'a.zip','application/zip');$message='no error';}catch(\\Throwable $error){$message=$error->getMessage();}
   echo json_encode([$message,$GLOBALS['headers']]);`});
  assert.deepEqual(JSON.parse(run.text),['Snapshot file identity changed',[]],run.errors);
 }finally{php.exit();}
});
