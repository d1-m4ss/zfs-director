<?php
// Pause state, its one notification, and schedules that fire before the array is started.
require '/app/harness.php';
$GLOBALS['plugin_config']='/config/director.cfg';$GLOBALS['plugin_state']='/jobs';$GLOBALS['plugin_runtime']='/runtime';$GLOBALS['zfsm_boot_id']='test-boot';$GLOBALS['zfsm_var_ini']='/config/var.ini';
function parse_plugin_cfg($p,$s){return [];}
mkdir('/runtime',0700,true);mkdir('/config',0700,true);
function integration($value){file_put_contents('/config/director.cfg',$value===null?"[general]\n":"[general]\nsanoid_integration=\"$value\"\n");}
integration('1');
$notify='/usr/local/emhttp/webGui/scripts/notify';
function notifyArgs($reason){return ['-e','ZFS Director','-s','ZFS Director is paused','-d','Scheduled snapshots and replications are not running.','-m','Reason: '.$reason,'-i','warning','-l','/Main/ZFSDirector?section=jobs'];}
function pause($age){file_put_contents('/runtime/stop','paused');touch('/runtime/stop',time()-$age);}
function clean(){foreach(glob('/runtime/{,.}[!.]*',defined('GLOB_BRACE')?GLOB_BRACE:0)?:[]as$f)if(is_file($f))unlink($f);foreach(['stop','install-pending.json','activation-status.json','pause-notified.json','pause-logged.json']as$f)@unlink('/runtime/'.$f);}
function definitions($policy,$replication){$s=zfsmProtectionReadStore();
 $p=zfsmSanoidPolicy(['id'=>'def','dataset'=>'cache/b','enabled'=>$policy?'1':'0']);$p['source_guid']='100';$s['policies']['def']=$p;
 $s['replications']['abc']=zfsmSyncoidJob(['id'=>'abc','name'=>'Backup','source'=>'cache/a','source_guid'=>'100','target'=>'backup/a','enabled'=>$replication?'1':'0','schedule'=>'0 3 * * *']);zfsmProtectionWriteStore($s);}
function fsState($value){file_put_contents('/config/var.ini','fsState="'.$value.'"'."\n");}
function journals(){return count(glob('/jobs/*.json')?:[]);}
check('services object follows the pause, the receipt and the recorded status',function(){
 clean();definitions(true,true);same(['paused'=>false,'state'=>'running','code'=>null,'reason'=>null,'since'=>null,'schedules'=>2],zfsdServices());
 pause(10);same('maintenance',zfsdServices()['state']);
 file_put_contents('/runtime/install-pending.json','{}');$a=zfsdServices();same('starting',$a['state']);same(true,$a['paused']);same(filemtime('/runtime/stop'),$a['since']);
 pause(301);$a=zfsdServices();same(['failed','other','The services did not finish starting.'],[$a['state'],$a['code'],$a['reason']]);
 pause(-100);same('failed',zfsdServices()['state']);unlink('/runtime/install-pending.json');pause(301);same('maintenance',zfsdServices()['state']);file_put_contents('/runtime/install-pending.json','{}');
 foreach(['failed'=>'external_cron','recovery'=>'recovery']as$state=>$code){zfsdRecordPause($state,$code,'why');$a=zfsdServices();same([$state,$code,'why'],[$a['state'],$a['code'],$a['reason']]);}
 zfsdRecordPause('failed','nonsense','why');same('other',zfsdServices()['code']);
 // The pause, not the clock, ties the status: a clock that moved back keeps the reason; another pause's status is ignored.
 zfsdWrite('activation-status.json',json_encode(['state'=>'failed','reason'=>'kept','time'=>time()-9999,'pause'=>zfsdPause()['id']]));same('kept',zfsdServices()['reason']);
 zfsdWrite('activation-status.json',json_encode(['state'=>'failed','reason'=>'old','time'=>time()+9999,'pause'=>'1:1']));pause(10);$a=zfsdServices();same(['starting',null],[$a['state'],$a['code']]);
 same([],$GLOBALS['test_calls']);
 file_put_contents('/config/protection/config.json','broken');same(null,zfsdServices()['schedules']);unlink('/config/protection/config.json');same(0,zfsdServices()['schedules']);
});
function marker($time,$pause=null){zfsdWrite('activation-starting.json',json_encode(['time'=>$time,'pause'=>$pause??zfsdPause()['id'],'token'=>'t']));}
check('a running completion shows as starting until it ends or a minute passes',function(){
 clean();definitions(true,false);pause(600);zfsdRecordPause('failed','other','old');
 marker(time());$a=zfsdServices();same(['starting',null,null],[$a['state'],$a['code'],$a['reason']]);
 zfsdScheduledRefusal('refused');same([],$GLOBALS['test_calls']);
 marker(time()-61);same('failed',zfsdServices()['state']);
 marker(time()+30);same('failed',zfsdServices()['state']);marker(time(),'1:1');same('failed',zfsdServices()['state']);
 @unlink('/runtime/activation-status.json');pause(0);marker(time()-30,'1:1');same('maintenance',zfsdServices()['state']);
 @unlink('/runtime/activation-starting.json');
});
check('a refused run notifies once per pause after ten minutes and logs at most hourly',function()use($notify){
 clean();definitions(true,false);pause(60);zfsdScheduledRefusal('refused');same([],$GLOBALS['test_calls']);
 $first=zfsdRead('pause-logged.json')['time'];zfsdWrite('pause-logged.json',json_encode(['pause'=>zfsdPause()['id'],'time'=>$first-100]));zfsdScheduledRefusal('refused');same($first-100,zfsdRead('pause-logged.json')['time']);
 zfsdWrite('pause-logged.json',json_encode(['pause'=>zfsdPause()['id'],'time'=>$first-3601]));zfsdScheduledRefusal('refused');same(true,zfsdRead('pause-logged.json')['time']>=$first);
 pause(700);expectProcess($notify,notifyArgs('Background services are paused for maintenance.'));zfsdScheduledRefusal('refused');zfsdScheduledRefusal('refused');zfsdScheduledRefusal('refused');
 same(1,count($GLOBALS['test_calls']));
 pause(900);expectProcess($notify,notifyArgs('Background services are paused for maintenance.'));zfsdScheduledRefusal('refused');same(2,count($GLOBALS['test_calls']));
});
check('a failing notify is harmless and is tried again; no schedules means silence',function()use($notify){
 clean();definitions(true,false);pause(700);expectProcess($notify,notifyArgs('x'),'',1);zfsdNotifyPaused('x');$GLOBALS['test_responses'][]=[$notify,notifyArgs('x'),new RuntimeException('no notify')];zfsdNotifyPaused('x');expectProcess($notify,notifyArgs('x'));zfsdNotifyPaused('x');zfsdNotifyPaused('x');same(3,count($GLOBALS['test_calls']));
 clean();definitions(false,false);pause(700);zfsdNotifyPaused('x');zfsdScheduledRefusal('x');same(3,count($GLOBALS['test_calls']));
});
check('a schedule that fires before the array is started is skipped without a job',function(){
 clean();definitions(true,true);fsState('Stopped');
 foreach([['policy','def',''],['replication','abc',''],['replication','abc',"cache\n"]]as[$type,$id,$pools]){expectProcess('zpool',['list','-H','-o','name'],$pools);$a=zfsmQueueProtection(['type'=>$type,'id'=>$id],false);same(true,$a['skipped']??false);same([],$a['failed']);}
 same(0,journals());same(false,is_file(zfsmProtectionBlockedFile('replication','abc')));
});
check('a started array, a missing state file, imported pools and manual runs behave as before',function(){
 clean();definitions(true,true);$d=zfsmProtectionReadStore()['replications']['abc'];
 foreach(['Started','']as$value){file_put_contents('/config/var.ini',$value===''?'odd':'fsState="'.$value.'"');same(false,zfsmProtectionAwaitingArray('replication',$d));same([],$GLOBALS['test_calls']);}
 // Before emhttpd there is no var.ini: the pools decide.
 unlink('/config/var.ini');expectProcess('zpool',['list','-H','-o','name'],"cache\n");same(true,zfsmProtectionAwaitingArray('replication',$d));
 expectProcess('zpool',['list','-H','-o','name'],"cache\nbackup\n");same(false,zfsmProtectionAwaitingArray('replication',$d));
 fsState('Stopped');expectProcess('zpool',['list','-H','-o','name'],"cache\nbackup\n");same(false,zfsmProtectionAwaitingArray('replication',$d));
 expectProcess('zpool',['list','-H','-o','name'],'cannot',1);same(false,zfsmProtectionAwaitingArray('replication',$d));
 // A remote target pool is not local, so only the source counts.
 expectProcess('zpool',['list','-H','-o','name'],"cache\n");same(false,zfsmProtectionAwaitingArray('replication',['mode'=>'remote']+$d));
 $source=file_get_contents('/app/src/include/ZFSMProtectionJobs.php');same(true,str_contains($source,'!$interactive&&zfsmProtectionAwaitingArray($type,$d)'));
});
check('a replication skipped at boot is still reported by the missed-run alert',function(){
 $store=zfsmProtectionReadStore();$old=gmdate('c',time()-10*86400);
 $jobs=[['schema'=>4,'type'=>'replication','definition_id'=>'abc','created'=>$old,'finished_at'=>$old,'state'=>'completed','verified_outcome'=>'completed','verification'=>['verified'=>true,'lag_seconds'=>0]]];
 $alerts=zfsmProtectionLagAlerts('cache',$store,$jobs,24);same(1,count($alerts));same(true,str_contains($alerts[0],'no verified copy'));
});
check('after a reboot only a queued replication can be resolved in Jobs; a running one stays running',function(){
 foreach(['running'=>'running','queued'=>'cancelled']as$state=>$after){$j=zfsmNewProtectionJob('replication',zfsmProtectionReadStore()['replications']['abc']);$j['state']=$state;$j['ack_boot']='old-boot';zfsmJobAtomicWrite(zfsmJobFile($j['id']),$j);zfsmProtectionCancel($j['id']);same($after,zfsmReadJob($j['id'])['state']);}
});
check('with the integration off no schedule would run, so there is nothing to report',function(){
 clean();definitions(true,true);pause(700);foreach(['0',null]as$value){integration($value);same(0,zfsdServices()['schedules']);zfsdNotifyPaused('x');}
 same([],$GLOBALS['test_calls']);integration('1');same(2,zfsdServices()['schedules']);
});
check('an interrupted ZIP whose pool came late ends as failed once its hold is released',function(){
 $id='20261226-010101-000000000009';
 $j=['schema'=>2,'type'=>'archive','id'=>$id,'state'=>'running','stage'=>'compressing','snapshot'=>'cache/a@s','snapshot_guid'=>'101','dataset'=>'cache/a','owner_guid'=>'100','owner_mountpoint'=>'/mnt/cache/a','source'=>'cache/a@s','target'=>'ZIP download','staging'=>'/mnt/cache/a/.zfsm-archive-'.$id,'hold_tag'=>'zfsm_archive_'.$id,'hold_owned'=>true,'cancel_requested'=>false,'archive_removed'=>false,'destination_identity'=>['dev'=>'1','ino'=>'2'],'ack_boot'=>'old-boot','created'=>gmdate('c'),'updated'=>gmdate('c')];
 same(null,zfsmJobProblem($j));zfsmJobAtomicWrite(zfsmJobFile($id),$j);
 $list=['list','-H','-p','-d','1','-t','snapshot','-o','name,guid','cache/a'];
 expectProcess('zfs',$list,'pool is not imported',1);zfsmRunRestoreJob($id);$a=zfsmReadJob($id);same('recovery_required',$a['state']);same('failed',$a['release_state']);same(true,str_contains($a['error'],'hold is retained'));
 expectProcess('zfs',$list,'');try{zfsmRunRestoreJob($id);}catch(Throwable$e){}$a=zfsmReadJob($id);same(['failed',false,'ZIP preparation was interrupted. Prepare a new archive',null],[$a['state'],$a['hold_owned'],$a['error'],$a['release_state']]);
});
check('a finished file restore whose hold release failed later recovers its real state in one write',function(){
 $list=['list','-H','-p','-d','1','-t','snapshot','-o','name,guid','cache/a'];$error='Unable to release the restore protection; the job hold is retained';
 foreach(['completed'=>null,'failed'=>'Restore did not finish','recovery_required'=>'Restore was interrupted']as$prior=>$own){
  $id='20261226-020202-'.substr(hash('sha256',$prior),0,12);
  $j=['schema'=>2,'type'=>'restore','id'=>$id,'state'=>'recovery_required','stage'=>'verifying','bytes'=>0,'files'=>1,'conflicts'=>0,'mode'=>'new','recovery'=>'','snapshot'=>'cache/a@s','snapshot_guid'=>'101','dataset'=>'cache/a','owner_guid'=>'100','owner_mountpoint'=>'/mnt/cache/a','source'=>'cache/a@s','target'=>'/mnt/cache/a','staging'=>'/mnt/cache/a/.zfsm-restore-'.$id,'hold_tag'=>'zfsm_restore_'.$id,'hold_owned'=>true,'cancel_requested'=>false,'release_error'=>$error,'release_state'=>$prior,'error'=>trim($own.' '.$error),'destination_identity'=>['dev'=>'1','ino'=>'1'],'created'=>gmdate('c'),'updated'=>gmdate('c'),'ack_boot'=>'test-boot'];
  same(null,zfsmJobProblem($j));zfsmJobAtomicWrite(zfsmJobFile($id),$j);
  expectProcess('zfs',$list,'pool is not imported',1);zfsmRunRestoreJob($id);$a=zfsmReadJob($id);same(['recovery_required',true,$prior],[$a['state'],$a['hold_owned'],$a['release_state']]);
  expectProcess('zfs',$list,'');zfsmRunRestoreJob($id);$a=zfsmReadJob($id);same([$prior,false,$own,null,null],[$a['state'],$a['hold_owned'],$a['error'],$a['release_error'],$a['release_state']]);
  if($prior==='completed'){
   // The restore finished but its history record failed too: the files still need a look.
   $j['error']='History could not be saved. '.$error;zfsmJobAtomicWrite(zfsmJobFile($id),$j);expectProcess('zfs',$list,'');zfsmRunRestoreJob($id);
   $a=zfsmReadJob($id);same(['recovery_required',false,'History could not be saved.'],[$a['state'],$a['hold_owned'],$a['error']]);
  }
 }
});
check('a completed or cancelled ZIP whose hold release failed later recovers its real state',function(){
 $list=['list','-H','-p','-d','1','-t','snapshot','-o','name,guid','cache/a'];
 $releaseErr='Unable to release the restore protection; the job hold is retained';
 // Completed archive: fail -> fail -> succeed must NOT clean up the unexpired ZIP on the second failure.
 $id='20261226-010101-000000000010';
 $j=['schema'=>2,'type'=>'archive','id'=>$id,'state'=>'recovery_required','stage'=>'completed','snapshot'=>'cache/a@s','snapshot_guid'=>'101','dataset'=>'cache/a','owner_guid'=>'100','owner_mountpoint'=>'/mnt/cache/a','source'=>'cache/a@s','target'=>'ZIP download','staging'=>'/mnt/cache/a/.zfsm-archive-'.$id,'hold_tag'=>'zfsm_archive_'.$id,'hold_owned'=>true,'cancel_requested'=>false,'archive_removed'=>false,'destination_identity'=>['dev'=>'1','ino'=>'2'],'archive_identity'=>['type'=>'file','dev'=>'1','ino'=>'3'],'archive_size'=>123,'expires'=>time()+3600,'ack_boot'=>'test-boot','release_error'=>$releaseErr,'release_state'=>'completed','error'=>$releaseErr,'created'=>gmdate('c'),'updated'=>gmdate('c')];
 same(null,zfsmJobProblem($j));same(false,zfsmArchiveNeedsCleanup($j));zfsmJobAtomicWrite(zfsmJobFile($id),$j);
 expectProcess('zfs',$list,'pool is not imported',1);zfsmRunRestoreJob($id);$mid=zfsmReadJob($id);
 same(['recovery_required',true,false],[$mid['state'],$mid['hold_owned'],$mid['archive_removed']]);
 expectProcess('zfs',$list,'');zfsmRunRestoreJob($id);$a=zfsmReadJob($id);
 same(['completed',false,false,null,null,null],[$a['state'],$a['hold_owned'],$a['archive_removed'],$a['error'],$a['release_error'],$a['release_state']]);
 // Expired completed archive waiting on hold release still needs cleanup.
 same(true,zfsmArchiveNeedsCleanup(['expires'=>time()-10]+$j));
 // Cancelled archive whose hold release failed: must return to cancelled, not failed.
 $id2='20261226-010101-000000000011';
 $j2=['schema'=>2,'type'=>'archive','id'=>$id2,'state'=>'recovery_required','stage'=>'compressing','snapshot'=>'cache/a@s','snapshot_guid'=>'101','dataset'=>'cache/a','owner_guid'=>'100','owner_mountpoint'=>'/mnt/cache/a','source'=>'cache/a@s','target'=>'ZIP download','staging'=>'/mnt/cache/a/.zfsm-archive-'.$id2,'hold_tag'=>'zfsm_archive_'.$id2,'hold_owned'=>true,'cancel_requested'=>true,'archive_removed'=>false,'destination_identity'=>['dev'=>'1','ino'=>'2'],'ack_boot'=>'test-boot','release_error'=>$releaseErr,'release_state'=>'cancelled','error'=>'ZIP preparation cancelled '.$releaseErr,'created'=>gmdate('c'),'updated'=>gmdate('c')];
 same(null,zfsmJobProblem($j2));zfsmJobAtomicWrite(zfsmJobFile($id2),$j2);
 expectProcess('zfs',$list,'');try{zfsmRunRestoreJob($id2);}catch(Throwable$e){}$a2=zfsmReadJob($id2);
 same(['cancelled',false,'ZIP preparation cancelled',null,null],[$a2['state'],$a2['hold_owned'],$a2['error'],$a2['release_error'],$a2['release_state']]);
 // Legacy 2026.12.26.1 journals without release_state: only error-free completed archives return to completed.
 $legacyBase=$j;unset($legacyBase['release_state']);
 same('completed',zfsmArchiveRestoredState($legacyBase,null));
 same(false,zfsmArchiveNeedsCleanup($legacyBase));
 same('cancelled',zfsmArchiveRestoredState(['cancel_requested'=>true,'error'=>'ZIP preparation cancelled '.$releaseErr]+$legacyBase,'ZIP preparation cancelled'));
 same(true,zfsmArchiveNeedsCleanup(['cancel_requested'=>true,'error'=>'ZIP preparation cancelled '.$releaseErr]+$legacyBase));
 same('failed',zfsmArchiveRestoredState(['error'=>'ZIP preparation failed; check free space '.$releaseErr]+$legacyBase,'ZIP preparation failed; check free space'));
 same(true,zfsmArchiveNeedsCleanup(['error'=>'ZIP preparation failed; check free space '.$releaseErr]+$legacyBase));
});
