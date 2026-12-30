<?php
function zfsmSyncoidJob(array $input): array {
    $allowed=['id','name','source','source_guid','target','target_guid','mode','host','user','port','credential','recursive','exclusions','enabled','missed_alert','schedule','compression','bandwidth','resume','no_sync_snap','use_hold','bookmark'];
    if(array_diff(array_keys($input),$allowed))throw new InvalidArgumentException('Unknown replication option. Arbitrary CLI arguments are not accepted.');
    $j=['id'=>$input['id']??bin2hex(random_bytes(8)),'name'=>$input['name']??'Replication','source'=>$input['source']??'','target'=>$input['target']??'','source_guid'=>$input['source_guid']??null,'target_guid'=>$input['target_guid']??null,'mode'=>$input['mode']??'local','host'=>$input['host']??'','user'=>$input['user']??'root','port'=>(string)($input['port']??'22'),'credential'=>$input['credential']??'','schedule'=>$input['schedule']??'0 * * * *','compression'=>$input['compression']??'none','bandwidth'=>$input['bandwidth']??'','owner'=>'managed'];
    if(!is_string($j['id'])||!preg_match('/^[a-f0-9]{1,32}$/D',$j['id'])||!is_string($j['name'])||$j['name']===''||strlen($j['name'])>120||preg_match('/[\x00-\x1f]/',$j['name']))throw new InvalidArgumentException('Invalid replication identity/name.');
    foreach(['source','target']as$key)if(!zfsmValidDatasetName($j[$key])||!preg_match('/^[A-Za-z0-9_.:\/-]+$/D',$j[$key]))throw new InvalidArgumentException('Syncoid paths must be valid dataset names without whitespace or shell syntax.');
    if(!in_array($j['mode'],['local','remote'],true))throw new InvalidArgumentException('Choose local or remote destination.');
    if($j['mode']==='local'&&zfsmProtectionScopeOverlap($j['source'],$j['target']))throw new InvalidArgumentException('Source and destination scopes overlap.');
    if(!is_string($j['host'])||!is_string($j['user'])||!is_string($j['credential'])||!ctype_digit($j['port'])||(int)$j['port']<1||(int)$j['port']>65535)throw new InvalidArgumentException('Invalid SSH connection.');
    if($j['mode']==='remote'&&(!preg_match('/^(?!-)[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/D',$j['host'])||!preg_match('/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/D',$j['user'])||!preg_match('/^[A-Za-z0-9_-]{1,64}$/D',$j['credential'])))throw new InvalidArgumentException('Remote destination requires a hostname, user and existing credential reference.');
    foreach(['enabled'=>true,'missed_alert'=>true,'recursive'=>false,'resume'=>true,'no_sync_snap'=>false,'use_hold'=>false,'bookmark'=>false]as$key=>$default){$v=$input[$key]??$default;if(!in_array($v,[true,false,1,0,'1','0'],true))throw new InvalidArgumentException('Invalid replication flag '.$key);$j[$key]=in_array($v,[true,1,'1'],true);}
    if($j['bookmark']&&!$j['no_sync_snap'])throw new InvalidArgumentException('Native bookmarks require no-sync-snap.');
    if(!in_array($j['compression'],['none','lzop','gzip','lz4','zstd'],true)||!is_string($j['bandwidth'])||($j['bandwidth']!==''&&!preg_match('/^[1-9][0-9]{0,9}[kmg]?$/D',$j['bandwidth'])))throw new InvalidArgumentException('Choose a supported compression and bandwidth limit.');
    $j['exclusions']=$input['exclusions']??[];if(!is_array($j['exclusions'])||count($j['exclusions'])>200)throw new InvalidArgumentException('Invalid replication exclusions.');foreach($j['exclusions']as$e)if(!is_string($e)||!preg_match('/^[A-Za-z0-9_.:\/-]+$/D',$e)||!str_starts_with($e,$j['source'].'/'))throw new InvalidArgumentException('Replication exclusions must be descendants of the source.');
    if($j['exclusions']&&!$j['recursive'])throw new InvalidArgumentException('Exclusions require recursive replication.');zfsmProtectionCron($j['schedule']);return $j;
}
// UX-006: SSH key references for remote replication. Director stores only paths, never key
// contents, in protection/credentials.json: {"name":{"keyfile":"/path","known_hosts":"/path"}}.
function zfsmSyncoidCredentialFile(): string { return zfsmProtectionDirectory().'/credentials.json'; }
function zfsmSyncoidCredentialNameValid($name): bool { return is_string($name)&&preg_match('/^[A-Za-z0-9_-]{1,64}$/D',$name)===1; }
// A usable reference: both paths absolute without shell syntax, root-owned regular files in
// root-owned directories, and a private key without group or other access.
function zfsmSyncoidCredentialCheck($entry): array {
    foreach(['keyfile','known_hosts']as$key)if(!is_string($entry[$key]??null)||!preg_match('#^/[A-Za-z0-9_./-]+$#D',$entry[$key])||preg_match('#(^|/)\.\.?(/|$)#',$entry[$key]))throw new RuntimeException('Credential paths must be absolute trusted paths without shell syntax or whitespace.');
    if(!is_array($entry)||!zfsmProtectionTrustedFile($entry['keyfile']??null)||!zfsmProtectionTrustedFile($entry['known_hosts']??null))throw new RuntimeException('Credential reference or trusted known_hosts is unavailable.');
    if((fileperms($entry['keyfile'])&0077)!==0)throw new RuntimeException('Private SSH key permissions must exclude group and other access.');return ['keyfile'=>$entry['keyfile'],'known_hosts'=>$entry['known_hosts']];
}
function zfsmSyncoidCredentialRead(): array {
    $file=zfsmSyncoidCredentialFile();if(!file_exists($file)&&!is_link($file))return [];
    if(!zfsmProtectionTrustedFile($file)||filesize($file)>65536)throw new RuntimeException('The SSH key list is not a trusted root-owned file. Inspect '.$file.'.');
    $refs=json_decode(file_get_contents($file),true,8,JSON_THROW_ON_ERROR);
    if(!is_array($refs)||($refs!==[]&&array_is_list($refs)))throw new RuntimeException('The SSH key list is not valid JSON of named references. Inspect '.$file.'.');
    return $refs;
}
function zfsmSyncoidCredential(string $reference): array {
    $file=zfsmSyncoidCredentialFile();
    if(!zfsmProtectionTrustedFile($file)||filesize($file)>65536)throw new RuntimeException('No trusted credential registry. Configure a root-owned credential reference first.');
    $credentials=json_decode(file_get_contents($file),true,8,JSON_THROW_ON_ERROR);return zfsmSyncoidCredentialCheck($credentials[$reference]??null);
}
// Unraid keeps / and /root in RAM; only the flash drive and the array survive a reboot.
function zfsmSyncoidCredentialPersistent(string $path): bool { return str_starts_with($path,'/boot/')||str_starts_with($path,'/mnt/'); }
function zfsmSyncoidCredentialList(): array {
    $used=[];foreach(zfsmProtectionReadStore()['replications'] as $r)if(($r['credential']??'')!=='')$used[$r['credential']][]=$r['name'];
    $list=[];
    foreach(zfsmSyncoidCredentialRead() as $name=>$entry){
        if(!zfsmSyncoidCredentialNameValid($name))continue;$problem=null;
        try{zfsmSyncoidCredentialCheck($entry);if(filesize($entry['known_hosts'])===0)$problem='known_hosts is empty. Add the remote host key first.';}catch(Throwable$e){$problem=$e->getMessage();}
        $paths=array_map(fn($k)=>is_string($entry[$k]??null)?$entry[$k]:'',['keyfile'=>'keyfile','known_hosts'=>'known_hosts']);
        $list[]=['name'=>$name]+$paths+['usable'=>$problem===null,'problem'=>$problem,'used_by'=>$used[$name]??[],'persistent'=>zfsmSyncoidCredentialPersistent($paths['keyfile'])&&zfsmSyncoidCredentialPersistent($paths['known_hosts'])];
    }
    usort($list,fn($a,$b)=>strcmp($a['name'],$b['name']));return $list;
}
function zfsmSyncoidCredentialWrite(array $refs): void { ksort($refs,SORT_STRING);zfsmJobAtomicWrite(zfsmSyncoidCredentialFile(),$refs); }
function zfsmSyncoidCredentialSave(array $input): array {
    $name=$input['name']??null;if(!zfsmSyncoidCredentialNameValid($name))throw new InvalidArgumentException('Name: use 1 to 64 letters, digits, - or _.');
    $entry=zfsmSyncoidCredentialCheck(['keyfile'=>$input['keyfile']??null,'known_hosts'=>$input['known_hosts']??null]);
    if($entry['keyfile']===$entry['known_hosts'])throw new InvalidArgumentException('The private key and known_hosts must be different files.');
    if(filesize($entry['known_hosts'])===0)throw new RuntimeException('known_hosts is empty. Add the remote host key first.');
    return zfsmProtectionConfigLock(function()use($name,$entry){
        $refs=zfsmSyncoidCredentialRead();$existing=isset($refs[$name]);$refs[$name]=$entry;zfsmSyncoidCredentialWrite($refs);
        $answer=['succeeded'=>[$name=>$existing?'SSH key reference updated':'SSH key reference added'],'failed'=>[]];
        if(!zfsmSyncoidCredentialPersistent($entry['keyfile'])||!zfsmSyncoidCredentialPersistent($entry['known_hosts']))$answer['warning']='These files are in RAM on Unraid and are lost at reboot. Keep them on the flash drive under /boot.';
        return $answer;
    });
}
function zfsmSyncoidCredentialRemove(string $name): array {
    if(!zfsmSyncoidCredentialNameValid($name))throw new InvalidArgumentException('Choose a registered SSH key.');
    return zfsmProtectionConfigLock(function()use($name){
        $refs=zfsmSyncoidCredentialRead();if(!isset($refs[$name]))throw new InvalidArgumentException('SSH key reference not found.');
        foreach(zfsmProtectionReadStore()['replications'] as $r)if(($r['credential']??'')===$name)throw new RuntimeException('Used by replication "'.$r['name'].'". Choose another key in that replication first.');
        unset($refs[$name]);zfsmSyncoidCredentialWrite($refs);
        return ['succeeded'=>[$name=>'SSH key reference removed; the key files were not touched'],'failed'=>[]];
    });
}
function zfsmSyncoidSsh(array $j,array $zfsArgs): array {
    $c=zfsmSyncoidCredential($j['credential']);
    foreach($zfsArgs as$a)if(!is_string($a)||str_contains($a,"\0"))throw new InvalidArgumentException('Invalid remote ZFS argument.');
    return ['binary'=>'/usr/bin/ssh','args'=>['-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','IdentitiesOnly=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2','-o','UserKnownHostsFile='.$c['known_hosts'],'-i',$c['keyfile'],'-p',$j['port'],$j['user'].'@'.$j['host'],'zfs '.implode(' ',array_map('escapeshellarg',$zfsArgs))]];
}
function zfsmSyncoidCall(array $j,bool $remote,array $args,int $seconds=15,string $name=''): array {
    if(!$remote)return zfsmProtectionProbe('zfs',$args,$seconds,$name);
    $ssh=zfsmSyncoidSsh($j,$args);return zfsmProtectionProbe($ssh['binary'],$ssh['args'],$seconds,$name,true);
}
function zfsmSyncoidCapabilities(array $j,array $d): array {
    $receive=zfsmSyncoidCall($j,$j['mode']==='remote',['receive'],15,'destination receive capability');$send=zfsmSyncoidCall($j,false,['send'],15,'source send capability');
    $resume=preg_match('/\[-[A-Za-z]*s[A-Za-z]*\]/',$receive['output']??'')===1&&preg_match('/(?:^|\s)-t(?:\s|$)/',$send['output']??'')===1;
    return ['flags'=>$d['syncoid']['capabilities'],'resume'=>$resume,'compressions'=>$d['syncoid']['compressions']??['none']];
}
function zfsmSyncoidArgv(array $j,array $caps): array {
    $flags=$caps['flags'];foreach(['--no-rollback','--recvoptions','--sshoption','--identifier','--no-clone-handling']as$f)if(!in_array($f,$flags,true))throw new RuntimeException('Installed Syncoid lacks required safety capability '.$f);
    $args=['--no-rollback','--recvoptions=u','--identifier=zfsd-'.$j['id'],'--sshoption=BatchMode=yes','--sshoption=StrictHostKeyChecking=yes','--sshoption=ConnectTimeout=15','--sshoption=ServerAliveInterval=15','--sshoption=ServerAliveCountMax=2'];
    if($j['resume']&&!$caps['resume'])throw new RuntimeException('Resumable receive is not verified on source and receiver; inspect capabilities.');
    foreach(['recursive'=>'--recursive','no_sync_snap'=>'--no-sync-snap','use_hold'=>'--use-hold','bookmark'=>'--create-bookmark']as$key=>$flag)if($j[$key]){if(!in_array($flag,$flags,true))throw new RuntimeException('Installed Syncoid does not support '.$flag);$args[]=$flag;}
    if(!$j['resume']){if(!in_array('--no-resume',$flags,true))throw new RuntimeException('Unable to disable unverified resume support.');$args[]='--no-resume';}
    if(in_array('--no-clone-handling',$flags,true))$args[]='--no-clone-handling';
    if(!in_array('--compress',$flags,true))throw new RuntimeException('Installed Syncoid compression capability is unknown.');$args[]='--compress='.$j['compression'];
    if(!in_array($j['compression'],$caps['compressions']??['none'],true))throw new RuntimeException('Selected compression is not verified in installed Syncoid help and executables.');
    if($j['bandwidth']!==''){if(!in_array('--source-bwlimit',$flags,true))throw new RuntimeException('Bandwidth option is unsupported.');$args[]='--source-bwlimit='.$j['bandwidth'];}
    foreach($j['exclusions']as$e){if(!in_array('--exclude-datasets',$flags,true))throw new RuntimeException('Dataset exclusions are unsupported.');$args[]='--exclude-datasets=^'.preg_quote($e,'~').'(?:/|$)';}
    if($j['mode']==='remote'){$c=zfsmSyncoidCredential($j['credential']);foreach(['--sshkey','--sshport']as$f)if(!in_array($f,$flags,true))throw new RuntimeException('Required SSH credential option is unsupported.');$args[]='--sshkey='.$c['keyfile'];$args[]='--sshport='.$j['port'];$args[]='--sshoption=IdentitiesOnly=yes';$args[]='--sshoption=UserKnownHostsFile='.$c['known_hosts'];}
    $args[]=$j['source'];$args[]=$j['mode']==='remote'?$j['user'].'@'.$j['host'].':'.$j['target']:$j['target'];return $args;
}
// The recursive listing reads metadata of every snapshot, which takes far longer than usual on slow or
// busy disks with a cold cache. Only the background worker waits for that ($worker); interactive
// inspection, status rechecks and polling during a transfer keep the short budget per probe.
function zfsmSyncoidInventory(array $j,bool $target,bool $worker=false): array {
    $root=$j[$target?'target':'source'];$r=zfsmSyncoidCall($j,$target&&$j['mode']==='remote',['list','-H','-p','-r','-t','filesystem,volume,snapshot','-o','name,type,guid,creation,createtxg',$root],$worker?90:15,($target?'destination':'source').' snapshot inventory');
    if(($r['code']??1)!==0){
        // The dataset may legitimately be new, but transport/permission errors
        // must not be reinterpreted as a missing destination.
        if(preg_match('/dataset does not exist/i',$r['output']??'')){if($target)return [];throw new RuntimeException('Source dataset is missing; inspect the definition before retrying.');}
        $failure=zfsmSyncoidFailure($r['output']??'',(int)($r['code']??1));throw new RuntimeException('Unable to inspect '.($target?'destination':'source').' snapshot GUID inventory. '.$failure['reason']);
    }
    $tree=[];$snaps=[];
    foreach(preg_split('/\r?\n/',trim($r['output']),-1,PREG_SPLIT_NO_EMPTY)as$line){$v=explode("\t",$line);if(count($v)!==5||!preg_match('/^[1-9][0-9]*$/D',$v[2]))throw new RuntimeException('Malformed replication inventory.');[$name,$type,$guid,$created,$txg]=$v;$owner=explode('@',$name,2)[0];if($owner!==$root&&!str_starts_with($owner,$root.'/'))throw new RuntimeException('Replication inventory escaped dataset scope.');$rel=substr($owner,strlen($root));if($rel!==''&&!$j['recursive'])continue;$source=$j['source'].$rel;$excluded=false;foreach($j['exclusions']as$e)if($source===$e||str_starts_with($source,$e.'/'))$excluded=true;if($excluded)continue;
        if($type==='snapshot'){if(!zfsmValidSnapshotName($name)||!ctype_digit($created)||!ctype_digit($txg))throw new RuntimeException('Malformed snapshot lineage.');$snaps[$rel][$guid]=['name'=>explode('@',$name,2)[1],'creation'=>(int)$created,'txg'=>$txg];}
        elseif(in_array($type,['filesystem','volume'],true)&&zfsmValidDatasetName($name)&&!isset($tree[$rel]))$tree[$rel]=['guid'=>$guid,'snapshots'=>[],'resume'=>false];else throw new RuntimeException('Malformed dataset identity.');
    }
    if(!isset($tree['']))throw new RuntimeException('Replication root identity is missing.');foreach($snaps as$rel=>$rows){if(!isset($tree[$rel]))throw new RuntimeException('Snapshot owner is missing.');uasort($rows,fn($a,$b)=>strlen($a['txg'])<=>strlen($b['txg'])?:strcmp($a['txg'],$b['txg']));$tree[$rel]['snapshots']=$rows;}
    // Only filesystems and volumes hold a resume token; without -t every snapshot is read as well.
    if($target){$tokens=zfsmSyncoidCall($j,$j['mode']==='remote',['get','-H','-r','-t','filesystem,volume','-o','name,value','receive_resume_token',$root],$worker?45:15,'destination resume-state query');if(($tokens['code']??1)!==0)throw new RuntimeException('Unable to inspect receiver resume state.');foreach(preg_split('/\r?\n/',trim($tokens['output']),-1,PREG_SPLIT_NO_EMPTY)as$line){$v=explode("\t",$line);if(count($v)!==2)throw new RuntimeException('Malformed receiver resume state.');$rel=substr($v[0],strlen($root));if(isset($tree[$rel]))$tree[$rel]['resume']=$v[1]!=='-';}}
    return $tree;
}
function zfsmSyncoidExpected(array $source): array {
    $expected=[];foreach($source as$rel=>$row){$snaps=$row['snapshots'];$key=array_key_last($snaps);if($key!==null)$expected[$rel]=(string)$key;}return $expected;
}
function zfsmSyncoidFailure(string $output,int $exit): array {
    foreach([
        'insufficient_space'=>['/no space left|out of space|quota exceeded/i','Receiver reports insufficient space or quota. Partial data is retained; free space and inspect before retrying.'],
        'host_identity'=>['/host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED|no .*host key is known/i','SSH host identity is untrusted or changed. Inspect the trusted known_hosts entry; Director will not accept a new key automatically.'],
        'ssh_authentication'=>['/permission denied \(publickey|authentication failed|no supported authentication/i','SSH authentication failed. Inspect the configured credential reference and server authorization.'],
        'ssh_timeout'=>['/connection timed out|operation timed out|connection refused|no route to host|could not resolve hostname/i','Destination connection is unavailable or timed out. Inspect host, port and network before retrying.'],
        'destination_without_snapshots'=>['/exists but has no snapshots matching/i','A destination dataset already exists but has no snapshots, so syncoid cannot receive into it. Datasets that could be sent were processed. Remove the empty destination dataset (first check that it has no child data you need) or use a destination that does not exist yet.'],
        'destination_modified'=>['/has been modified\s+since most recent snapshot/i','The destination was changed after its last received snapshot, so ZFS cannot add the next one. Nothing on the destination was overwritten.'],
        'resume_unavailable'=>['/cannot resume|invalid resume|resume token.*(?:invalid|unsupported)/i','Resume state could not be used safely. Partial data is retained; inspect the source checkpoint and receiver token.'],
    ]as$code=>$match)if(preg_match($match[0],$output))return ['error_code'=>$code,'reason'=>$match[1]];
    // Only the line in which zfs itself names the refusal is quoted; it holds dataset names, never SSH details.
    $said=preg_match('/^cannot (?:receive|send|open|mount|unmount|resume|restore|create|hold|destroy)\b[^\r\n]{1,300}/m',$output,$line)===1?' ZFS reported: '.rtrim(preg_replace('/[^\x20-\x7e]/','?',$line[0]),'. ').'.':'';
    return ['error_code'=>'native_failure','reason'=>'Native transfer failed ('.($exit>=0?'exit '.$exit:'exit unavailable').').'.$said.' Inspect source, receiver and retained partial state before retrying.'];
}
function zfsmSyncoidVerify(array $before,array $after,int $exit): array {
    $r=['outcome'=>'unknown','exit_code'=>$exit,'verified'=>false,'checkpoints'=>[],'lag_seconds'=>null,'reason'=>'Snapshot GUID readback is unavailable.'];
    if(!is_array($before['source']??null)||!is_array($after['source']??null)||!is_array($after['target']??null))return $r;
    foreach($before['source']as$rel=>$row)if(($after['source'][$rel]['guid']??null)!==$row['guid'])return array_replace($r,['outcome'=>'recovery_required','reason'=>'Source dataset identity changed or disappeared.']);
    foreach($before['target']??[]as$rel=>$row)if(($after['target'][$rel]['guid']??null)!==$row['guid'])return array_replace($r,['outcome'=>'recovery_required','reason'=>'Destination dataset identity changed or disappeared.']);
    if($exit!==0){$partial=(bool)array_filter($after['target'],fn($row)=>!empty($row['resume']));return array_replace($r,['outcome'=>$partial?'interrupted':'failed','reason'=>$partial?'Partial receive retained; inspect resumable state.':'Syncoid process failed; inspect before retrying.']);}
    $expected=$before['expected']??[];if(count($expected)!==count($before['source']))return array_replace($r,['outcome'=>'blocked','reason'=>'No verified source checkpoint for every effective dataset.']);
    $advanced=false;$lag=0;
    foreach($expected as$rel=>$guid){$src=$after['source'][$rel]['snapshots'][$guid]??null;$target=$after['target'][$rel]['snapshots'][$guid]??null;
        if(!$src||!$target)return array_replace($r,['outcome'=>'blocked','reason'=>'Expected source checkpoint was not confirmed on destination'.($rel!==''?' child '.$rel:'').'. Exit code alone is insufficient.']);
        $advanced=$advanced||!isset($before['target'][$rel]['snapshots'][$guid]);$r['checkpoints'][$rel]=['guid'=>(string)$guid,'source_snapshot'=>$src['name'],'target_snapshot'=>$target['name'],'creation'=>$src['creation']];
        $latest=max(array_column($after['source'][$rel]['snapshots'],'creation'));$lag=max($lag,$latest-$src['creation']);
    }
    return array_replace($r,['outcome'=>$advanced?'completed':'up_to_date','verified'=>true,'lag_seconds'=>$lag,'reason'=>$advanced?'Expected snapshot GUIDs confirmed across the complete scope.':'Expected snapshot GUIDs were already present.']);
}
function zfsmSyncoidInspect(array $j,bool $worker=false): array {
    $source=zfsmSyncoidInventory($j,false,$worker);$target=zfsmSyncoidInventory($j,true,$worker);$blocked=[];$outside=[];
    if(isset($target['']['guid'])&&$target['']['guid']===$source['']['guid'])throw new RuntimeException('Source and destination have the same dataset identity.');
    // Destination-only snapshots older than the newest common one are history the source has since deleted
    // (its retention ran); syncoid sends from the newest common snapshot, so only later ones break lineage.
    // With no common snapshot at all every destination-only snapshot still blocks (different data).
    foreach($target as$rel=>$row){if(!isset($source[$rel])){$blocked[]='Foreign destination dataset '.$rel;continue;}$rows=[];$common=null;foreach($row['snapshots']as$guid=>$s){if(isset($source[$rel]['snapshots'][$guid]))$common=count($rows);$rows[]=[$guid,$s];}foreach($rows as$k=>[$guid,$s])if(!isset($source[$rel]['snapshots'][$guid])&&($common===null||$k>$common)){$blocked[]='Destination has a snapshot outside source lineage: '.$rel.'@'.$s['name'];$outside[]=['dataset'=>$j['target'].$rel,'snapshot'=>$s['name']];}}
    // syncoid cannot send the first snapshot into an existing destination dataset that has none
    // ("exists but has no snapshots matching"); it would need --force-delete, which Director never uses.
    // This is a hazard, not a blocker: other datasets of the same run still replicate.
    $hazards=[];
    foreach($target as$rel=>$row)if(isset($source[$rel])&&!$row['snapshots']&&empty($row['resume'])&&(!empty($source[$rel]['snapshots'])||empty($j['no_sync_snap'])))$hazards[]='Destination dataset '.$j['target'].$rel.' already exists but has no snapshots, so syncoid cannot receive into it and this part will fail. If it is an empty dataset you created, remove it (first check that it has no child data you need); otherwise use a destination that does not exist yet.';
    return ['source'=>$source,'target'=>$target,'expected'=>zfsmSyncoidExpected($source),'blockers'=>$blocked,'outside_lineage'=>$outside,'hazards'=>$hazards];
}
// Group destination-only snapshots by name for job reasons and alerts, matching the run dialog wording.
function zfsmSyncoidOutsideLineageReason(array $outside,string $target): string {
    $groups=[];
    foreach($outside as $entry){if(!is_array($entry))continue;$dataset=$entry['dataset']??null;$snapshot=$entry['snapshot']??null;if(!is_string($dataset)||!is_string($snapshot)||$dataset===''||$snapshot==='')continue;if(!isset($groups[$snapshot]))$groups[$snapshot]=[];if(!in_array($dataset,$groups[$snapshot],true))$groups[$snapshot][]=$dataset;}
    if(!$groups)return '';
    $count=0;$items=[];
    foreach($groups as $snapshot=>$datasets){
        $count+=count($datasets);
        $children=array_values(array_filter($datasets,fn($name)=>$name!==$target));
        $childNames=array_map(fn($name)=>$target!==''&&str_starts_with($name,$target.'/')?substr($name,strlen($target)+1):$name,$children);
        if($children&&in_array($target,$datasets,true))$place=$target.' and '.count($children).' child dataset'.(count($children)===1?'':'s').($childNames?' ('.implode(', ',$childNames).')':'');
        else $place=implode(', ',$datasets);
        $items[]=$snapshot.' — '.$place;
    }
    return 'Destination has '.($count===1?'a snapshot':'snapshots').' outside the source lineage: '.implode('; ',$items).'.';
}
// Older blocked jobs stored one raw sentence per dataset; regroup them for display and alerts.
function zfsmSyncoidLegacyLineageReason(string $reason,string $target=''): string {
    $marker='Destination has a snapshot outside source lineage: ';
    if(!str_contains($reason,$marker))return $reason;
    $parts=explode($marker,$reason);$prefix=array_shift($parts);$outside=[];$other=[];
    foreach($parts as $part){
        $part=trim($part);if($part==='')continue;
        $cut=strpos($part,'Foreign destination dataset ');
        if($cut!==false){$other[]=trim(substr($part,$cut));$part=trim(substr($part,0,$cut));}
        $at=strrpos($part,'@');if($at===false){if($part!=='')$other[]=$part;continue;}
        $rel=substr($part,0,$at);$snapshot=trim(substr($part,$at+1));if($snapshot==='')continue;
        $dataset=$rel===''?($target!==''?$target:'(root dataset)'):($target!==''?$target.(str_starts_with($rel,'/')?$rel:'/'.$rel):$rel);
        $outside[]=['dataset'=>$dataset,'snapshot'=>$snapshot];
    }
    $text=zfsmSyncoidOutsideLineageReason($outside,$target);
    if($text==='')return $reason;
    $extras=array_values(array_filter([trim($prefix),implode(' ',$other)],fn($value)=>$value!==''));
    return $extras?$text.' '.implode(' ',$extras):$text;
}
// Only destination-lineage blocked runs get a live recheck; other blocked reasons (queue preflight,
// integration disabled, overlapping jobs) keep their recorded outcome.
function zfsmSyncoidLiveBlockedState(array $definition, ?array $lastJob): ?array {
    if(($lastJob['verified_outcome']??null)!=='blocked')return null;
    $reason=$lastJob['verification']['reason']??null;if(!is_string($reason))return null;
    if(!str_contains($reason,'outside source lineage:')&&!str_contains($reason,'outside the source lineage:')&&!str_contains($reason,'Foreign destination dataset '))return null;
    try{$inspection=zfsmSyncoidInspect($definition);}catch(Throwable $error){return null;}
    $blockers=array_values(array_map('strval',$inspection['blockers']??[]));
    $text=zfsmSyncoidOutsideLineageReason($inspection['outside_lineage']??[],(string)($definition['target']??''));
    $other=[];foreach($inspection['blockers']??[]as$message)if(is_string($message)&&!str_starts_with($message,'Destination has a snapshot outside source lineage:'))$other[]=$message;
    $current=$text===''?implode(' ',$other):($other?$text.' '.implode(' ',$other):$text);
    return ['blockers'=>$blockers,'reason'=>$current];
}
function zfsmSyncoidPreview(array $input,string $secret): array {
    $d=zfsmProtectionRequire();$j=zfsmSyncoidJob($input);$inspection=zfsmSyncoidInspect($j);$j['source_guid']=$inspection['source']['']['guid'];$j['target_guid']=$inspection['target']['']['guid']??null;
    if($j['enabled'])zfsmProtectionCheckDefinitionSchedules('replication',$j,zfsmProtectionSchedules());
    $caps=zfsmSyncoidCapabilities($j,$d);$argv=zfsmSyncoidArgv($j,$caps);$store=zfsmProtectionReadStore();foreach($store['replications']as$r)if($r['id']!==$j['id']&&$r['enabled']&&($r['mode']===$j['mode'])&&($r['host']===$j['host'])&&zfsmProtectionScopeOverlap($r['target'],$j['target']))throw new RuntimeException('Destination overlaps another managed replication.');
    $review=['type'=>'replication','value'=>$j,'inspection'=>$inspection,'capabilities'=>$caps,'argv'=>array_map(fn($a)=>str_starts_with($a,'--sshkey=')?'--sshkey=[credential reference]':$a,$argv),'warnings'=>array_merge($inspection['blockers'],$inspection['hazards'],['The destination is kept read-only (readonly=on), unless you set readonly=off on it yourself. Changed files on it are never rolled back.','Remove job deletes only its definition.'])];return zfsmProtectionPreview($review,$secret,zfsmProtectionFingerprint().$d['fingerprint']);
}
function zfsmSyncoidCommit(array $request,string $secret): array {
    return zfsmProtectionConfigLock(function()use($request,$secret){$d=zfsmProtectionRequire();$r=zfsmProtectionConsumePreview($request,$secret,zfsmProtectionFingerprint().$d['fingerprint']);if(($r['type']??'')!=='replication')throw new InvalidArgumentException('Replication review is required.');$j=$r['value'];zfsmProtectionRequireIdleDefinition('replication',$j['id']);$actual=zfsmSyncoidInspect($j);if($actual['source']['']['guid']!==$j['source_guid']||($actual['target']['']['guid']??null)!==$j['target_guid'])throw new RuntimeException('Dataset identity changed; review again.');$s=zfsmProtectionReadStore();if(!isset($s['replications'][$j['id']])&&$actual['hazards'])throw new RuntimeException($actual['hazards'][0]);$s['replications'][$j['id']]=$j;zfsmProtectionApplyStore($s);return ['succeeded'=>[$j['id']=>'Replication saved and read back'],'failed'=>[],'replication'=>$j];});
}
function zfsmSyncoidRememberTarget(array &$definition,array $target): void {
    $guid=$target['']['guid']??null;
    if($definition['target_guid']!==null&&$guid!==$definition['target_guid'])throw new RuntimeException('Destination identity changed; fresh review required.');
    zfsmProtectionConfigLock(function()use(&$definition,$guid){$s=zfsmProtectionReadStore();$current=$s['replications'][$definition['id']]??null;
        if($current!==$definition)throw new RuntimeException('Replication definition changed during execution; receiver identity was not applied.');
        if($guid!==null&&$definition['target_guid']===null){$next=$definition;$next['target_guid']=$guid;$s['replications'][$next['id']]=$next;zfsmProtectionWriteStore($s);$definition=$next;}
    });
}
// Unlike btrfs, ZFS leaves a received copy writable. Even without any user, a mounted writable copy changes
// by itself: ZFS finishes removing files that were deleted but still open when the snapshot was taken, and
// then refuses every later snapshot. So a copy is kept read-only. readonly=off set on the copy itself is
// the owner's decision and stays. Never throws: a copy that cannot be protected is still replicated.
function zfsmSyncoidProtectTarget(array $j,array $target): array {
    $result=['notes'=>[],'changed'=>[],'unchecked'=>[]];if(!$target)return $result;
    $remote=$j['mode']==='remote';$root=$j['target'];
    // Changing commands run without a time budget, as everywhere in Director; SSH has its own keepalive limit.
    $change=function(array $args)use($j,$remote):bool{if(!$remote)return (runProcess('zfs',$args)['code']??1)===0;$ssh=zfsmSyncoidSsh($j,$args);return (runProcess($ssh['binary'],$ssh['args'])['code']??1)===0;};
    $isOn=function(string $name)use($j,$remote):bool{$now=zfsmSyncoidCall($j,$remote,['get','-H','-o','value','readonly',$name],15,'destination write protection check');return ($now['code']??1)===0&&trim($now['output'])==='on';};
    $under=function(string $name,array $parents):bool{foreach($parents as$parent)if(str_starts_with($name,$parent.'/'))return true;return false;};
    $protected=[];$rows=[];
    try{
        $r=zfsmSyncoidCall($j,$remote,['get','-H','-p','-r','-t','filesystem,volume','-o','name,property,value,source','readonly,written',$root],45,'destination write protection query');
        if(($r['code']??1)!==0)throw new RuntimeException('its properties could not be read');
        foreach(preg_split('/\r?\n/',trim($r['output']),-1,PREG_SPLIT_NO_EMPTY)as$line){$v=explode("\t",$line);if(count($v)!==4||($v[0]!==$root&&!str_starts_with($v[0],$root.'/')))throw new RuntimeException('its properties could not be read');$rows[$v[0]][$v[1]]=[$v[2],$v[3]];}
        ksort($rows,SORT_STRING);$refused=false;
        $writable=array_keys(array_filter($rows,fn($row)=>($row['readonly']??null)===['off','local']));
        // Only these sources follow the parent; "received" and "temporary" values do not.
        $follows=fn(string $name):bool=>preg_match('/^(?:default$|inherited from )/',$rows[$name]['readonly'][1]??'')===1;
        // Datasets below the copy that this job does not replicate (excluded, or a non-recursive job) would inherit the property.
        $others=array_filter(array_keys($rows),fn($name)=>!isset($target[substr($name,strlen($root))])&&$follows($name));
        foreach($rows as$name=>$row){
            if(!isset($target[substr($name,strlen($root))],$row['readonly']))continue;
            if($row['readonly'][0]==='on'){$protected[]=$name;continue;}
            if(in_array($name,$writable,true)||$under($name,$writable))continue;
            if($follows($name)&&$under($name,$protected)){$protected[]=$name;continue;}
            if(array_filter($others,fn($other)=>str_starts_with($other,$name.'/'))){$result['notes'][]=$name.' stays writable, because it contains datasets that this replication does not manage.';continue;}
            if($refused)continue;
            // Without root the property is set, but the command still fails, because only root may remount.
            if($change(['set','readonly=on',$name])||$isOn($name))$protected[]=$name;
            else{$refused=true;$result['notes'][]=$name.' could not be made read-only (is the readonly permission missing?). Changes in the copy stop the replication.';}
        }
    }catch(Throwable$e){$result['notes'][]='The destination could not be made read-only: '.rtrim($e->getMessage(),'. ').'.';}
    foreach($protected as$name){
        $snapshots=$target[substr($name,strlen($root))]['snapshots'];if(!$snapshots||in_array($rows[$name]['written'][0]??'0',['0','-'],true))continue;
        $last=$name.'@'.end($snapshots)['name'];
        // Undo changes only while the copy is really read-only and ZFS itself confirms that no file differs from the last
        // received snapshot. An interrupted receive keeps its resume token through this rollback. One dataset that
        // cannot be checked must not keep the others from being repaired.
        try{
            if(!$isOn($name)){$result['unchecked'][]=$name;continue;}
            $diff=zfsmSyncoidCall($j,$remote,['diff','-H',$last,$name],90,'destination change check');
            if(($diff['code']??1)!==0){$result['unchecked'][]=$name;continue;}
            $changes=preg_split('/\r?\n/',trim($diff['output']),-1,PREG_SPLIT_NO_EMPTY);
            if($changes){$result['changed'][$name]=['count'=>count($changes),'first'=>array_map('zfsmSyncoidDiffName',array_slice($changes,0,3))];continue;}
            if($change(['rollback',$last]))$result['notes'][]=$name.' was returned to its last received snapshot; no file differed from it.';else $result['unchecked'][]=$name;
        }catch(Throwable$e){$result['unchecked'][]=$name;}
    }
    return $result;
}
// "M<TAB>/path" from zfs diff; every byte outside printable ASCII arrives as a backslash and four octal digits.
function zfsmSyncoidDiffName(string $line): string {
    $path=explode("\t",$line)[1]??$line;$text=function_exists('zfsmDiffUnescapePath')?zfsmDiffUnescapePath($path):preg_replace_callback('/\\\\([0-7]{4})/',fn($m)=>chr(octdec($m[1])&255),$path);
    if(preg_match('//u',$text)!==1)$text=$path;
    $text=preg_replace('/\p{C}/u','?',$text)??'?';return preg_match('/^.{200}(?=.)/us',$text,$cut)===1?$cut[0].'…':$text;
}
// The file names come last, after this marker: alerts leave the server and stop before it.
const ZFSM_SYNCOID_CHANGED_FILES=' Changed files: ';
function zfsmSyncoidChangedReason(array $protection): string {
    $text='';$files=[];
    if($protection['unchecked'])$text.=' Director could not compare or restore '.implode(', ',$protection['unchecked']).'; a file system must be mounted for this, and volumes cannot be compared.';
    foreach($protection['changed']as$name=>$change){$text.=' '.$name.': '.$change['count'].' changed.';foreach($change['first']as$file)$files[]=$file;if($change['count']>count($change['first']))$files[]='…';}
    return $text.' Copy what you need from there, then return the destination to its last snapshot or replicate to a new one.'.($files?ZFSM_SYNCOID_CHANGED_FILES.implode('; ',$files):'');
}
// The identity check before a transfer failed; the job records it as error_code identity_changed.
class ZFSMReplicationIdentityChanged extends RuntimeException {}
// $unsent tells the caller how to record an exception: true while Syncoid has not been launched, so the
// destination is untouched and this is an ordinary failed run. A changed identity still needs a review.
function zfsmSyncoidExecute(array $job,bool &$unsent=false): array {
    $d=zfsmProtectionRequireExecution();$s=zfsmProtectionReadStore();$j=$s['replications'][$job['definition_id']]??null;if(!$j)throw new RuntimeException('Replication definition was removed.');if(!$j['enabled'])return ['outcome'=>'skipped','reason'=>'Replication is disabled.','exit_code'=>null];
    $before=zfsmSyncoidInspect($j,true);if($before['source']['']['guid']!==$j['source_guid']||(($before['target']['']['guid']??null)!==$j['target_guid'])){$unsent=false;throw new ZFSMReplicationIdentityChanged('Source or destination identity changed; fresh review required.');}if($before['blockers']){$reason=zfsmSyncoidOutsideLineageReason($before['outside_lineage']??[],(string)$j['target']);$other=[];foreach($before['blockers']as$message)if(is_string($message)&&!str_starts_with($message,'Destination has a snapshot outside source lineage:'))$other[]=$message;if($reason==='')$reason=implode(' ',$before['blockers']);elseif($other)$reason.=' '.implode(' ',$other);return ['outcome'=>'blocked','exit_code'=>null,'reason'=>$reason,'verified'=>false];}
    if(isset($job['id'])&&is_array($before['source']))zfsmJobUpdate($job['id'],['datasets_total'=>count($before['source'])]);
    $argv=zfsmSyncoidArgv($j,zfsmSyncoidCapabilities($j,$d));
    $protection=zfsmSyncoidProtectTarget($j,$before['target']);
    $lastProbe=0;$observe=function()use(&$j,&$lastProbe){if($j['target_guid']!==null||microtime(true)-$lastProbe<2)return;$lastProbe=microtime(true);try{$target=zfsmSyncoidInventory($j,true);}catch(Throwable$e){return;}if(isset($target['']['guid']))zfsmSyncoidRememberTarget($j,$target);};
    $unsent=false;
    $result=function_exists('zfsmProtectionStream')?zfsmProtectionStream($job,$d['syncoid']['path'],$argv,$observe):runProcess($d['syncoid']['path'],$argv);
    try{$target=zfsmSyncoidInventory($j,true,true);}catch(Throwable$e){return ['outcome'=>'unknown','exit_code'=>$result['code']??1,'verified'=>false,'reason'=>'Process ended, but receiver readback failed. Any unbound receiver requires a fresh ownership review.'];}
    // Persist a discovered initial receiver even after cancellation or partial
    // failure. A crash before observation leaves target_guid null and a later
    // appearing receiver requires a new signed ownership review.
    zfsmSyncoidRememberTarget($j,$target);
    // Datasets that this run created are writable until now; they were not mounted during the transfer.
    if(array_diff_key($target,$before['target']))$protection['notes']=array_values(array_unique(array_merge($protection['notes'],zfsmSyncoidProtectTarget($j,$target)['notes'])));
    try{$after=['source'=>zfsmSyncoidInventory($j,false,true),'target'=>$target];}catch(Throwable$e){return ['outcome'=>'unknown','exit_code'=>$result['code']??1,'verified'=>false,'reason'=>'Process ended, but source readback failed. Receiver identity retained; inspect before retrying.'];}
    if(!$j['no_sync_snap']){
        // Native Syncoid creates its sync checkpoint after invocation. Select
        // only this job's identifier namespace, while proving source identities
        // against pre-run GUIDs. Other concurrent snapshots cannot substitute.
        foreach($before['source']as$rel=>$row){$candidate=null;foreach($after['source'][$rel]['snapshots']??[]as$guid=>$snap)if(str_starts_with($snap['name'],'syncoid_zfsd-'.$j['id'].'_'))$candidate=(string)$guid;if($candidate!==null)$before['expected'][$rel]=$candidate;else unset($before['expected'][$rel]);}
    }
    $out=zfsmSyncoidVerify($before,$after,(int)($result['code']??1));
    if(($result['code']??1)!==0)$out=array_replace($out,zfsmSyncoidFailure($result['output']??'',(int)($result['code']??1)));
    if($protection['notes'])$out['reason'].=' '.implode(' ',$protection['notes']);
    if(($out['error_code']??'')==='destination_modified')$out['reason'].=zfsmSyncoidChangedReason($protection);
    if(!empty($result['cancelled'])){$out['outcome']='interrupted';$out['verified']=false;$out['reason']='Owned process was cancelled; partial receiver state was retained.';}
    return $out;
}
