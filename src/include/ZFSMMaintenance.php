<?php
function zfsmProtectionCurrentVerification($verification,$now=null) {
    $now=$now??time();$creation=[];
    if(($verification['verified']??false)===true)foreach($verification['checkpoints']??[] as $checkpoint){if(!is_numeric($checkpoint['creation']??null)||$checkpoint['creation']<=0){$creation=[];break;}$creation[]=(int)$checkpoint['creation'];}
    $verification['lag_seconds']=$creation?max(0,$now-min($creation)):null;return $verification;
}
function zfsmMaintenanceEvaluate($diagnostic,$config,$lagAlerts=[]) {
    $quality=$diagnostic['severity']??'unknown';
    $diagnostic['capacity']=['status'=>'unknown','percent'=>null];$native=null;
    foreach($diagnostic['information']['rows']??[] as $row)if(($row['name']??'')===($diagnostic['pool']??''))$native=$row;
    $warning=(int)($config['space_warning_percent']??80);$critical=(int)($config['space_critical_percent']??90);
    if($native&&ctype_digit((string)($native['size']??''))&&ctype_digit((string)($native['alloc']??''))&&(float)$native['size']>0&&(float)$native['alloc']<=(float)$native['size']){
        $percent=round((float)$native['alloc']/(float)$native['size']*100,1);$diagnostic['capacity']=['status'=>'known','percent'=>$percent,'warning'=>$warning,'critical'=>$critical];
        if($percent>=$critical){if($quality!=='unknown')$diagnostic['severity']='error';$diagnostic['reasons'][]='Pool capacity is at or above the critical threshold ('.$critical.'%).';}
        elseif($percent>=$warning){if(!in_array($quality,['error','unknown'],true))$diagnostic['severity']='warning';$diagnostic['reasons'][]='Pool capacity is at or above the warning threshold ('.$warning.'%).';}
    }
    foreach($lagAlerts as $alert){
        $reason=is_array($alert)?$alert['text']:$alert;
        if(!in_array($diagnostic['severity']??'unknown',['error','unknown'],true))$diagnostic['severity']='warning';$diagnostic['reasons'][]=$reason;
        // Lets the screen link the warning to the exact definition instead of leaving a bare badge.
        if(is_array($alert)&&isset($alert['type'],$alert['id']))$diagnostic['reason_links'][]=['reason'=>$reason,'type'=>$alert['type'],'id'=>$alert['id']];
    }
    $diagnostic['reasons']=array_values(array_unique($diagnostic['reasons']??[]));return $diagnostic;
}
// "8 days 18 hours" / "30 hours"; stays constant between checks so the monitor fingerprint does not change.
function zfsmMissedLimitText(int $seconds): string {
    $hours=intdiv($seconds,3600);$plural=fn($n,$unit)=>$n.' '.$unit.($n===1?'':'s');
    if($hours<48)return $plural($hours,'hour');
    return $plural(intdiv($hours,24),'day').($hours%24>0?' '.$plural($hours%24,'hour'):'');
}
// The wizard pre-fills the generic name "Replication"; prefixing it with the job type would read
// as Replication "Replication". Use the source → destination description for that generic name.
function zfsmReplicationAlertWord($value): string {
    if(!is_string($value))return '';
    $collapsed=preg_replace('/[\s\p{Z}\x{FEFF}]+/u',' ',$value);
    if($collapsed===null)$collapsed=preg_replace('/\s+/',' ',$value);
    return trim((string)$collapsed);
}
function zfsmReplicationAlertTrim($value): string {
    if(!is_string($value))return '';
    $trimmed=preg_replace('/^[\s\p{Z}\x{FEFF}]+|[\s\p{Z}\x{FEFF}]+$/u','',$value);
    if($trimmed===null)$trimmed=trim($value);
    return (string)$trimmed;
}
function zfsmReplicationAlertName(array $definition, $id): string {
    $name=zfsmReplicationAlertWord($definition['name']??null);
    if($name===''||strcasecmp($name,'Replication')===0){
        $source=zfsmReplicationAlertTrim($definition['source']??'');$target=zfsmReplicationAlertTrim($definition['target']??'');
        if($source!==''&&$target!=='')return $source.' → '.$target;
        if($source!=='')return $source;
        if($target!=='')return $target;
        return (string)$id;
    }
    return $name;
}
// Cut alert text to a byte budget without splitting a multi-byte UTF-8 character: alerts are JSON-encoded for the
// monitor and saved maintenance history, where a lone trailing byte aborts the whole poll.
function zfsmAlertTextCut(string $text,int $limit): string {
    if(strlen($text)<=$limit)return $text;
    $end=$limit;
    while($end>0&&(ord($text[$end])&0xC0)===0x80)$end--;
    return substr($text,0,$end);
}
// $hours is only the legacy master switch (saved replication_lag_hours of 0 turns every alert off). Each job's own
// limit comes from its schedule; a job with missed_alert false is never reported.
function zfsmProtectionLagAlerts($pool,$store,$jobs,$hours,$now=null,$withLinks=false) {
    if($hours<=0)return [];$now=$now??time();$alerts=[];
    foreach($store['replications']??[] as $id=>$definition){if(empty($definition['enabled'])||($definition['missed_alert']??true)===false||explode('/',$definition['source']??'',2)[0]!==$pool)continue;$latest=null;
        foreach($jobs as $job)if(($job['definition_id']??null)===(string)$id&&($job['type']??'')==='replication'&&($job['schema']??null)===4){if($latest===null||strcmp($job['created']??'',$latest['created']??'')>0)$latest=$job;}
        if(!$latest)continue;
        // A queued or running run is a transient state only while it is young: its verification is still being
        // computed, so the previous blocked/lag state is not reported while it runs. An older stuck active job
        // falls through to normal evaluation so a hung run cannot hide the lag warning forever.
        if(in_array($latest['state']??'',['queued','running'],true)||in_array($latest['verified_outcome']??'',['queued','running'],true)){
            $activeAt=null;foreach([$latest['started_at']??null,$latest['created']??null]as$stamp)if(is_string($stamp)&&($t=strtotime($stamp))!==false)$activeAt=max($activeAt??$t,$t);
            if($activeAt!==null&&$activeAt>$now-$hours*3600)continue;
        }
        $verification=zfsmProtectionCurrentVerification($latest['verification']??[],$now);
        // A missed run is measured from when the last verified run finished, not from snapshot creation: a recursive job
        // whose child has no new snapshot, or a run that had nothing new to send, still counts as a run on time.
        $verifiedAt=null;foreach($jobs as $job)if(($job['definition_id']??null)===(string)$id&&($job['type']??'')==='replication'&&($job['schema']??null)===4&&in_array($job['verified_outcome']??'',['completed','up_to_date'],true)&&($job['verification']['verified']??false)===true&&is_string($job['finished_at']??null)&&($t=strtotime($job['finished_at']))!==false)$verifiedAt=max($verifiedAt??$t,$t);
        if($verifiedAt!==null)$verification['lag_seconds']=max(0,$now-$verifiedAt);
        if(in_array($latest['verified_outcome']??'',['failed','blocked','unknown','interrupted','recovery_required'],true)){$reason=$latest['verification']['reason']??($latest['error']??'');$target=is_string($latest['target']??null)&&$latest['target']!==''?$latest['target']:(string)($definition['target']??'');if(is_string($reason))$reason=zfsmSyncoidLegacyLineageReason($reason,$target);$name=zfsmReplicationAlertName($definition,$id);$flat=is_string($reason)&&$reason!==''?rtrim(zfsmAlertTextCut(preg_replace('/\s+/',' ',$reason)??$reason,300),'. '):'';$text='Replication "'.$name.'": last run not verified'.($flat!==''?'. '.$flat.'.':'.');$alerts[]=$withLinks?['text'=>$text,'type'=>'replication','id'=>(string)$id]:$text;}
        elseif($verification['lag_seconds']!==null&&($limit=zfsmReplicationMissedLimitSeconds($definition['schedule']??null))!==null&&$verification['lag_seconds']>$limit){$name=zfsmReplicationAlertName($definition,$id);$text='Replication "'.$name.'": no verified copy for longer than expected (limit: '.zfsmMissedLimitText($limit).').';$alerts[]=$withLinks?['text'=>$text,'type'=>'replication','id'=>(string)$id]:$text;}
    }return $alerts;
}
function zfsmReadMaintenanceHistory($directory,$pool) {
    $file=$directory.'/maintenance-history.json';if(!file_exists($file))return ['status'=>'known','entries'=>[]];
    try{if(is_link($file)||!is_file($file)||filesize($file)>524288)throw new RuntimeException('Untrusted history');$data=json_decode(file_get_contents($file),true,32,JSON_THROW_ON_ERROR);if(($data['version']??null)!==1||!is_array($data['entries']??null)||count($data['entries'])>200)throw new RuntimeException('Invalid history');foreach($data['entries'] as $entry)if(!zfsmValidPoolName($entry['pool']??'')||!in_array($entry['severity']??'',['ok','warning','error','unknown'],true)||!is_string($entry['time']??null)||!is_array($entry['reasons']??null))throw new RuntimeException('Invalid history entry');return ['status'=>'known','entries'=>array_reverse(array_values(array_filter($data['entries'],fn($e)=>$e['pool']===$pool)))];}
    catch(Throwable $error){return ['status'=>'unknown','entries'=>null,'reason'=>'Maintenance transition history is unreadable; current diagnostics remain independent.'];}
}
function zfsmRecordMaintenanceTransition($directory,$diagnostic,$severity,$reasons) {
    $file=$directory.'/maintenance-history.json';$entries=[];
    if(file_exists($file)&&(is_link($file)||!is_file($file)||filesize($file)>524288))throw new RuntimeException('Maintenance history requires inspection; existing bytes retained.');
    if(is_file($file)&&!is_link($file)&&filesize($file)<=524288){$data=json_decode(@file_get_contents($file)?:'null',true);if(($data['version']??null)===1&&is_array($data['entries']??null))$entries=$data['entries'];else{if(!@rename($file,$file.'.corrupt-'.bin2hex(random_bytes(6))))throw new RuntimeException('Cannot preserve invalid maintenance history');}}
    $entries[]=['pool'=>$diagnostic['pool'],'severity'=>$severity,'health'=>$diagnostic['health']??'UNKNOWN','time'=>gmdate('c'),'reasons'=>$reasons,'scan'=>$diagnostic['scan']['state']??'unknown','trim'=>$diagnostic['trim']['state']??'unknown'];
    zfsmJobAtomicWrite($file,['version'=>1,'entries'=>array_slice($entries,-200)]);
}
function zfsmReadMaintenanceDiagnostics($pool,$config) {
    $diagnostic=zfsmReadPoolDiagnostics($pool);$alerts=[];
    try{if(is_file(dirname($GLOBALS['plugin_config']).'/protection/config.json'))$alerts=zfsmProtectionLagAlerts($pool,zfsmProtectionReadStore(),zfsmJobsWithLastResults(zfsmJobPage(1,200)['jobs']),(int)($config['replication_lag_hours']??24),null,true);}catch(Throwable $error){$diagnostic['monitor_warning']='Protection alert evidence is unavailable.';}
    $diagnostic=zfsmMaintenanceEvaluate($diagnostic,$config,$alerts);$diagnostic['maintenance_history']=zfsmReadMaintenanceHistory(dirname($GLOBALS['plugin_state']).'/monitor',$pool);return $diagnostic;
}
