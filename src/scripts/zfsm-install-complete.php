<?php
// Unraid calls post-hooks after saving the PLG and its registration symlink; event/started
// retries here after array start, and the page on request, with the registration in the receipt.
if(PHP_SAPI!=='cli')exit(2);
$resumeToken=($argv[1]??'')==='resume'&&is_string($argv[2]??null)&&preg_match('/^[a-f0-9]{16}$/D',$argv[2])&&!isset($argv[3])?$argv[2]:null;
$retry=($argv[1]??'')==='retry'&&!isset($argv[2])||($argv[1]??'')==='resume'&&(!isset($argv[2])||$resumeToken!==null);
// The user watching the page needs no notification; the array start does.
$unattended=$retry&&$argv[1]==='retry';
if(!$retry&&(($argv[1]??'')!=='plugin'||!in_array($argv[2]??'',['install','update'],true)||!in_array($argv[3]??'',['zfs-director.plg','zfs.master.ui.plg','zfs.master.ui.local.plg'],true)||($argv[4]??'')!==''))exit(0);
$live=dirname(__DIR__);$state='/boot/config/plugins/zfs.master.ui';$runtime='/var/tmp/zfs.master.ui/jobs';$pending=$runtime.'/install-pending.json';
// Clear activation-starting.json before .resume-* so a waiting Start now request always reads the final state.
$startingToken=null;
if($retry||$resumeToken!==null)register_shutdown_function(static function()use(&$startingToken,$resumeToken,$runtime){
    if($startingToken!==null&&(zfsdRead('activation-starting.json')['token']??null)===$startingToken)@unlink($runtime.'/activation-starting.json');
    if($resumeToken!==null)@unlink($runtime.'/.resume-'.$resumeToken);
});
if(!file_exists($pending)&&!is_link($pending))exit(0);
$locks=[];$activationStarted=false;$code='other';$shown=null;$before=null;
require_once $live.'/include/ZFSMServices.php';
$GLOBALS['plugin_runtime']=$runtime;
// The page shows "starting" while a retry runs. Only the process that wrote the marker removes it.
if($retry&&($pause=zfsdPause())&&!zfsdStarting($pause['id'])){
    $token=bin2hex(random_bytes(8));
    if(zfsdWrite('activation-starting.json',json_encode(['time'=>time(),'pause'=>$pause['id'],'token'=>$token])))$startingToken=$token;
}
function zfsdInstallFile($path): void {
    clearstatcache(true,$path);$s=@lstat($path);
    if(!$s||is_link($path)||($s['mode']&0170000)!==0100000||$s['uid']!==0||$s['nlink']!==1)throw new RuntimeException('Untrusted installation file: '.$path);
    for($p=dirname($path);$p!=='/';$p=dirname($p))if(is_link($p)||!is_dir($p))throw new RuntimeException('Untrusted installation directory: '.$p);
}
function zfsdInstallRun(array $command): string {
    $pipes=[];$p=proc_open($command,[0=>['file','/dev/null','r'],1=>['pipe','w'],2=>['redirect',1]],$pipes,null,null,['bypass_shell'=>true]);
    if(!is_resource($p))throw new RuntimeException('Unable to start installation check');
    $output=stream_get_contents($pipes[1]);fclose($pipes[1]);$status=proc_close($p);
    // Cron commands may echo third-party lines (tokens in URLs); keep those out of the recorded reason.
    $cron=preg_grep('~/(crontab|update_cron)$~',array_slice($command,0,2));
    if($status!==0)throw new RuntimeException($cron?basename(reset($cron)).' failed (exit '.$status.')':(trim($output)?:'Installation check failed (exit '.$status.')'));return $output;
}
// The preflight speaks about jobs or settings; only the former sends the user to Jobs.
function zfsdReasonCode(string $text): string { return str_starts_with($text,'ZFS Director preflight:')&&preg_match('/\bjobs?\b|ZIP/i',$text)?'recovery':'other'; }
function zfsdPlainReason(string $text): string { return preg_replace('/^ZFS Director (preflight|upgrade blocked): /','',$text); }
function zfsdInstallCronLines(string $text): array {
    $lines=array_values(array_filter(explode("\n",$text),static fn($s)=>trim($s)!==''&&!str_starts_with(ltrim($s),'#')));sort($lines,SORT_STRING);return $lines;
}
// Every saved plugin cron line, as update_cron would collect them now.
function zfsdInstallCronSources(): array {
    $sources=[];$namespaces=['dynamix'];foreach(glob('/var/log/plugins/*.plg')?:[]as$p)$namespaces[]=basename($p,'.plg');
    foreach(array_unique($namespaces)as$name)foreach(glob('/boot/config/plugins/'.$name.'/*.cron')?:[]as$p){zfsdInstallFile($p);$sources=array_merge($sources,zfsdInstallCronLines(file_get_contents($p)));}
    sort($sources,SORT_STRING);return $sources;
}
// The lines of $wanted that $have lacks, counting copies.
function zfsdInstallMissing(array $wanted,array $have): array {
    $spare=array_count_values($have);$missing=[];
    foreach($wanted as$line){if(empty($spare[$line]))$missing[]=$line;else$spare[$line]--;}
    return $missing;
}
function zfsdInstallCronTable(): string { return is_file('/etc/cron.d/root')?zfsdInstallRun(['/usr/bin/crontab','-c','/etc/cron.d','-l']):''; }
try{
    // The hook and the array-start retry can meet: the second one waits, then finds no receipt.
    $patience=microtime(true)+20;
    foreach(['/var/lock/zfs.master.ui.lock',$state.'/protection/config.lock',$state.'/protection/execution.lock']as$p){
        zfsdInstallFile($p);$h=fopen($p,'ce');$s=$h?fstat($h):false;$named=lstat($p);
        $held=false;if($h&&$s&&$s['dev']===$named['dev']&&$s['ino']===$named['ino'])while(!($held=flock($h,LOCK_EX|LOCK_NB))&&microtime(true)<$patience)usleep(200000);
        if(!$held){if(is_resource($h))fclose($h);$code='busy';throw new RuntimeException('Director is busy; installation activation stays paused');}$locks[]=$h;
    }
    clearstatcache(true,$pending);if(!file_exists($pending)&&!is_link($pending))exit(0);
    zfsdInstallFile($pending);if(filesize($pending)>4096)throw new RuntimeException('Invalid installation receipt');
    $pendingIdentity=lstat($pending);$pendingHash=hash_file('sha256',$pending);
    $plan=json_decode(file_get_contents($pending),true,8,JSON_THROW_ON_ERROR);
    $plugin=$retry?($plan['registration']??null):$argv[3];
    if(!in_array($plugin,['zfs-director.plg','zfs.master.ui.plg','zfs.master.ui.local.plg'],true))throw new RuntimeException('Invalid installation receipt');
    if(($plan['registration']??null)!==$plugin)exit(0);
    $sha=$plan['sha256']??'';if(!is_string($sha)||!preg_match('/^[a-f0-9]{64}$/D',$sha))throw new RuntimeException('Invalid package checksum');
    $registration='/var/log/plugins/'.$plugin;$manifest='/boot/config/plugins/'.$plugin;
    if(!is_link($registration)||readlink($registration)!==$manifest)throw new RuntimeException('Plugin Manager registration is not complete');
    zfsdInstallFile($manifest);zfsdInstallFile($state.'/installed.sha256');
    if(trim(file_get_contents($state.'/installed.sha256'))!==$sha)throw new RuntimeException('Installed receipt differs from the staged package');
    $xml=simplexml_load_file($manifest,SimpleXMLElement::class,LIBXML_NONET);
    if(!$xml||(string)$xml['name']!=='zfs.master.ui')throw new RuntimeException('Unexpected plugin registration');
    $archive=null;
    foreach($xml->FILE as$file){$name=(string)$file['Name'];if(preg_match('~^'.preg_quote($state,'~').'/zfs-director-[0-9.]+\.tgz$~D',$name)){$archive=$name;zfsdInstallFile($name);if((string)$file->MD5!==md5_file($name)||hash_file('sha256',$name)!==$sha)throw new RuntimeException('Registered package checksum mismatch');}}
    if($archive===null)throw new RuntimeException('Registered package is missing');
    zfsdInstallRun(['/bin/bash','-c','cd "$1" && sha256sum -c --quiet SHA256SUMS','bash',$live]);
    if(zfsdInstallRun(['/bin/tar','-xOf',$archive,'zfs.master.ui/SHA256SUMS'])!==file_get_contents($live.'/SHA256SUMS'))throw new RuntimeException('Runtime differs from the registered package');
    zfsdInstallFile($runtime.'/stop');
    // A recovery hold ends only when this check passes, e.g. after the jobs were resolved.
    try{zfsdInstallRun([PHP_BINARY,$live.'/scripts/zfsm-upgrade-preflight.php',$state,'activate']);}
    catch(RuntimeException$error){
        if(empty($plan['hold_recovery']))throw $error;
        $exact=zfsdText($error->getMessage());
        zfsdLog('ZFS Director stays paused: '.$exact);
        // A held job that still says running was cut off by the restart.
        $reason=preg_match('/\([1-9][0-9]* running\)/',$exact)?'The server restarted while a job was running. Check that job first.':zfsdPlainReason($exact);
        zfsdRecordPause('recovery',zfsdReasonCode($exact),$reason);
        if($unattended)zfsdNotifyPaused($reason,$state);
        echo "ZFS Director installed. Background services stay paused: inspect pending recovery in Jobs.\n".$reason."\n";exit(0);
    }
    // Rebuild only when current entries are accounted for by saved plugin
    // sources. Never silently discard manually injected crontab entries.
    $current=zfsdInstallCronTable();$sources=zfsdInstallCronSources();
    $own=static fn($line)=>str_contains($line,'/zfs.master.ui/scripts/zfsm-protection.php');
    $external=array_values(array_filter(zfsdInstallCronLines($current),static fn($line)=>!$own($line)));
    // The rebuild loses only lines no source has. At boot the table holds only the system's own lines.
    if(zfsdInstallMissing($external,$sources)){$code='external_cron';$shown='The system cron table has an entry that no plugin has saved. Director left it unchanged.';throw new RuntimeException('Current external cron differs from registered sources; retained unchanged, activation paused');}
    $cron='/boot/config/plugins/'.basename($plugin,'.plg').'/protection.cron';
    $expected=is_file($cron)?zfsdInstallCronLines(file_get_contents($cron)):[];
    if(array_diff(array_values(array_filter(zfsdInstallCronLines($current),$own)),$expected))throw new RuntimeException('Current cron contains an unrecognized Director launch; retained unchanged');
    if(array_values(array_filter($sources,$own))!==$expected)throw new RuntimeException('Saved cron contains duplicate or unrecognized Director launches; retained unchanged');
    try{
        // Another plugin may save its file while the table is being rebuilt: rebuild again from the new files.
        for($attempt=1;;$attempt++){
            zfsdInstallRun(['/bin/bash','/usr/local/sbin/update_cron']);
            $after=zfsdInstallCronTable();$sources=zfsdInstallCronSources();
            if(zfsdInstallCronLines($after)===$sources)break;
            if($attempt===3)throw new RuntimeException('Cron readback differs from verified sources');
            usleep(500000);
        }
    }catch(Throwable$error){
        // Never lose a saved line: keep a rebuilt table that has them all; otherwise put the old
        // table back, with any saved line that only the rebuilt one had.
        $built=[];$saved=$sources;
        try{$built=zfsdInstallCronLines(zfsdInstallCronTable());$saved=zfsdInstallCronSources();}catch(Throwable$ignored){}
        if(zfsdInstallMissing($saved,$built)){
            $added=zfsdInstallMissing(zfsdInstallMissing($saved,zfsdInstallMissing($saved,$built)),zfsdInstallCronLines($current));
            $restored=$added?rtrim($current,"\n").($current===''?'':"\n").implode("\n",$added)."\n":$current;
            $restore=tempnam($runtime,'.cron-rollback-');
            try{if($restore===false||file_put_contents($restore,$restored)!==strlen($restored))throw new RuntimeException('Cannot retain cron rollback');zfsdInstallRun(['/usr/bin/crontab','-c','/etc/cron.d',$restore]);}
            finally{if(is_string($restore)&&is_file($restore))unlink($restore);}
        }
        throw $error;
    }
    $activationStarted=true;$before=zfsdPause();
    if(!unlink($runtime.'/stop'))throw new RuntimeException('Unable to release installer maintenance pause');
    zfsdInstallRun([PHP_BINARY,$live.'/scripts/zfsm-worker.php','--launch']);
    $deadline=microtime(true)+15;
    do{
        $ready=true;
        foreach(['/var/lock/zfs.master.ui.service.lock','/var/lock/zfs.master.ui.worker.lock','/var/lock/zfs.master.ui.worker.policy.lock','/var/lock/zfs.master.ui.worker.replication.lock',$runtime.'/monitor.lock']as$p){
            if(!is_file($p)||is_link($p)){$ready=false;break;}$h=fopen($p,'ce');if(flock($h,LOCK_EX|LOCK_NB)){flock($h,LOCK_UN);$ready=false;}fclose($h);
        }
        if($ready)break;usleep(100000);
    }while(microtime(true)<$deadline);
    if(!$ready)throw new RuntimeException('Background services did not become ready');
    clearstatcache(true,$pending);$now=lstat($pending);
    if($now['dev']!==$pendingIdentity['dev']||$now['ino']!==$pendingIdentity['ino']||hash_file('sha256',$pending)!==$pendingHash)throw new RuntimeException('Installation receipt changed during activation');
    if(!unlink($pending))throw new RuntimeException('Unable to finalize installation receipt');
    foreach(['activation-status.json','pause-notified.json','pause-logged.json']as$file)@unlink($runtime.'/'.$file);
    foreach(glob($runtime.'/.resume-*')?:[]as$stale)if(is_file($stale)&&!is_link($stale)&&($mt=@filemtime($stale))!==false&&time()-$mt>300)@unlink($stale);
    if($unattended||!empty($plan['boot']))zfsdLog('ZFS Director ready: background services started after boot',LOG_NOTICE);
    foreach($locks as$h){flock($h,LOCK_UN);fclose($h);}$locks=[];
    echo "ZFS Director ready: registration verified, schedules restored without duplicates, worker and monitor running.\n";
}catch(Throwable$error){
    // No code rollback underneath running processes; retain the installed UI.
    // Publish the pause before releasing config/execution locks so cron cannot
    // enqueue work in the gap after a failed activation.
    $stopped=false;$pauseRequested=false;$before??=zfsdPause();
    if($activationStarted)try{zfsdInstallFile($pending);if(file_exists($runtime.'/stop')||is_link($runtime.'/stop'))zfsdInstallFile($runtime.'/stop');if(!zfsdWrite('stop','Installation activation requires inspection'))throw new RuntimeException('Cannot request pause');$pauseRequested=true;}catch(Throwable$ignored){}
    foreach($locks as$h){flock($h,LOCK_UN);fclose($h);}
    if($pauseRequested)try{zfsdInstallRun([PHP_BINARY,$live.'/scripts/zfsm-worker.php','--stop']);$stopped=true;}catch(Throwable$ignored){}
    // Rewriting the marker must not make a failed retry look like a new pause.
    if($before&&is_file($runtime.'/stop')&&!is_link($runtime.'/stop')){
        touch($runtime.'/stop',$before['since']);
        // A new marker file for the same pause keeps what was already notified and logged.
        $id=zfsdPause()['id']??$before['id'];
        foreach(['pause-notified.json','pause-logged.json']as$file)if(($mark=zfsdRead($file))&&($mark['pause']??null)===$before['id']&&$id!==$before['id'])zfsdWrite($file,json_encode(['pause'=>$id]+$mark));
    }
    $exact=zfsdText($error->getMessage());
    zfsdLog('ZFS Director activation incomplete: '.$exact);
    $reason=$shown??zfsdPlainReason($exact);
    zfsdRecordPause('failed',$code==='other'?zfsdReasonCode($exact):$code,$reason);
    if($unattended)zfsdNotifyPaused($reason,$state);
    echo 'ZFS Director installed; '.($stopped?'background services PAUSED':'activation incomplete; maintenance state retained for inspection').': '.$error->getMessage()."\n";exit(1);
}
