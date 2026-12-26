<?php
// Pause state, its one notification, and schedules that fire before the array is started.
require '/app/harness.php';
$GLOBALS['plugin_config']='/config/director.cfg';$GLOBALS['plugin_state']='/jobs';$GLOBALS['plugin_runtime']='/runtime';$GLOBALS['zfsm_boot_id']='test-boot';$GLOBALS['zfsm_var_ini']='/config/var.ini';
function parse_plugin_cfg($p,$s){return [];}
mkdir('/runtime',0700,true);mkdir('/config',0700,true);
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
 pause(301);same('maintenance',zfsdServices()['state']);
 foreach(['failed'=>'external_cron','recovery'=>'recovery']as$state=>$code){zfsdRecordPause($state,$code,'why');$a=zfsdServices();same([$state,$code,'why'],[$a['state'],$a['code'],$a['reason']]);}
 zfsdRecordPause('failed','nonsense','why');same('other',zfsdServices()['code']);
 // A status left by an earlier pause says nothing about this one.
 zfsdWrite('activation-status.json',json_encode(['state'=>'failed','reason'=>'old','time'=>time()-100]));pause(10);$a=zfsdServices();same(['starting',null],[$a['state'],$a['code']]);
 same([],$GLOBALS['test_calls']);
 file_put_contents('/config/protection/config.json','broken');same(null,zfsdServices()['schedules']);unlink('/config/protection/config.json');same(0,zfsdServices()['schedules']);
});
check('a running completion shows as starting until it ends or a minute passes',function(){
 clean();definitions(true,false);pause(600);zfsdRecordPause('failed','other','old');
 zfsdWrite('activation-starting.json',json_encode(['time'=>time()]));$a=zfsdServices();same(['starting',null,null],[$a['state'],$a['code'],$a['reason']]);
 zfsdScheduledRefusal('refused');same([],$GLOBALS['test_calls']);
 zfsdWrite('activation-starting.json',json_encode(['time'=>time()-61]));same('failed',zfsdServices()['state']);
 @unlink('/runtime/activation-status.json');pause(0);zfsdWrite('activation-starting.json',json_encode(['time'=>time()-30]));same('maintenance',zfsdServices()['state']);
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
 foreach(['Started',null]as$value){@unlink('/config/var.ini');if($value!==null)fsState($value);same(false,zfsmProtectionAwaitingArray('replication',$d));same([],$GLOBALS['test_calls']);}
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
