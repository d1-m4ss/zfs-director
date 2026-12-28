<?php
function zfsmNewProtectionJob(string $type,array $definition): array {
    if(!in_array($type,['policy','replication'],true)||($definition['owner']??null)!=='managed')throw new InvalidArgumentException('Only managed protection definitions can be queued.');
    $id=gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));$source=$type==='policy'?$definition['dataset']:$definition['source'];
    $j=['schema'=>4,'id'=>$id,'type'=>$type,'definition_id'=>$definition['id'],'definition'=>$definition,'definition_hash'=>hash('sha256',json_encode($definition,JSON_THROW_ON_ERROR)),'state'=>'queued','stage'=>'queued','verified_outcome'=>'queued','source'=>$source,'target'=>$definition['target']??null,'source_guid'=>$definition['source_guid'],'ack_boot'=>zfsmBootId(),'cancel_requested'=>false,'created'=>gmdate('c'),'updated'=>gmdate('c')];
    return zfsmJobInitializeHistory($j);
}
function zfsmProtectionJobProblem(array $j): ?array {
    $invalid=['invalid_journal','Invalid protection journal; automatic execution is disabled.'];
    if(!in_array($j['type']??null,['policy','replication'],true)||!is_string($j['definition_id']??null)||!preg_match('/^[a-f0-9]{1,32}$/D',$j['definition_id'])||!is_array($j['definition']??null)||($j['definition']['owner']??null)!=='managed'||($j['definition']['id']??null)!==$j['definition_id'])return $invalid;
    if(!is_string($j['definition_hash']??null)||!hash_equals(hash('sha256',json_encode($j['definition'],JSON_THROW_ON_ERROR)),$j['definition_hash'])||!zfsmValidDatasetName($j['source']??null)||!is_string($j['source_guid']??null)||!preg_match('/^[1-9][0-9]*$/D',$j['source_guid'])||!is_bool($j['cancel_requested']??null))return $invalid;
    if($j['source']!==($j['type']==='policy'?($j['definition']['dataset']??null):($j['definition']['source']??null))||($j['type']==='replication'&&($j['target']??null)!==($j['definition']['target']??null)))return $invalid;
    return null;
}
function zfsmProtectionFinish(string $id,array $outcome): array {
    if(isset($outcome['exit_code'])&&is_int($outcome['exit_code'])&&$outcome['exit_code']<0)$outcome['exit_code']=null;
    $name=$outcome['outcome']??'unknown';$states=['completed'=>'completed','completed_with_warnings'=>'completed','up_to_date'=>'completed','skipped'=>'completed','failed'=>'failed','blocked'=>'failed','unknown'=>'recovery_required','interrupted'=>'recovery_required','recovery_required'=>'recovery_required'];
    if(!isset($states[$name]))throw new InvalidArgumentException('Invalid verified outcome.');
    return zfsmJobUpdate($id,['state'=>$states[$name],'stage'=>'finished','finished_at'=>gmdate('c'),'verified_outcome'=>$name,'verification'=>$outcome,'error'=>in_array($name,['completed','completed_with_warnings','up_to_date','skipped'],true)?null:($outcome['reason']??'Inspect this job before retrying.')]);
}
function zfsmProtectionRecoverJob(array $j): bool {
    if($j['state']==='running'||!zfsmJobBootApproved($j)) {zfsmProtectionPromoteJob($j['id']);zfsmProtectionFinish($j['id'],['outcome'=>'interrupted','exit_code'=>null,'reason'=>'Worker or boot changed before verified completion. Partial data retained; inspect before retry.']);return false;}
    return true;
}
// zfsmProtectionRuntimeJobDirectory/File (ZFSMJobs.php) decide where this ephemeral journal
// lives before promotion; zfsmJobFile checks that directory once no durable copy exists yet.
// Removes a stale tmpfs copy for a job id that already has a durable record: the crash window
// between zfsmJobAtomicWrite($durable,...) and the unlinks below in zfsmProtectionPromoteJob,
// or a terminal entry a busy zfsmProtectionDropIdleCheck/promote-on-failure left behind. Never
// touches a symlink. Caller must already hold the exclusive job-history gate.
function zfsmProtectionCleanupEphemeralLeftover(string $id): void {
    $runtime=zfsmProtectionRuntimeJobFile($id);
    if(!is_link($runtime)&&file_exists($runtime))@unlink($runtime);
    $lock=$runtime.'.lock';if(!is_link($lock)&&file_exists($lock))@unlink($lock);
}
function zfsmProtectionPromoteJob(string $id): array {
    // Moves a scheduled policy check's tmpfs journal into the durable plugin_state directory.
    // No-op once durable (manual runs and replication jobs are durable from the start, and a
    // scheduled check is promoted at most once) other than finishing the leftover cleanup a
    // crash may have skipped. The exclusive history gate excludes every concurrent per-job
    // update (cancel, worker progress) for the whole move, so nothing ever observes the job
    // split across both directories, and the "already durable" branch below runs under the
    // same gate so a stale runtime copy is never left behind by this crash window either.
    $durable=zfsmJobDirectory($GLOBALS['plugin_state']).'/'.zfsmJobId($id).'.json';
    $gate=zfsmJobHistoryGate(true);
    try{
        if(is_file($durable)){zfsmProtectionCleanupEphemeralLeftover($id);return zfsmReadJob($id);}
        $runtime=zfsmProtectionRuntimeJobFile($id);
        if(is_link($runtime)||!is_file($runtime))throw new RuntimeException('Ephemeral job journal is missing; cannot promote to durable storage.');
        $job=json_decode(file_get_contents($runtime),true,32,JSON_THROW_ON_ERROR);
        if(!is_array($job)||($job['id']??null)!==$id)throw new RuntimeException('Job journal identity mismatch during promotion.');
        $GLOBALS['zfsm_job_history_gate_held']=true;
        try{zfsmJobAtomicWrite($durable,$job);}finally{unset($GLOBALS['zfsm_job_history_gate_held']);}
        zfsmProtectionCleanupEphemeralLeftover($id);
        return $job;
    }finally{flock($gate,LOCK_UN);fclose($gate);}
}
function zfsmProtectionCancel(string $id): array {
    // A cancel request against a scheduled check that is still only in tmpfs promotes it first,
    // so the cancellation below lands durably like any other cancelled job (REL-002) -- but only
    // while it is genuinely still active. An idle check that already finished (or that
    // zfsmProtectionDropIdleCheck/zfsmProtectionSweepRuntimeQueue just removed) must never be
    // forced onto the boot flash merely because cancel raced its own completion; zfsmJobUpdate
    // below already no-ops for a non-active state, and reports a plain "Job not found" (the
    // same message every other job type already uses) rather than a promotion-specific error
    // if the race removed it entirely before this read.
    if(!is_file(zfsmJobDirectory($GLOBALS['plugin_state']).'/'.zfsmJobId($id).'.json')){
        $runtime=zfsmProtectionRuntimeJobFile($id);
        try{$live=is_file($runtime)?zfsmReadJob($id):null;}catch(Throwable$error){$live=null;}
        if($live!==null&&($live['schema']??null)===4&&!zfsmJobProblem($live)&&in_array($live['state'],['queued','running'],true))zfsmProtectionPromoteJob($id);
    }
    return zfsmJobUpdate($id,function($j){if(($j['schema']??null)!==4||zfsmJobProblem($j))throw new InvalidArgumentException('This is not a valid protection job.');if(!in_array($j['state'],['queued','running'],true))return [];return ['cancel_requested'=>true]+($j['state']==='queued'?['state'=>'cancelled','stage'=>'cancelled','verified_outcome'=>'skipped','finished_at'=>gmdate('c')]:[]);});
}
// A chmod of plain absolute paths launches nothing. Naming Sanoid in one (the repair
// Director suggests for /boot/config/go) must not read as an External schedule.
function zfsmProtectionPermissionOnly(string $line): bool {
    $mode='(?:[0-7]{3,4}|[ugoa]*[-+=][rwxX]+(?:,[ugoa]*[-+=][rwxX]+)*)';
    return preg_match('~^(?:/(?:usr/)?bin/)?chmod(?:\h+-R)?\h+'.$mode.'(?:\h+/[A-Za-z0-9_./-]+)+$~D',$line)===1;
}
function zfsmProtectionSchedules(): array {
    $external=[];$issues=[];$paths=[];$managed=zfsmProtectionCronFile();$sources=[];
    foreach($GLOBALS['zfsm_protection_scan_roots']??['/etc/cron.d','/var/spool/cron/crontabs','/var/spool/cron']as$dir){if(is_dir($dir)&&!is_readable($dir))$issues[]='Cannot inspect '.$dir;foreach(glob($dir.'/*')?:[]as$file)if(is_file($file))$paths[]=$file;}
    foreach($GLOBALS['zfsm_protection_scan_patterns']??['/boot/config/plugins/user.scripts/scripts/*/script','/etc/systemd/system/*sanoid*','/etc/systemd/system/*syncoid*']as$pattern)foreach(glob($pattern)?:[]as$file)if(is_file($file))$paths[]=$file;
    if(is_file('/boot/config/go'))$paths[]='/boot/config/go';
    foreach(array_unique($paths)as$file){if($file===$managed)continue;if(is_link($file)||!is_readable($file)||filesize($file)>1048576){$issues[]='Cannot safely inspect '.$file;continue;}
        $continued=false;foreach(preg_split('/\r?\n/',file_get_contents($file))as$line){$joined=$continued;$continued=str_ends_with($line,'\\');$line=trim($line);if($line===''||str_starts_with($line,'#')||str_contains($line,'/zfsm-protection.php')||(!$joined&&zfsmProtectionPermissionOnly($line)))continue;if(!preg_match('/\b(?:sanoid|syncoid|zrepl|zfs-auto-snapshot)\b/i',$line))continue;
            preg_match_all('~(?<![A-Za-z0-9_./:-])([A-Za-z][A-Za-z0-9_.:-]*(?:/[A-Za-z0-9_.:-]+)+)(?![A-Za-z0-9_./:-])~',$line,$matches);$datasets=[];foreach($matches[1]as$ds)if(zfsmValidDatasetName($ds)&&!preg_match('#^(?:usr|etc|boot|var|root|bin|sbin|mnt)/#',$ds))$datasets[]=$ds;
            $schedule=['id'=>'external-'.substr(hash('sha256',$file.$line),0,12),'owner'=>'external','file'=>$file,'datasets'=>array_values(array_unique($datasets)),'review'=>!$datasets||str_contains($file,'user.scripts'),'description'=>'External schedule/script; inspect original file. No script contents or secrets returned.'];
            if(preg_match('~(?:^|[ /])sanoid(?:\s|$)~',$line)&&!str_contains($file,'user.scripts')&&!preg_match('/[\$`;|&<>()]/',$line)){
                $configDir='/etc/sanoid';if(preg_match('~--configdir(?:=|\s+)(/[A-Za-z0-9_./-]+)~',$line,$m))$configDir=$m[1];$conf=$configDir.'/sanoid.conf';
                if(zfsmProtectionTrustedFile($conf)&&filesize($conf)<=1048576)try{$c=zfsmSanoidParse(file_get_contents($conf));$scopes=[];$hooks=false;foreach($c as$name=>$v){foreach($v as$key=>$value)if(str_ends_with($key,'_script')&&$value!=='')$hooks=true;if(!str_starts_with($name,'template_')){$effective=zfsmSanoidEffective($c,$name);if(($effective['autosnap']??'yes')==='yes'||($effective['autoprune']??'yes')==='yes')$scopes[]=$name;}}$schedule['datasets']=$scopes;$schedule['review']=$hooks;$schedule['configuration']=$conf;$schedule['configuration_sha256']=hash_file('sha256',$conf);}catch(Throwable$e){$schedule['review']=true;}
            }
            if(!isset($sources[$file]))$sources[$file]=zfsmOwnershipSource($file);
            $external[]=array_merge($schedule,$sources[$file]);
        }
    }
    $grouped=[];foreach($external as$row){$file=$row['file'];if(!isset($grouped[$file]))$grouped[$file]=$row;else{$grouped[$file]['datasets']=array_values(array_unique(array_merge($grouped[$file]['datasets'],$row['datasets'])));$grouped[$file]['review']=$grouped[$file]['review']||$row['review'];}}
    $external=array_values($grouped);
    // A removed command or missing script must not hide an existing ownership
    // binding: the owner still needs a way to inspect and review the change.
    $listed=array_column($external,'file');
    foreach(zfsmProtectionReadStore()['external_reviews']??[]as$record){$file=$record['source_file']??null;if(!is_string($file)||in_array($file,$listed,true))continue;
        $external[]=array_merge(['id'=>'external-'.substr(hash('sha256',$file),0,12),'owner'=>'external','file'=>$file,'datasets'=>[],'review'=>true,'description'=>'Previously reviewed External source; inspect ownership again.'],zfsmOwnershipSource($file));$listed[]=$file;
    }
    return ['owner'=>'Director cron','managed_file'=>$managed,'external'=>$external,'issues'=>$issues,'mechanism'=>'Unraid update_cron; worker executes queued jobs only'];
}
function zfsmProtectionCheckSchedules(string $dataset,array $schedules): void {
    if($schedules['issues'])throw new RuntimeException('Schedule ownership is unknown: '.implode(' ',$schedules['issues']));
    foreach($schedules['external']as$e){if(($e['schedule_state']??null)==='disabled'&&!empty($e['transfer_supported']))continue;if($e['review'])throw new RuntimeException('External config-driven schedule requires review: '.$e['file']);foreach($e['datasets']as$ds)if(zfsmProtectionScopeOverlap($dataset,$ds))throw new RuntimeException('External schedule overlaps '.$dataset.': '.$e['file'].'. Transfer ownership explicitly before enabling another schedule.');}
}
function zfsmProtectionCheckDefinitionSchedules(string $type,array $definition,array $schedules): void {
    zfsmOwnershipCheckDefinition($type,$definition);
    zfsmProtectionCheckSchedules($type==='policy'?$definition['dataset']:$definition['source'],$schedules);
    if($type==='replication'&&$definition['mode']==='local')zfsmProtectionCheckSchedules($definition['target'],$schedules);
}
function zfsmProtectionRequireIdleDefinition(string $type,string $id): void {
    foreach(zfsmPendingJobs()as$j)if(($j['schema']??null)===4&&$j['type']===$type&&$j['definition_id']===$id)throw new RuntimeException('Cancel or finish the pending job before changing its definition.');
}
function zfsmProtectionCronText(array $store): string {
    $text="# ZFS Director managed protection schedules. Do not edit.\n";$script='/usr/local/emhttp/plugins/zfs.master.ui/scripts/zfsm-protection.php';
    foreach(['policies'=>'policy','replications'=>'replication']as$key=>$type)foreach($store[$key]as$id=>$d){if(empty($d['enabled']))continue;if(!preg_match('/^[a-f0-9]{1,32}$/D',$id))throw new RuntimeException('Invalid managed schedule identity.');$text.=zfsmProtectionCron($d['schedule']).' /usr/bin/php '.escapeshellarg($script).' '.escapeshellarg($type).' '.escapeshellarg($id)." >/dev/null 2>&1\n";}
    return $text;
}
function zfsmProtectionCronCompatibility(string $current,array $sources): void {
    $known=[];foreach($sources as$text)foreach(preg_split('/\r?\n/',$text)as$line){$line=trim($line);if($line!==''&&!str_starts_with($line,'#'))$known[$line]=true;}
    foreach(preg_split('/\r?\n/',$current)as$line){$line=trim($line);if($line!==''&&!str_starts_with($line,'#')&&!isset($known[$line]))throw new RuntimeException('Existing system cron contains unmanaged entries that update_cron would overwrite. Move them to their owner plugin cron source before activating Director schedules.');}
}
function zfsmProtectionPublishedCron(array $previous): string {
    $expected=zfsmProtectionCronText($previous);$file=zfsmProtectionCronFile();$record=zfsmProtectionDirectory().'/cron-publication.json';
    // Same private state boundary as config.json. Only hashes of generated
    // cron are retained, including the previous text for activation rollback.
    if(!is_file($record))return $expected;
    if(is_link($record)||filesize($record)>4096)throw new RuntimeException('Invalid Director cron publication record.');
    $proof=json_decode(file_get_contents($record),true,8,JSON_THROW_ON_ERROR);
    if(($proof['version']??null)!==1||!is_array($proof['hashes']??null)||count($proof['hashes'])>2)throw new RuntimeException('Invalid Director cron publication record.');
    foreach($proof['hashes']as$hash)if(!is_string($hash)||!preg_match('/^[a-f0-9]{64}$/D',$hash))throw new RuntimeException('Invalid Director cron publication hash.');
    if(is_file($file)&&!is_link($file)&&filesize($file)<=4194304){$text=file_get_contents($file);if(in_array(hash('sha256',$text),$proof['hashes'],true))return $text;}
    return $expected;
}
function zfsmProtectionRememberLegacyCron(array $previous): void {
    $record=zfsmProtectionDirectory().'/cron-publication.json';$file=zfsmProtectionCronFile();
    if(file_exists($record)||is_link($record))return;
    $expected=zfsmProtectionCronText($previous);
    // On an upgrade there is no publication record yet. Preserve only an
    // exact generated pre-change cron, before a durable stop changes state.
    if(is_file($file)&&!is_link($file)&&filesize($file)<=4194304&&file_get_contents($file)===$expected)zfsmJobAtomicWrite($record,['version'=>1,'hashes'=>[hash('sha256',$expected)]]);
}
function zfsmProtectionCronSources(array $previous): array {
    // Same source set as upstream Unraid sbin/update_cron, with our previous
    // generated text replacing any manually altered Director cron file.
    $paths=glob('/boot/config/plugins/dynamix/*.cron')?:[];
    foreach(glob('/var/log/plugins/*.plg')?:[]as$plugin)foreach(glob('/boot/config/plugins/'.basename($plugin,'.plg').'/*.cron')?:[]as$file)$paths[]=$file;
    $own=zfsmProtectionCronFile();$texts=[zfsmProtectionPublishedCron($previous)];
    foreach(array_unique($paths)as$file){if($file===$own)continue;if(is_link($file)||!is_readable($file)||filesize($file)>1048576)throw new RuntimeException('Cannot verify installed plugin cron sources.');$texts[]=file_get_contents($file);}return $texts;
}
function zfsmProtectionCronReadback(string $expected,string $actual): void {
    $wanted=[];foreach(explode("\n",$expected)as$line){$line=trim($line);if($line!==''&&!str_starts_with($line,'#'))$wanted[$line]=true;}
    $seen=[];foreach(explode("\n",$actual)as$line){$line=trim($line);if($line===''||str_starts_with($line,'#'))continue;if(str_contains($line,'/zfsm-protection.php')&&!isset($wanted[$line]))throw new RuntimeException('Cron contains an unexpected Director launch; inspect ownership.');$seen[$line]=($seen[$line]??0)+1;}
    foreach($wanted as$line=>$_)if(($seen[$line]??0)!==1)throw new RuntimeException('Cron readback is missing or duplicates a Director launch.');
}
function zfsmProtectionPublishSchedules(array $store,array $previous): void {
    $file=zfsmProtectionCronFile();$text=zfsmProtectionCronText($store);$before=is_file($file)?file_get_contents($file):null;
    $updater=zfsmProtectionCronUpdater();if($updater===null)throw new RuntimeException('Unraid update_cron is unavailable. Configuration was not activated.');
    $bash=realpath('/bin/bash');if($bash===false||!zfsmProtectionTrustedFile($bash,true))throw new RuntimeException('Trusted Bash is required for Unraid update_cron. Configuration was not activated.');
    $current=runProcess('crontab',['-c','/etc/cron.d','-l']);if(($current['code']??1)!==0&&!preg_match('/no crontab|cannot open.*No such file/i',$current['output']??''))throw new RuntimeException('Cannot verify current Unraid system cron.');zfsmProtectionCronCompatibility(($current['code']??1)===0?$current['output']:'',zfsmProtectionCronSources($previous));
    foreach(['policies'=>'policy','replications'=>'replication']as$key=>$type)foreach($store[$key]as$d)if($d['enabled'])zfsmProtectionCheckDefinitionSchedules($type,$d,zfsmProtectionSchedules());
    zfsmJobAtomicWrite(zfsmProtectionDirectory().'/cron-publication.json',['version'=>1,'hashes'=>array_values(array_unique([hash('sha256',$text),hash('sha256',zfsmProtectionPublishedCron($previous))]))]);
    zfsmProtectionWriteText($file,$text);
    try{$r=runProcess($bash,[$updater]);if(($r['code']??1)!==0)throw new RuntimeException('update_cron failed.');$read=runProcess('crontab',['-c','/etc/cron.d','-l']);if(($read['code']??1)!==0)throw new RuntimeException('Cannot read scheduler state.');zfsmProtectionCronReadback($text,$read['output']??'');}
    catch(Throwable$e){if($before===null)@unlink($file);else zfsmProtectionWriteText($file,$before);$rollback=runProcess($bash,[$updater]);if(($rollback['code']??1)!==0)throw new RuntimeException('Schedule activation and rollback failed; inspect cron and retained configuration.');throw new RuntimeException('Schedule activation failed; previous cron restored. '.$e->getMessage());}
}
function zfsmProtectionApplyStore(array $store): void {
    $before=zfsmProtectionReadStore();zfsmProtectionWriteStore($store);
    try{zfsmProtectionPublishSchedules($store,$before);}catch(Throwable$e){zfsmJobAtomicWrite(zfsmProtectionDirectory().'/config.json',$before);throw $e;}
}
function zfsmProtectionActivationConflicts(string $type,array $definition,array $store,array $externalPolicies): void {
    if($type==='policy'){zfsmSanoidPolicyConflicts($definition,array_merge(array_values($store['policies']),$externalPolicies));return;}
    foreach($store['replications']as$other)if($other['id']!==$definition['id']&&$other['enabled']&&$other['mode']===$definition['mode']&&$other['host']===$definition['host']&&zfsmProtectionScopeOverlap($other['target'],$definition['target']))throw new RuntimeException('Another enabled managed replication owns this destination scope.');
}
function zfsmProtectionDefinitionControl(array $request): array {
    $type=$request['type']??'';$id=$request['id']??'';$action=$request['action']??'';
    if(!in_array($type,['policy','replication'],true)||!is_string($id)||!preg_match('/^[a-f0-9]{1,32}$/D',$id)||!in_array($action,['enable','disable','remove'],true))throw new InvalidArgumentException('Only managed definitions support enable, disable or remove.');
    return zfsmProtectionConfigLock(function()use($type,$id,$action){zfsmProtectionRequire();$s=zfsmProtectionReadStore();$key=$type==='policy'?'policies':'replications';$d=$s[$key][$id]??null;if(!$d)throw new InvalidArgumentException('Managed definition not found.');zfsmProtectionRequireIdleDefinition($type,$id);if($action==='enable')zfsmProtectionActivationConflicts($type,$d,$s,zfsmSanoidRead()['policies']);if($action==='remove'){unset($s[$key][$id]);foreach($s['external_reviews']??[]as$source=>$record)if(($record['definition']??null)===['type'=>$type,'id'=>$id])unset($s['external_reviews'][$source]);}else$s[$key][$id]['enabled']=$action==='enable';$warning=null;
        if($action==='enable')zfsmProtectionApplyStore($s);
        else{
            // A safe stop must remain durable even when another stale owner
            // prevents cron publication. Existing launchers then see disabled
            // or missing state; no new launcher is published on that failure.
            $before=zfsmProtectionReadStore();zfsmProtectionRememberLegacyCron($before);zfsmProtectionWriteStore($s);zfsmProtectionForgetBlocked($type,$id);
            try{zfsmProtectionPublishSchedules($s,$before);}catch(Throwable$e){$warning='Definition stopped in Director state; cron synchronization deferred. '.$e->getMessage();}
        }
        return ['succeeded'=>[$id=>$action==='remove'?'Definition removed; all datasets and snapshots retained':'Definition '.$action.'d'],'failed'=>[]]+($warning===null?[]:['scheduler_warning'=>$warning]);});
}
// A scheduled launch refused before anything runs (Sanoid / Syncoid missing, integration off,
// a schedule conflict) repeats every minute until the cause is fixed. Only the first refusal of
// a run of identical ones is written to the boot flash and audited; each repeat only updates a
// small counter in tmpfs. The counter is lost at reboot, so every boot records it once more. A
// launch that passes the checks forgets the counter, so a later refusal is recorded again.
function zfsmProtectionBlockedFile(string $type,string $id): string {
    return zfsmJobDirectory(($GLOBALS['plugin_runtime']??'/var/tmp/zfs.master.ui/jobs').'/protection-blocked').'/'.$type.'-'.$id.'.json';
}
function zfsmProtectionBlockedBeforeStart(array $job): bool {
    return ($job['schema']??null)===4&&($job['trigger']??'')==='schedule'&&($job['state']??'')==='failed'&&($job['verified_outcome']??'')==='blocked'&&($job['verification']['outcome']??'')==='blocked'&&empty($job['started_at'])&&empty($job['cancel_requested']);
}
// JOBS-009: a scheduled snapshot check passed (even when it was idle and left no record). Kept in
// tmpfs only; after a reboot a failure simply shows until the next check passes.
function zfsmProtectionCheckOkFile(string $id): string {
    return zfsmJobDirectory(($GLOBALS['plugin_runtime']??'/var/tmp/zfs.master.ui/jobs').'/protection-ok').'/policy-'.preg_replace('/[^a-f0-9]/','',$id).'.ok';
}
function zfsmProtectionNoteCheckOk(string $id): void {
    zfsmProtectionForgetBlocked('policy',$id);
    try{$file=zfsmProtectionCheckOkFile($id);if(!is_link($file))file_put_contents($file,(string)time());}catch(Throwable$error){}
}
function zfsmProtectionCheckOkTime(string $id): ?int {
    // A time in the future was written before the clock was corrected and says nothing about later failures.
    try{$ok=zfsmProtectionCheckOkFile($id);$at=!is_link($ok)&&is_file($ok)?(int)file_get_contents($ok):null;return $at!==null&&$at<=time()?$at:null;}catch(Throwable$error){return null;}
}
// When the newest known failure of this policy happened: a repeated refusal keeps its first record.
function zfsmProtectionFailureSeen(array $job,int $since): int {
    $marker=zfsmProtectionBlockedMarker('policy',$job['definition_id']);
    return $marker!==null&&$marker['job_id']===$job['id']&&is_string($marker['last_seen']??null)&&($seen=strtotime($marker['last_seen']))!==false?max($since,$seen):$since;
}
// For the background monitor: when the policy whose newest check is $job recovered, or null while
// it is failing. `failure_since` names a failure that only the tmpfs note of a passed check hides,
// so the monitor can remember it across a reboot. In the same second the order is unknown.
function zfsmProtectionCheckRecovery(array $job): ?array {
    $since=strtotime((string)($job['created']??''));if($since===false)return null;
    if(($job['state']??'')==='completed')return ['at'=>$since,'failure_since'=>null];
    $ok=zfsmProtectionCheckOkTime($job['definition_id']);if($ok===null)return null;
    $seen=zfsmProtectionFailureSeen($job,$since);
    return $ok<$seen?null:['at'=>$ok,'failure_since'=>$ok>$seen?$since:null];
}
// The failure to show for a policy whose newest check is $job, or null when it is not failing.
function zfsmProtectionCheckFailure(array $job): ?array {
    if(($job['schema']??null)!==4||($job['type']??null)!=='policy'||($job['trigger']??'')!=='schedule'||!in_array($job['state']??'',['failed','recovery_required'],true)||($job['verified_outcome']??'')==='interrupted'||!is_string($job['definition_id']??null)||!is_string($job['created']??null))return null;
    $since=strtotime($job['created']);if($since===false)return null;
    $marker=zfsmProtectionBlockedMarker('policy',$job['definition_id']);
    $ok=zfsmProtectionCheckOkTime($job['definition_id']);if($ok!==null&&$ok>=zfsmProtectionFailureSeen($job,$since))return null;
    $reason=is_string($job['error']??null)&&$job['error']!==''?$job['error']:(is_string($job['verification']['reason']??null)?$job['verification']['reason']:'The check did not complete');
    return ['since'=>$job['created'],'times'=>$marker!==null&&$marker['job_id']===$job['id']?$marker['repeats']+1:1,'reason'=>$reason];
}
function zfsmProtectionBlockedMarker(string $type,string $id): ?array {
    $file=zfsmProtectionBlockedFile($type,$id);if(is_link($file)||!is_file($file)||filesize($file)>4096)return null;
    $marker=json_decode((string)file_get_contents($file),true);
    return is_array($marker)&&is_string($marker['job_id']??null)&&is_string($marker['reason']??null)&&is_int($marker['repeats']??null)?$marker:null;
}
function zfsmProtectionRepeatBlocked(string $type,string $id,string $reason): ?array {
    try{
        $marker=zfsmProtectionBlockedMarker($type,$id);if($marker===null||$marker['reason']!==$reason)return null;
        $job=zfsmReadJob($marker['job_id']);
        if(!zfsmProtectionBlockedBeforeStart($job)||($job['definition_id']??null)!==$id||($job['type']??null)!==$type||($job['error']??null)!==$reason)return null;
        // A refusal the user hid (or whose record is gone) must not mute the next one.
        if(function_exists('zfsmActivityJobArchived')&&zfsmActivityJobArchived($job))return null;
        $marker['repeats']++;$marker['last_seen']=gmdate('c');zfsmJobAtomicWrite(zfsmProtectionBlockedFile($type,$id),$marker);
        return $job;
    }catch(Throwable$e){return null;}
}
function zfsmProtectionForgetBlocked(string $type,string $id): void {
    try{$file=zfsmProtectionBlockedFile($type,$id);if(!is_link($file)&&is_file($file))@unlink($file);}catch(Throwable$e){}
}
// Services start during boot: a schedule can fire before emhttpd has imported the pools, or while
// the array is stopped or waits for a passphrase. `zpool list` reads memory and wakes no disk.
function zfsmProtectionAwaitingArray(string $type,array $d): bool {
    $file=$GLOBALS['zfsm_var_ini']??'/var/local/emhttp/var.ini';
    // No file yet: emhttpd has not started, so the pools decide. An unreadable or odd one changes nothing.
    clearstatcache(true,$file);
    if(file_exists($file)){
        $var=is_readable($file)?@parse_ini_file($file):false;
        if(!is_array($var)||!is_string($var['fsState']??null)||$var['fsState']==='Started')return false;
    }
    $names=[$type==='policy'?$d['dataset']:$d['source']];
    if($type==='replication'&&($d['mode']??'local')!=='remote')$names[]=$d['target'];
    $listed=runProcess('zpool',['list','-H','-o','name']);if(($listed['code']??1)!==0)return false;
    $pools=preg_split('/\s+/',(string)($listed['output']??''),-1,PREG_SPLIT_NO_EMPTY);
    foreach($names as$name)if(!in_array(explode('/',$name,2)[0],$pools,true))return true;
    return false;
}
function zfsmQueueProtection(array $request,bool $interactive=true): array {
    $type=$request['type']??'';$id=$request['id']??'';
    if(!in_array($type,['policy','replication'],true)||!is_string($id)||!preg_match('/^[a-f0-9]{1,32}$/D',$id))throw new InvalidArgumentException('Valid managed definition required.');
    return zfsmProtectionConfigLock(function()use($type,$id,$interactive){
        if(zfsmWorkerStopRequested())throw new RuntimeException('Director is paused for maintenance; scheduled execution was not queued.');
        $store=zfsmProtectionReadStore();$d=$store[$type==='policy'?'policies':'replications'][$id]??null;if(!$d||!$d['enabled'])throw new RuntimeException('Definition is missing or disabled.');
        // No job and no notification: the next tick runs it, and the missed-run alert still counts from the last good run.
        if(!$interactive&&zfsmProtectionAwaitingArray($type,$d))return ['succeeded'=>[],'failed'=>[],'skipped'=>true];
        foreach(zfsmPendingJobs()as$j)if(($j['schema']??null)===4&&$j['type']===$type&&$j['definition_id']===$id)return ['succeeded'=>[$j['id']=>'Already queued/running for this definition'],'failed'=>[],'job'=>$j];
        $job=zfsmNewProtectionJob($type,$d);$job['trigger']=$interactive?'manual':'schedule';
        // Only a scheduled policy check can stay idle; it is queued in the tmpfs runtime
        // directory and never touches the boot flash unless promoted (zfsmProtectionPromoteJob).
        // Manual runs and replication jobs, and a preflight failure below, are durable from the
        // start: a preflight failure is already a terminal, non-idle outcome (REL-002).
        $ephemeral=$type==='policy'&&!$interactive;
        try{$backend=zfsmProtectionRequire($interactive);if(!$backend['enabled'])throw new RuntimeException('Sanoid / Syncoid integration is disabled; managed execution is blocked. Existing schedules are unchanged.');zfsmProtectionCheckDefinitionSchedules($type,$d,zfsmProtectionSchedules());}
        catch(Throwable$e){if($interactive)throw $e;
            $repeat=zfsmProtectionRepeatBlocked($type,$id,$e->getMessage());if($repeat!==null)return ['succeeded'=>[],'failed'=>[$repeat['id']=>$e->getMessage()],'job'=>$repeat];
            zfsmJobAtomicWrite(zfsmJobFile($job['id']),$job);$job=zfsmProtectionFinish($job['id'],['outcome'=>'blocked','reason'=>$e->getMessage(),'exit_code'=>null]);zfsmAuditEvent('protectionscheduled',['job_id'=>$job['id']],'failed');
            try{zfsmJobAtomicWrite(zfsmProtectionBlockedFile($type,$id),['job_id'=>$job['id'],'reason'=>$e->getMessage(),'repeats'=>0,'last_seen'=>gmdate('c')]);}catch(Throwable$markerError){}
            return ['succeeded'=>[],'failed'=>[$job['id']=>$e->getMessage()],'job'=>$job];}
        zfsmProtectionForgetBlocked($type,$id);
        zfsmJobAtomicWrite($ephemeral?zfsmProtectionRuntimeJobFile($job['id']):zfsmJobFile($job['id']),$job);if(!$interactive&&$type!=='policy')zfsmAuditEvent('protectionscheduled',['job_id'=>$job['id']],'queued');return ['succeeded'=>[$job['id']=>'Queued'],'failed'=>[],'job'=>$job];
    // Cron starts every due definition in the same second; a scheduled launch waits its turn instead of
    // giving up after the interactive 2 s budget, which silently skipped a replication for the day.
    },false,$interactive?2.0:60.0);
}
// Counts datasets that syncoid starts sending (or skips). Only the number is kept:
// the text of native output may expose SSH identities or paths and is discarded.
function zfsmProtectionProgressLines(string &$buffer,string $chunk): int {
    $buffer.=$chunk;$count=0;
    while(($end=strpos($buffer,"\n"))!==false){
        $line=substr($buffer,0,$end);$buffer=substr($buffer,$end+1);
        if(preg_match('/^INFO: (?:Sending |Resuming interrupted |Skipping dataset)/',$line))$count++;
    }
    if(strlen($buffer)>8192)$buffer='';
    return $count;
}
function zfsmProtectionStream(array $job,string $binary,array $args,?callable $tick=null): array {
    $stageRecorded=false;$buffer='';$started=0;
    return zfsmStreamProcess($binary,$args,function($chunk)use($job,&$stageRecorded,&$buffer,&$started,$tick){
        if($tick!==null)$tick();
        // Native output is intentionally not journaled: it may expose SSH
        // identities/paths. Unknown byte/percentage values stay unknown.
        if($chunk!==''&&!$stageRecorded){zfsmJobUpdate($job['id'],['stage'=>'transferring']);$stageRecorded=true;}
        if($job['type']==='replication'&&$chunk!==''){$added=zfsmProtectionProgressLines($buffer,$chunk);if($added>0){$started+=$added;zfsmJobUpdate($job['id'],['datasets_started'=>$started]);}}
    },fn()=>zfsmReadJob($job['id'])['cancel_requested']===true,null,null,true);
}
// Sanoid is asked every minute whether a snapshot is due. A scheduled check that created and
// removed nothing is not worth a journal file (or a history entry) every minute.
function zfsmProtectionIdleCheck(array $job,array $out): bool {
    return $job['type']==='policy'&&($job['trigger']??'')==='schedule'&&($out['outcome']??'')==='up_to_date'&&empty($out['snapshots_created'])&&empty($out['snapshots_pruned']);
}
function zfsmProtectionDropIdleCheck(string $id): bool {
    $gate=zfsmJobHistoryGate(true,true);if($gate===null)return false;
    try{
        $file=zfsmJobFile($id);
        // Only an ephemeral (still tmpfs) scheduled check is ever dropped; a promoted journal
        // stays in plugin_state like every other job, even if it later reads back as idle.
        if($file===zfsmJobDirectory($GLOBALS['plugin_state']).'/'.zfsmJobId($id).'.json')return false;
        $paths=[$file,$file.'.lock',zfsmJobDirectory($GLOBALS['plugin_runtime']).'/'.zfsmJobId($id).'.json'];
        foreach($paths as$path)if(is_link($path)||(file_exists($path)&&!is_file($path)))return false;
        $job=zfsmReadJob($id);
        if(!zfsmProtectionIdleCheck($job,$job['verification']??[])||$job['state']!=='completed'||!empty($job['cancel_requested']))return false;
        foreach($paths as$path)if(file_exists($path)&&!@unlink($path))return false;
        return true;
    }finally{flock($gate,LOCK_UN);fclose($gate);}
}
// A busy zfsmProtectionDropIdleCheck (its gate was contended) can leave a terminal idle entry
// behind in the tmpfs queue (REL-002). Nothing else ever revisits it, so the worker sweeps it
// periodically. Only a genuinely idle completion (same test zfsmProtectionDropIdleCheck itself
// uses) is ever removed here: a non-idle terminal outcome (e.g. a promotion that failed to
// reach the boot flash) is kept -- it must stay visible and inspectable, never silently
// vanish, and zfsmJobPage lists it under needs_attention until it is promoted or recovered. A
// corrupt/unreadable journal can only ever be an idle-check attempt that never reached the one
// destructive step (promotion always precedes pruning), so it is removed too, but only once it
// is old enough that it cannot still be a write in flight. Still-active (queued/running)
// entries are always left alone. Best-effort: skips entirely if the exclusive gate is
// contended rather than blocking the caller.
function zfsmProtectionSweepRuntimeQueue(): void {
    $gate=zfsmJobHistoryGate(true,true);if($gate===null)return;
    try{
        foreach(glob(zfsmProtectionRuntimeJobDirectory().'/*.json')?:[] as$file){
            if(is_link($file)||!is_file($file))continue;
            $id=basename($file,'.json');
            if(!preg_match('/^[0-9]{8}-[0-9]{6}-[a-f0-9]{12}$/D',$id))continue;
            if(is_file(zfsmJobDirectory($GLOBALS['plugin_state']).'/'.$id.'.json')){zfsmProtectionCleanupEphemeralLeftover($id);continue;}
            try{$job=zfsmReadJob($id);}catch(Throwable$error){
                $mtime=@filemtime($file);if($mtime!==false&&time()-$mtime>300){@unlink($file);@unlink($file.'.lock');}
                continue;
            }
            if(in_array($job['state']??'',['queued','running'],true))continue;
            if($job['state']==='completed'&&zfsmProtectionIdleCheck($job,$job['verification']??[])&&empty($job['cancel_requested'])){@unlink($file);@unlink($file.'.lock');}
        }
    }finally{flock($gate,LOCK_UN);fclose($gate);}
}
// The array stopped while a scheduled check waited or ran: nothing is wrong with the policy, so it leaves
// no record, like a launch at that moment. A check with known snapshot changes is always recorded, and so
// is one that broke off without a result after Sanoid had started.
function zfsmProtectionDropUnavailable(array $job,?array $out): bool {
    if($out!==null&&(!in_array($out['outcome']??'',['failed','blocked','recovery_required'],true)||!empty($out['snapshots_created'])||!empty($out['snapshots_pruned'])))return false;
    try{
        if(is_file(zfsmJobDirectory($GLOBALS['plugin_state']).'/'.$job['id'].'.json')||!empty(zfsmReadJob($job['id'])['cancel_requested'])||!zfsmProtectionAwaitingArray('policy',['dataset'=>$job['source']]))return false;
        zfsmProtectionFinish($job['id'],['outcome'=>'up_to_date','exit_code'=>null,'reason'=>'The array stopped before the check ran.']);
        // When the job history is busy the idle entry stays in RAM and is swept later.
        zfsmProtectionDropIdleCheck($job['id']);return true;
    }catch(Throwable$error){return false;}
}
function zfsmRunProtectionJob(array $job): void {
    $job=zfsmReadJob($job['id']);if(zfsmJobProblem($job)||!in_array($job['state'],['queued','running'],true))return;
    $locks=zfsmProtectionExecutionLocks(zfsmJobLane($job));if($locks===null)return;[$lock,$laneLock]=$locks;
    $mutation=null;$audit=null;$out=null;$unsent=false;$launched=false;
    // Known before anything can throw, so the compensating audit below always has its fields.
    $quiet=$job['type']==='policy'&&($job['trigger']??'')==='schedule';$auditFields=['job_id'=>$job['id'],'source'=>$job['source'],'target'=>$job['target']];
    try{if(!zfsmProtectionRecoverJob($job))return;
        // From here until Syncoid is launched a replication has sent nothing (zfsmSyncoidExecute clears this).
        $unsent=$job['type']==='replication';
        // Administrative requests take mutation then config locks. Publish the
        // running reservation under that same order before releasing mutation.
        $mutation=zfsmAcquireOperationLock($GLOBALS['plugin_lock'],true);if($mutation===null)return;
        // REL-001: a policy may run while a replication sends from the same dataset (sends hold
        // their snapshots and Sanoid never prunes replication bases), but not while a local
        // replication receives into it: a new snapshot there breaks the next incremental
        // receive. Under the operation lock no replication can newly start; stay queued.
        if($job['type']==='policy'&&zfsmProtectionReceivingInto($job['source'])!==null)return;
        // Queue publication can precede config unlock. Leave it queued for the
        // next worker pass on contention; invalid storage still fails closed.
        $job=zfsmProtectionConfigLock(function()use($job){if((int)loadConfig(parse_plugin_cfg($GLOBALS['plugin'],true))['sanoid_integration']!==1)throw new RuntimeException('Sanoid / Syncoid integration is disabled; queued execution requires review.');$live=zfsmReadJob($job['id']);if($live['state']!=='queued'||$live['cancel_requested'])return null;$store=zfsmProtectionReadStore();$d=$store[$live['type']==='policy'?'policies':'replications'][$live['definition_id']]??null;if(!$d||!hash_equals($live['definition_hash'],hash('sha256',json_encode($d,JSON_THROW_ON_ERROR))))throw new RuntimeException('Queued definition changed; inspect and queue a fresh run.');zfsmProtectionCheckDefinitionSchedules($live['type'],$d,zfsmProtectionSchedules());return zfsmJobUpdate($live['id'],['state'=>'running','stage'=>'inspecting','verified_outcome'=>'running','started_at'=>gmdate('c')]);},true);
        if($job===null)return;
        $GLOBALS['zfsm_operation_lock_handle']=$lock;if(!$quiet)$audit=zfsmAuditBegin('protectionexecute',$auditFields);
        // A policy holds the operation lock for its whole sanoid run (UX-012 names it). Only a manual
        // run is listed in Jobs, so only it gets an "Open in Jobs" link.
        if($job['type']==='policy')zfsmOperationLockDescribe('Snapshot policy',$job['source'],($job['trigger']??'')==='manual'?$job['id']:null);
        if($job['type']==='replication'){flock($mutation,LOCK_UN);fclose($mutation);$mutation=null;}
        $out=$job['type']==='policy'?zfsmSanoidExecute($job,$launched):zfsmSyncoidExecute($job,$unsent);
        if($quiet&&zfsmProtectionDropUnavailable($job,$out))return;
        // A scheduled check's outcome is only known now; promote before recording anything
        // non-idle, so Finish below writes straight to the durable journal (REL-002). A cancel
        // requested meanwhile also keeps the job visible even if sanoid still reports idle.
        if($quiet&&(!zfsmProtectionIdleCheck($job,$out)||!empty(zfsmReadJob($job['id'])['cancel_requested'])))zfsmProtectionPromoteJob($job['id']);
        zfsmProtectionFinish($job['id'],$out);$auditResult=['status'=>in_array($out['outcome'],['completed','completed_with_warnings','up_to_date','skipped'],true)?'succeeded':'failed','reason'=>$out['reason']??'Verified protection outcome recorded.'];
        if($quiet){if(zfsmProtectionIdleCheck($job,$out)){zfsmProtectionDropIdleCheck($job['id']);zfsmProtectionNoteCheckOk($job['definition_id']);}else{$audit=zfsmAuditBegin('protectionexecute',$auditFields);zfsmAuditFinish($audit,$auditResult);}}else zfsmAuditFinish($audit,$auditResult);$audit=null;
    }catch(Throwable$e){
        if($out===null&&$quiet&&!$launched&&zfsmProtectionDropUnavailable($job,null))return;
        // If the native execution itself already produced a verified outcome (e.g. the
        // exception came from the promotion write to flash failing, after a real result),
        // record that real outcome -- including any created/pruned snapshots -- instead of
        // silently discarding it behind a generic "recovery_required". It still ends up in the
        // tmpfs copy, not durable, but stays inspectable and protected from the idle sweep.
        if($out!==null){try{zfsmProtectionFinish($job['id'],$out);}catch(Throwable$finishError){}}
        else{try{zfsmProtectionPromoteJob($job['id']);}catch(Throwable$promoteError){}zfsmProtectionFinish($job['id'],['outcome'=>$unsent?'failed':'recovery_required','reason'=>$e->getMessage(),'exit_code'=>null]+($e instanceof ZFSMReplicationIdentityChanged?['error_code'=>'identity_changed']:[]));}
        if($audit===null&&!empty($quiet)){$audit=zfsmAuditBegin('protectionexecute',$auditFields);}if($audit!==null)zfsmAuditFinish($audit,$unsent?['status'=>'failed','reason'=>$e->getMessage()]:['status'=>'recovery_required','reason'=>'Protection execution requires inspection.']);
    }
    finally{unset($GLOBALS['zfsm_operation_lock_handle']);if(is_resource($mutation)){zfsmOperationLockForget();flock($mutation,LOCK_UN);fclose($mutation);}flock($laneLock,LOCK_UN);fclose($laneLock);flock($lock,LOCK_UN);fclose($lock);}
}
// REL-001: policy and replication jobs run in separate worker lanes. Every runner holds the
// boot-persistent execution.lock SHARED, so the installer pause (which takes it exclusively)
// still waits for all of them; the lane's own runtime lock keeps one runner per lane, so a
// second runner can never mistake a live job of its lane for an interrupted one.
function zfsmProtectionExecutionLocks(string $lane): ?array {
    if(!in_array($lane,['policy','replication'],true))throw new InvalidArgumentException('Unknown protection lane.');
    $file=zfsmProtectionDirectory().'/execution.lock';if(is_link($file))throw new RuntimeException('Untrusted protection execution lock.');
    $own=zfsmJobDirectory($GLOBALS['plugin_runtime']??'/var/tmp/zfs.master.ui/jobs').'/execution-'.$lane.'.lock';if(is_link($own))throw new RuntimeException('Untrusted protection execution lock.');
    $shared=@fopen($file,'c');if(!$shared||!flock($shared,LOCK_SH|LOCK_NB)){if($shared)fclose($shared);return null;}
    $lane=@fopen($own,'c');if(!$lane||!flock($lane,LOCK_EX|LOCK_NB)){if($lane)fclose($lane);flock($shared,LOCK_UN);fclose($shared);return null;}
    return [$shared,$lane];
}
// REL-001: with lanes a conversion, restore or deletion can be dequeued while a replication or
// policy runs. Datasets the files job would change must not overlap a running protection job
// (the same scope rule as zfsmProtectionMutationGuard). The caller holds the operation lock, so
// no protection job can newly reach "running" until it is released. Returns the blocking job id.
function zfsmProtectionJobConflict(array $job): ?string {
    $schema=$job['schema']??null;$targets=[];
    if($schema===1)$targets=[$job['dataset']??null,$job['owner_dataset']??null];
    elseif($schema===2&&($job['type']??'')==='restore')$targets=[$job['dataset']??null];
    elseif($schema===6)$targets=[($job['kind']??'')==='dataset'?($job['source']??null):($job['owner_dataset']??null)];
    $targets=array_values(array_filter($targets,fn($t)=>is_string($t)&&zfsmValidDatasetName($t)));if(!$targets)return null;
    foreach(zfsmPendingJobs()as$running){
        if(($running['schema']??null)!==4||$running['state']!=='running')continue;
        foreach($targets as$target)if(zfsmProtectionScopeOverlap($target,$running['source'])||(($running['definition']['mode']??'local')==='local'&&is_string($running['target']??null)&&zfsmProtectionScopeOverlap($target,$running['target'])))return $running['id'];
    }
    return null;
}
function zfsmProtectionReceivingInto(string $dataset): ?string {
    foreach(zfsmPendingJobs()as$running)if(($running['schema']??null)===4&&($running['type']??'')==='replication'&&$running['state']==='running'&&(($running['definition']['mode']??'local')==='local')&&is_string($running['target']??null)&&zfsmProtectionScopeOverlap($dataset,$running['target']))return $running['id'];
    return null;
}
function zfsmProtectionMutationGuard(string $command,array $fields): void {
    if(!in_array($command,['createdataset','clonesnapshot','destroydataset','destroysnapshot','renamedataset','lockdataset','unlockdataset','rollbacksnapshot','movedirectory','convertdirectory','deletedirectory','cleanupmutation','promotedataset','renamesnapshot','editdatasetproperty','setquota','editacl'],true))return;
    $running=array_filter(zfsmPendingJobs(),fn($j)=>($j['schema']??null)===4&&$j['state']==='running');if(!$running)return;
    $targets=[];if($command==='createdataset'&&is_array($fields['data']??null)){$ds=($fields['data']['zpool']??'').'/'.trim($fields['data']['name']??'','/');if(zfsmValidDatasetName($ds))$targets[]=$ds;}foreach(['zdataset','snapshot','directory','newname','clone']as$key)if(is_string($fields[$key]??null)){
        $target=explode('@',$fields[$key],2)[0];if(str_starts_with($target,'/')){$resolved=zfsmResolveDirectory($target,$key!=='newname');if(!$resolved)throw new RuntimeException('Cannot verify directory scope while a protection job is active.');$target=$resolved['dataset'];}if(zfsmValidDatasetName($target))$targets[]=$target;
    }
    foreach($running as$j)foreach($targets as$target)if(zfsmProtectionScopeOverlap($target,$j['source'])||(($j['definition']['mode']??'local')==='local'&&is_string($j['target'])&&zfsmProtectionScopeOverlap($target,$j['target'])))throw new RuntimeException('A protection job owns this dataset scope. Cancel and inspect its outcome before changing identity or data.');
}
// A hard disk (or unknown) pool without automatic refresh is read only when the user asks.
// Dataset names and GUIDs: live, or from the stored result for saving pools. Null $live reads everything.
function zfsmProtectionDatasets(?array $live,array $config): array {
    $saving=[];$imported=[];
    if($live!==null&&(int)($config['refresh_hdd']??0)===0){
        foreach(zfsmImportedPools()as$name=>$info){$imported[]=$name;if(!in_array($name,$live,true)&&zfsmPoolMedia(getZFSPoolDevices($name))!=='ssd')$saving[$name]=$info['Guid'];}
    }
    $datasets=[];$unchecked=[];
    // Without a saving pool the listing is the same as before. Otherwise only the other pools are named.
    $others=$saving?array_values(array_diff($imported,array_keys($saving))):[];
    if(!$saving||$others){
        $args=$saving?array_merge(['list','-H','-p','-r','-t','filesystem,volume','-o','name,guid'],$others):['list','-H','-p','-t','filesystem,volume','-o','name,guid'];
        $inventory=zfsmProtectionProbe('zfs',$args);
        if(($inventory['code']??1)!==0)throw new RuntimeException('Source dataset inventory is unavailable.');
        foreach(preg_split('/\r?\n/',trim($inventory['output']),-1,PREG_SPLIT_NO_EMPTY)as$line){$v=explode("\t",$line);if(count($v)!==2||!zfsmValidDatasetName($v[0])||!preg_match('/^[1-9][0-9]*$/D',$v[1]))throw new RuntimeException('Malformed source dataset inventory.');$datasets[]=['name'=>$v[0],'guid'=>$v[1]];}
    }
    foreach($saving as$name=>$guid){
        $record=zfsmStoredPoolRecord($name,$guid);if($record===null){$unchecked[]=$name;continue;}
        $datasets=array_merge($datasets,$record['names']??[]);
    }
    return ['datasets'=>$datasets,'unchecked'=>$unchecked,'saving'=>array_keys($saving)];
}
// A pool answered from the stored result may have changed since: an absent name is unknown there.
function zfsmProtectionDatasetPresent(string $dataset,array $present,array $saving): ?bool {
    return isset($present[$dataset])?true:(in_array(explode('/',$dataset,2)[0],$saving,true)?null:false);
}
function zfsmProtectionData(?array $live=null,array $config=[]): array {
    $d=zfsmProtectionRequire();$s=zfsmProtectionReadStore();$native=zfsmSanoidRead();$page=zfsmJobPage(1,200);$jobs=array_values(array_filter($page['jobs'],fn($j)=>($j['schema']??null)===4));foreach($jobs as &$job)if($job['type']==='replication')$job['verification']=zfsmProtectionCurrentVerification($job['verification']??[]);unset($job);$last=[];
    ['datasets'=>$datasets,'unchecked'=>$unchecked,'saving'=>$saving]=zfsmProtectionDatasets($live,$config);
    foreach($jobs as$j){$id=$j['definition_id'];if(!isset($last[$id])||strcmp($j['created'],$last[$id]['created'])>0)$last[$id]=$j;}
    // The newest result of a definition survives the deletion of its journal (ZFSMLastResults.php).
    foreach(zfsmLastResults()as$remembered){$id=$remembered['definition_id'];if(!isset($last[$id])||strcmp($remembered['created'],$last[$id]['created'])>0){if($remembered['type']==='replication')$remembered['verification']=zfsmProtectionCurrentVerification($remembered['verification']??[]);$last[$id]=$remembered;}}
    $present=array_fill_keys(array_column($datasets,'name'),true);$snapshotDefaults=zfsmSanoidSnapshotDefaults();
    $policyFailures=[];foreach($page['policy_failures']??[]as$f)$policyFailures[$f['id']]=['since'=>$f['since'],'times'=>$f['times'],'reason'=>$f['reason']];
    foreach($native['policies']as&$p){$p['last_job']=$last[$p['id']]??null;$p['last_check_failure']=($p['enabled']??true)!==false?($policyFailures[$p['id']]??null):null;$p['dataset_present']=zfsmProtectionDatasetPresent($p['dataset'],$present,$saving);if(($p['owner']??'')!=='external')$p['snapshot_effective']=zfsmSanoidSnapshotEffective($p,$native['templates'],$snapshotDefaults);}unset($p);
    $replications=array_values($s['replications']);foreach($replications as&$r){$r['last_job']=$last[$r['id']]??null;$r['missed_alert']=($r['missed_alert']??true)!==false;$r['missed_alert_limit_seconds']=$r['missed_alert']?zfsmReplicationMissedLimitSeconds($r['schedule']??null):null;$asleep=in_array(explode('/',$r['source']??'',2)[0],$saving,true)||(($r['mode']??'')!=='remote'&&in_array(explode('/',$r['target']??'',2)[0],$saving,true));$live=$asleep?null:zfsmSyncoidLiveBlockedState($r,$r['last_job']);if($live!==null){$r['current_blockers']=$live['blockers'];$r['current_blocker_reason']=$live['reason'];}}unset($r);
    $credentials=[];$file=zfsmSyncoidCredentialFile();if(zfsmProtectionTrustedFile($file)&&filesize($file)<=65536){$refs=json_decode(file_get_contents($file),true,8,JSON_THROW_ON_ERROR);if(is_array($refs))foreach($refs as$id=>$entry)if(zfsmSyncoidCredentialNameValid($id))$credentials[]=$id;}
    return ['detection'=>$d,'datasets'=>$datasets,'unchecked'=>$unchecked,'stored'=>array_values(array_diff($saving,$unchecked)),'policies'=>$native['policies'],'templates'=>$native['templates'],'replications'=>$replications,'jobs'=>$jobs,'scheduler'=>zfsmProtectionSchedules(),'issues'=>$native['issues'],'credentials'=>$credentials,'snapshot_naming'=>$native['snapshot_naming'],'snapshot_defaults'=>$snapshotDefaults];
}
function zfsmProtectionRunPreview(array $request,string $secret): array {
    $d=zfsmProtectionRequire();$type=$request['type']??'';$id=$request['id']??'';if(!in_array($type,['policy','replication'],true)||!is_string($id))throw new InvalidArgumentException('Choose a managed job.');$s=zfsmProtectionReadStore();$def=$s[$type==='policy'?'policies':'replications'][$id]??null;if(!$def||!$def['enabled'])throw new RuntimeException('Managed job is missing or disabled.');
    $source=$type==='policy'?$def['dataset']:$def['source'];zfsmProtectionCheckDefinitionSchedules($type,$def,zfsmProtectionSchedules());
    $inspection=$type==='policy'?zfsmSanoidInventory($source):zfsmSyncoidInspect($def);$guid=$type==='policy'?$inspection['datasets'][$source]:$inspection['source']['']['guid'];if($guid!==$def['source_guid'])throw new RuntimeException('Source identity changed. Edit and review the job before running.');
    return zfsmProtectionPreview(['type'=>'run','value'=>['type'=>$type,'id'=>$id],'inspection'=>$inspection,'warnings'=>['No rollback of changed files, foreign snapshot cleanup or destination deletion.']],$secret,zfsmProtectionFingerprint().$d['fingerprint']);
}
function zfsmProtectionRunCommit(array $request,string $secret): array {
    $d=zfsmProtectionRequire();$p=zfsmProtectionConsumePreview($request,$secret,zfsmProtectionFingerprint().$d['fingerprint']);if(($p['type']??null)!=='run')throw new InvalidArgumentException('Fresh run inspection is required.');$answer=zfsmQueueProtection($p['value']);try{zfsmStartWorker();}catch(Throwable$e){$answer['worker_warning']='Worker is unavailable; the durable job remains queued.';}return $answer;
}
// The periods as the listing computes them, or null when a source of inherited values is missing.
function zfsmProtectionPolicyPeriods(array $policy): ?array {
    try{$templates=zfsmSanoidRead()['templates'];$defaults=zfsmSanoidSnapshotDefaults();
        if(!$defaults)return null;
        foreach(array_filter(explode(',',$policy['use_template']??''))as$name)if($name!=='default'&&!isset($templates[$name]))return null;
        return zfsmSanoidSnapshotEffective($policy,$templates,$defaults);
    }catch(Throwable$e){return null;}
}
function zfsmProtectionControlPreview(array $input,string $secret): array {
    $d=zfsmProtectionRequire();$type=$input['type']??'';$id=$input['id']??'';$action=$input['action']??'';
    if(!in_array($type,['policy','replication'],true)||!is_string($id)||!preg_match('/^[a-f0-9]{1,32}$/D',$id)||!in_array($action,['enable','disable','remove'],true))throw new InvalidArgumentException('Only managed definitions can be changed.');$s=zfsmProtectionReadStore();$def=$s[$type==='policy'?'policies':'replications'][$id]??null;if(!$def)throw new RuntimeException('Managed definition is missing.');
    $review=['type'=>'definition_control','value'=>['type'=>$type,'id'=>$id,'action'=>$action],'definition'=>$def,'warnings'=>['Removing the definition does not remove snapshots, datasets or history.']];
    if($type==='policy'){$review['snapshot_effective']=zfsmProtectionPolicyPeriods($def);if($review['snapshot_effective']===null)$review['warnings'][]='Effective snapshot periods could not be calculated. Only the values saved in this policy are shown.';}
    return zfsmProtectionPreview($review,$secret,zfsmProtectionFingerprint().$d['fingerprint']);
}
function zfsmProtectionControlCommit(array $request,string $secret): array {
    $d=zfsmProtectionRequire();$p=zfsmProtectionConsumePreview($request,$secret,zfsmProtectionFingerprint().$d['fingerprint']);if(($p['type']??null)!=='definition_control')throw new InvalidArgumentException('Fresh definition review is required.');return zfsmProtectionDefinitionControl($p['value']);
}
function zfsmProtectionTestConfiguration(): array {
    $d=zfsmProtectionRequire();$native=zfsmSanoidRead();if($native['issues'])throw new RuntimeException(implode(' ',$native['issues']));$s=zfsmProtectionReadStore();$results=[];
    foreach($s['policies']as$p){$inventory=zfsmSanoidInventory($p['dataset']);$scope=zfsmSanoidScope($p,array_keys($inventory['datasets']));$r=zfsmSanoidInvoke($p,$scope,false,$d['sanoid']['path'],['--readonly','--take-snapshots']);$results[]=['id'=>$p['id'],'valid'=>($r['code']??1)===0,'exit_code'=>$r['code']??1];}
    return ['valid'=>!array_filter($results,fn($r)=>!$r['valid']),'policies'=>$results,'issues'=>$native['issues'],'message'=>'Read-only native configuration checks; no replication or pruning performed.'];
}
