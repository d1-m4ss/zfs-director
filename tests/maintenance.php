<?php
require '/app/harness.php';
function maintenanceDiagnostic($alloc){return ['pool'=>'cache','health'=>'ONLINE','severity'=>'ok','reasons'=>[],'information'=>['rows'=>[['name'=>'cache','size'=>'1000','alloc'=>(string)$alloc]]]];}
check('capacity thresholds use verified pool allocation without downgrading native errors',function(){ $c=['space_warning_percent'=>80,'space_critical_percent'=>90];$a=zfsmMaintenanceEvaluate(maintenanceDiagnostic(810),$c);same('warning',$a['severity']);same(81.0,$a['capacity']['percent']);$b=zfsmMaintenanceEvaluate(maintenanceDiagnostic(850),$c);same($a['reasons'],$b['reasons']);same('error',zfsmMaintenanceEvaluate(maintenanceDiagnostic(910),$c)['severity']);$d=maintenanceDiagnostic(100);$d['severity']='error';same('error',zfsmMaintenanceEvaluate($d,$c)['severity']);$d['information']['rows']=[];same('unknown',zfsmMaintenanceEvaluate($d,$c)['capacity']['status']);});
check('lag is recomputed from verified checkpoint creation and stays unknown without evidence',function(){ $v=['verified'=>true,'checkpoints'=>[''=>['creation'=>100,'guid'=>'11']],'lag_seconds'=>0];same(900,zfsmProtectionCurrentVerification($v,1000)['lag_seconds']);same(null,zfsmProtectionCurrentVerification(['verified'=>false,'lag_seconds'=>0],1000)['lag_seconds']);});
check('maintenance history records transitions rather than every poll and includes recovery',function(){ $dir='/maintenance-state';$sent=0;$send=function()use(&$sent){$sent++;return true;};$c=['space_warning_percent'=>80,'space_critical_percent'=>90];foreach([810,820,910,920,100] as $alloc)zfsmMonitorTransition($dir,zfsmMaintenanceEvaluate(maintenanceDiagnostic($alloc),$c),$send);same(2,$sent);$history=zfsmReadMaintenanceHistory($dir,'cache');same('known',$history['status']);same(['ok','error','warning'],array_column($history['entries'],'severity'));});
check('changed warnings use trailing debounce: suppressed inside the window then delivered once after it',function(){
 $dir='/monitor-debounce';$sent=[];$send=function($pool,$severity,$reasons)use(&$sent){$sent[]=$reasons;return true;};
 $d=['pool'=>'cache','health'=>'ONLINE','severity'=>'warning','reasons'=>['Replication "AppData backup": last run not verified. Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup_zfs/cache_backup/appdata.']];
 same(true,zfsmMonitorTransition($dir,$d,$send,1000));same(1,count($sent));
 $d['reasons']=['Replication "AppData backup": last run not verified. Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup_zfs/cache_backup/appdata.','Replication "Immich backup": last run not verified. Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup_zfs/cache_backup/immich and 6 child datasets.'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1060));same(1,count($sent));
 $d['reasons']=['Replication "Immich backup": no verified copy for longer than expected (limit: 30 hours).'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1120));same(1,count($sent));
 same(false,zfsmMonitorTransition($dir,$d,$send,1121));same(1,count($sent));
 // Same state after the window sends exactly once, with the latest settled reason set.
 same(true,zfsmMonitorTransition($dir,$d,$send,1301));same(2,count($sent));
 same(['Replication "Immich backup": no verified copy for longer than expected (limit: 30 hours).'],$sent[1]);
 same(false,zfsmMonitorTransition($dir,$d,$send,1302));same(2,count($sent));
 // A genuinely new warning during a window is suppressed now and delivered after the window.
 $d['reasons']=['Pool capacity is at or above the warning threshold (80%).'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1400));same(2,count($sent));
 same(false,zfsmMonitorTransition($dir,$d,$send,1599));same(2,count($sent));
 same(true,zfsmMonitorTransition($dir,$d,$send,1602));same(3,count($sent));
 same(['Pool capacity is at or above the warning threshold (80%).'],$sent[2]);
 // A severity increase is delivered immediately even inside the window.
 $d['severity']='error';$d['reasons']=['disk1 has CKSUM errors: 7'];
 same(true,zfsmMonitorTransition($dir,$d,$send,1660));same(4,count($sent));
 // A refresh disagreement between two zpool reads changes no state and sends nothing.
 $d['severity']='unknown';$d['reasons']=['Pool status and information device inventories disagree; refresh to collect a consistent result'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1700));same(4,count($sent));
 $d['severity']='error';$d['reasons']=['disk1 has CKSUM errors: 7'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1760));same(4,count($sent));
 // Recovery clears state immediately without a notification; a warning in the window waits, then delivers once.
 $d['severity']='ok';$d['health']='ONLINE';$d['reasons']=[];
 same(false,zfsmMonitorTransition($dir,$d,$send,1800));same(4,count($sent));
 $d['severity']='error';$d['reasons']=['disk1 has CKSUM errors: 7'];
 same(false,zfsmMonitorTransition($dir,$d,$send,1860));same(4,count($sent));
 same(false,zfsmMonitorTransition($dir,$d,$send,1950));same(4,count($sent));
 same(true,zfsmMonitorTransition($dir,$d,$send,2001));same(5,count($sent));
});
check('threshold settings validate ordering while preserving old clients',function(){ $base=['refresh_interval'=>'30','lazy_load'=>'0','sanoid_integration'=>'0','destructive_mode'=>'0','exclusion'=>'','directory_listing'=>'','snap_max_days_alert'=>'30','snap_pattern'=>'Y-m-d-His','snap_prefix'=>'auto-'];same(true,zfsmValidateSettings($base)['valid']);same(false,zfsmValidateSettings($base+['space_warning_percent'=>'95','space_critical_percent'=>'90'])['valid']);same(true,zfsmValidateSettings($base+['space_warning_percent'=>'80','space_critical_percent'=>'95','replication_lag_hours'=>'24'])['valid']);});
check('capacity alert cannot turn incomplete diagnostics into actionable known health',function(){$d=maintenanceDiagnostic(950);$d['severity']='unknown';same('unknown',zfsmMaintenanceEvaluate($d,[])['severity']);});
check('partial checkpoint metadata cannot masquerade as a verified current lag',function(){same(null,zfsmProtectionCurrentVerification(['verified'=>true,'checkpoints'=>[['guid'=>'1','creation'=>100],['guid'=>'2']]],1000)['lag_seconds']);});
check('oversized maintenance history is preserved instead of silently replaced',function(){zfsmJobDirectory('/large-maintenance');$raw=str_repeat('x',524289);file_put_contents('/large-maintenance/maintenance-history.json',$raw);try{zfsmRecordMaintenanceTransition('/large-maintenance',maintenanceDiagnostic(100),'ok',[]);}catch(RuntimeException $error){}same($raw,file_get_contents('/large-maintenance/maintenance-history.json'));});
check('replication age alerts support numeric definition IDs and disable switch',function(){$store=['replications'=>['123'=>['enabled'=>true,'source'=>'cache/a','schedule'=>'0 * * * *']]];$jobs=[['schema'=>4,'type'=>'replication','definition_id'=>'123','created'=>'2026-10-18','verified_outcome'=>'completed','verification'=>['verified'=>true,'checkpoints'=>[['guid'=>'11','creation'=>100]]]]];same(1,count(zfsmProtectionLagAlerts('cache',$store,$jobs,1,100+7200+1)));same([],zfsmProtectionLagAlerts('cache',$store,$jobs,0,10000));});
check('failed replication alert names the job and the recorded reason',function(){
 $store=['replications'=>['5f91932124fad7a0'=>['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich']]];
 $jobs=[['schema'=>4,'type'=>'replication','definition_id'=>'5f91932124fad7a0','created'=>'2026-11-10','verified_outcome'=>'failed','verification'=>['verified'=>false,'reason'=>"Native transfer failed (exit 2).\nInspect source and receiver."]]];
 same(['Replication "Immich backup": last run not verified. Native transfer failed (exit 2). Inspect source and receiver.'],zfsmProtectionLagAlerts('cache',$store,$jobs,24,strtotime('2026-11-10T12:00:00Z')));
 $jobs[0]['verification']=['verified'=>false];
 same(['Replication "Immich backup": last run not verified.'],zfsmProtectionLagAlerts('cache',$store,$jobs,24,strtotime('2026-11-10T12:00:00Z')));
});
check('a replication warning is linked to its definition',function(){
 $store=['replications'=>['5f91932124fad7a0'=>['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich']]];
 $jobs=[['schema'=>4,'type'=>'replication','definition_id'=>'5f91932124fad7a0','created'=>'2026-11-10','verified_outcome'=>'failed','verification'=>['verified'=>false,'reason'=>'Native transfer failed (exit 2).']]];
 $alerts=zfsmProtectionLagAlerts('cache',$store,$jobs,24,strtotime('2026-11-10T12:00:00Z'),true);
 same([['text'=>'Replication "Immich backup": last run not verified. Native transfer failed (exit 2).','type'=>'replication','id'=>'5f91932124fad7a0']],$alerts);
 $diagnostic=zfsmMaintenanceEvaluate(['pool'=>'cache','severity'=>'ok','reasons'=>[],'information'=>['rows'=>[]]],[],$alerts);
 same('warning',$diagnostic['severity']);same([$alerts[0]['text']],$diagnostic['reasons']);
 same([['reason'=>$alerts[0]['text'],'type'=>'replication','id'=>'5f91932124fad7a0']],$diagnostic['reason_links']);
});
check('cron max gap follows the longest pause between fire times',function(){
 $d=86400;
 foreach([['0 * * * *',3600],['*/15 * * * *',900],['0 3 * * *',$d],['0 3 * * 0',7*$d],['0 3 * * 7',7*$d],['0 3 * * 1-5',3*$d],['0 3 1 * *',31*$d],['0 3,15 * * *',12*3600],['0 3,4 * * *',$d-3600],['*/20 8-9 * * *',$d-(9*60+40-(8*60))*60],['0 0 * * 1,3',5*$d],['30 2 1 1 *',366*$d],['0 0 29 2 *',366*$d],['5 4 * * 1-5/2',3*$d],['0 0 1,15 * *',17*$d],['*/30 * * * *',1800],['0,10,20 * * * *',40*60]] as [$schedule,$expected])same($expected,zfsmCronMaxGapSeconds($schedule),$schedule);
 // Vixie rule: with both day fields restricted a day matches when either matches.
 same(7*$d,zfsmCronMaxGapSeconds('0 0 15 * 1'),'dom 15 or Monday');same(3*$d,zfsmCronMaxGapSeconds('0 0 * 1-12 1-5'),'both fields restricted use OR; a star keeps AND');same(7*$d,zfsmCronMaxGapSeconds('0 0 1-7 * 1'),'a star-free dom range and Monday');same(3*$d,zfsmCronMaxGapSeconds('0 0 */1 * 1-5'),'dom */1 starts with a star so both must match');
 same(null,zfsmCronMaxGapSeconds('0 0 30 2 *'));
 foreach(['','* * * *','* * * * * *','60 * * * *','a * * * *','0 0 * * 8','5-1 * * * *','@daily'] as $bad)same(null,zfsmCronMaxGapSeconds($bad),$bad);
});
check('missed-run limit is the gap plus 25 percent, at least one hour, in whole hours',function(){
 same(2*3600,zfsmReplicationMissedLimitSeconds('0 * * * *'));
 same(30*3600,zfsmReplicationMissedLimitSeconds('0 3 * * *'));
 same(210*3600,zfsmReplicationMissedLimitSeconds('0 3 * * 0'));
 same(null,zfsmReplicationMissedLimitSeconds('0 0 30 2 *'));same(null,zfsmReplicationMissedLimitSeconds(null));
 same('2 hours',zfsmMissedLimitText(7200));same('47 hours',zfsmMissedLimitText(47*3600));same('2 days',zfsmMissedLimitText(48*3600));same('8 days 18 hours',zfsmMissedLimitText(210*3600));same('3 days 1 hour',zfsmMissedLimitText(73*3600));same('2 days 2 hours',zfsmMissedLimitText(50*3600));
});
check('replication missed-run alert is per job and its text does not change with the age',function(){
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'81e71907838a181a','created'=>'2026-10-18','verified_outcome'=>'completed','verification'=>['verified'=>true,'checkpoints'=>[['guid'=>'11','creation'=>100]]]];
 $alerts=function($name,$age,$extra=[],$hours=24,$links=false)use($job){$definition=array_replace(['enabled'=>true,'source'=>'cache/a','schedule'=>'0 3 * * *'],$extra);if($name!==null)$definition['name']=$name;return zfsmProtectionLagAlerts('cache',['replications'=>['81e71907838a181a'=>$definition]],[$job],$hours,100+$age,$links);};
 $text='Replication "Immich backup": no verified copy for longer than expected (limit: 30 hours).';
 same([$text],$alerts("Immich \n backup",30*3600+1));
 same([$text],$alerts('Immich backup',200*3600));
 same($alerts('Immich backup',30*3600+1),$alerts('Immich backup',230*3600));
 same(['Replication "cache/a": no verified copy for longer than expected (limit: 30 hours).'],$alerts(null,31*3600));
 same([],$alerts('Immich backup',30*3600));same([],$alerts('Immich backup',3600));
 same([['text'=>$text,'type'=>'replication','id'=>'81e71907838a181a']],$alerts('Immich backup',31*3600,[],24,true));
 same(['Replication "Immich backup": no verified copy for longer than expected (limit: 8 days 18 hours).'],$alerts('Immich backup',210*3600+1,['schedule'=>'0 3 * * 0']));
 same([],$alerts('Immich backup',3*86400,['schedule'=>'0 3 * * 0']));same([],$alerts('Immich backup',210*3600,['schedule'=>'0 3 * * 0']));
 same(['Replication "Immich backup": no verified copy for longer than expected (limit: 2 hours).'],$alerts('Immich backup',2*3600+1,['schedule'=>'0 * * * *']));
 same([],$alerts('Immich backup',900*3600,['missed_alert'=>false]));
 same(1,count($alerts('Immich backup',900*3600,['missed_alert'=>true])));
 same(1,count($alerts('Immich backup',900*3600,['missed_alert'=>null])));
 same([],$alerts('Immich backup',900*3600,[],0));
 same([],$alerts('Immich backup',900*3600,['schedule'=>'0 0 30 2 *']));same([],$alerts('Immich backup',900*3600,['schedule'=>'bad']));
 same([],$alerts('Immich backup',900*3600,['enabled'=>false]));
});
check('a failed replication run still alerts unless the job turned its missed-run alert off',function(){
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'5f91932124fad7a0','created'=>'2026-11-10','verified_outcome'=>'failed','verification'=>['verified'=>false,'reason'=>'Native transfer failed (exit 2).']];
 $alerts=fn($extra)=>zfsmProtectionLagAlerts('cache',['replications'=>['5f91932124fad7a0'=>['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich','schedule'=>'0 3 * * 0']+$extra]],[$job],24,strtotime('2026-11-10T12:00:00Z'));
 same(['Replication "Immich backup": last run not verified. Native transfer failed (exit 2).'],$alerts([]));
 same(['Replication "Immich backup": last run not verified. Native transfer failed (exit 2).'],$alerts(['missed_alert'=>true]));
 same([],$alerts(['missed_alert'=>false]));
});
check('a missed run is measured from the last verified run, not from the oldest checkpoint snapshot',function(){
 // Daily job (limit 30 h). A child with no new snapshot keeps a checkpoint created 10 days ago.
 $now=strtotime('2026-11-19T23:06:00Z');$old=$now-10*86400;
 $run=fn($finished,$outcome='up_to_date',$created=null)=>['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>$created??$finished,'finished_at'=>$finished,'verified_outcome'=>$outcome,'verification'=>['verified'=>$outcome!=='failed','checkpoints'=>[''=>['guid'=>'1','creation'=>$now-3600],'child'=>['guid'=>'2','creation'=>$old]]]];
 $alerts=fn($jobs)=>zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>['enabled'=>true,'name'=>'Replication','source'=>'cache/immich','target'=>'backup/immich','schedule'=>'0 3 * * *']]],$jobs,24,$now);
 same([],$alerts([$run(gmdate('c',$now-20*3600))]));
 same([],$alerts([$run(gmdate('c',$now-20*3600),'completed')]));
 same(['Replication "cache/immich → backup/immich": no verified copy for longer than expected (limit: 30 hours).'],$alerts([$run(gmdate('c',$now-31*3600))]));
 // The newest verified finish counts wherever it appears in the list.
 same([],$alerts([$run(gmdate('c',$now-2*3600),'completed',gmdate('c',$now-3*3600)),$run(gmdate('c',$now-40*3600))]));
});
check('a generic default replication name is described by source and destination in alerts',function(){
 $now=strtotime('2026-11-19T23:06:00Z');
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-11-19T00:00:00Z','finished_at'=>gmdate('c',$now-31*3600),'verified_outcome'=>'completed','verification'=>['verified'=>true,'checkpoints'=>[''=>['guid'=>'1','creation'=>$now-31*3600]]]];
 $alerts=fn($definition)=>zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now);
 $base=['enabled'=>true,'source'=>'cache/immich','target'=>'backup/immich','schedule'=>'0 3 * * *'];
 same(['Replication "cache/immich → backup/immich": no verified copy for longer than expected (limit: 30 hours).'],$alerts($base+['name'=>'Replication']));
 same(['Replication "cache/immich → backup/immich": no verified copy for longer than expected (limit: 30 hours).'],$alerts($base+['name'=>'  rePLication  ']));
 same(['Replication "cache/immich → backup/immich": no verified copy for longer than expected (limit: 30 hours).'],$alerts($base+['name'=>'']));
 same(['Replication "cache/immich": no verified copy for longer than expected (limit: 30 hours).'],$alerts(['enabled'=>true,'name'=>'Replication','source'=>'cache/immich','schedule'=>'0 3 * * *']));
 same('backup/immich',zfsmReplicationAlertName(['name'=>'Replication','target'=>'backup/immich'],'d1'));
 same('d1',zfsmReplicationAlertName(['name'=>'Replication'],'d1'));
 same('cache/immich → backup/immich',zfsmReplicationAlertName(['source'=>'cache/immich','target'=>'backup/immich'],'d1'));
 same('cache/immich → backup/immich',zfsmReplicationAlertName(['name'=>"\u{00A0}Replication\u{00A0}",'source'=>"\u{00A0}cache/immich ",'target'=>" backup/immich\u{00A0}"],'d1'));
 same('Immich backup',zfsmReplicationAlertName(['name'=>"Immich\u{00A0}\u{00A0}backup"],'d1'));
 same('backup/immich',zfsmReplicationAlertName(['name'=>'Replication','source'=>123,'target'=>'backup/immich'],'d1'));
 same('cache/immich',zfsmReplicationAlertName(['name'=>'Replication','source'=>'cache/immich','target'=>false],'d1'));
 same(['Replication "Immich backup": no verified copy for longer than expected (limit: 30 hours).'],$alerts($base+['name'=>'Immich backup']));
 $failed=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-11-19T00:00:00Z','verified_outcome'=>'failed','verification'=>['verified'=>false,'reason'=>'Native transfer failed (exit 2).']];
 same(['Replication "cache/immich → backup/immich": last run not verified. Native transfer failed (exit 2).'],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$base+['name'=>'Replication']]],[$failed],24,$now));
});
check('a successful verified run after destroying old source history is not reported as not verified',function(){
 $now=strtotime('2026-12-20T22:20:00Z');
 $definition=['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich','target'=>'backup/immich','schedule'=>'0 3 * * *'];
 $blocked=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-12-19T22:00:00Z','finished_at'=>'2026-12-19T22:00:05Z','verified_outcome'=>'blocked','verification'=>['verified'=>false,'exit_code'=>null,'reason'=>'Destination has a snapshot outside source lineage: @2026-12-19-161012']];
 $verified=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-12-20T22:10:00Z','finished_at'=>'2026-12-20T22:10:20Z','state'=>'completed','verified_outcome'=>'completed','verification'=>['verified'=>true,'checkpoints'=>[''=>['guid'=>'1','creation'=>$now-600]]]];
 same([],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$blocked,$verified],24,$now),'a newer verified run supersedes an older blocked lineage warning');
 // A queued or running run is a transient state: neither the old blocked state nor the old verified age alerts.
 $running=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-12-20T22:12:00Z','state'=>'running','verified_outcome'=>'running','verification'=>[]];
 $oldVerified=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-12-18T22:00:00Z','finished_at'=>'2026-12-18T22:00:20Z','state'=>'completed','verified_outcome'=>'completed','verification'=>['verified'=>true,'checkpoints'=>[''=>['guid'=>'1','creation'=>$now-60*3600]]]];
 same([],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$blocked,$running],24,$now),'old blocked state is ignored while a new run is active');
 same([],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$oldVerified,$running],24,$now),'no verified copy alert is not sent while a new run is active');
 // An older stuck active job is not young any more and falls through to normal evaluation.
 $stuck=$running;$stuck['created']='2026-12-19T20:00:00Z';
 same(['Replication "Immich backup": no verified copy for longer than expected (limit: 30 hours).'],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$oldVerified,$stuck],24,$now),'a stuck running job older than the active window no longer hides the lag warning');
});
check('legacy blocked replication reasons are regrouped in alerts',function(){
 $now=strtotime('2026-11-19T23:06:00Z');
 $definition=['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich','target'=>'backup/immich','schedule'=>'0 3 * * *'];
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-11-19T23:00:00Z','finished_at'=>'2026-11-19T23:00:20Z','verified_outcome'=>'blocked','verification'=>['verified'=>false,'exit_code'=>null,'reason'=>'Destination has a snapshot outside source lineage: @2026-12-19-161012 Destination has a snapshot outside source lineage: /backups@2026-12-19-161012']];
 same(['Replication "Immich backup": last run not verified. Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup/immich and 1 child dataset (backups).'],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now));
});
check('retention keeps only what a replication still needs: its last verified base and anything newer',function(){
 // Real layout from the user's server: daily autosnaps plus syncoid's own sync snapshot as the confirmed base.
 $store=['replications'=>['81e7'=>['source'=>'cache/immich','target'=>'backup/immich','recursive'=>true]]];$policy=['dataset'=>'cache/immich'];
 $snap=fn($guid,$creation)=>['guid'=>$guid,'creation'=>$creation];
 $snapshots=['cache/immich@autosnap_2026-11-10_daily'=>$snap('10',1000),'cache/immich@pre_v3.3.6'=>$snap('11',500),'cache/immich@autosnap_2026-11-19_daily'=>$snap('12',5000),'cache/immich@syncoid_2026-11-19'=>$snap('13',5010),
  'cache/immich/library@autosnap_2026-11-10_daily'=>$snap('20',1000),'cache/immich/library@syncoid_2026-11-19'=>$snap('21',5012),'cache/immich/new@autosnap_2026-11-10_daily'=>$snap('30',1000),'cache/immich@manual_after_base'=>$snap('14',6000),'cache/immich@autosnap_2026-11-15_daily'=>$snap('15',3000),'tank/other@autosnap_2026-11-10_daily'=>$snap('40',1000)];
 $run=fn($finished,$checkpoints,$source='cache/immich',$target='backup/immich')=>['schema'=>4,'type'=>'replication','definition_id'=>'81e7','source'=>$source,'target'=>$target,'verified_outcome'=>'completed','finished_at'=>$finished,'verification'=>['verified'=>true,'checkpoints'=>$checkpoints]];
 $results=[$run('2026-11-19T01:00:15+00:00',[''=>['guid'=>'13','creation'=>5010],'/library'=>['guid'=>'21','creation'=>5012]])];
 $kept=zfsmSanoidReferences($policy,$snapshots,$store,$results);sort($kept);
 // Old autosnaps are free for retention; the base, anything newer, and a child with no base on record stay.
 same(['cache/immich/library@syncoid_2026-11-19','cache/immich/new@autosnap_2026-11-10_daily','cache/immich@manual_after_base','cache/immich@syncoid_2026-11-19'],$kept);
 // An older verified run in view does not lower the bar set by the newest one.
 $kept=zfsmSanoidReferences($policy,$snapshots,$store,array_merge($results,[$run('2026-11-10T01:00:00+00:00',[''=>['guid'=>'10','creation'=>1000]])]));
 same(true,in_array('cache/immich@autosnap_2026-11-10_daily',$kept,true));same(false,in_array('cache/immich@pre_v3.3.6',$kept,true));same(false,in_array('cache/immich@autosnap_2026-11-15_daily',$kept,true));
 // A result of the same id for another source or destination (the definition was edited) is no base: keep all.
 same(9,count(zfsmSanoidReferences($policy,$snapshots,$store,[$run('2026-11-19T01:00:15+00:00',[''=>['guid'=>'13','creation'=>5010]],'cache/old')])));
 same(9,count(zfsmSanoidReferences($policy,$snapshots,$store,[$run('2026-11-19T01:00:15+00:00',[''=>['guid'=>'13','creation'=>5010]],'cache/immich','backup/other')])));
 // A policy no replication overlaps needs no lookup at all.
 same([],zfsmSanoidReferences(['dataset'=>'tank/other'],$snapshots,$store,null));
 // No verified run on record (or unreadable history) keeps every snapshot of the source, as before.
 $all=zfsmSanoidReferences($policy,$snapshots,$store,[]);same(9,count($all));
 $failed=[['schema'=>4,'type'=>'replication','definition_id'=>'81e7','verified_outcome'=>'failed','verification'=>['verified'=>false,'checkpoints'=>[''=>['guid'=>'13','creation'=>5010]]]]];
 same(9,count(zfsmSanoidReferences($policy,$snapshots,$store,$failed)));
 // A non-recursive replication only covers its own dataset.
 $store['replications']['81e7']['recursive']=false;$kept=zfsmSanoidReferences($policy,$snapshots,$store,$results);sort($kept);
 same(['cache/immich@manual_after_base','cache/immich@syncoid_2026-11-19'],$kept);
});
check('the replication definition validator stores missed_alert as a boolean defaulting to true',function(){
 $base=['id'=>'abc','name'=>'R','source'=>'cache/a','target'=>'tank/b','mode'=>'local'];
 same(true,zfsmSyncoidJob($base)['missed_alert']);
 same(false,zfsmSyncoidJob($base+['missed_alert'=>'0'])['missed_alert']);same(false,zfsmSyncoidJob($base+['missed_alert'=>false])['missed_alert']);
 same(true,zfsmSyncoidJob($base+['missed_alert'=>'1'])['missed_alert']);same(true,zfsmSyncoidJob($base+['missed_alert'=>true])['missed_alert']);
 foreach(['yes','',2] as $bad){try{zfsmSyncoidJob($base+['missed_alert'=>$bad]);$ok=true;}catch(InvalidArgumentException $error){$ok=false;}same(false,$ok);}
});
check('replication alerts truncate long reasons on a character boundary and stay JSON-encodable',function(){
 $now=strtotime('2026-11-19T23:06:00Z');
 $cut=zfsmAlertTextCut(str_repeat('a',299).'—b',300);
 same(str_repeat('a',299),$cut);same(1,preg_match('//u',$cut));same(false,json_encode($cut)===false);
 $definition=['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich','target'=>'backup/immich','schedule'=>'0 3 * * *'];
 $reason='';for($i=0;$i<7;$i++)$reason.='Destination has a snapshot outside source lineage: @snap-'.$i.'-xxxxxxxxxxxxxxx ';
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'d1','created'=>'2026-11-19T23:00:00Z','verified_outcome'=>'blocked','verification'=>['verified'=>false,'exit_code'=>null,'reason'=>trim($reason)]];
 $alerts=zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now);
 same(1,count($alerts));same(1,preg_match('//u',$alerts[0]));same(false,json_encode($alerts)===false);
 $short='Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup/immich and 1 child dataset (backups, thumbs).';
 $job['verification']['reason']=$short;
 same(['Replication "Immich backup": last run not verified. '.$short],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now));
});
check('legacy blocked alerts format paths against the job destination after the definition target changes',function(){
 $now=strtotime('2026-11-19T23:06:00Z');
 $definition=['enabled'=>true,'name'=>'Immich backup','source'=>'cache/immich','target'=>'backup/new','schedule'=>'0 3 * * *'];
 $job=['schema'=>4,'type'=>'replication','definition_id'=>'d1','target'=>'backup/old','created'=>'2026-11-19T23:00:00Z','verified_outcome'=>'blocked','verification'=>['verified'=>false,'exit_code'=>null,'reason'=>'Destination has a snapshot outside source lineage: @old-snap']];
 same(['Replication "Immich backup": last run not verified. Destination has a snapshot outside the source lineage: old-snap — backup/old.'],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now));
 $job['target']='';
 same(['Replication "Immich backup": last run not verified. Destination has a snapshot outside the source lineage: old-snap — backup/new.'],zfsmProtectionLagAlerts('cache',['replications'=>['d1'=>$definition]],[$job],24,$now),'a job without a recorded target falls back to the definition destination');
});
check('policy monitor transition notifies once, ignores partial recovery, suppresses resolved failures across reboot, debounces new failures, retries failed sends and preserves corrupt state',function(){
 $dir='/monitor-policy-alerts';$sent=[];$fail=false;
 $send=function($items)use(&$sent,&$fail){if($fail)return false;$sent[]=$items;return true;};
 // Healthy steady state creates no files on the boot flash.
 same(false,zfsmMonitorPolicyTransition($dir,[],$send,1000));
 same(false,file_exists($dir.'/policy-alerts.json'));same(0,count($sent));
 $a=['id'=>'p1','name'=>'Daily','dataset'=>'cache/appdata','reason'=>'External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script','since'=>1000,'job_id'=>'20261227-100000-000000000001'];
 $b=['id'=>'p2','name'=>'cache/media','dataset'=>'cache/media','reason'=>'External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script','since'=>1000,'job_id'=>'20261227-100000-000000000002'];
 $c=['id'=>'p3','name'=>'Photos','dataset'=>'cache/photos','reason'=>'External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script','since'=>1000,'job_id'=>'20261227-100000-000000000003'];
 // First failure notifies immediately; identical repeat does not re-notify.
 same(true,zfsmMonitorPolicyTransition($dir,[$a,$b,$c],$send,1000));same(1,count($sent));
 same(['p1','p2','p3'],array_column($sent[0],'id'),'sorted deterministically by id');
 same(false,zfsmMonitorPolicyTransition($dir,[$c,$a,$b],$send,1060),'input order does not change active state');same(1,count($sent));
 // Partial recovery updates state silently without sending new notifications.
 same(false,zfsmMonitorPolicyTransition($dir,[$b,$c],$send,1120));same(1,count($sent));
 same(false,zfsmMonitorPolicyTransition($dir,[$c],$send,1400),'partial recovery stays silent even outside debounce window');same(1,count($sent));
 same(false,zfsmMonitorPolicyTransition($dir,[],$send,1500));same(1,count($sent));
 // Reboot clears tmpfs protection-ok, so old resolved jobs reappear: must not re-notify.
 same(false,zfsmMonitorPolicyTransition($dir,[$a,$b,$c],$send,2000));same(1,count($sent));
 // A genuinely new failure after recovery notifies; adding another inside 300s debounces then delivers once.
 $a2=['id'=>'p1','name'=>'Daily','dataset'=>'cache/appdata','reason'=>'Native Sanoid snapshot execution failed','since'=>2100,'job_id'=>'20261227-103500-000000000004'];
 $b2=['id'=>'p2','name'=>'cache/media','dataset'=>'cache/media','reason'=>'Native Sanoid snapshot execution failed','since'=>2160,'job_id'=>'20261227-103600-000000000005'];
 same(true,zfsmMonitorPolicyTransition($dir,[$a2],$send,2100));same(2,count($sent));
 same(false,zfsmMonitorPolicyTransition($dir,[$b2,$a2],$send,2160));same(2,count($sent));
 same(true,zfsmMonitorPolicyTransition($dir,[$b2,$a2],$send,2401));same(3,count($sent));
 same(['p1','p2'],array_column($sent[2],'id'));
 // Recovery clears silently; failed delivery does not advance state and retries on the next poll.
 same(false,zfsmMonitorPolicyTransition($dir,[],$send,2500));same(3,count($sent));
 $a3=['id'=>'p1','name'=>'Daily','dataset'=>'cache/appdata','reason'=>'Blocked again','since'=>2900,'job_id'=>'20261227-104800-000000000006'];
 $fail=true;same(false,zfsmMonitorPolicyTransition($dir,[$a3],$send,2900));same(3,count($sent));
 $fail=false;same(true,zfsmMonitorPolicyTransition($dir,[$a3],$send,2960));same(4,count($sent));
 // A corrupt state file is preserved verbatim instead of silencing future alerts.
 file_put_contents($dir.'/policy-alerts.json','{broken');
 same(true,zfsmMonitorPolicyTransition($dir,[$a3],$send,3300));same(5,count($sent));
 same(1,count(glob($dir.'/policy-alerts.json.corrupt-*')));
 // PHP turns an all-digit policy id into an int array key: the state must still read back as valid.
 $num='/monitor-policy-numeric';$digits=['id'=>'1234567890123456']+$a;$before=count($sent);
 same(true,zfsmMonitorPolicyTransition($num,[$digits],$send,1000,['1234567890123456']));
 same(false,zfsmMonitorPolicyTransition($num,[$digits],$send,1400,['1234567890123456']));
 same(false,zfsmMonitorPolicyTransition($num,[],$send,1500,['1234567890123456']));
 same(false,zfsmMonitorPolicyTransition($num,[$digits],$send,2000,['1234567890123456']));
 same($before+1,count($sent),'one notification for a numeric id');same([],glob($num.'/*.corrupt-*'));
 // A failure that recovered before any poll could notify is remembered once, so a reboot stays silent.
 $hid='/monitor-policy-hidden';$recovery=['p1'=>['at'=>1100,'failure_since'=>1000]];$before=count($sent);
 same(false,zfsmMonitorPolicyTransition($hid,[],$send,1200,['p1'],$recovery));
 $saved=file_get_contents($hid.'/policy-alerts.json');same(1100,json_decode($saved,true)['resolved']['p1']['since']);
 same(false,zfsmMonitorPolicyTransition($hid,[],$send,1260,['p1'],['p1'=>['at'=>1250,'failure_since'=>1000]]));
 same($saved,file_get_contents($hid.'/policy-alerts.json'),'a later passed check writes nothing');
 same(false,zfsmMonitorPolicyTransition($hid,[$a],$send,2000,['p1']));same($before,count($sent));
 // A check created after the recovery but before the poll that noticed it still notifies when it fails.
 $late='/monitor-policy-late';$before=count($sent);
 same(true,zfsmMonitorPolicyTransition($late,[$a],$send,1000,['p1']));
 same(false,zfsmMonitorPolicyTransition($late,[],$send,1500,['p1'],['p1'=>['at'=>1440,'failure_since'=>null]]));
 same(true,zfsmMonitorPolicyTransition($late,[['since'=>1498,'job_id'=>'20261227-100818-000000000007']+$a],$send,1560,['p1']));
 same($before+2,count($sent));
 // Formatting names distinct policy names and omits redundant dataset-equal names.
 same('Snapshot policy "Daily" (cache/appdata): External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script.',zfsmPolicyAlertLine($a));
 same('Snapshot policy cache/media: External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script.',zfsmPolicyAlertLine($b));
 // Symlinks are refused.
 $sym='/monitor-policy-symlink';zfsmJobDirectory($sym);symlink('/etc/hosts',$sym.'/policy-alerts.json');
 $threw=false;try{zfsmMonitorPolicyTransition($sym,[],$send,3400);}catch(RuntimeException $error){$threw=true;}
 same(true,$threw);
});
check('zfsmSendPolicyNotification invokes Unraid notify with Snapshot Policies link and bounded body',function(){
 $one=[['id'=>'p1','name'=>'Daily','dataset'=>'cache/appdata','reason'=>'External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script']];
 expectProcess('/usr/local/emhttp/webGui/scripts/notify',[
  '-e','ZFS Director','-s','ZFS snapshot policy requires attention',
  '-d','Scheduled snapshot check failed for cache/appdata.',
  '-m','Snapshot policy "Daily" (cache/appdata): External config-driven schedule requires review: /boot/config/plugins/user.scripts/scripts/sync/script.',
  '-i','warning','-l','/Main/ZFSDirector?section=protection'
 ]);
 same(true,zfsmSendPolicyNotification($one));
 $many=[];$expectedLines=[];
 for($i=1;$i<=22;$i++){$many[]=['id'=>'p'.$i,'name'=>'','dataset'=>'cache/ds'.$i,'reason'=>'Blocked'];if($i<=20)$expectedLines[]='Snapshot policy cache/ds'.$i.': Blocked.';}
 $expectedLines[]='… and 2 more policy(ies).';
 expectProcess('/usr/local/emhttp/webGui/scripts/notify',[
  '-e','ZFS Director','-s','ZFS snapshot policies require attention',
  '-d','Scheduled snapshot check failed for 22 policies.',
  '-m',implode("\n",$expectedLines),
  '-i','warning','-l','/Main/ZFSDirector?section=protection'
 ]);
 same(true,zfsmSendPolicyNotification($many));
});
check('monitor state that cannot be written to the flash is kept in memory, so a warning is not repeated on every poll',function(){
 $sent=[];$send=function(...$items)use(&$sent){$sent[]=$items;return true;};
 $a=['id'=>'p1','name'=>'Daily','dataset'=>'cache/appdata','reason'=>'Unable to flush job journal','since'=>1000,'job_id'=>'20261227-100000-000000000001'];
 // A folder in place of the file makes every write fail, like a full or read-only flash.
 $log=ini_set('error_log','/monitor-full.log');$dir='/monitor-full';zfsmJobDirectory($dir);foreach(['policy-alerts','health','notify']as$name)mkdir($dir.'/'.$name.'.json');
 same(true,zfsmMonitorPolicyTransition($dir,[$a],$send,1000));
 foreach([1060,1400,5000]as$now)same(false,zfsmMonitorPolicyTransition($dir,[['job_id'=>'20261227-100000-00000000'.$now]+$a],$send,$now));
 same(1,count($sent));
 $d=['pool'=>'cache','severity'=>'warning','health'=>'ONLINE','reasons'=>['Read errors'],'status'=>[]];
 same(true,zfsmMonitorTransition($dir,$d,$send,1000));same(false,zfsmMonitorTransition($dir,$d,$send,5000));same(2,count($sent));
 // Once the flash works again the state goes back there and the copy in memory is removed.
 rmdir($dir.'/policy-alerts.json');same(true,is_file(zfsmMonitorFallback($dir.'/policy-alerts.json')));
 same(false,zfsmMonitorPolicyTransition($dir,[],$send,6000));same(true,is_file($dir.'/policy-alerts.json'));same(false,is_file(zfsmMonitorFallback($dir.'/policy-alerts.json')));
 same(false,zfsmMonitorPolicyTransition($dir,[$a],$send,7000),'still known as resolved');same(2,count($sent));
 ini_set('error_log',$log);same(true,str_contains(file_get_contents('/monitor-full.log'),'kept in memory'));
});
check('a recovery recorded while the clock was ahead does not mute the next failure',function(){
 $dir='/monitor-policy-clock';$sent=0;$send=function()use(&$sent){$sent++;return true;};
 $a=['id'=>'p1','name'=>'','dataset'=>'cache/appdata','reason'=>'Blocked','since'=>1000,'job_id'=>'20261227-100000-000000000001'];
 same(true,zfsmMonitorPolicyTransition($dir,[$a],$send,1000));
 same(false,zfsmMonitorPolicyTransition($dir,[],$send,8300,['p1'],['p1'=>['at'=>8280,'failure_since'=>null]]));
 $new=['since'=>1500,'job_id'=>'20261227-100000-000000000002']+$a;
 same(true,zfsmMonitorPolicyTransition($dir,[$new],$send,1560,['p1']));same(false,zfsmMonitorPolicyTransition($dir,[$new],$send,9000,['p1']));same(2,$sent);
});
check('two notifications never share a second, and each has its own short time limit',function(){
 $log=ini_set('error_log','/notify.log');$script='/usr/local/emhttp/webGui/scripts/notify';$GLOBALS['test_budgets']=[];
 expectProcess($script,['first']);expectProcess($script,['second']);expectProcess($script,['third'],'',1);
 $GLOBALS['zfsm_inventory_deadline']=$outer=microtime(true)+0.001;usleep(2000);
 $before=time();same(true,zfsmUnraidNotify(['first']));same(true,zfsmUnraidNotify(['second']));same(true,time()>$before,'Unraid drops a second notification of the same second');
 same($outer,$GLOBALS['zfsm_inventory_deadline'],'the limit of the caller is restored');unset($GLOBALS['zfsm_inventory_deadline']);
 same(false,zfsmUnraidNotify(['third']));same(false,isset($GLOBALS['zfsm_inventory_deadline']));
 foreach($GLOBALS['test_budgets']as$budget)same(true,$budget>5&&$budget<=8);
 ini_set('error_log',$log);
});
check('a pool whose monitor state fails does not hide the pools after it',function(){
 $log=ini_set('error_log','/monitor-pools.log');$state=$GLOBALS['plugin_state'];$GLOBALS['plugin_state']='/monitor-pools/state';
 // An unreadable state fails the first pool after its diagnostics; the second one must still be read.
 zfsmJobDirectory('/monitor-pools/monitor');file_put_contents('/monitor-pools/monitor/health.json','{broken');
 expectProcess('zpool',['list','-H','-o','name'],"first\nsecond\n");
 try{zfsmMonitorPools();}finally{$GLOBALS['plugin_state']=$state;ini_set('error_log',$log);$GLOBALS['test_processes']=[];}
 $text=file_get_contents('/monitor-pools.log');same([true,true],[str_contains($text,'monitor: first:'),str_contains($text,'monitor: second:')]);
});
check('damaged state on a read-only flash does not silence the monitor',function(){
 $log=ini_set('error_log','/monitor-damaged.log');$sent=0;$send=function()use(&$sent){$sent++;return true;};$dir='/monitor-damaged';zfsmJobDirectory($dir);
 // A folder at the place of the new name makes the rename fail in the same way as a read-only flash.
 file_put_contents($dir.'/health.json','{broken');mkdir($dir.'/aside');file_put_contents($dir.'/aside/x','1');
 zfsmMonitorSetAside($dir.'/health.json',$dir.'/aside');same(true,is_file($dir.'/health.json'));
 same(true,str_contains(file_get_contents('/monitor-damaged.log'),'could not be set aside: health.json'));
 $d=['pool'=>'cache','severity'=>'error','health'=>'DEGRADED','reasons'=>['Pool is DEGRADED'],'status'=>[]];
 same(true,zfsmMonitorTransition($dir,$d,$send,1000));same(false,zfsmMonitorTransition($dir,$d,$send,5000));same(1,$sent);
 ini_set('error_log',$log);
});
check('a stop request is not held up by a notification, which goes out after the restart',function(){
 $stop=$GLOBALS['plugin_runtime'].'/stop';zfsmJobDirectory($GLOBALS['plugin_runtime']);file_put_contents($stop,'stop');
 try{same(false,zfsmUnraidNotify(['first']));}finally{unlink($stop);}
 expectProcess('/usr/local/emhttp/webGui/scripts/notify',['first']);same(true,zfsmUnraidNotify(['first']));
});
check('a check that passed while the clock was ahead does not hide later failures',function(){
 $file=zfsmProtectionCheckOkFile('abc');file_put_contents($file,(string)(time()+7200));same(null,zfsmProtectionCheckOkTime('abc'));
 file_put_contents($file,(string)(time()-5));same(true,is_int(zfsmProtectionCheckOkTime('abc')));unlink($file);
});
finishTests();
