<?php
// TEST-011: restoring a file from a snapshot and deleting a dataset through the plugin's own
// code on real ZFS. Runs as root inside the disposable VM only (see setup.sh). Prints nothing on
// success except a JSON report written to $argv[1].
if(PHP_SAPI!=='cli'||posix_geteuid()!==0)exit(2);
if(!is_file('/etc/zfsm-disposable-vm'))throw new RuntimeException('Only for the disposable test VM (marker /etc/zfsm-disposable-vm).');
require dirname(__DIR__,2).'/src/backend/ZFSMOperations.php';
$base='/var/lib/zfs-director-real-scenarios';$pool='zfsmscn';$secret='real-zfs-stand-secret';
$GLOBALS['plugin']='zfs.master.ui';$GLOBALS['plugin_config']=$base.'/director.cfg';$GLOBALS['plugin_state']=$base.'/jobs';$GLOBALS['plugin_runtime']=$base.'/runtime';$GLOBALS['plugin_lock']=$base.'/mutation.lock';$GLOBALS['plugin_audit']=$base.'/audit';
$GLOBALS['plugin_worker_lock']=$base.'/worker.lock';$GLOBALS['plugin_service_lock']=$base.'/service.lock';
function parse_plugin_cfg($p,$s){return parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_RAW)?:[];}
function sh(string $cmd): string {$out=[];exec($cmd.' 2>&1',$out,$code);if($code!==0)throw new RuntimeException($cmd.': '.implode("\n",$out));return implode("\n",$out);}
function expect($ok,$message){if(!$ok)throw new RuntimeException($message);}
$checks=[];
function check(string $name,callable $fn){global $checks;try{$checks[]=['name'=>$name,'status'=>'PASS','detail'=>$fn()];}catch(Throwable $e){$checks[]=['name'=>$name,'status'=>'FAIL','error'=>$e->getMessage()];}}
if(trim((string)@shell_exec('zpool list -H -o name '.$pool.' 2>/dev/null'))===$pool)sh('zpool destroy -f '.$pool);
sh('rm -rf '.escapeshellarg($base));mkdir($base,0700,true);foreach(['jobs','runtime','audit']as$d)mkdir($base.'/'.$d,0700);
file_put_contents($GLOBALS['plugin_config'],"[general]\nsanoid_integration=\"0\"\ndestructive_mode=\"1\"\nlazy_load=\"0\"\n");touch($GLOBALS['plugin_lock']);
sh('truncate -s 512M '.$base.'/vdev.img');
sh('zpool create -f -o cachefile=none -O mountpoint='.$base.'/mnt '.$pool.' '.$base.'/vdev.img');
$data=$pool.'/data';$mount=$base.'/mnt/data';
sh('zfs create '.$data);mkdir($mount.'/folder',0755);
file_put_contents($mount.'/notes.txt',"ORIGINAL NOTES\n");file_put_contents($mount.'/folder/a.txt',"original a\n");
symlink('folder',$mount.'/internal-link');symlink('missing-item',$mount.'/dangling-link');
symlink('internal-link',$mount.'/chain-safe-link');
symlink('/etc',$mount.'/escape-link');symlink('escape-link',$mount.'/chain-link');symlink('../outside',$mount.'/outside-link');
symlink('cycle-b',$mount.'/cycle-a');symlink('cycle-a',$mount.'/cycle-b');
symlink('folder',$mount.'/replaced-link');
sh('mkfifo '.escapeshellarg($mount.'/fifo-node'));symlink('fifo-node',$mount.'/link-to-fifo');
symlink('folder\\outside',$mount.'/backslash-target');
file_put_contents($mount.'/colon:stream',"colon file\n");symlink('colon:stream',$mount.'/colon-target');
file_put_contents($mount.'/trail.',"trail dot\n");symlink('trail.',$mount.'/trailing-target');
file_put_contents($mount.'/back\\slash.txt',"zip-slip fixture\n");mkdir($mount.'/C:');file_put_contents($mount.'/C:/evil.txt',"zip-slip fixture\n");
sh('zfs snapshot '.$data.'@base');
file_put_contents($mount.'/notes.txt',"CHANGED AFTER THE SNAPSHOT\n");unlink($mount.'/replaced-link');symlink('notes.txt',$mount.'/replaced-link');
$retained=null;
check('restoring a file from a snapshot over a changed file puts the original back and retains the replaced one',function()use($data,$mount,$secret,&$retained){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];
    $preview=zfsmPreviewRestore($snapshot,['notes.txt'],'','overwrite',$secret,$guid);
    expect(count($preview['conflicts'])===1,'conflicts: '.json_encode($preview['conflicts']));
    $job=zfsmQueueRestore($preview['id'],$preview['token'],$secret,'1');$id=$job['job']['id']??$job['id']??null;expect(is_string($id),'queued: '.json_encode($job));
    zfsmRunRestoreJob($id);$done=zfsmReadJob($id);
    expect($done['state']==='completed','restore job: '.json_encode(['state'=>$done['state'],'stage'=>$done['stage'],'error'=>$done['error']??null]));
    expect(file_get_contents($mount.'/notes.txt')==="ORIGINAL NOTES\n",'restored content: '.file_get_contents($mount.'/notes.txt'));
    $retained=$mount.'/.zfsm-restore-'.$id;
    expect(file_get_contents($retained.'/replaced/notes.txt')==="CHANGED AFTER THE SNAPSHOT\n",'replaced file retained');
    return ['job'=>$id,'state'=>$done['state'],'retained'=>basename($retained)];});
check('safe snapshot symlinks restore as links without being followed on real ZFS',function()use($data,$mount,$secret){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];
    $preview=zfsmPreviewRestore($snapshot,['internal-link','folder','dangling-link'],'links-restored','new',$secret,$guid);
    expect(($preview['symlinks']??null)===2,'symlinks: '.json_encode($preview));
    $links=[];foreach($preview['links'] as $row)$links[$row['path']]=$row['target'];
    expect($links===['dangling-link'=>'missing-item','internal-link'=>'folder'],'links: '.json_encode($links));
    $job=zfsmQueueRestore($preview['id'],$preview['token'],$secret,'1');zfsmRunRestoreJob($job['id']);$done=zfsmReadJob($job['id']);
    expect($done['state']==='completed','symlink restore: '.json_encode(['state'=>$done['state'],'error'=>$done['error']??null]));
    expect(is_link($mount.'/links-restored/internal-link')&&readlink($mount.'/links-restored/internal-link')==='folder','internal link preserved: '.json_encode(is_link($mount.'/links-restored/internal-link')?readlink($mount.'/links-restored/internal-link'):null));
    expect(is_link($mount.'/links-restored/dangling-link')&&readlink($mount.'/links-restored/dangling-link')==='missing-item','dangling link preserved');
    expect(is_dir($mount.'/links-restored/internal-link')&&is_link($mount.'/links-restored/internal-link'),'restored link remains a link and resolves inside restored folder');
    return ['job'=>$job['id'],'links'=>$links];});
check('unsafe snapshot symlinks are refused instead of restored',function()use($data,$mount,$secret){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];$refused=[];
    foreach(['escape-link','chain-link','outside-link']as$bad){
        $failed=false;try{zfsmPreviewRestore($snapshot,[$bad],'unsafe','new',$secret,$guid);}catch(Throwable$e){$failed=true;}
        expect($failed,'accepted unsafe link '.$bad);$refused[]=$bad;
    }
    return ['refused'=>$refused];});
check('real Zvol creation with -V, -b, sparse and readback verifies native OpenZFS geometry',function()use($pool){
    $sparse=$pool.'/zvol-sparse';
    $r=createDataset($sparse,cleanZFSCreateDatasetParams(['type'=>'volume','volsize'=>'32M','volblocksize'=>'16K','sparse'=>'1','compression'=>'lz4']));
    expect(!empty($r['succeeded'][$sparse])&&!$r['failed'],'create sparse: '.json_encode($r));
    $g=zfsmVolumeGeometry($sparse);expect($g['volsize']==='33554432'&&$g['volblocksize']==='16384','sparse geometry: '.json_encode($g));
    $raw=[];foreach(explode("\n",trim(sh('zfs get -H -p -o property,value type,volsize,volblocksize,refreservation,compression '.escapeshellarg($sparse))))as$line){[$k,$v]=explode("\t",$line,2);$raw[$k]=$v;}
    expect($raw['type']==='volume'&&$raw['volsize']==='33554432'&&$raw['volblocksize']==='16384'&&$raw['compression']==='lz4','native sparse: '.json_encode($raw));
    expect($raw['refreservation']!=='33554432','sparse volume should not reserve full volsize: '.json_encode($raw));
    $thick=$pool.'/zvol-thick';
    $r=createDataset($thick,cleanZFSCreateDatasetParams(['type'=>'volume','volsize'=>'16M']));
    expect(!empty($r['succeeded'][$thick])&&!$r['failed'],'create thick: '.json_encode($r));
    $g2=zfsmVolumeGeometry($thick);expect($g2['volsize']==='16777216','thick geometry: '.json_encode($g2));
    $raw2=[];foreach(explode("\n",trim(sh('zfs get -H -p -o property,value type,volsize,refreservation '.escapeshellarg($thick))))as$line){[$k,$v]=explode("\t",$line,2);$raw2[$k]=$v;}
    expect($raw2['type']==='volume'&&$raw2['volsize']==='16777216','native thick: '.json_encode($raw2));
    expect((int)$raw2['refreservation']>=16777216,'thick volume should reserve at least volsize: '.json_encode($raw2));
    $rejected=0;foreach([['volsize'=>'1K','volblocksize'=>'16K'],['volsize'=>'0'],['volsize'=>'1G','volblocksize'=>'3000'],['volsize'=>'1G','volblocksize'=>[]]]as$opts){$bad=false;try{cleanZFSCreateDatasetParams(['type'=>'volume']+$opts);}catch(InvalidArgumentException$e){$bad=true;}expect($bad,'invalid options accepted: '.json_encode($opts));$rejected++;}
    $invalid=createDataset($pool.'/zvol-invalid',['volsize'=>'1024','volblocksize'=>'16384']);
    expect(isset($invalid['failed'][$pool.'/zvol-invalid'])&&!zfsmDatasetExists($pool.'/zvol-invalid'),'invalid native create: '.json_encode($invalid));
    return ['sparse'=>$raw,'thick'=>$raw2,'rejected'=>$rejected];
});
check('real Zvol resize verifies native readback, blocks shrink without Destructive Mode and detects a real mounted consumer',function()use($pool,$base,$secret){
    $name=$pool.'/zvol-resize';
    $r=createDataset($name,cleanZFSCreateDatasetParams(['type'=>'volume','volsize'=>'32M','volblocksize'=>'16K']));
    expect(!empty($r['succeeded'][$name])&&!$r['failed'],'create resize volume: '.json_encode($r));
    $scope=zfsmVolumeSizeScope($name,'64M');
    expect($scope['can_proceed']&&!$scope['shrinking']&&$scope['blockers']===[],'grow scope: '.json_encode($scope));
    $preview=zfsmOperationPreview($scope,$secret);
    $commit=zfsmCommitVolumeSize(['zdataset'=>$name,'value'=>'64M','preview_id'=>$preview['preview_id'],'token'=>$preview['token']],$secret);
    expect(empty($commit['failed'])&&isset($commit['succeeded']['volsize']),'grow commit: '.json_encode($commit));
    expect(zfsmVolumeGeometry($name)['volsize']==='67108864','grown native size');
    $replay=false;try{zfsmCommitVolumeSize(['zdataset'=>$name,'value'=>'64M','preview_id'=>$preview['preview_id'],'token'=>$preview['token']],$secret);}catch(Throwable$e){$replay=true;}
    expect($replay,'replayed resize preview was accepted');
    // Real mounted block device consumer: mkfs/mount through /dev/zvol, then resize scope must be blocked.
    $dev='/dev/zvol/'.$name;$mountPoint=$base.'/zvol-mount';mkdir($mountPoint,0755,true);
    $deviceReady=is_link($dev)||file_exists($dev);
    expect($deviceReady,'real /dev/zvol device node is missing: '.$dev);
    sh('mkfs.ext4 -F -q '.escapeshellarg($dev));
    sh('mount '.escapeshellarg($dev).' '.escapeshellarg($mountPoint));
    $mountedScope=null;try{$mountedScope=zfsmVolumeSizeScope($name,'96M');}finally{sh('umount '.escapeshellarg($mountPoint));}
    expect(!$mountedScope['can_proceed']&&preg_grep('/Mounted block device:/',$mountedScope['blockers']),'mounted consumer not detected: '.json_encode($mountedScope));
    // Real libvirt domain definition (inactive) references the Zvol block device: VM consumer must block resize.
    $vmName='zfsm-zvol-consumer';$xml=$base.'/zvol-domain.xml';
    file_put_contents($xml,'<domain type="qemu"><name>'.$vmName.'</name><memory unit="MiB">128</memory><vcpu>1</vcpu><os><type arch="aarch64" machine="virt">hvm</type></os><devices><emulator>/usr/bin/qemu-system-aarch64</emulator><disk type="block" device="disk"><source dev="'.htmlspecialchars($dev,ENT_QUOTES).'"/><target dev="vda" bus="virtio"/></disk></devices></domain>');
    sh('virsh --connect qemu:///system define '.escapeshellarg($xml));
    try{$vmScope=zfsmVolumeSizeScope($name,'96M');}
    finally{sh('virsh --connect qemu:///system undefine '.escapeshellarg($vmName));}
    expect(!$vmScope['can_proceed']&&preg_grep('/VM disk uses this volume: '.preg_quote($vmName,'/').'/',$vmScope['blockers']),'VM consumer not detected: '.json_encode($vmScope));
    // Shrink without Destructive Mode: allowed scope, explicit backend refusal, native size unchanged.
    file_put_contents($GLOBALS['plugin_config'],"[general]\nsanoid_integration=\"0\"\ndestructive_mode=\"0\"\nlazy_load=\"0\"\n");
    try{
        $shrink=zfsmVolumeSizeScope($name,'32M');expect($shrink['can_proceed']&&$shrink['shrinking'],'shrink scope: '.json_encode($shrink));
        $shrinkPreview=zfsmOperationPreview($shrink,$secret);
        $blocked=zfsmCommitVolumeSize(['zdataset'=>$name,'value'=>'32M','preview_id'=>$shrinkPreview['preview_id'],'token'=>$shrinkPreview['token']],$secret);
        expect(isset($blocked['failed']['volsize'])&&str_contains($blocked['failed']['volsize'],'Destructive Mode is disabled'),'shrink gate: '.json_encode($blocked));
        expect(zfsmVolumeGeometry($name)['volsize']==='67108864','blocked shrink changed native size');
    } finally {
        file_put_contents($GLOBALS['plugin_config'],"[general]\nsanoid_integration=\"0\"\ndestructive_mode=\"1\"\nlazy_load=\"0\"\n");
    }
    $shrink=zfsmVolumeSizeScope($name,'32M');$shrinkPreview=zfsmOperationPreview($shrink,$secret);
    $allowed=zfsmCommitVolumeSize(['zdataset'=>$name,'value'=>'32M','preview_id'=>$shrinkPreview['preview_id'],'token'=>$shrinkPreview['token']],$secret);
    expect(empty($allowed['failed'])&&isset($allowed['succeeded']['volsize']),'allowed shrink: '.json_encode($allowed));
    expect(zfsmVolumeGeometry($name)['volsize']==='33554432','shrunk native size');
    return ['grow'=>$commit['succeeded']['volsize'],'mount_blockers'=>$mountedScope['blockers'],'vm_blockers'=>$vmScope['blockers'],'blocked'=>$blocked['failed']['volsize'],'shrink'=>$allowed['succeeded']['volsize'],'replay_refused'=>$replay];
});
check('real ZFS symlink chains, special targets and Zip Slip names follow the hardened policy',function()use($data,$mount,$secret){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];
    $selection=['backslash-target','chain-safe-link','colon-target','trailing-target'];
    $safe=zfsmPreviewRestore($snapshot,$selection,'chain-restored','new',$secret,$guid);
    $targets=[];foreach($safe['links']??[]as$row)$targets[$row['path']]=$row['target'];
    expect(($safe['symlinks']??null)===4&&$targets===['backslash-target'=>'folder\\outside','chain-safe-link'=>'internal-link','colon-target'=>'colon:stream','trailing-target'=>'trail.'],'safe links preview: '.json_encode($safe));
    $safeJob=zfsmQueueRestore($safe['id'],$safe['token'],$secret,'1');zfsmRunRestoreJob($safeJob['id']);$done=zfsmReadJob($safeJob['id']);
    expect($done['state']==='completed','local Windows-odd Linux links restore: '.json_encode(['state'=>$done['state'],'error'=>$done['error']??null]));
    foreach($targets as$name=>$target)expect(is_link($mount.'/chain-restored/'.$name)&&readlink($mount.'/chain-restored/'.$name)===$target,'local Linux link not preserved exactly: '.$name.' -> '.json_encode(is_link($mount.'/chain-restored/'.$name)?readlink($mount.'/chain-restored/'.$name):null));
    foreach(['link-to-fifo','cycle-a']as$bad){$refused=false;try{zfsmPreviewRestore($snapshot,[$bad],'unsafe','new',$secret,$guid);}catch(Throwable$e){$refused=true;}expect($refused,'accepted unsafe link '.$bad);}
    // Local Linux restore allows colon/trailing-dot/backslash targets, but ZIP
    // must refuse Windows-normalized target names on extraction.
    $zipErrors=[];foreach(['backslash-target','colon-target','trailing-target']as$bad){$zipBad=zfsmQueueArchive($snapshot,[$bad],$guid);zfsmRunRestoreJob($zipBad['id']);$zipDone=zfsmReadJob($zipBad['id']);expect($zipDone['state']==='failed'&&str_contains($zipDone['error']??'','Archive symbolic link target'),'Windows-unsafe ZIP symlink target accepted: '.json_encode(['path'=>$bad,'state'=>$zipDone['state'],'error'=>$zipDone['error']??null]));$zipErrors[$bad]=$zipDone['error'];}
    foreach(['back\\slash.txt','C:/evil.txt']as$bad){$job=zfsmQueueArchive($snapshot,[$bad],$guid);zfsmRunRestoreJob($job['id']);$done=zfsmReadJob($job['id']);expect($done['state']==='failed'&&preg_match('/unsafe|backslash|drive/i',$done['error']??'')===1,'Zip Slip path accepted: '.json_encode(['path'=>$bad,'state'=>$done['state'],'error'=>$done['error']??null]));}
    return ['safe_links'=>$safeJob['id'],'local_targets'=>$targets,'refused'=>['link-to-fifo','cycle-a'],'zip_target_errors'=>$zipErrors,'zip_slip_refused'=>2];
});
check('overwriting a live symlink replaces the link itself and retains the old target',function()use($data,$mount,$secret){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];
    $preview=zfsmPreviewRestore($snapshot,['replaced-link'],'','overwrite',$secret,$guid);
    expect($preview['conflicts']===['replaced-link'],'symlink conflict: '.json_encode($preview['conflicts']));
    $job=zfsmQueueRestore($preview['id'],$preview['token'],$secret,'1');zfsmRunRestoreJob($job['id']);$done=zfsmReadJob($job['id']);
    expect($done['state']==='completed','overwrite symlink: '.json_encode(['state'=>$done['state'],'error'=>$done['error']??null]));
    expect(is_link($mount.'/replaced-link')&&readlink($mount.'/replaced-link')==='folder','restored link target');
    $kept=$mount.'/.zfsm-restore-'.$job['id'].'/replaced/replaced-link';
    expect(is_link($kept)&&readlink($kept)==='notes.txt','retained old symlink');
    expect(file_get_contents($mount.'/notes.txt')==="ORIGINAL NOTES\n",'link target content untouched');
    return ['job'=>$job['id'],'retained'=>basename(dirname(dirname($kept)))];});
check('real ZFS snapshot symlinks archive as Unix symlink ZIP entries and unsafe links fail',function()use($data,$mount,$secret){
    $snapshot=$data.'@base';$guid=zfsmReadIdentity($snapshot)['guid'];
    $job=zfsmQueueArchive($snapshot,['internal-link','dangling-link'],$guid);zfsmRunRestoreJob($job['id']);$done=zfsmReadJob($job['id']);
    expect($done['state']==='completed','safe symlink archive: '.json_encode(['state'=>$done['state'],'error'=>$done['error']??null]));
    $zip=$mount.'/.zfsm-archive-'.$job['id'].'/archive.zip';
    $py='import zipfile,stat,sys; z=zipfile.ZipFile(sys.argv[1]); m=z.getinfo("internal-link").external_attr>>16; assert stat.S_ISLNK(m); assert z.read("internal-link")==b"folder"; assert z.read("dangling-link")==b"missing-item"; print("zip-symlink-ok")';
    expect(trim(sh('python3 -c '.escapeshellarg($py).' '.escapeshellarg($zip)))==='zip-symlink-ok','ZIP symlink entries');
    $bad=zfsmQueueArchive($snapshot,['escape-link'],$guid);zfsmRunRestoreJob($bad['id']);$badDone=zfsmReadJob($bad['id']);
    expect($badDone['state']==='failed'&&str_contains($badDone['error']??'','Symbolic link target is absolute'),'unsafe archive: '.json_encode(['state'=>$badDone['state'],'error'=>$badDone['error']??null]));
    return ['archive_job'=>$job['id'],'archive_size'=>$done['archive_size']??null];});
check('the retained folder describes itself after its job record is gone',function()use(&$retained){
    expect($retained!==null,'no retained folder');
    $id=substr(basename($retained),strlen('.zfsm-restore-'));
    foreach(glob($GLOBALS['plugin_state'].'/'.$id.'.json')?:[] as$file)unlink($file);
    $info=zfsmRestoreRetainedInfo($retained);
    expect(str_ends_with((string)$info['snapshot'],'@base')&&is_string($info['restored_at']),'info: '.json_encode($info));
    return ['snapshot'=>$info['snapshot'],'destination'=>$info['destination']];});
check('the retained folder is deleted by a deletion job with the real folder helper',function()use($data,&$retained,$mount){
    $guid=zfsmReadIdentity($data)['guid'];
    zfsmGuardMutationIdentity('deletedirectory',['directory'=>$retained,'expected_guid'=>$guid,'directory_identity'=>zfsmDirectoryIdentity($retained)]);
    $job=zfsmQueueDeletion('directory',$retained,true)['job'];$done=zfsmRunDeletionJob($job['id']);
    expect($done['state']==='completed'&&!file_exists($retained),'deletion: '.json_encode(['state'=>$done['state'],'error'=>$done['error']??null]));
    expect(file_get_contents($mount.'/notes.txt')==="ORIGINAL NOTES\n",'the restored file survived');
    return ['state'=>$done['state']];});
check('a dataset with a child and snapshots is deleted by a reviewed deletion job and its absence is verified',function()use($pool,$secret){
    // Not mounted (canmount=noauto): systemd services in the VM keep private copies of every new mount, and
    // the plugin rightly refuses to destroy a mounted dataset another mount namespace still holds.
    $target=$pool.'/delete-target';sh('zfs create -o canmount=noauto '.$target);sh('zfs create -o canmount=noauto '.$target.'/child');sh('zfs snapshot -r '.$target.'@reviewed');
    $preview=zfsmPreviewDestroy($target,'1',$secret);expect($preview['can_destroy'],'preview blocked: '.json_encode($preview['diagnostics']??null));
    $scope=zfsmValidateDestroyPreview($target,'1',$secret,$preview['preview_id'],$preview['token']);
    $job=zfsmQueueDeletion('dataset',$target,true,$scope)['job'];$done=zfsmRunDeletionJob($job['id']);
    expect($done['state']==='completed'&&($done['result']['state_verified']??false)&&!zfsmDatasetExists($target),'dataset deletion: '.json_encode($done['result']??$done));
    return ['removed'=>$done['result']['removed_count']??null];});
sh('zpool destroy -f '.$pool);
$report=['checks'=>$checks,'failed'=>count(array_filter($checks,fn($c)=>$c['status']!=='PASS'))];
file_put_contents($argv[1]??($base.'/scenarios.json'),json_encode($report,JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES)."\n");
exit($report['failed']?1:0);
