import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startIntegration} from './integration/server.mjs';
// Issue #7: a replication job gives its recursive snapshot listings their own budget; interactive inspection stays short.
async function fixture(t){const s=await startIntegration({protection:true});t.after(()=>s.close());const file='/acceptance/system.php',text=s.php.readFileAsText(file),marker='function integrationProcess($command,$args,$stdin=null) {';assert.ok(text.includes(marker));s.php.writeFile(file,text.replace(marker,marker+`
 $line=implode(' ',$args);$left=isset($GLOBALS['zfsm_inventory_deadline'])?(int)ceil($GLOBALS['zfsm_inventory_deadline']-microtime(true)):null;
 foreach(['filesystem,volume,snapshot'=>'listing','receive_resume_token'=>'resume']as$needle=>$kind)if($left!==null&&$args!==['send']&&str_contains($line,$needle)){$GLOBALS['observed'][]=[$kind,$left];if(($GLOBALS['time_out']??null)===$kind||!empty($GLOBALS['transfer_done']))throw new RuntimeException('ZFS inventory timed out while running '.basename($command));}
 if($args===['send']&&($GLOBALS['time_out']??null)==='send')throw new RuntimeException('ZFS inventory timed out while running zfs');
 if($command==='/usr/sbin/syncoid'&&!in_array($args,[['--version'],['--help']],true)){if(!empty($GLOBALS['break_transfer']))throw new RuntimeException('SYNTHETIC transfer observation lost');if(!empty($GLOBALS['time_out_after']))$GLOBALS['transfer_done']=true;}
`));return s;}
const setup=`<?php require '/acceptance/system.php';require '/app/src/backend/ZFSMOperations.php';$GLOBALS['observed']=[];
 $r=zfsmSyncoidJob(['id'=>'abc','source'=>'cache/__mock__/project','target'=>'cache/budget-target']);$r['source_guid']=zfsmReadIdentity($r['source'])['guid'];$store=zfsmProtectionReadStore();$store['replications']['abc']=$r;zfsmProtectionWriteStore($store);
`;
async function run(t,code){const s=await fixture(t),r=await s.run({code:setup+code});assert.equal(r.errors,'',r.text);return JSON.parse(r.text);}
test('a replication job uses the long budgets before and after the transfer, the interactive inspection does not',async t=>{
 const out=await run(t,`$job=zfsmNewProtectionJob('replication',$r);zfsmJobAtomicWrite(zfsmJobFile($job['id']),$job);zfsmRunProtectionJob($job);$job=zfsmReadJob($job['id']);$worker=$GLOBALS['observed'];$GLOBALS['observed']=[];
 zfsmSyncoidInspect(zfsmProtectionReadStore()['replications']['abc']);echo json_encode(['outcome'=>$job['verified_outcome'],'error'=>$job['error'],'worker'=>$worker,'interactive'=>$GLOBALS['observed']]);`);
 assert.equal(out.outcome,'completed',out.error);
 assert.ok(out.worker.length>=5,JSON.stringify(out.worker));
 assert.deepEqual(out.worker.slice(0,2),[['listing',90],['listing',90]],'before the transfer (the destination does not exist yet)');
 assert.deepEqual(out.worker.slice(-3),[['listing',90],['resume',45],['listing',90]],'read back after the transfer');
 assert.deepEqual(out.interactive,[['listing',15],['listing',15],['resume',15]]);
});
test('a timed out inventory before the transfer names the probe in the job and starts no transfer',async t=>{
 const out=await run(t,`$GLOBALS['time_out']='listing';$job=zfsmNewProtectionJob('replication',$r);zfsmJobAtomicWrite(zfsmJobFile($job['id']),$job);zfsmRunProtectionJob($job);$job=zfsmReadJob($job['id']);
 $sent=array_filter(integrationModel()['calls'],fn($c)=>$c['command']==='/usr/sbin/syncoid'&&!in_array($c['args'],[['--version'],['--help']],true));echo json_encode(['error'=>$job['error'],'sent'=>count($sent)]);`);
 assert.deepEqual(out,{error:'ZFS inventory timed out while running zfs (source snapshot inventory)',sent:0});
});
// Issue #7: nothing was sent, so the run is an ordinary failure; once Syncoid may have started it still needs inspection.
const lifecycle=`function run($d){$j=zfsmNewProtectionJob('replication',$d);$j['trigger']='schedule';zfsmJobAtomicWrite(zfsmJobFile($j['id']),$j);zfsmRunProtectionJob($j);return zfsmReadJob($j['id']);}
 function brief($j){return ['state'=>$j['state'],'outcome'=>$j['verified_outcome'],'error'=>$j['error'],'sent'=>count(array_filter(integrationModel()['calls'],fn($c)=>$c['command']==='/usr/sbin/syncoid'&&!in_array($c['args'],[['--version'],['--help']],true)))];}
 function audit($id){foreach(zfsmAuditList(100)as$e)if($e['command']==='protectionexecute'&&$e['phase']==='outcome')return $e['status'];return null;}
`;
for(const [kind,error]of [['listing','ZFS inventory timed out while running zfs (source snapshot inventory)'],['send','ZFS inventory timed out while running zfs (source send capability)']])test('a '+kind+' timeout before the transfer is a failed run with its reason and the next scheduled run proceeds',async t=>{
 const out=await run(t,lifecycle+`$GLOBALS['time_out']='${kind}';$j=run($r);$first=brief($j);$audit=audit($j['id']);
 $alerts=zfsmProtectionLagAlerts('cache',zfsmProtectionReadStore(),[$j],24);unset($GLOBALS['time_out']);
 $pending=count(zfsmPendingJobs());$q=zfsmQueueProtection(['type'=>'replication','id'=>'abc'],false);$queued=$q['failed']===[]&&$q['job']['id']!==$j['id'];zfsmRunProtectionJob($q['job']);
 echo json_encode(['first'=>$first,'audit'=>$audit,'alerts'=>$alerts,'pending'=>$pending,'queued'=>$queued,'next'=>brief(zfsmReadJob($q['job']['id']))]);`);
 assert.deepEqual(out.first,{state:'failed',outcome:'failed',error,sent:0});assert.equal(out.audit,'failed');
 assert.equal(out.alerts.length,1);assert.ok(out.alerts[0].endsWith(': last run not verified. '+error+'.'),out.alerts[0]);
 assert.equal(out.pending,0);assert.equal(out.queued,true);assert.deepEqual(out.next,{state:'completed',outcome:'completed',error:null,sent:1});
});
test('a replication refused before inspection fails, a snapshot policy keeps its recovery state',async t=>{
 const out=await run(t,lifecycle+`$cfg=$GLOBALS['plugin_config'];file_put_contents($cfg,str_replace('sanoid_integration = "1"','sanoid_integration = "0"',file_get_contents($cfg)));$replication=brief(run($r));
 $p=zfsmSanoidPolicy(['id'=>'def','dataset'=>$r['source'],'autoprune'=>false]);$p['source_guid']=$r['source_guid'];$j=zfsmNewProtectionJob('policy',$p);zfsmJobAtomicWrite(zfsmJobFile($j['id']),$j);zfsmRunProtectionJob($j);
 echo json_encode(['replication'=>$replication,'policy'=>zfsmReadJob($j['id'])['state']]);`);
 assert.deepEqual(out,{replication:{state:'failed',outcome:'failed',error:'Sanoid / Syncoid integration is disabled; queued execution requires review.',sent:0},policy:'recovery_required'});
});
test('once Syncoid may have started, or when an identity changed, the run still requires recovery',async t=>{
 const out=await run(t,lifecycle+`$GLOBALS['break_transfer']=true;$transfer=run($r);$audit=audit($transfer['id']);unset($GLOBALS['break_transfer']);
 $j=zfsmNewProtectionJob('replication',$r);$j=array_replace($j,['state'=>'running','stage'=>'inspecting','verified_outcome'=>'running']);zfsmJobAtomicWrite(zfsmJobFile($j['id']),$j);zfsmRunProtectionJob($j);$crashed=zfsmReadJob($j['id']);
 $GLOBALS['time_out_after']=true;$readback=run($r);unset($GLOBALS['time_out_after'],$GLOBALS['transfer_done']);
 $store=zfsmProtectionReadStore();$store['replications']['abc']['source_guid']='99999';zfsmProtectionWriteStore($store);$identity=run($store['replications']['abc']);
 echo json_encode(['transfer'=>$transfer['state'],'reason'=>$transfer['error'],'audit'=>$audit,'crashed'=>[$crashed['state'],$crashed['verified_outcome']],'readback'=>[$readback['state'],$readback['verified_outcome']],'identity'=>[$identity['state'],$identity['error']],'codes'=>array_map(fn($j)=>array_column(zfsmJobPage(1,100)['jobs'],null,'id')[$j['id']]['verification']['error_code']??null,[$transfer,$crashed,$readback,$identity])]);`);
 assert.deepEqual(out,{transfer:'recovery_required',reason:'SYNTHETIC transfer observation lost',audit:'recovery_required',crashed:['recovery_required','interrupted'],readback:['recovery_required','unknown'],identity:['recovery_required','Source or destination identity changed; fresh review required.'],codes:[null,null,null,'identity_changed']},'only the identity check is marked, and the mark reaches the Jobs list');
});
test('the SSH destination uses the same budgets, scope and names',async t=>{
 const out=await run(t,`zfsmProtectionDirectory();foreach(['/boot','/boot/config','/boot/config/plugins','/boot/config/plugins/zfs.master.ui','/boot/config/plugins/zfs.master.ui/protection','/boot/config/ssh']as$d){if(!is_dir($d))mkdir($d,0755,true);chmod($d,0755);}
 foreach(['id'=>0600,'known_hosts'=>0644]as$f=>$mode){file_put_contents('/boot/config/ssh/'.$f,"synthetic\\n");chmod('/boot/config/ssh/'.$f,$mode);}zfsmSyncoidCredentialSave(['name'=>'nas','keyfile'=>'/boot/config/ssh/id','known_hosts'=>'/boot/config/ssh/known_hosts']);
 $j=zfsmSyncoidJob(['source'=>$r['source'],'target'=>'backup/a','mode'=>'remote','host'=>'nas.example','credential'=>'nas']);$errors=[];
 foreach(['listing'=>true,'resume'=>false]as$kind=>$first){$GLOBALS['time_out']=$kind;try{zfsmSyncoidCall($j,true,$first?['list','-t','filesystem,volume,snapshot','backup/a']:['get','-t','filesystem,volume','receive_resume_token','backup/a'],$first?90:45,'destination probe');}catch(RuntimeException$e){$errors[]=$e->getMessage();}}
 echo json_encode(['errors'=>$errors,'observed'=>$GLOBALS['observed']]);`);
 assert.deepEqual(out.errors,Array(2).fill('ZFS inventory timed out while running ssh (destination probe)'));
 assert.deepEqual(out.observed,[['listing',90],['resume',45]]);
});
