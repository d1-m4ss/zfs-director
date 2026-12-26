<?php
// Why background services are paused, and telling the user once. No plugin includes: the
// installation completion uses this too. Reads only tmpfs and the settings on the boot flash.

function zfsdRuntime(): string { return $GLOBALS['plugin_runtime']??'/var/tmp/zfs.master.ui/jobs'; }
function zfsdLog(string $message,int $priority=LOG_WARNING): void {
    if(function_exists('openlog')&&openlog('zfs-director',LOG_PID,LOG_USER)){syslog($priority,$message);closelog();}
}
function zfsdText(string $text): string { return substr(trim(preg_replace('/[\x00-\x20\x7f]+/',' ',$text)),0,500); }
// The stop marker is the pause. Its time and inode tell one pause from the next.
function zfsdPause(): ?array {
    $file=zfsdRuntime().'/stop';clearstatcache(true,$file);$s=@lstat($file);
    return $s?['since'=>$s['mtime'],'id'=>$s['ino'].':'.$s['mtime']]:null;
}
// Small runtime files: a new private inode renamed into place, so a link is replaced, never followed.
function zfsdWrite(string $name,string $bytes): bool {
    $directory=zfsdRuntime();if(!is_dir($directory)||is_link($directory))return false;
    $temporary=$directory.'/.'.$name.'-'.bin2hex(random_bytes(6));$h=@fopen($temporary,'x');if(!$h)return false;
    @chmod($temporary,0600);$written=fwrite($h,$bytes)===strlen($bytes);fclose($h);
    if($written&&@rename($temporary,$directory.'/'.$name))return true;
    @unlink($temporary);return false;
}
function zfsdRead(string $name): ?array {
    $file=zfsdRuntime().'/'.$name;clearstatcache(true,$file);
    if(is_link($file)||!is_file($file)||filesize($file)>4096)return null;
    $data=json_decode((string)@file_get_contents($file),true);return is_array($data)?$data:null;
}
// Enabled policies and replications, or null when the saved definitions cannot be read.
function zfsdScheduleCount(?string $state=null): ?int {
    $file=($state??dirname($GLOBALS['plugin_config']??'/boot/config/plugins/zfs.master.ui/zfs.master.ui.cfg')).'/protection/config.json';
    clearstatcache(true,$file);
    if(!file_exists($file)&&!is_link($file))return 0;
    if(is_link($file)||!is_file($file)||filesize($file)>4*1024*1024)return null;
    $store=json_decode((string)@file_get_contents($file),true);if(!is_array($store))return null;
    $count=0;foreach(['policies','replications']as$key)foreach((array)($store[$key]??[])as$definition)if(!empty($definition['enabled']))$count++;
    return $count;
}
// What the page shows. The exact technical message is in the system log.
function zfsdRecordPause(string $state,string $code,string $reason): void {
    zfsdWrite('activation-status.json',json_encode(['state'=>$state,'code'=>$code,'reason'=>$reason,'time'=>time()],JSON_INVALID_UTF8_SUBSTITUTE));
}
function zfsdServices(): array {
    $pause=zfsdPause();$answer=['paused'=>$pause!==null,'state'=>'running','code'=>null,'reason'=>null,'since'=>$pause['since']??null,'schedules'=>zfsdScheduleCount()];
    if($pause===null)return $answer;
    // A completion is running: that outranks what the previous attempt recorded. Expires by itself.
    $began=zfsdRead('activation-starting.json')['time']??0;
    if($began>=$pause['since']&&time()-$began<60)return ['state'=>'starting']+$answer;
    $status=zfsdRead('activation-status.json');
    // A status older than the pause belongs to an earlier one.
    if($status&&in_array($status['state']??null,['failed','recovery'],true)&&($status['time']??0)>=$pause['since'])return ['state'=>$status['state'],'code'=>in_array($status['code']??null,['external_cron','recovery','busy'],true)?$status['code']:'other','reason'=>(string)($status['reason']??'')]+$answer;
    $answer['state']=is_file(zfsdRuntime().'/install-pending.json')&&time()-$pause['since']<300?'starting':'maintenance';
    return $answer;
}
// Once per pause, and only when there is a schedule that is not running. Never breaks the caller.
function zfsdNotifyPaused(string $reason,?string $state=null): void {
    try{
        $pause=zfsdPause();if($pause===null||!zfsdScheduleCount($state))return;
        // Cron starts every due definition in the same second; one of them notifies.
        $path=zfsdRuntime().'/pause-notify.lock';if(is_link($path))return;
        $lock=@fopen($path,'c');if(!$lock)return;
        if(flock($lock,LOCK_EX|LOCK_NB)&&(zfsdRead('pause-notified.json')['pause']??null)!==$pause['id']){
            $command=['/usr/local/emhttp/webGui/scripts/notify','-e','ZFS Director','-s','ZFS Director is paused','-d','Scheduled snapshots and replications are not running.','-m','Reason: '.$reason,'-i','warning','-l','/Main/ZFSDirector?section=jobs'];
            if(function_exists('runProcess'))$sent=(runProcess($command[0],array_slice($command,1))['code']??1)===0;
            else{$pipes=[];$p=@proc_open($command,[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes,null,null,['bypass_shell'=>true]);$sent=is_resource($p)&&proc_close($p)===0;}
            if($sent)zfsdWrite('pause-notified.json',json_encode(['pause'=>$pause['id']]));
        }
        fclose($lock);
    }catch(Throwable$error){zfsdLog('ZFS Director could not send its pause notification');}
}
// A scheduled run that did not start. Cron repeats every minute, so one pause logs once, then hourly.
function zfsdScheduledRefusal(string $message): void {
    $pause=zfsdPause();
    if($pause!==null){
        $logged=zfsdRead('pause-logged.json');
        if(($logged['pause']??null)===$pause['id']&&time()-($logged['time']??0)<3600){$quiet=true;}
        else zfsdWrite('pause-logged.json',json_encode(['pause'=>$pause['id'],'time'=>time()]));
        if(time()-$pause['since']>600&&($services=zfsdServices())['state']!=='starting')zfsdNotifyPaused($services['reason']??'Background services are paused for maintenance.');
    }
    if(!empty($quiet))return;
    error_log($message);zfsdLog($message);
}
// The page's retry: the same completion as the array-start event, in its own session so that a
// closed or restarted web request cannot cut it short. Nothing from the request reaches it.
function zfsdResumeServices(int $seconds=10): array {
    $answer=static fn(bool $ok,string $text)=>['succeeded'=>$ok?['services'=>$text]:[],'failed'=>$ok?[]:['services'=>$text]];
    if(!zfsdServices()['paused'])return $answer(true,'Background services are running');
    if(!is_file(zfsdRuntime().'/install-pending.json'))return $answer(false,'Services were stopped for maintenance, for example an update or removal. There is no unfinished start to resume.');
    $pipes=[];
    $process=@proc_open(['/usr/bin/setsid','--fork','--wait','--','/usr/bin/php',dirname(__DIR__).'/scripts/zfsm-install-complete.php','resume'],[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes,null,null,['bypass_shell'=>true]);
    if(!is_resource($process))return $answer(false,'Unable to start the background services');
    $deadline=microtime(true)+$seconds;
    while(($running=proc_get_status($process)['running'])&&microtime(true)<$deadline)usleep(200000);
    if($running)return $answer(true,'Background services are still starting');
    proc_close($process);$services=zfsdServices();
    return $services['paused']?$answer(false,$services['reason']??'The services did not start. The system log has the details.'):$answer(true,'Background services are running');
}
