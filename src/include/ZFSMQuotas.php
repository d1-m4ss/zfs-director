<?php
function zfsmQuotaInput($input) {
    $kinds=['user'=>'userquota','group'=>'groupquota','userobj'=>'userobjquota','groupobj'=>'groupobjquota'];
    $kind=$input['kind']??'';$id=$input['id']??'';$value=$input['value']??'';
    if(!is_string($kind)||!isset($kinds[$kind])||!is_string($id)||!preg_match('/^(?:0|[1-9][0-9]{0,9})$/D',$id)||zfsmRollbackDecimalCompare($id,'4294967294')>0)throw new InvalidArgumentException('Choose a quota type and a numeric POSIX UID/GID.');
    if($value==='none')$value='0';
    if(!is_string($value)||!preg_match('/^(?:0|[1-9][0-9]{0,18})$/D',$value)||zfsmRollbackDecimalCompare($value,'9223372036854775807')>0)throw new InvalidArgumentException('Quota must be an exact nonnegative byte/object count; use 0 for unlimited. User/group quotas are not inherited.');
    return ['property'=>$kinds[$kind].'@'.$id,'value'=>$value];
}
function zfsmQuotaParse($text,$objects) {
    $rows=[];foreach(preg_split('/\r\n|\r|\n/',rtrim($text,"\r\n"),-1,PREG_SPLIT_NO_EMPTY)?:[] as $line){
        $p=explode("\t",$line);if(count($p)!==($objects?6:4)||!in_array($p[0],['POSIX User','POSIX Group'],true)||!ctype_digit($p[1]))return null;
        foreach(array_slice($p,2) as $v)if(!ctype_digit($v)&&$v!=='none'&&$v!=='-')return null;
        $rows[]=['type'=>$p[0],'id'=>$p[1],'used'=>$p[2],'quota'=>$p[3]==='none'?'0':$p[3],'objects_used'=>$objects?$p[4]:null,'objects_quota'=>$objects?($p[5]==='none'?'0':$p[5]):null];if(count($rows)>4096)return null;
    }return $rows;
}
function zfsmQuotaOverview($name,$config=[]) {
    $identity=zfsmReadIdentity($name);if($identity['type']!=='filesystem')return ['status'=>'unavailable','reason'=>'User/group and object quotas apply to filesystems, not zvols.','rows'=>[]];
    $rows=[];$capabilities=[];
    foreach(['user'=>'userspace','group'=>'groupspace'] as $kind=>$cmd){
        $objects=true;$r=runProcess('zfs',[$cmd,'-Hnp','-o','type,name,used,quota,objused,objquota','-t','posix'.$kind,$name]);
        if(($r['code']??1)!==0){$objects=false;$r=runProcess('zfs',[$cmd,'-Hnp','-o','type,name,used,quota','-t','posix'.$kind,$name]);}
        $parsed=$r['code']===0?zfsmQuotaParse($r['output'],$objects):null;$capabilities[$kind]=$parsed!==null;$capabilities[$kind.'obj']=$parsed!==null&&$objects;
        if($parsed===null)return ['status'=>'unknown','reason'=>'Native quota inventory is unavailable or unsupported.','rows'=>[],'capabilities'=>$capabilities];
        $rows=array_merge($rows,$parsed);
    }
    zfsmRequireIdentity($name,$identity['guid']);
    return ['status'=>'known','guid'=>$identity['guid'],'rows'=>$rows,'alerts'=>zfsmQuotaUsageAlerts($rows,$config),'capabilities'=>$capabilities,'inheritance'=>'User/group quotas are local to this filesystem and are not inherited. Dataset quota/refquota and reservations remain in Properties.','scope'=>'Numeric POSIX identities; SMB SID quotas require native administration.'];
}
function zfsmQuotaUsageAlerts($rows,$config) {
    $alerts=[];foreach($rows as $row)foreach([['used','quota','bytes'],['objects_used','objects_quota','objects']] as [$used,$limit,$unit]){
        if(!ctype_digit((string)($row[$used]??''))||!ctype_digit((string)($row[$limit]??''))||(float)$row[$limit]<=0)continue;$percent=(float)$row[$used]/(float)$row[$limit]*100;
        if($percent>=(int)($config['space_warning_percent']??80))$alerts[]=['severity'=>$percent>=(int)($config['space_critical_percent']??90)?'error':'warning','reason'=>$row['type'].' '.$row['id'].' uses '.round($percent,1).'% of its '.$unit.' quota.'];
    }return $alerts;
}
function zfsmSpaceLimitBytes($value) {
    if($value==='none')return '0';
    try { return zfsmExactZfsBytes($value); }
    catch(InvalidArgumentException $error){ throw new InvalidArgumentException('Use whole bytes or an integer K/M/G/T/P/E size. These limits are not inherited; use 0/none to clear the native limit.'); }
}
function zfsmSpacePropertyScope($name,$property,$value) {
    $identity=zfsmReadIdentity($name);
    if(!in_array($identity['type'],['filesystem','volume'],true)||!in_array($property,['quota','refquota','reservation','refreservation'],true)||($identity['type']==='volume'&&in_array($property,['quota','refquota'],true)))throw new InvalidArgumentException('This space property is not supported for this object type.');
    $bytes=zfsmSpaceLimitBytes($value);$r=runProcess('zfs',['get','-H','-p','-o','value,source',$property,$name]);$parts=explode("\t",trim($r['output']??''));if($r['code']!==0||count($parts)!==2||(!ctype_digit($parts[0])&&$parts[0]!=='none'))throw new RuntimeException('Native space limit cannot be inspected.');
    return ['kind'=>'space_property','name'=>$name,'guid'=>$identity['guid'],'property'=>$property,'requested'=>$value,'expected'=>$bytes,'previous'=>$parts[0]==='none'?'0':$parts[0],'source'=>$parts[1],'can_proceed'=>true];
}
function zfsmCommitSpaceProperty($request,$secret) {
    $name=$request['zdataset']??'';$property=$request['property']??'';$value=$request['value']??'';$scope=zfsmSpacePropertyScope($name,$property,$value);zfsmOperationConsume($request,$secret,$scope);
    $r=runProcess('zfs',['set',$property.'='.($scope['expected']==='0'?'none':$scope['expected']),$name]);if($r['code']!==0)return commandAnswer($property,$r);
    try{$after=zfsmSpacePropertyScope($name,$property,$value);if($after['guid']!==$scope['guid']||$after['previous']!==$scope['expected'])throw new RuntimeException('Effective limit differs');return ['succeeded'=>[$property=>'Effective native limit readback verified'],'failed'=>[]];}
    catch(Throwable $error){return zfsmFailure($property,'Space limit command completed but effective limit readback was not confirmed. Inspect before retrying.');}
}
function zfsmVolumeGeometry($name) {
    $identity=zfsmReadIdentity($name);if($identity['type']!=='volume')throw new InvalidArgumentException('Volume size applies only to ZFS volumes.');
    $r=runProcess('zfs',['get','-H','-p','-o','property,value,source','volsize,volblocksize',$name]);if(($r['code']??1)!==0)throw new RuntimeException('Native volume size cannot be inspected.');
    $state=[];foreach(preg_split('/\r\n|\r|\n/',rtrim($r['output']??'',"\r\n"),-1,PREG_SPLIT_NO_EMPTY)?:[]as$line){
        $p=explode("\t",$line);if(count($p)!==3||!in_array($p[0],['volsize','volblocksize'],true)||isset($state[$p[0]])||!ctype_digit($p[1])||$p[1]==='0'||$p[2]==='')throw new RuntimeException('Native volume size inventory is malformed.');
        $state[$p[0]]=['value'=>$p[1],'source'=>$p[2]];
    }
    if(!isset($state['volsize'],$state['volblocksize']))throw new RuntimeException('Native volume size inventory is incomplete.');
    return ['identity'=>$identity,'volsize'=>$state['volsize']['value'],'volsize_source'=>$state['volsize']['source'],'volblocksize'=>$state['volblocksize']['value']];
}
function zfsmVolumeSizeScope($name,$value,$io=null) {
    if(!is_string($name)||!zfsmValidDatasetName($name))throw new InvalidArgumentException('Invalid volume name.');
    $requested=zfsmVolumeSizeBytes($value);$geometry=zfsmVolumeGeometry($name);$identity=$geometry['identity'];
    $current=$geometry['volsize'];$blocksize=$geometry['volblocksize'];
    if($requested===$current)throw new InvalidArgumentException('New volume size matches the current size.');
    $block=(int)$blocksize;if($block<512||$block>16777216||($block&($block-1))!==0||zfsmDecimalModulo($requested,$block)!==0)throw new InvalidArgumentException('Volume size must be a multiple of the volume block size ('.$blocksize.' bytes).');
    $shrinking=zfsmRollbackDecimalCompare($requested,$current)<0;
    $io=$io??zfsmUsageIO();$usage=zfsmReadDatasetUsage(['name'=>$name,'type'=>'volume','guid'=>$identity['guid']],$io);$vm=$usage['vm']??null;
    $blockers=[];$vmUnknown=!(is_array($vm)&&($vm['status']??'')==='known');
    if(is_array($vm)&&is_array($vm['entries']??null)){
        foreach($vm['entries'] as $entry)if(is_array($entry))$blockers[]='VM disk uses this volume: '.((is_string($entry['name']??null)&&$entry['name']!=='')?$entry['name']:'unnamed');
    }
    $mountSource=$io['mounts']??null;$mounts=[];$mountKnown=true;
    if($mountSource==='zfsmUsageMounts'){
        $raw=@file_get_contents('/proc/self/mountinfo',false,null,0,524289);
        if(!is_string($raw)||$raw===''||strlen($raw)>524288){$mountKnown=false;}
        else{$mounts=zfsmUsageParseMounts($raw);if(!$mounts)$mountKnown=false;}
    } elseif(is_callable($mountSource)){$mounts=$mountSource();if(!is_array($mounts)){$mountKnown=false;$mounts=[];}}
    else $mountKnown=false;
    $realpath=is_callable($io['realpath']??null)?$io['realpath']:'realpath';$canonical=@$realpath('/dev/zvol/'.$name);$mountIdentityKnown=is_string($canonical)&&preg_match('~^/dev/zd[0-9]+$~D',$canonical)===1;
    $zvolPartPattern='~^/dev/zvol/'.preg_quote($name,'~').'-part[0-9]+$~D';
    $canonicalPartPattern=$mountIdentityKnown?'~^'.preg_quote($canonical,'~').'p[0-9]+$~D':null;
    $matchesDevice=static function(string $source) use ($name,$canonical,$mountIdentityKnown,$zvolPartPattern,$canonicalPartPattern,$realpath): bool {
        if($source==='/dev/zvol/'.$name||preg_match($zvolPartPattern,$source)===1)return true;
        if(!$mountIdentityKnown)return false;
        if($source===$canonical||preg_match($canonicalPartPattern,$source)===1)return true;
        if(str_starts_with($source,'/dev/')){
            $resolved=@$realpath($source);
            if(is_string($resolved)&&($resolved===$canonical||preg_match($canonicalPartPattern,$resolved)===1))return true;
        }
        return false;
    };
    foreach($mounts as$mount){
        if(!is_array($mount))continue;$source=$mount['source']??null;if(!is_string($source)||$source==='')continue;
        if($matchesDevice($source))$blockers[]='Mounted block device: '.$source.' at '.(string)($mount['path']??'unknown');
    }
    if($mountIdentityKnown){
        $zdBase=basename($canonical);
        $holders=null;
        if(is_callable($io['holders']??null)){$holders=$io['holders']($zdBase);}
        elseif(is_dir('/sys/block/'.$zdBase.'/holders')){
            $holders=[];
            foreach(array_merge(['/sys/block/'.$zdBase.'/holders'],glob('/sys/block/'.$zdBase.'/'.$zdBase.'p*/holders')?:[]) as $hdir){
                if(!is_dir($hdir)||is_link($hdir))continue;
                $items=@scandir($hdir);if(!is_array($items)){$mountKnown=false;continue;}
                foreach($items as $item)if($item!=='.'&&$item!=='..')$holders[]=$item;
            }
        }
        if(is_array($holders)){foreach($holders as $holder)if(is_string($holder)&&$holder!=='')$blockers[]='Block device holder uses this volume: '.$holder;}
        elseif($holders!==null)$mountKnown=false;
        $swaps=null;
        if(is_callable($io['swaps']??null)){$swaps=$io['swaps']();}
        elseif(is_file('/proc/swaps')&&!is_link('/proc/swaps')){
            $rawSwaps=@file_get_contents('/proc/swaps',false,null,0,65537);
            if(!is_string($rawSwaps)||strlen($rawSwaps)>65536)$mountKnown=false;
            else{
                $swaps=[];
                foreach(array_slice(preg_split('/\r\n|\r|\n/',trim($rawSwaps),-1,PREG_SPLIT_NO_EMPTY)?:[],1) as $line){
                    $cols=preg_split('/\s+/',trim($line));if(is_string($cols[0]??null)&&$cols[0]!=='')$swaps[]=$cols[0];
                }
            }
        }
        if(is_array($swaps)){foreach($swaps as $swapDev)if(is_string($swapDev)&&$matchesDevice($swapDev))$blockers[]='Active swap uses this volume: '.$swapDev;}
        elseif($swaps!==null)$mountKnown=false;
    }
    $mountUnknown=!$mountKnown||!$mountIdentityKnown;
    $blockers=array_values(array_unique($blockers));
    if($shrinking&&$vmUnknown)$blockers[]='VM disk usage could not be verified; shrinking is blocked while libvirt/VM inspection is unavailable.';
    if($shrinking&&$mountUnknown)$blockers[]='Mounted block-device usage could not be verified; shrinking is blocked until the device identity and mount table can be inspected.';
    $blockers=array_values(array_unique($blockers));
    $warnings=[];
    if(!$blockers&&$shrinking)$warnings[]='Shrinking a volume can destroy data beyond the new size. Stop all consumers and back up first.';
    if(!$blockers&&$vmUnknown)$warnings[]='VM disk usage could not be checked; verify no running VM uses this volume before resizing.';
    if(!$blockers&&!$shrinking&&$mountUnknown)$warnings[]='Mounted block-device usage could not be verified; confirm the volume is not mounted before resizing.';
    return ['kind'=>'space_property','name'=>$name,'guid'=>$identity['guid'],'property'=>'volsize','requested'=>$value,'expected'=>$requested,'previous'=>$current,'source'=>$geometry['volsize_source'],'volblocksize'=>$blocksize,'shrinking'=>$shrinking,'blockers'=>$blockers,'warning'=>$warnings?implode(' ',$warnings):null,'can_proceed'=>!$blockers];
}
function zfsmSpacePropertyPreviewScope($name,$property,$value) {
    return $property==='volsize'?zfsmVolumeSizeScope($name,$value):zfsmSpacePropertyScope($name,$property,$value);
}
function zfsmCommitVolumeSize($request,$secret,$io=null) {
    $name=$request['zdataset']??'';$value=$request['value']??'';$scope=zfsmVolumeSizeScope($name,$value,$io);
    if(!$scope['can_proceed'])throw new RuntimeException(implode(' ',$scope['blockers']));
    if($scope['shrinking']){
        $destructive=0;try{if(function_exists('parse_plugin_cfg')&&isset($GLOBALS['plugin']))$destructive=(int)(loadConfig(parse_plugin_cfg($GLOBALS['plugin'],true))['destructive_mode']??0);}catch(Throwable $error){$destructive=0;}
        if($destructive!==1)return zfsmFailure('volsize','Destructive Mode is disabled in ZFS Director settings; shrinking a volume requires it. Enable it in Settings, then review again.');
    }
    zfsmOperationConsume($request,$secret,$scope);
    $r=runProcess('zfs',['set','volsize='.$scope['expected'],$name]);if(($r['code']??1)!==0)return commandAnswer('volsize',$r);
    try{$after=zfsmVolumeGeometry($name);if($after['identity']['guid']!==$scope['guid']||$after['volsize']!==$scope['expected']||$after['volblocksize']!==$scope['volblocksize'])throw new RuntimeException('Volume size readback differs');return ['succeeded'=>['volsize'=>'Volume size applied and readback verified'],'failed'=>[]];}
    catch(Throwable $error){return zfsmFailure('volsize','Volume size command completed, but effective size readback could not be confirmed. Inspect before retrying.');}
}
function zfsmQuotaScope($name,$input) {
    $identity=zfsmReadIdentity($name);if($identity['type']!=='filesystem')throw new InvalidArgumentException('User/group quotas are unavailable for zvols.');
    $change=zfsmQuotaInput($input);$r=runProcess('zfs',['get','-H','-p','-o','value,source',$change['property'],$name]);$parts=explode("\t",trim($r['output']??''));
    if(($r['code']??1)!==0||count($parts)!==2||(!ctype_digit($parts[0])&&$parts[0]!=='none'))throw new RuntimeException('This native quota property is unsupported or unreadable.');
    return ['kind'=>'quota','name'=>$name,'guid'=>$identity['guid'],'change'=>$change,'previous'=>$parts[0]==='none'?'0':$parts[0],'source'=>$parts[1],'can_proceed'=>true,'warning'=>'Allocation can fail when a quota is reached. This change affects one filesystem and one POSIX identity.'];
}
function zfsmCommitQuota($request,$secret) {
    $scope=zfsmQuotaScope($request['zdataset']??'',is_array($request['data']??null)?$request['data']:[]);zfsmOperationConsume($request,$secret,$scope);
    $name=$scope['name'];$change=$scope['change'];$r=runProcess('zfs',['set',$change['property'].'='.($change['value']==='0'?'none':$change['value']),$name]);if($r['code']!==0)return commandAnswer($name,$r);
    try{$after=zfsmQuotaScope($name,$request['data']);if($after['guid']!==$scope['guid']||$after['previous']!==$change['value'])throw new RuntimeException('Quota readback differs');return ['succeeded'=>[$change['property']=>'Quota applied and readback verified'],'failed'=>[]];}
    catch(Throwable $error){return zfsmFailure($name,'Quota command completed, but readback is unverified. Inspect the native quota before retrying.');}
}
