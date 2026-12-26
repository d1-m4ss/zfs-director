<?php
/* Branding renamed to ZFS Director on 2026-10-16; GPL-2.0-or-later. */
/** Authenticated, read-only snapshot access and signed restore previews. */
// Larger selections are not prepared as a temporary ZIP on the dataset; they are streamed.
const ZFSM_ARCHIVE_LIMIT=536870912;
// A helper that sends nothing for this long is stuck. A whole transfer has no limit.
const ZFSM_STREAM_IDLE=120;
function zfsmExplorerPath($path) {
    if (!is_string($path) || strlen($path)>4096 || str_contains($path,"\0") || str_starts_with($path,'/') || !preg_match('//u',$path)) throw new InvalidArgumentException('Invalid relative path');
    if ($path==='') return $path;
    $parts=explode('/',$path);
    if (count($parts)>128) throw new InvalidArgumentException('Path is too deep');
    foreach ($parts as $part) if (in_array($part,['','.','..','.zfs'],true) || preg_match('/^\.zfsm-(restore|archive)-/',$part)) throw new InvalidArgumentException('Invalid relative path');
    return $path;
}
function zfsmExplorerFlag($value) {
    if (in_array($value,[true,1,'1'],true)) return true;
    if (in_array($value,[false,0,'0'],true)) return false;
    throw new InvalidArgumentException('Invalid file visibility choice');
}
function zfsmExplorerGuid($name) {
    $r=runProcess('zfs',['get','-H','-p','-o','value','guid',$name]);
    if ($r['code']!==0 || !preg_match('/^[1-9][0-9]*$/D',$r['output'])) throw new RuntimeException('Snapshot or dataset is no longer available');
    return $r['output'];
}
// One cheap zfs call: refuses a snapshot recreated under the same name since the request was checked.
function zfsmExplorerSameSnapshot($snapshot,$guid) {
    if(zfsmExplorerGuid($snapshot)!==$guid)throw new RuntimeException('Snapshot was replaced; reopen it before accessing files');
}
function zfsmExplorerContext($snapshot,$expected_guid='') {
    if (!zfsmValidSnapshotName($snapshot)) throw new InvalidArgumentException('Invalid snapshot');
    [$dataset,$short]=explode('@',$snapshot,2);
    $guid=zfsmExplorerGuid($snapshot);
    if($expected_guid!==''&&(!is_string($expected_guid)||!hash_equals($guid,$expected_guid)))throw new RuntimeException('Snapshot was replaced; reopen it before accessing files');
    $r=runProcess('zfs',['get','-H','-p','-o','property,value','type,mountpoint,mounted,guid,readonly',$dataset]);
    if ($r['code']!==0) throw new RuntimeException('Unable to read dataset properties');
    $props=[]; foreach(explode("\n",$r['output']) as $line) { $parts=explode("\t",$line,2); if(count($parts)===2)$props[$parts[0]]=$parts[1]; }
    if (($props['type']??'')!=='filesystem' || ($props['mounted']??'')!=='yes') throw new RuntimeException('File browsing requires a mounted, unlocked filesystem dataset');
    $mount=$props['mountpoint']??'';
    if (!str_starts_with($mount,'/') || $mount==='/' || zfsmPathHasSymlink($mount) || !zfsmLiveZfsMount($mount,$dataset,zfsmMountInfo())) throw new RuntimeException('Dataset mount identity could not be verified');
    if (!preg_match('/^[1-9][0-9]*$/D',$props['guid']??'')) throw new RuntimeException('Dataset identity is unavailable');
    $root=rtrim($mount,'/').'/.zfs/snapshot/'.$short;
    // Accessing this directory uses ZFS's read-only snapshot mount; no clone,
    // snapdir setting change or writable mount is made.
    if (!is_dir($root) || zfsmPathHasSymlink($root)) throw new RuntimeException('Snapshot files are unavailable; check that the dataset is unlocked and mounted');
    $directory=@opendir($root);if(!$directory)throw new RuntimeException('Snapshot directory could not be opened');closedir($directory);clearstatcache(true,$root);
    $context=['snapshot'=>$snapshot,'snapshot_guid'=>$guid,'dataset'=>$dataset,'dataset_guid'=>$props['guid'],'source'=>$root,'source_identity'=>zfsmDirectoryIdentity($root),'destination'=>$mount,'destination_identity'=>zfsmDirectoryIdentity($mount),'readonly'=>$props['readonly']??'on'];
    if (zfsmExplorerGuid($snapshot)!==$guid || zfsmExplorerGuid($dataset)!==$props['guid']) throw new RuntimeException('Snapshot identity changed; reopen the snapshot');
    return $context;
}
/** Safe link policy: relative only, stays inside the snapshot root, no reserved metadata paths. */
function zfsmValidateLinkTargetPath($path,$target) {
    if (!is_string($target) || $target==='' || strlen($target)>4096 || $target[0]==='/' || !preg_match('//u',$target) || str_contains($target,"\0")) return false;
    $stack=[];
    $dir=explode('/',$path); array_pop($dir);
    foreach ($dir as $part) { if ($part===''||$part==='.') continue; if ($part==='..') { if (!$stack) return false; array_pop($stack); } else $stack[]=$part; }
    foreach (explode('/',$target) as $part) {
        if ($part===''||$part==='.') continue;
        if ($part==='..') { if (!$stack) return false; array_pop($stack); continue; }
        if ($part==='.zfs' || preg_match('/^\.zfsm-(restore|archive)-/',$part)) return false;
        $stack[]=$part;
    }
    return true;
}
function zfsmValidateRestorePlan($plan) {
    if (!is_array($plan) || !is_array($plan['selection']??null) || !$plan['selection'] || count($plan['selection'])>1000
        || !is_string($plan['target']??null) || !in_array($plan['mode']??null,['new','overwrite'],true)
        || !is_array($plan['entries']??null) || !is_array($plan['links']??null) || !is_array($plan['conflicts']??null)
        || !is_int($plan['bytes']??null) || $plan['bytes']<0 || !is_int($plan['files']??null) || $plan['files']<0)
        throw new RuntimeException('Invalid restore plan response');
    foreach ($plan['selection'] as $path) { if (!is_string($path)) throw new RuntimeException('Invalid restore plan response'); if (zfsmExplorerPath($path)==='') throw new RuntimeException('Invalid restore plan response'); }
    zfsmExplorerPath($plan['target']);
    $links=[];
    foreach ($plan['links'] as $link) {
        if (!is_array($link) || !is_string($link['path']??null) || !is_string($link['target']??null)) throw new RuntimeException('Invalid restore plan response');
        $path=zfsmExplorerPath($link['path']);
        if ($path==='' || !zfsmValidateLinkTargetPath($path,$link['target']) || isset($links[$path])) throw new RuntimeException('Invalid symbolic link target in restore plan');
        $links[$path]=$link['target'];
    }
    $seen=[]; $symlink_entries=0;
    foreach ($plan['entries'] as $entry) {
        if (!is_array($entry) || !is_string($entry['path']??null) || !in_array($entry['type']??null,['file','directory','symlink'],true)) throw new RuntimeException('Invalid restore plan response');
        $path=zfsmExplorerPath($entry['path']);
        if ($path==='' || isset($seen[$path])) throw new RuntimeException('Invalid restore plan response');
        $seen[$path]=true;
        if ($entry['type']==='symlink') {
            $symlink_entries++;
            if (!is_string($entry['link_target']??null) || !zfsmValidateLinkTargetPath($path,$entry['link_target']) || ($links[$path]??null)!==$entry['link_target']) throw new RuntimeException('Invalid symbolic link entry in restore plan');
        } elseif (array_key_exists('link_target',$entry)) throw new RuntimeException('Invalid restore plan response');
    }
    if ($symlink_entries!==count($links)) throw new RuntimeException('Invalid symbolic link list in restore plan');
    foreach ($plan['conflicts'] as $path) { if (!is_string($path)) throw new RuntimeException('Invalid restore plan response'); zfsmExplorerPath($path); }
    return $plan;
}
function zfsmExplorerHelper() { return dirname(__DIR__).'/scripts/zfsm-files.pl'; }
function zfsmExplorerError($text,$fallback='File operation failed') {
    $lines=preg_split('/\r?\n/',trim($text));
    foreach(array_reverse($lines) as $line) { $j=json_decode($line,true); if (is_array($j)&&is_string($j['error']??null)) return zfsmExplorerShortText($j['error'],1500); }
    return $fallback;
}
// Byte truncation with UTF-8 repair happens in the JSON response encoder.
function zfsmExplorerShortText($text,$limit) { return function_exists('mb_substr')?mb_substr($text,0,$limit,'UTF-8'):substr($text,0,$limit); }
function zfsmExplorerOpen($args) {
    $input=json_encode($args,JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
    $pipes=[];
    $p=@proc_open(['/usr/bin/perl',zfsmExplorerHelper()],[0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes,null,null,['bypass_shell'=>true]);
    if (!is_resource($p)) throw new RuntimeException('Unable to start Snapshot Explorer');
    try {
        $prefetched=zfsmProcessInput($p,$pipes,$input,microtime(true)+120);
        fclose($pipes[0]);unset($pipes[0]);
        stream_set_blocking($pipes[1],true);stream_set_blocking($pipes[2],true);
        return [$p,$pipes,$prefetched];
    } catch(Throwable $error) {
        zfsmAbortProcess($p,$pipes);
        // The File Manager offers "Try again" for a timeout, so keep that reason.
        throw new RuntimeException($error->getMessage()==='Process input timed out'?'File request timed out':'Unable to send file request');
    }
}

function zfsmExplorerCall($args) {
    [$p,$pipes,$prefetched]=zfsmExplorerOpen($args); $out=$prefetched[1];$err=$prefetched[2];$deadline=microtime(true)+120;$exit=null;
    stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);
    try {
        do {
            $out.=stream_get_contents($pipes[1]);$err.=stream_get_contents($pipes[2]);
            if(strlen($out)>64*1024*1024 || strlen($err)>65536)throw new RuntimeException('File request exceeds the supported size; select a smaller folder');
            if(microtime(true)>$deadline)throw new RuntimeException('File request timed out; select a smaller folder');
            $status=proc_get_status($p); if(!$status['running']){$exit=$status['exitcode'];$out.=stream_get_contents($pipes[1]);$err.=stream_get_contents($pipes[2]);break;} usleep(10000);
        }while(true);
        if($exit!==0)throw new RuntimeException(zfsmExplorerError($err));
        $answer=json_decode($out,true,160,JSON_THROW_ON_ERROR); if(!is_array($answer))throw new RuntimeException('Invalid file response');return $answer;
    } finally {if($exit===null)zfsmAbortProcess($p,$pipes);else{fclose($pipes[1]);fclose($pipes[2]);proc_close($p);}}
}
function zfsmExplorerList($snapshot,$path,$filter,$sort,$direction,$offset,$hidden,$expected_guid='',$kind='all') {
    if(!in_array($kind,['all','file','directory'],true))throw new InvalidArgumentException('Invalid file type filter');
    if(!is_string($filter)||strlen($filter)>255||!in_array($sort,['name','size','mtime'],true)||!in_array($direction,['asc','desc'],true)||!preg_match('/^[0-9]{1,6}$/D',(string)$offset))throw new InvalidArgumentException('Invalid browsing options');
    $ctx=zfsmExplorerContext($snapshot,$expected_guid);$path=zfsmExplorerPath($path);
    $answer=zfsmExplorerCall($ctx+['op'=>'list','path'=>$path,'filter'=>$filter,'sort'=>$sort,'direction'=>$direction,'offset'=>(int)$offset,'hidden'=>zfsmExplorerFlag($hidden),'kind'=>$kind]);
    return $answer+['snapshot'=>$snapshot,'snapshot_guid'=>$ctx['snapshot_guid'],'path'=>$path,'read_only'=>true,'restore_available'=>$ctx['readonly']==='off'];
}
function zfsmExplorerDownload($snapshot,$path,$expected_guid) {
    if($expected_guid==='')throw new InvalidArgumentException('Reopen the snapshot before downloading');
    $ctx=zfsmExplorerContext($snapshot,$expected_guid);$path=zfsmExplorerPath($path);
    zfsmStreamDownload($ctx+['op'=>'download','path'=>$path],basename($path),'application/octet-stream');
}
// PHP silently drops fields beyond max_input_vars, which would give a partial ZIP.
function zfsmSelectionCount($selection,$count) {
    if($count===null)return;
    if((!is_int($count)&&!is_string($count))||!preg_match('/^[0-9]{1,7}$/D',(string)$count)||!is_array($selection)||(int)$count!==count($selection))throw new InvalidArgumentException('The selection did not arrive completely; select fewer items and try again');
}
function zfsmArchiveSelection($selection,$count) {
    zfsmSelectionCount($selection,$count);
    if(!is_array($selection)||!$selection||count($selection)>1000)throw new InvalidArgumentException('Select between 1 and 1000 files or folders');
    foreach($selection as$path){zfsmExplorerPath($path);if($path==='')throw new InvalidArgumentException('Select files or folders inside the snapshot');}
    return array_values($selection);
}
function zfsmArchiveEstimate($snapshot,$selection,$guid,$count=null) {
    if($guid==='')throw new InvalidArgumentException('Reopen the snapshot before downloading');
    $ctx=zfsmExplorerContext($snapshot,$guid);
    $answer=zfsmExplorerCall($ctx+['op'=>'archive-estimate','selection'=>zfsmArchiveSelection($selection,$count)]);
    zfsmExplorerSameSnapshot($snapshot,$ctx['snapshot_guid']);
    $numbers=[];
    foreach(['bytes','files','directories','symlinks','entries']as$key){if(!is_int($answer[$key]??null)||$answer[$key]<0)throw new RuntimeException('Invalid file response');$numbers[$key]=$answer[$key];}
    $reason=$ctx['readonly']!=='off'?'readonly':($numbers['bytes']>ZFSM_ARCHIVE_LIMIT?'size':null);
    return $numbers+['limit'=>ZFSM_ARCHIVE_LIMIT,'delivery'=>$reason===null?'archive':'stream','reason'=>$reason];
}
function zfsmArchiveFileName($dataset,$short) {
    $parts=explode('/',$dataset);
    $name=preg_replace('#[\x00-\x1F\x7F\\\\/:*?"<>|]#','_',end($parts).'-'.$short);
    return zfsmExplorerShortText(ltrim($name,'. '),200).'.zip';
}
function zfsmArchiveStream($snapshot,$selection,$guid,$count=null) {
    if($guid==='')throw new InvalidArgumentException('Reopen the snapshot before downloading');
    $ctx=zfsmExplorerContext($snapshot,$guid);
    $request=$ctx+['op'=>'archive-stream','selection'=>zfsmArchiveSelection($selection,$count)];
    zfsmStreamDownload($request,zfsmArchiveFileName($ctx['dataset'],explode('@',$snapshot,2)[1]),'application/zip');
}
// Next bytes of the helper's stdout, '' once it has closed both pipes. stderr is drained so it cannot block the helper.
function zfsmStreamRead($pipes,&$errors,$length,$deadline=null) {
    // Counted from this call: time spent sending to a slow browser is not the helper's silence.
    $deadline??=microtime(true)+ZFSM_STREAM_IDLE;
    stream_set_blocking($pipes[1],false);stream_set_blocking($pipes[2],false);
    while(true){
        $read=array_values(array_filter([$pipes[1],$pipes[2]],fn($pipe)=>!feof($pipe)));
        if(!$read)return '';
        if(microtime(true)>=$deadline)throw new RuntimeException('Reading the snapshot timed out');
        $write=$except=null;
        if(@stream_select($read,$write,$except,0,200000)===false)throw new RuntimeException('Unable to communicate with process');
        if(in_array($pipes[2],$read,true))$errors=substr($errors.fread($pipes[2],65536),-65536);
        if(!in_array($pipes[1],$read,true))continue;
        $bytes=fread($pipes[1],$length);
        if($bytes===false)throw new RuntimeException('Unable to read process output');
        if($bytes!=='')return $bytes;
    }
}
function zfsmStreamDownload($request,$filename,$type) {
    set_time_limit(0); // Large transfers outlast max_execution_time.
    $p=null;$pipes=[];$headers_started=false;$previous_abort=ignore_user_abort(true);
    try {
        [$p,$pipes,$prefetched]=zfsmExplorerOpen($request);
        $buffer=$prefetched[1];$errors=$prefetched[2];$deadline=microtime(true)+ZFSM_STREAM_IDLE;
        while(!str_contains($buffer,"\n") && strlen($buffer)<4096){$part=zfsmStreamRead($pipes,$errors,4096-strlen($buffer),$deadline);if($part==='')break;$buffer.=$part;}
        $at=strpos($buffer,"\n");
        // The helper refused before the first byte: report its reason.
        if($at===false&&strlen($buffer)<4096)throw new RuntimeException(zfsmExplorerError($errors,'Invalid download response'));
        if($at===false||$at>=4096)throw new RuntimeException('Invalid download response');$head=substr($buffer,0,$at);$buffer=substr($buffer,$at+1);$ready=json_decode($head,true);
        if(!is_array($ready)||($ready['ready']??false)!==true||!is_int($ready['size']??null)||$ready['size']<0)throw new RuntimeException('File cannot be downloaded; refresh the snapshot and try again');
        // The helper now holds the snapshot root open, which pins the snapshot. A prepared ZIP does not read it.
        if(in_array($request['op']??'',['download','archive-stream'],true))zfsmExplorerSameSnapshot($request['snapshot'],$request['snapshot_guid']);
        zfsmRequestJobStage('transferring');zfsmRequestJobProgress(0,$ready['size']);
        // Headers wait for the first file bytes, so a helper that stops here still gets a normal error.
        if($buffer===''&&$ready['size']>0){$buffer=zfsmStreamRead($pipes,$errors,min(1048576,$ready['size']));if($buffer==='')throw new RuntimeException(zfsmExplorerError($errors,'Invalid download response'));}
        while(ob_get_level())ob_end_clean();
        header('Content-Type: '.$type);header('X-Content-Type-Options: nosniff');header('Cache-Control: no-store');header('Content-Length: '.$ready['size']);
        header('X-Accel-Buffering: no'); // Otherwise nginx spools gigabytes into a temporary file.
        header("Content-Disposition: attachment; filename=\"snapshot-download".($type==='application/zip'?'.zip':'')."\"; filename*=UTF-8''".rawurlencode($filename));
        $headers_started=true;$left=$ready['size'];
        if($buffer!==''){$bytes=substr($buffer,0,$left);echo $bytes;$left-=strlen($bytes);flush();zfsmRequestJobProgress($ready['size']-$left,$ready['size']);}
        while($left>0&&!connection_aborted()){$bytes=zfsmStreamRead($pipes,$errors,min(1048576,$left));if($bytes==='')break;echo $bytes;$left-=strlen($bytes);flush();zfsmRequestJobProgress($ready['size']-$left,$ready['size']);}
        $aborted=connection_aborted();$complete=$left===0&&!$aborted;
        zfsmRequestJobFinish($complete?'completed':($aborted?'cancelled':'failed'),$complete?'Server transfer finished. Check browser Downloads to confirm the file was saved.':($aborted?'The browser disconnected; the server transfer was interrupted.':'The file stream ended before all bytes were sent. Request a fresh download.'),$complete?'completed':'interrupted',['confirmation'=>'server_stream_only']);
        if(!$complete)error_log('ZFS Director: snapshot download was interrupted');
    } catch(Throwable$error) {
        if(!$headers_started)throw $error;
        // Never append a JSON error to an attachment body already in flight.
        try{zfsmRequestJobFinish('failed','Server transfer failed. Inspect Jobs and request a fresh download.','interrupted',['confirmation'=>'server_stream_only']);}catch(Throwable$journal_error){error_log('ZFS Director: interrupted download journal requires inspection');}
        error_log('ZFS Director: snapshot download was interrupted');
    } finally {if(is_resource($p))zfsmAbortProcess($p,$pipes);ignore_user_abort($previous_abort);}
}
function zfsmRestoreSignature($document,$secret) {
    if(!is_string($secret)||$secret==='')throw new RuntimeException('Preview signing key unavailable');
    return hash_hmac('sha256',json_encode($document,JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR),$secret);
}
function zfsmRestorePreviewFile($id) { return zfsmJobDirectory($GLOBALS['plugin_runtime'].'/restore-previews').'/'.zfsmJobId($id).'.json'; }
function zfsmPreviewRestore($snapshot,$selection,$target,$mode,$secret,$expected_guid='',$count=null) {
    zfsmSelectionCount($selection,$count);
    $ctx=zfsmExplorerContext($snapshot,$expected_guid); if($ctx['readonly']!=='off')throw new RuntimeException('The current dataset is read-only');
    if(!is_array($selection)||!$selection||count($selection)>1000)throw new InvalidArgumentException('Select between 1 and 1000 files or folders');
    foreach($selection as $path)zfsmExplorerPath($path);
    zfsmExplorerPath($target);if(!in_array($mode,['new','overwrite'],true))throw new InvalidArgumentException('Invalid restore mode');
    $plan=zfsmExplorerCall($ctx+['op'=>'plan','selection'=>array_values($selection),'target'=>$target,'mode'=>$mode]);
    zfsmValidateRestorePlan($plan);
    if(count($plan['conflicts'])>1000)throw new RuntimeException('More than 1000 conflicts; restore smaller batches so every replacement can be reviewed');
    $id=gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
    $document=['id'=>$id,'expires'=>time()+600,'context'=>$ctx,'plan'=>$plan];zfsmJobAtomicWrite(zfsmRestorePreviewFile($id),$document);
    // Expired previews are private temporary metadata, never snapshot files.
    foreach(glob(dirname(zfsmRestorePreviewFile($id)).'/*.json')?:[] as $file)if(!is_link($file)&&filemtime($file)<time()-3600)@unlink($file);
    return ['id'=>$id,'token'=>zfsmRestoreSignature($document,$secret),'expires'=>$document['expires'],'files'=>$plan['files'],'bytes'=>$plan['bytes'],'entries'=>count($plan['entries']),'links'=>$plan['links'],'symlinks'=>count($plan['links']),'conflicts'=>$plan['conflicts'],'target'=>$ctx['destination'].($target===''?'':'/'.$target),'mode'=>$mode,'selection'=>$plan['selection']];
}
